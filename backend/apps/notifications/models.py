from django.db import models
from django.utils import timezone


class Notification(models.Model):
    recipient_user = models.ForeignKey(
        "accounts.User",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="notifications",
    )
    recipient_org = models.ForeignKey(
        "organizations.Organization",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="notifications",
    )
    recipient_official = models.ForeignKey(
        "officials.CampusOfficial",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="notifications",
    )
    letter = models.ForeignKey(
        "letters.Letter",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="notifications",
    )
    title = models.CharField(max_length=160)
    message = models.TextField()
    channels = models.JSONField(default=list, blank=True)
    route_target = models.CharField(max_length=64, default="antrian")
    is_read = models.BooleanField(default=False)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "kmt_notification"
        ordering = ["-created_at", "-id"]
        indexes = [models.Index(fields=["recipient_user", "is_read"], name="kmt_ntf_usr_rd_idx")]


class EmailLog(models.Model):
    STATUS_PENDING = "PENDING"
    STATUS_SENT = "SENT"
    STATUS_FAILED = "FAILED"
    STATUS_CHOICES = [
        (STATUS_PENDING, "Pending"),
        (STATUS_SENT, "Sent"),
        (STATUS_FAILED, "Failed"),
    ]

    idempotency_key = models.CharField(max_length=160, unique=True)
    letter = models.ForeignKey(
        "letters.Letter",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="email_logs",
    )
    recipient_email = models.EmailField(max_length=180)
    event_type = models.CharField(max_length=64)
    subject = models.CharField(max_length=255)
    body_preview = models.TextField()
    status = models.CharField(max_length=16, choices=STATUS_CHOICES, default=STATUS_PENDING)
    retry_count = models.IntegerField(default=0)
    error_message = models.TextField(blank=True, default="")
    sent_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "kmt_email_log"
        ordering = ["-created_at", "-id"]
        indexes = [models.Index(fields=["status", "created_at"], name="kmt_eml_st_dt_idx")]


class AuditLog(models.Model):
    actor = models.ForeignKey(
        "accounts.User",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="audit_logs",
    )
    letter = models.ForeignKey(
        "letters.Letter",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="audit_logs",
    )
    action = models.CharField(max_length=80)
    entity_type = models.CharField(max_length=64)
    entity_id = models.CharField(max_length=64)
    metadata = models.JSONField(default=dict, blank=True)
    ip_address = models.CharField(max_length=64, blank=True, default="")
    status = models.CharField(max_length=16, default="SUCCESS")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "kmt_audit_log"
        ordering = ["-created_at", "-id"]
        indexes = [models.Index(fields=["letter", "created_at"], name="kmt_aud_ltr_dt_idx")]
