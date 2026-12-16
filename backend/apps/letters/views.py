from datetime import timedelta

from django.conf import settings
from django.core.exceptions import PermissionDenied
from django.db import transaction
from django.db.models import Q
from django.http import FileResponse, HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import generics, permissions, status
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import Role, User
from apps.accounts.permissions import (
    IsKBOMSekretaris,
    can_view_letter,
    user_kbom_role_for_org,
    user_org_ids,
)
from apps.approvals.models import ApprovalStep
from apps.approvals.services import decide_letter
from apps.letters.models import Letter, LetterAttachment, LetterContent
from apps.letters.pdf_service import build_letter_pdf_bytes
from apps.letters.serializers import LetterAttachmentSerializer, LetterSerializer
from apps.notifications.services import notify_active_stage_approvers, record_audit
from apps.officials.models import CampusOfficial
from apps.organizations.models import Organization
from apps.templates.models import LetterTemplate
from apps.workflows.services import submit_letter_with_snapshot


def _scoped_letters_queryset(user):
    qs = (
        Letter.objects.select_related(
            "org__category", "template", "created_by", "target_official", "ketupel_user", "supersedes", "content", "final_verification"
        )
        .prefetch_related(
            "attachments",
            "approval_instance__steps__decisions__official",
            "approval_instance__steps__decisions__kbom_user",
            "approval_instance__steps__decisions__qr_code",
        )
        .order_by("-updated_at", "-id")
    )
    if user.role_code == Role.ADMIN:
        return qs
    if user.role_code == Role.KBOM:
        org_ids = user_org_ids(user)
        qs = qs.filter(org_id__in=org_ids)
        if user.kbom_role == User.KBOM_KETUPEL and not any(
            user_kbom_role_for_org(user, oid) != User.KBOM_KETUPEL for oid in org_ids
        ):
            qs = qs.filter(
                Q(ketupel_user_id=user.id) | Q(approval_instance__steps__decisions__kbom_user_id=user.id)
            ).distinct()
        return qs
    if user.role_code == Role.PEJABAT and user.official_id:
        return qs.filter(
            Q(approval_instance__steps__decisions__official_id=user.official_id)
            | Q(target_official_id=user.official_id, status=Letter.STATUS_SELESAI)
        ).distinct()
    return qs.none()


class LetterListCreateView(generics.ListCreateAPIView):
    serializer_class = LetterSerializer

    def get_permissions(self):
        if self.request.method == "POST":
            return [IsKBOMSekretaris()]
        return [permissions.IsAuthenticated()]

    def get_queryset(self):
        qs = _scoped_letters_queryset(self.request.user)
        status_param = self.request.query_params.get("status")
        type_param = self.request.query_params.get("type")
        org_param = self.request.query_params.get("org")
        search = (self.request.query_params.get("search") or "").strip()

        if status_param:
            qs = qs.filter(status=status_param)
        if type_param:
            qs = qs.filter(template__slug=type_param)
        if org_param:
            qs = qs.filter(org__slug=org_param)
        if search:
            qs = qs.filter(
                Q(subject__icontains=search)
                | Q(nomor__icontains=search)
                | Q(org__name__icontains=search)
                | Q(org__short__icontains=search)
            )
        return qs

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        user = request.user
        allowed_org_ids = user_org_ids(user)
        req_org_slug = request.data.get("orgId")
        target_org = None
        if req_org_slug:
            target_org = Organization.objects.select_related("category").filter(slug=req_org_slug).first()
            if not target_org or target_org.id not in allowed_org_ids:
                raise PermissionDenied("Anda tidak terdaftar sebagai pengurus aktif pada organisasi tersebut.")
        elif user.org_id:
            target_org = Organization.objects.select_related("category").filter(id=user.org_id).first()

        if not target_org:
            return Response({"detail": "Akun Anda belum terhubung ke organisasi KBOM."}, status=status.HTTP_400_BAD_REQUEST)

        tpl_slug = request.data.get("typeId") or request.data.get("template")
        template = LetterTemplate.objects.filter(slug=tpl_slug, is_active=True).first()
        if not template:
            return Response({"detail": "Jenis/template surat tidak ditemukan atau nonaktif."}, status=status.HTTP_400_BAD_REQUEST)

        if template.allowed_categories and target_org.category.code not in template.allowed_categories:
            return Response(
                {"detail": f"Template '{template.name}' tidak tersedia untuk kategori {target_org.category.code}."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        subject = (request.data.get("subject") or "").strip()
        if not subject:
            return Response({"detail": "Perihal surat wajib diisi."}, status=status.HTTP_400_BAD_REQUEST)

        target_off = None
        if request.data.get("targetId"):
            target_off = CampusOfficial.objects.filter(slug=request.data["targetId"]).first()

        ketupel = None
        if request.data.get("ketupelUserId"):
            ketupel = User.objects.filter(
                slug=request.data["ketupelUserId"]
            ).filter(Q(org_id=target_org.id) | Q(org_memberships__org_id=target_org.id)).first()

        supersedes = None
        if request.data.get("supersedesId"):
            supersedes = Letter.objects.filter(
                slug=request.data["supersedesId"], org_id=target_org.id, status=Letter.STATUS_DITOLAK
            ).first()

        letter = Letter.objects.create(
            org=target_org,
            template=template,
            created_by=user,
            target_official=target_off,
            ketupel_user=ketupel,
            supersedes=supersedes,
            subject=subject[:255],
            status=Letter.STATUS_DRAFT,
        )
        LetterContent.objects.create(
            letter=letter,
            form_data=request.data.get("data") or {},
            rendered_body=request.data.get("renderedBody") or "",
            extra_body=request.data.get("extraBody") or "",
        )
        record_audit(user, letter, "CREATE_DRAFT", "Letter", letter.slug, {"subject": letter.subject}, request)

        if bool(request.data.get("submit")):
            letter = submit_letter_with_snapshot(letter, user, request)

        return Response(LetterSerializer(letter).data, status=status.HTTP_201_CREATED)


class LetterDetailView(APIView):
    def get_object(self, request, slug):
        letter = get_object_or_404(
            Letter.objects.select_related(
                "org__category", "template", "created_by", "target_official", "ketupel_user", "content", "final_verification"
            ).prefetch_related(
                "attachments",
                "approval_instance__steps__decisions__official",
                "approval_instance__steps__decisions__kbom_user",
                "approval_instance__steps__decisions__qr_code",
            ),
            slug=slug,
        )
        if not can_view_letter(request.user, letter):
            raise PermissionDenied("Anda tidak memiliki akses untuk melihat surat ini.")
        return letter

    def get(self, request, slug):
        letter = self.get_object(request, slug)
        return Response(LetterSerializer(letter).data)

    @transaction.atomic
    def patch(self, request, slug):
        letter = self.get_object(request, slug)
        if request.user.role_code != Role.KBOM or letter.org_id not in user_org_ids(request.user):
            raise PermissionDenied("Hanya Sekretaris organisasi pengaju yang dapat mengubah surat.")
        if user_kbom_role_for_org(request.user, letter.org_id) != User.KBOM_SEKRETARIS:
            raise PermissionDenied("Hanya Sekretaris yang dapat mengubah draft atau revisi.")
        if letter.status not in (Letter.STATUS_DRAFT, Letter.STATUS_REVISI):
            return Response(
                {"detail": f"Surat berstatus {letter.status} tidak dapat diubah."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if "subject" in request.data and str(request.data["subject"]).strip():
            letter.subject = str(request.data["subject"]).strip()[:255]
        if "targetId" in request.data:
            letter.target_official = CampusOfficial.objects.filter(slug=request.data["targetId"]).first()
        if "ketupelUserId" in request.data:
            letter.ketupel_user = User.objects.filter(
                slug=request.data["ketupelUserId"]
            ).filter(Q(org_id=letter.org_id) | Q(org_memberships__org_id=letter.org_id)).first()
        letter.save()

        content, _ = LetterContent.objects.get_or_create(letter=letter)
        if "data" in request.data and isinstance(request.data["data"], dict):
            content.form_data = request.data["data"]
        if "renderedBody" in request.data:
            content.rendered_body = request.data["renderedBody"] or ""
        if "extraBody" in request.data:
            content.extra_body = request.data["extraBody"] or ""
        content.save()

        record_audit(request.user, letter, "UPDATE_LETTER", "Letter", letter.slug, {}, request)
        return Response(LetterSerializer(letter).data)


class LetterSubmitView(APIView):
    permission_classes = [IsKBOMSekretaris]

    def post(self, request, slug):
        letter = get_object_or_404(Letter, slug=slug)
        if letter.org_id not in user_org_ids(request.user):
            raise PermissionDenied("Tidak berwenang mengajukan surat organisasi lain.")
        if letter.status not in (Letter.STATUS_DRAFT, Letter.STATUS_REVISI):
            return Response(
                {"detail": f"Surat berstatus {letter.status} tidak dapat diajukan."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        updated = submit_letter_with_snapshot(letter, request.user, request)
        return Response(LetterSerializer(updated).data)


class LetterDecideView(APIView):
    def post(self, request, slug):
        letter = get_object_or_404(Letter, slug=slug)
        if request.user.role_code == Role.ADMIN:
            raise PermissionDenied("Administrator dilarang memanipulasi keputusan persetujuan pejabat.")
        decision = (request.data.get("decision") or "").lower().strip()
        note = request.data.get("note") or ""
        reject_category = request.data.get("rejectCategory") or request.data.get("reject_category") or ""
        updated = decide_letter(
            letter_id=letter.id,
            actor=request.user,
            decision_choice=decision,
            note=note,
            reject_category=reject_category,
            request=request,
        )
        return Response(LetterSerializer(updated).data)


class LetterRemindView(APIView):
    def post(self, request, slug):
        letter = get_object_or_404(Letter, slug=slug)
        if not can_view_letter(request.user, letter):
            raise PermissionDenied("Tidak berwenang.")
        if letter.status not in (Letter.STATUS_MENUNGGU, Letter.STATUS_ON_PROGRESS, Letter.STATUS_DIAJUKAN):
            return Response({"detail": "Surat tidak berada dalam status menunggu persetujuan."}, status=status.HTTP_400_BAD_REQUEST)
        active_step = letter.approval_instance.steps.filter(status=ApprovalStep.STATUS_ACTIVE).first() if hasattr(letter, "approval_instance") else None
        if not active_step:
            return Response({"detail": "Tidak ada tahap aktif."}, status=status.HTTP_400_BAD_REQUEST)
        bucket = int(timezone.now().timestamp() // 600)
        notify_active_stage_approvers(letter, active_step, event_tag=f"REMIND_{bucket}")
        record_audit(request.user, letter, "REMIND_APPROVER", "Letter", letter.slug, {"step": active_step.step_order}, request)
        return Response({"detail": "Pengingat email & notifikasi dikirim ke pejabat tahap aktif saat ini."})


class LetterAttachmentUploadView(APIView):
    parser_classes = [JSONParser, MultiPartParser, FormParser]

    def post(self, request, slug):
        letter = get_object_or_404(Letter, slug=slug)
        if request.user.role_code != Role.KBOM or letter.org_id not in user_org_ids(request.user):
            raise PermissionDenied("Tidak berwenang mengunggah lampiran pada surat ini.")
        if letter.status not in (Letter.STATUS_DRAFT, Letter.STATUS_REVISI):
            return Response({"detail": "Lampiran hanya dapat diubah saat Draft atau Revisi."}, status=status.HTTP_400_BAD_REQUEST)

        title = (request.data.get("title") or "Lampiran").strip()[:180]
        kind = request.data.get("kind") or LetterAttachment.KIND_FILE
        upload = request.FILES.get("file")

        if kind == LetterAttachment.KIND_FILE:
            if not upload:
                return Response({"detail": "File lampiran wajib disertakan."}, status=status.HTTP_400_BAD_REQUEST)
            ext = (upload.name.rsplit(".", 1)[-1] if "." in upload.name else "").lower()
            if ext not in settings.KOMETA_ALLOWED_EXTS:
                return Response(
                    {"detail": f"Ekstensi .{ext} tidak diizinkan. Format valid: PDF, DOC/X, XLS/X, PPT/X, JPG, PNG."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if upload.size > settings.KOMETA_MAX_UPLOAD_BYTES:
                return Response({"detail": "Ukuran file maksimal 10 MB."}, status=status.HTTP_400_BAD_REQUEST)
            att = LetterAttachment.objects.create(
                letter=letter,
                title=title,
                kind=kind,
                file=upload,
                file_name=upload.name[:255],
                mime_type=(upload.content_type or "application/octet-stream")[:120],
                file_size=upload.size,
            )
        else:
            att = LetterAttachment.objects.create(
                letter=letter,
                title=title,
                kind=kind,
                text_content=request.data.get("text_content") or "",
                table_data=request.data.get("table_data") or {},
            )

        record_audit(request.user, letter, "ADD_ATTACHMENT", "LetterAttachment", str(att.id), {"title": att.title}, request)
        return Response(LetterAttachmentSerializer(att).data, status=status.HTTP_201_CREATED)


class LetterAttachmentDownloadView(APIView):
    def get(self, request, slug, att_id):
        letter = get_object_or_404(Letter, slug=slug)
        if not can_view_letter(request.user, letter):
            raise PermissionDenied("Anda tidak berwenang mengunduh lampiran ini.")
        att = get_object_or_404(LetterAttachment, id=att_id, letter=letter)
        if not att.file:
            return Response({"detail": "Lampiran bertipe teks/tabel tidak memiliki berkas biner."}, status=status.HTTP_404_NOT_FOUND)
        return FileResponse(att.file.open("rb"), as_attachment=True, filename=att.file_name or f"lampiran-{att.id}")


class LetterPDFDownloadView(APIView):
    def get(self, request, slug):
        letter = get_object_or_404(
            Letter.objects.select_related("org__category", "template", "target_official", "content", "final_verification")
            .prefetch_related(
                "attachments",
                "approval_instance__steps__decisions__official",
                "approval_instance__steps__decisions__kbom_user",
                "approval_instance__steps__decisions__qr_code",
            ),
            slug=slug,
        )
        if not can_view_letter(request.user, letter):
            raise PermissionDenied("Anda tidak berwenang mengunduh PDF surat ini.")
        pdf_bytes = build_letter_pdf_bytes(letter)
        resp = HttpResponse(pdf_bytes, content_type="application/pdf")
        safe_name = (letter.nomor or letter.slug).replace("/", "_")
        resp["Content-Disposition"] = f'attachment; filename="KOMETA-{safe_name}.pdf"'
        return resp
