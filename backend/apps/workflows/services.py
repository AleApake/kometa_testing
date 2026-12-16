import uuid
from datetime import datetime
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.accounts.models import Role, User
from apps.approvals.models import ApprovalDecision, ApprovalInstance, ApprovalStep
from apps.calendar.models import Facility, FacilityBooking
from apps.calendar.views import find_facility_conflicts
from apps.letters.models import Letter, LetterNumberSequence
from apps.notifications.services import notify_active_stage_approvers, record_audit
from apps.officials.models import CampusOfficial
from apps.workflows.models import ApprovalWorkflow


def _upsert_pending_facility_booking(locked_letter: Letter):
    data = getattr(locked_letter, "content", None).form_data if hasattr(locked_letter, "content") else {}
    place = (data.get("Tempat / Fasilitas") or data.get("Tempat") or "").strip()
    if not place or place == "__other":
        return
    start_raw = (data.get("Tanggal mulai") or data.get("Tanggal") or "").strip()
    if not start_raw:
        return
    end_raw = (data.get("Tanggal selesai") or start_raw).strip()
    try:
        start_d = datetime.strptime(start_raw[:10], "%Y-%m-%d").date()
        end_d = datetime.strptime(end_raw[:10], "%Y-%m-%d").date()
    except ValueError:
        return
    st = (data.get("Waktu mulai") or "08.00").strip()[:16]
    en = (data.get("Waktu selesai") or "17.00").strip()[:16]

    conflicts = find_facility_conflicts(place, start_d, end_d, st, en, exclude_letter_id=locked_letter.id)
    if conflicts:
        c = conflicts[0]
        raise ValidationError(
            {
                "detail": f"Jadwal fasilitas {c.facility.name} bentrok dengan surat \"{c.letter.subject}\" ({c.start_date} {c.start_time}–{c.end_time})."
            }
        )
    fac = Facility.objects.filter(name__iexact=place).first()
    if fac:
        FacilityBooking.objects.update_or_create(
            letter=locked_letter,
            defaults={
                "facility": fac,
                "org": locked_letter.org,
                "start_date": start_d,
                "end_date": end_d,
                "start_time": st,
                "end_time": en,
                "status": "PENDING",
            },
        )


def resolve_effective_workflow(org, template):
    wf = (
        ApprovalWorkflow.objects.filter(org=org, template=template, is_active=True)
        .prefetch_related("stages__approvers__official")
        .first()
    )
    if wf and wf.stages.exists():
        return wf

    base_wf = (
        ApprovalWorkflow.objects.filter(org=org, template__isnull=True, is_active=True)
        .prefetch_related("stages__approvers__official")
        .first()
    )
    if base_wf and base_wf.stages.exists():
        return base_wf

    cat_wf = (
        ApprovalWorkflow.objects.filter(category=org.category, org__isnull=True, is_active=True)
        .prefetch_related("stages__approvers__official")
        .first()
    )
    if cat_wf and cat_wf.stages.exists():
        return cat_wf
    return wf or base_wf or cat_wf


def allocate_letter_number(org, template) -> str:
    now = timezone.localtime()
    org_scope = org.org_scope or ("UKM" if org.category.code == "UKM" else "ORM")
    with transaction.atomic():
        seq_obj, _ = LetterNumberSequence.objects.select_for_update().get_or_create(
            org=org, year=now.year, defaults={"last_seq": 0}
        )
        seq_obj.last_seq += 1
        seq_obj.save(update_fields=["last_seq"])
        seq_str = f"{seq_obj.last_seq:03d}"
    return f"{template.code}/UBL/{org_scope}/{org.code}/{seq_str}/{now.month:02d}/{now.year}"


def submit_letter_with_snapshot(letter: Letter, actor: User, request=None) -> Letter:
    now = timezone.now()
    is_resubmit = letter.status == Letter.STATUS_REVISI

    with transaction.atomic():
        locked_letter = Letter.objects.select_for_update().select_related(
            "org__category", "template", "target_official", "ketupel_user"
        ).get(id=letter.id)

        allowed_cats = locked_letter.template.allowed_categories or []
        if allowed_cats and locked_letter.org.category.code not in allowed_cats:
            raise ValidationError(
                {
                    "detail": f"Template '{locked_letter.template.name}' tidak diizinkan untuk kategori {locked_letter.org.category.code}."
                }
            )

        _upsert_pending_facility_booking(locked_letter)

        if is_resubmit and hasattr(locked_letter, "approval_instance"):
            if not locked_letter.nomor:
                locked_letter.nomor = allocate_letter_number(locked_letter.org, locked_letter.template)
            if not locked_letter.sekretaris_sig_code:
                locked_letter.sekretaris_sig_code = f"SG-{uuid.uuid4().hex[:6].upper()}"
                locked_letter.sekretaris_signed_at = now
            if not locked_letter.submitted_at:
                locked_letter.submitted_at = now

            inst = locked_letter.approval_instance
            revised_step = inst.steps.filter(status=ApprovalStep.STATUS_REVISED).order_by("step_order").first()
            if revised_step:
                revised_step.status = ApprovalStep.STATUS_ACTIVE
                revised_step.activated_at = now
                revised_step.save(update_fields=["status", "activated_at"])
                revised_step.decisions.filter(decision=ApprovalDecision.DECISION_REVISI).update(
                    decision=None, note="", reject_category="", decided_at=None
                )
                active_step = revised_step
            else:
                active_step = inst.steps.filter(status=ApprovalStep.STATUS_WAITING).order_by("step_order").first()
                if active_step:
                    active_step.status = ApprovalStep.STATUS_ACTIVE
                    active_step.activated_at = now
                    active_step.save(update_fields=["status", "activated_at"])

            locked_letter.status = Letter.STATUS_MENUNGGU
            locked_letter.reject_category = ""
            locked_letter.save(update_fields=["status", "reject_category", "updated_at"])
            record_audit(
                actor,
                locked_letter,
                "RESUBMIT_LETTER",
                "Letter",
                locked_letter.slug,
                {"nomor": locked_letter.nomor},
                request,
            )
            if active_step:
                notify_active_stage_approvers(locked_letter, active_step, event_tag="RESUBMIT_TURN")
            return locked_letter

        # Fresh submission: require active configured workflow from DB (no hardcoded defaults!)
        wf = resolve_effective_workflow(locked_letter.org, locked_letter.template)
        if not wf or not wf.stages.exists():
            raise ValidationError(
                {
                    "detail": f"Alur persetujuan aktif untuk {locked_letter.org.short} belum dikonfigurasi oleh Administrator."
                }
            )

        if not locked_letter.nomor:
            locked_letter.nomor = allocate_letter_number(locked_letter.org, locked_letter.template)
        if not locked_letter.sekretaris_sig_code:
            locked_letter.sekretaris_sig_code = f"SG-{uuid.uuid4().hex[:6].upper()}"
            locked_letter.sekretaris_signed_at = now
        if not locked_letter.submitted_at:
            locked_letter.submitted_at = now

        snapshot_meta = {
            "workflow_id": wf.id,
            "workflow_name": wf.name,
            "org_category": locked_letter.org.category.code,
            "org_scope": locked_letter.org.org_scope,
            "template_slug": locked_letter.template.slug,
            "snapshot_at": now.isoformat(),
        }
        inst = ApprovalInstance.objects.create(
            letter=locked_letter,
            source_workflow=wf,
            snapshot_meta=snapshot_meta,
        )

        step_order = 1
        cat_code = locked_letter.org.category.code

        # HIMA & BEM: Ketua Pelaksana (when selected) -> Ketua Umum
        if cat_code in ("HIMA", "BEM") and locked_letter.ketupel_user_id:
            st = ApprovalStep.objects.create(
                instance=inst,
                step_order=step_order,
                phase="internal",
                mode="sequential",
                status=ApprovalStep.STATUS_WAITING,
            )
            ApprovalDecision.objects.create(
                step=st,
                kbom_user=locked_letter.ketupel_user,
                kbom_role=User.KBOM_KETUPEL,
            )
            step_order += 1

        ketua_user = (
            User.objects.filter(is_active=True, role__code=Role.KBOM)
            .filter(
                Q(org_id=locked_letter.org_id, kbom_role=User.KBOM_KETUA)
                | Q(org_memberships__org_id=locked_letter.org_id, org_memberships__kbom_role=User.KBOM_KETUA)
            )
            .distinct()
            .first()
        )
        if ketua_user:
            st = ApprovalStep.objects.create(
                instance=inst,
                step_order=step_order,
                phase="internal",
                mode="sequential",
                status=ApprovalStep.STATUS_WAITING,
            )
            ApprovalDecision.objects.create(
                step=st,
                kbom_user=ketua_user,
                kbom_role=User.KBOM_KETUA,
            )
            step_order += 1

        # Optional per-type BEM Universitas override configured by Admin
        ov_wf = ApprovalWorkflow.objects.filter(
            org=locked_letter.org, template=locked_letter.template, is_active=True
        ).first()
        bemu_sub = ov_wf.bemu_override if (ov_wf and ov_wf.bemu_override) else wf.bemu_override

        for stage in wf.stages.all().order_by("stage_order", "id"):
            st = ApprovalStep.objects.create(
                instance=inst,
                step_order=step_order,
                phase=stage.phase,
                mode=stage.mode,
                status=ApprovalStep.STATUS_WAITING,
            )
            for app in stage.approvers.all().order_by("sort_order", "id"):
                official = app.official
                if bemu_sub and ("presma" in official.slug.lower() or "presiden mahasiswa" in official.title.lower()):
                    sub_off = CampusOfficial.objects.filter(slug=bemu_sub, is_active=True).first()
                    if sub_off:
                        official = sub_off
                ApprovalDecision.objects.create(step=st, official=official)
            step_order += 1

        first_step = inst.steps.order_by("step_order").first()
        first_step.status = ApprovalStep.STATUS_ACTIVE
        first_step.activated_at = now
        first_step.save(update_fields=["status", "activated_at"])
        locked_letter.status = Letter.STATUS_MENUNGGU

        locked_letter.save(
            update_fields=[
                "nomor",
                "sekretaris_sig_code",
                "sekretaris_signed_at",
                "submitted_at",
                "status",
                "completed_at",
                "updated_at",
            ]
        )
        record_audit(
            actor,
            locked_letter,
            "SUBMIT_LETTER",
            "Letter",
            locked_letter.slug,
            {"nomor": locked_letter.nomor, "steps": step_order - 1},
            request,
        )
        notify_active_stage_approvers(locked_letter, first_step, event_tag="SUBMIT_TURN_1")
        return locked_letter
