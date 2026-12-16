import hashlib
import hmac
import io
import uuid
from datetime import datetime

import qrcode
from django.conf import settings
from django.core.exceptions import PermissionDenied
from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.approvals.models import (
    ApprovalDecision,
    ApprovalQRCode,
    ApprovalStep,
    FinalVerification,
)
from apps.calendar.models import CalendarEvent, Facility, FacilityBooking
from apps.calendar.views import find_facility_conflicts
from apps.letters.models import Letter
from apps.notifications.models import Notification
from apps.notifications.services import (
    notify_active_stage_approvers,
    notify_secretary_outcome,
    record_audit,
)

REJECT_CATEGORIES = {
    "jadwal_bentrok",
    "fasilitas_penuh",
    "dokumen_kurang",
    "format_surat",
    "alur_pejabat",
    "substansi_kegiatan",
    "lainnya",
}


def compute_qr_hmac(payload: str) -> str:
    secret = settings.QR_HMAC_SECRET.encode("utf-8")
    return hmac.new(secret, payload.encode("utf-8"), hashlib.sha256).hexdigest()


def generate_qr_png_bytes(data: str) -> bytes:
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=8,
        border=2,
    )
    qr.add_data(data)
    qr.make(fit=True)
    img = qr.make_image(fill_color="black", back_color="white")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _parse_date_or_none(val: str):
    if not val:
        return None
    try:
        return datetime.strptime(str(val)[:10], "%Y-%m-%d").date()
    except ValueError:
        return None


def _sync_calendar_on_completion(letter: Letter):
    data = getattr(letter, "content", None).form_data if hasattr(letter, "content") else {}
    start_d = _parse_date_or_none(data.get("Tanggal mulai") or data.get("Tanggal"))
    end_d = _parse_date_or_none(data.get("Tanggal selesai")) or start_d
    if not start_d:
        return
    place = data.get("Tempat / Fasilitas") or data.get("Tempat") or ""
    if place == "__other":
        place = data.get("Tempat (Luar Kampus)") or "Luar Kampus"
    title = data.get("Nama acara") or letter.subject
    st = data.get("Waktu mulai") or "08.00"
    en = data.get("Waktu selesai") or "17.00"

    CalendarEvent.objects.update_or_create(
        letter=letter,
        defaults={
            "org": letter.org,
            "title": title[:255],
            "start_date": start_d,
            "end_date": end_d,
            "start_time": st[:16],
            "end_time": en[:16],
            "place": place[:180],
            "event_type": "b",
            "approved": True,
        },
    )
    if place:
        fac = Facility.objects.filter(name__iexact=place).first()
        if fac:
            conflicts = find_facility_conflicts(place, start_d, end_d, st, en, exclude_letter_id=letter.id)
            if conflicts:
                c = conflicts[0]
                raise ValidationError(
                    {
                        "detail": f"Tidak dapat menyetujui final: jadwal fasilitas {c.facility.name} bentrok dengan surat \"{c.letter.subject}\"."
                    }
                )
            FacilityBooking.objects.update_or_create(
                letter=letter,
                defaults={
                    "facility": fac,
                    "org": letter.org,
                    "start_date": start_d,
                    "end_date": end_d,
                    "start_time": st[:16],
                    "end_time": en[:16],
                    "status": "APPROVED",
                },
            )


def _signer_identity(dec: ApprovalDecision, actor):
    if dec.official_id:
        return (
            dec.official.name,
            dec.official.title,
            dec.official.nip or "",
        )
    if dec.kbom_user_id:
        role_map = {"ketupel": "Ketua Pelaksana", "ketua": "Ketua Umum", "sekretaris": "Sekretaris Umum"}
        return (
            dec.kbom_user.full_name,
            f"{role_map.get(dec.kbom_role, 'Pengurus')} {dec.step.instance.letter.org.short}",
            "",
        )
    return (actor.full_name, "Pejabat Penyetuju", "")


def decide_letter(
    *,
    letter_id: int,
    actor,
    decision_choice: str,
    note: str = "",
    reject_category: str = "",
    request=None,
):
    if decision_choice not in (
        ApprovalDecision.DECISION_SETUJU,
        ApprovalDecision.DECISION_REVISI,
        ApprovalDecision.DECISION_TOLAK,
    ):
        raise ValidationError({"decision": "Keputusan harus berupa 'setuju', 'revisi', atau 'tolak'."})

    clean_note = (note or "").strip()
    clean_cat = (reject_category or "").strip()

    if decision_choice in (ApprovalDecision.DECISION_REVISI, ApprovalDecision.DECISION_TOLAK):
        if not clean_note:
            raise ValidationError({"note": "Catatan/alasan wajib diisi saat meminta revisi atau menolak surat."})
        if clean_cat and clean_cat not in REJECT_CATEGORIES:
            raise ValidationError({"reject_category": "Kategori alasan penolakan/revisi tidak valid."})
        if not clean_cat:
            clean_cat = "lainnya"

    now = timezone.now()

    with transaction.atomic():
        locked_letter = (
            Letter.objects.select_for_update()
            .select_related("org", "template", "created_by", "target_official")
            .get(id=letter_id)
        )

        if locked_letter.status in (Letter.STATUS_DITOLAK, Letter.STATUS_SELESAI, Letter.STATUS_DRAFT, Letter.STATUS_REVISI):
            raise ValidationError(
                {"detail": f"Surat berstatus {locked_letter.status} tidak dapat diputuskan lagi."}
            )

        if not hasattr(locked_letter, "approval_instance"):
            raise ValidationError({"detail": "Surat belum memiliki snapshot alur persetujuan."})

        inst = locked_letter.approval_instance
        active_step = (
            ApprovalStep.objects.select_for_update()
            .filter(instance=inst, status=ApprovalStep.STATUS_ACTIVE)
            .order_by("step_order")
            .first()
        )
        if not active_step:
            raise ValidationError({"detail": "Tidak ada tahapan persetujuan yang sedang aktif."})

        # Match actor strictly against decisions inside the active step
        step_decisions = list(
            ApprovalDecision.objects.select_for_update()
            .filter(step=active_step)
            .select_related("official", "kbom_user")
            .order_by("id")
        )

        my_slot = None
        already_decided_slot = None
        for d in step_decisions:
            is_owner = (d.kbom_user_id and d.kbom_user_id == actor.id) or (
                actor.role_code == "pejabat" and actor.official_id and d.official_id == actor.official_id
            )
            if is_owner:
                if d.decision is None:
                    my_slot = d
                    break
                else:
                    already_decided_slot = d

        if already_decided_slot and not my_slot:
            raise ValidationError({"detail": "Anda sudah memberikan keputusan pada tahap ini (double decision dicegah)."})

        if not my_slot:
            raise PermissionDenied("Anda tidak berwenang atau belum mendapat giliran untuk memutuskan surat ini.")

        signer_name, signer_title, signer_nip = _signer_identity(my_slot, actor)

        my_slot.decision = decision_choice
        my_slot.note = clean_note
        my_slot.reject_category = clean_cat if decision_choice != ApprovalDecision.DECISION_SETUJU else ""
        my_slot.decided_at = now
        my_slot.save(update_fields=["decision", "note", "reject_category", "decided_at"])

        if decision_choice == ApprovalDecision.DECISION_SETUJU:
            prior_approved = list(
                ApprovalDecision.objects.filter(
                    step__instance=inst,
                    decision=ApprovalDecision.DECISION_SETUJU,
                )
                .exclude(id=my_slot.id)
                .select_related("official", "kbom_user", "step")
                .order_by("step__step_order", "decided_at", "id")
            )
            order_num = len(prior_approved) + 1
            if not prior_approved:
                after_text = "Tahap pertama (tidak ada pejabat pendahulu)"
            else:
                prev = prior_approved[-1]
                prev_name, prev_title, _ = _signer_identity(prev, actor)
                after_text = f"Disetujui setelah {prev_name} ({prev_title})"

            sig_code = f"SG-{uuid.uuid4().hex[:8].upper()}"
            sig_payload = f"{sig_code}|{locked_letter.nomor}|{signer_name}|{order_num}|{now.isoformat()}"
            ApprovalQRCode.objects.create(
                decision=my_slot,
                sig_code=sig_code,
                signer_name=signer_name,
                signer_title=signer_title,
                signer_nip=signer_nip,
                approved_after_text=after_text[:255],
                approval_order=order_num,
                hmac_signature=compute_qr_hmac(sig_payload),
                issued_at=now,
            )

            # Check if any pending slots remain in the current step (supports parallel stage)
            pending_in_step = ApprovalDecision.objects.filter(step=active_step, decision__isnull=True).exists()
            if not pending_in_step:
                active_step.status = ApprovalStep.STATUS_APPROVED
                active_step.completed_at = now
                active_step.save(update_fields=["status", "completed_at"])

                next_step = (
                    ApprovalStep.objects.select_for_update()
                    .filter(instance=inst, status=ApprovalStep.STATUS_WAITING, step_order__gt=active_step.step_order)
                    .order_by("step_order")
                    .first()
                )
                if next_step:
                    next_step.status = ApprovalStep.STATUS_ACTIVE
                    next_step.activated_at = now
                    next_step.save(update_fields=["status", "activated_at"])
                    locked_letter.status = Letter.STATUS_ON_PROGRESS
                    locked_letter.save(update_fields=["status", "updated_at"])
                    notify_active_stage_approvers(locked_letter, next_step, event_tag="TURN_ADVANCED")
                else:
                    # All workflow steps approved -> SELESAI + FinalVerification QR
                    locked_letter.status = Letter.STATUS_SELESAI
                    locked_letter.completed_at = now
                    locked_letter.save(update_fields=["status", "completed_at", "updated_at"])

                    token = f"KM-{now.year}-{uuid.uuid4().hex[:12].upper()}"
                    fv_payload = f"{token}|{locked_letter.nomor}|{locked_letter.org_id}|{now.isoformat()}"
                    FinalVerification.objects.create(
                        letter=locked_letter,
                        token=token,
                        hmac_signature=compute_qr_hmac(fv_payload),
                        issued_at=now,
                        is_valid=True,
                    )
                    _sync_calendar_on_completion(locked_letter)

                    # Read-only forwarding notification to non-signing Tertuju official
                    if locked_letter.target_official_id:
                        Notification.objects.create(
                            recipient_official=locked_letter.target_official,
                            letter=locked_letter,
                            title="Surat masuk (Disetujui final)",
                            message=f"{locked_letter.subject} ({locked_letter.nomor}) dari {locked_letter.org.name} telah disetujui dan diteruskan kepada Anda.",
                            channels=["app"],
                            route_target="arsip",
                        )

                    notify_secretary_outcome(
                        locked_letter,
                        "FINAL_APPROVED",
                        actor_name=signer_name,
                        actor_title=signer_title,
                        note=clean_note,
                    )

        elif decision_choice == ApprovalDecision.DECISION_REVISI:
            active_step.status = ApprovalStep.STATUS_REVISED
            active_step.save(update_fields=["status"])
            locked_letter.status = Letter.STATUS_REVISI
            locked_letter.reject_category = clean_cat
            locked_letter.save(update_fields=["status", "reject_category", "updated_at"])
            notify_secretary_outcome(
                locked_letter,
                "REVISION_REQUESTED",
                actor_name=signer_name,
                actor_title=signer_title,
                note=clean_note,
            )

        else:  # TOLAK (terminal)
            active_step.status = ApprovalStep.STATUS_REJECTED
            active_step.completed_at = now
            active_step.save(update_fields=["status", "completed_at"])
            locked_letter.status = Letter.STATUS_DITOLAK
            locked_letter.reject_category = clean_cat
            locked_letter.completed_at = now
            locked_letter.save(update_fields=["status", "reject_category", "completed_at", "updated_at"])
            FacilityBooking.objects.filter(letter=locked_letter).update(status="REJECTED")
            notify_secretary_outcome(
                locked_letter,
                "REJECTED",
                actor_name=signer_name,
                actor_title=signer_title,
                note=clean_note,
            )

        record_audit(
            actor,
            locked_letter,
            f"DECIDE_{decision_choice.upper()}",
            "ApprovalDecision",
            str(my_slot.id),
            {"note": clean_note, "reject_category": clean_cat, "step_order": active_step.step_order},
            request,
        )
        return locked_letter
