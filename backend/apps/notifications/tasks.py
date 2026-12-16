from celery import shared_task
from django.conf import settings
from django.core.mail import EmailMessage
from django.utils import timezone


@shared_task(bind=True, max_retries=3)
def send_email_log_task(self, email_log_id: int):
    from apps.notifications.models import EmailLog

    log = EmailLog.objects.filter(id=email_log_id).first()
    if not log or log.status == EmailLog.STATUS_SENT:
        return "skipped"

    try:
        msg = EmailMessage(
            subject=log.subject,
            body=log.body_preview,
            from_email=settings.DEFAULT_FROM_EMAIL,
            to=[log.recipient_email],
        )
        msg.send(fail_silently=False)
        log.status = EmailLog.STATUS_SENT
        log.sent_at = timezone.now()
        log.error_message = ""
        log.save(update_fields=["status", "sent_at", "error_message"])
        return "sent"
    except Exception as exc:
        log.status = EmailLog.STATUS_FAILED
        log.retry_count += 1
        log.error_message = str(exc)[:1000]
        log.save(update_fields=["status", "retry_count", "error_message"])
        return f"failed:{exc}"
