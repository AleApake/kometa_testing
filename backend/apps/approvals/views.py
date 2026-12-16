import hmac
from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.approvals.models import ApprovalDecision, ApprovalQRCode, FinalVerification
from apps.approvals.services import compute_qr_hmac
from apps.letters.models import Letter


class PublicQRVerifyView(APIView):
    permission_classes = [permissions.AllowAny]

    def get(self, request, token):
        clean_token = (token or "").strip()
        if not clean_token:
            return Response({"valid": False, "detail": "Token verifikasi kosong."}, status=status.HTTP_400_BAD_REQUEST)

        # 1. Check FinalVerification token first
        fv = (
            FinalVerification.objects.select_related("letter__org__category", "letter__template")
            .prefetch_related(
                "letter__approval_instance__steps__decisions__official",
                "letter__approval_instance__steps__decisions__kbom_user",
                "letter__approval_instance__steps__decisions__qr_code",
            )
            .filter(token=clean_token)
            .first()
        )
        if fv:
            letter = fv.letter
            if letter.status != Letter.STATUS_SELESAI or not fv.is_valid:
                return Response(
                    {
                        "valid": False,
                        "kind": "final",
                        "token": clean_token,
                        "status": letter.status,
                        "detail": "Dokumen tidak sah / dibatalkan / ditolak.",
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
            approvers = []
            if hasattr(letter, "approval_instance"):
                for st in letter.approval_instance.steps.all().order_by("step_order"):
                    for d in st.decisions.filter(decision=ApprovalDecision.DECISION_SETUJU).order_by("id"):
                        qr = getattr(d, "qr_code", None)
                        approvers.append(
                            {
                                "name": qr.signer_name if qr else (d.official.name if d.official_id else d.kbom_user.full_name),
                                "title": qr.signer_title if qr else (d.official.title if d.official_id else d.kbom_role),
                                "approvedAt": d.decided_at.isoformat() if d.decided_at else None,
                                "order": qr.approval_order if qr else st.step_order,
                                "approvedAfter": qr.approved_after_text if qr else "",
                                "sigCode": qr.sig_code if qr else None,
                            }
                        )
            return Response(
                {
                    "valid": True,
                    "kind": "final",
                    "token": fv.token,
                    "nomor": letter.nomor,
                    "subject": letter.subject,
                    "templateName": letter.template.name,
                    "orgName": letter.org.name,
                    "orgCategory": letter.org.category.code,
                    "letterDate": (letter.submitted_at or letter.created_at).isoformat(),
                    "completedAt": letter.completed_at.isoformat() if letter.completed_at else None,
                    "status": letter.status,
                    "approvers": approvers,
                }
            )

        # 2. Check per-approver ApprovalQRCode sig_code
        qr = (
            ApprovalQRCode.objects.select_related("decision__step__instance__letter__org__category")
            .filter(sig_code=clean_token)
            .first()
        )
        if qr:
            letter = qr.decision.step.instance.letter
            if qr.is_revoked or letter.status == Letter.STATUS_DITOLAK:
                return Response(
                    {
                        "valid": False,
                        "kind": "signer",
                        "token": clean_token,
                        "status": letter.status,
                        "detail": "Tanda tangan QR ini dicabut atau surat berstatus Ditolak.",
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
            return Response(
                {
                    "valid": True,
                    "kind": "signer",
                    "token": qr.sig_code,
                    "nomor": letter.nomor,
                    "subject": letter.subject,
                    "orgName": letter.org.name,
                    "orgCategory": letter.org.category.code,
                    "letterDate": (letter.submitted_at or letter.created_at).isoformat(),
                    "status": letter.status,
                    "signer": {
                        "name": qr.signer_name,
                        "title": qr.signer_title,
                        "nip": qr.signer_nip,
                        "approvedAt": qr.issued_at.isoformat(),
                        "order": qr.approval_order,
                        "approvedAfter": qr.approved_after_text,
                        "sigCode": qr.sig_code,
                    },
                }
            )

        return Response(
            {"valid": False, "token": clean_token, "detail": "Kode verifikasi tidak ditemukan dalam database KOMETA."},
            status=status.HTTP_404_NOT_FOUND,
        )
