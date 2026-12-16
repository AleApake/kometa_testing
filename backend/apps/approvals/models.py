from django.db import models
from django.utils import timezone


class ApprovalInstance(models.Model):
    letter = models.OneToOneField(
        "letters.Letter",
        on_delete=models.CASCADE,
        related_name="approval_instance",
    )
    source_workflow = models.ForeignKey(
        "workflows.ApprovalWorkflow",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="instances",
    )
    snapshot_meta = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "kmt_approval_instance"


class ApprovalStep(models.Model):
    STATUS_WAITING = "WAITING"
    STATUS_ACTIVE = "ACTIVE"
    STATUS_APPROVED = "APPROVED"
    STATUS_REVISED = "REVISED"
    STATUS_REJECTED = "REJECTED"
    STATUS_CHOICES = [
        (STATUS_WAITING, "Waiting"),
        (STATUS_ACTIVE, "Active"),
        (STATUS_APPROVED, "Approved"),
        (STATUS_REVISED, "Revised"),
        (STATUS_REJECTED, "Rejected"),
    ]

    instance = models.ForeignKey(
        ApprovalInstance,
        on_delete=models.CASCADE,
        related_name="steps",
    )
    step_order = models.IntegerField(default=1)
    phase = models.CharField(max_length=24, default="tahap2")
    mode = models.CharField(max_length=16, default="sequential")  # sequential | parallel
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_WAITING)
    activated_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "kmt_approval_step"
        ordering = ["step_order", "id"]
        indexes = [models.Index(fields=["instance", "status"], name="kmt_step_inst_st_idx")]


class ApprovalDecision(models.Model):
    DECISION_SETUJU = "setuju"
    DECISION_REVISI = "revisi"
    DECISION_TOLAK = "tolak"
    DECISION_CHOICES = [
        (DECISION_SETUJU, "Setuju"),
        (DECISION_REVISI, "Revisi"),
        (DECISION_TOLAK, "Tolak"),
    ]

    step = models.ForeignKey(
        ApprovalStep,
        on_delete=models.CASCADE,
        related_name="decisions",
    )
    official = models.ForeignKey(
        "officials.CampusOfficial",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="decisions",
    )
    kbom_user = models.ForeignKey(
        "accounts.User",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="kbom_decisions",
    )
    kbom_role = models.CharField(max_length=24, blank=True, default="")
    decision = models.CharField(max_length=16, choices=DECISION_CHOICES, null=True, blank=True)
    reject_category = models.CharField(max_length=48, blank=True, default="")
    note = models.TextField(blank=True, default="")
    decided_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "kmt_approval_decision"
        ordering = ["id"]


class ApprovalQRCode(models.Model):
    decision = models.OneToOneField(
        ApprovalDecision,
        on_delete=models.CASCADE,
        related_name="qr_code",
    )
    sig_code = models.CharField(max_length=48, unique=True)
    signer_name = models.CharField(max_length=150)
    signer_title = models.CharField(max_length=180)
    signer_nip = models.CharField(max_length=48, blank=True, default="")
    approved_after_text = models.CharField(max_length=255)
    approval_order = models.IntegerField(default=1)
    hmac_signature = models.CharField(max_length=128)
    issued_at = models.DateTimeField(default=timezone.now)
    is_revoked = models.BooleanField(default=False)

    class Meta:
        db_table = "kmt_approval_qr"


class FinalVerification(models.Model):
    letter = models.OneToOneField(
        "letters.Letter",
        on_delete=models.CASCADE,
        related_name="final_verification",
    )
    token = models.CharField(max_length=64, unique=True)
    hmac_signature = models.CharField(max_length=128)
    issued_at = models.DateTimeField(default=timezone.now)
    is_valid = models.BooleanField(default=True)

    class Meta:
        db_table = "kmt_final_verification"
