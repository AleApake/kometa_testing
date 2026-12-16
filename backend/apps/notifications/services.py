from django.conf import settings
from django.db import transaction
from django.db.models import Q

from apps.accounts.models import Role, User
from apps.notifications.models import AuditLog, EmailLog, Notification
from apps.notifications.tasks import send_email_log_task


def record_audit(
    actor,
    letter,
    action: str,
    entity_type: str,
    entity_id: str,
    metadata=None,
    request=None,
    status: str = "SUCCESS",
):
    ip = ""
    if request:
        xff = request.META.get("HTTP_X_FORWARDED_FOR", "")
        ip = xff.split(",")[0].strip() if xff else request.META.get("REMOTE_ADDR", "")
    return AuditLog.objects.create(
        actor=actor if (actor and getattr(actor, "is_authenticated", False)) else None,
        letter=letter,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id),
        metadata=metadata or {},
        ip_address=ip[:64],
        status=(status or "SUCCESS")[:16],
    )


def enqueue_email_outbox(
    *,
    letter,
    recipient_email: str,
    event_type: str,
    subject: str,
    body_preview: str,
    idempotency_key: str,
):
    if not recipient_email:
        return None
    log, created = EmailLog.objects.get_or_create(
        idempotency_key=idempotency_key,
        defaults={
            "letter": letter,
            "recipient_email": recipient_email,
            "event_type": event_type,
            "subject": subject[:255],
            "body_preview": body_preview,
            "status": EmailLog.STATUS_PENDING,
        },
    )
    if created:
        def _dispatch(log_id=log.id):
            if getattr(settings, "CELERY_TASK_ALWAYS_EAGER", False):
                send_email_log_task(log_id)
            else:
                try:
                    send_email_log_task.delay(log_id)
                except Exception as exc:
                    EmailLog.objects.filter(id=log_id).update(
                        status=EmailLog.STATUS_FAILED,
                        error_message=f"Queue dispatch error: {exc}"[:1000],
                    )

        transaction.on_commit(_dispatch)
    return log


def letter_review_url(letter_slug: str) -> str:
    return f"{settings.FRONTEND_URL}/surat/detail.html?id={letter_slug}"


def notify_active_stage_approvers(letter, step, event_tag: str = "TURN_ACTIVE"):
    """
    Strictly notifies ONLY the approvers in the currently active step (sequential or parallel).
    Never emails future steps prior to activation.
    """
    pending_decisions = step.decisions.filter(decision__isnull=True).select_related("official", "kbom_user")
    submitted_date = (letter.submitted_at or letter.created_at).strftime("%Y-%m-%d %H:%M")
    review_link = letter_review_url(letter.slug)

    for dec in pending_decisions:
        recipient_user = None
        recipient_official = dec.official
        if dec.kbom_user_id:
            recipient_user = dec.kbom_user
        elif dec.official_id:
            recipient_user = User.objects.filter(
                official_id=dec.official_id, is_active=True
            ).first()

        recipient_email = recipient_user.email if recipient_user else ""
        signer_label = dec.official.name if dec.official else (recipient_user.full_name if recipient_user else "Penanda Tangan")

        Notification.objects.create(
            recipient_user=recipient_user,
            recipient_official=recipient_official,
            letter=letter,
            title="Perlu persetujuan surat",
            message=f"{letter.subject} ({letter.nomor or letter.slug}) dari {letter.org.name} menunggu keputusan Anda.",
            channels=["app", "email"],
            route_target="antrian",
        )

        if recipient_email:
            subject = f"[KOMETA] Menunggu Persetujuan: {letter.subject} ({letter.nomor or letter.slug})"
            body = (
                f"Yth. {signer_label},\n\n"
                f"Terdapat surat yang menunggu persetujuan Anda pada sistem KOMETA:\n"
                f"- Organisasi Pengaju : {letter.org.name}\n"
                f"- Nomor Surat        : {letter.nomor or '-'}\n"
                f"- Jenis Surat        : {letter.template.name}\n"
                f"- Perihal            : {letter.subject}\n"
                f"- Pengaju            : {letter.created_by.full_name}\n"
                f"- Tanggal Pengajuan  : {submitted_date}\n"
                f"- Status             : Menunggu Persetujuan (Tahap {step.step_order})\n\n"
                f"Tautan Review Aman (memerlukan login):\n{review_link}\n"
            )
            idem = f"{event_tag}:letter:{letter.id}:step:{step.id}:dec:{dec.id}:{recipient_email}"
            enqueue_email_outbox(
                letter=letter,
                recipient_email=recipient_email,
                event_type=event_tag,
                subject=subject,
                body_preview=body,
                idempotency_key=idem,
            )


def notify_secretary_outcome(letter, event_type: str, actor_name: str = "", actor_title: str = "", note: str = ""):
    sec_q = Q(
        org_id=letter.org_id,
        role__code=Role.KBOM,
        kbom_role=User.KBOM_SEKRETARIS,
        is_active=True,
    ) | Q(
        org_memberships__org_id=letter.org_id,
        org_memberships__kbom_role=User.KBOM_SEKRETARIS,
        is_active=True,
    )
    if letter.org.secretary_user_id:
        sec_q = sec_q | Q(id=letter.org.secretary_user_id, is_active=True)
    secretaries = list(User.objects.filter(sec_q).distinct())
    review_link = letter_review_url(letter.slug)
    pdf_link = f"{settings.FRONTEND_URL}/surat/detail.html?id={letter.slug}&download=pdf"

    if event_type == "FINAL_APPROVED":
        title = "Surat disetujui seluruh pejabat"
        msg = f"{letter.subject} ({letter.nomor}) selesai disetujui. QR Verifikasi Final diterbitkan."
        subject = f"[KOMETA] Surat Disetujui: {letter.subject} ({letter.nomor})"
        completed_str = (letter.completed_at or letter.updated_at).strftime("%Y-%m-%d %H:%M")
        body = (
            f"Yth. Sekretaris {letter.org.name},\n\n"
            f"Surat Anda telah disetujui seluruh pejabat berwenang:\n"
            f"- Nomor Surat        : {letter.nomor}\n"
            f"- Perihal            : {letter.subject}\n"
            f"- Organisasi         : {letter.org.name}\n"
            f"- Status             : Disetujui seluruh pejabat kampus\n"
            f"- Waktu Penyelesaian : {completed_str}\n\n"
            f"Detail Surat  : {review_link}\n"
            f"Unduh Dokumen : {pdf_link}\n"
        )
    elif event_type == "REVISION_REQUESTED":
        title = "Revisi surat diminta"
        msg = f"{letter.subject} ({letter.nomor}) dikembalikan oleh {actor_name} untuk revisi."
        subject = f"[KOMETA] Perlu Revisi: {letter.subject} ({letter.nomor})"
        body = (
            f"Yth. Sekretaris {letter.org.name},\n\n"
            f"Surat Anda memerlukan revisi:\n"
            f"- Nomor Surat       : {letter.nomor}\n"
            f"- Perihal           : {letter.subject}\n"
            f"- Pejabat Pemeriksa : {actor_name} ({actor_title})\n"
            f"- Catatan Revisi    : {note}\n\n"
            f"Silakan perbaiki dan ajukan ulang melalui tautan berikut:\n{review_link}\n"
        )
    else:  # REJECTED
        title = "Surat ditolak"
        msg = f"{letter.subject} ({letter.nomor}) ditolak oleh {actor_name}: {note}"
        subject = f"[KOMETA] Surat Ditolak: {letter.subject} ({letter.nomor})"
        body = (
            f"Yth. Sekretaris {letter.org.name},\n\n"
            f"Surat Anda dinyatakan DITOLAK:\n"
            f"- Nomor Surat       : {letter.nomor}\n"
            f"- Perihal           : {letter.subject}\n"
            f"- Pejabat Penolak   : {actor_name} ({actor_title})\n"
            f"- Alasan Penolakan  : {note}\n\n"
            f"Catatan: Surat yang ditolak tidak dapat dilanjutkan atau direvisi di pengajuan ini. "
            f"Silakan buat pengajuan surat baru jika diperlukan.\n"
            f"Detail Surat: {review_link}\n"
        )

    for sec in secretaries:
        Notification.objects.create(
            recipient_user=sec,
            recipient_org=letter.org,
            letter=letter,
            title=title,
            message=msg,
            channels=["app", "email"],
            route_target="draft" if event_type == "REVISION_REQUESTED" else "antrian",
        )
        enqueue_email_outbox(
            letter=letter,
            recipient_email=sec.email,
            event_type=event_type,
            subject=subject,
            body_preview=body,
            idempotency_key=f"{event_type}:letter:{letter.id}:sec:{sec.id}:{letter.updated_at.timestamp():.0f}",
        )

    if not secretaries and letter.org.email:
        enqueue_email_outbox(
            letter=letter,
            recipient_email=letter.org.email,
            event_type=event_type,
            subject=subject,
            body_preview=body,
            idempotency_key=f"{event_type}:letter:{letter.id}:org:{letter.org.email}:{letter.updated_at.timestamp():.0f}",
        )
