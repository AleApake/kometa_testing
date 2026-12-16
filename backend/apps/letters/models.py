import uuid
from django.db import models
from django.utils import timezone


class Letter(models.Model):
    STATUS_DRAFT = "DRAFT"
    STATUS_DIAJUKAN = "DIAJUKAN"
    STATUS_MENUNGGU = "MENUNGGU_PERSETUJUAN"
    STATUS_ON_PROGRESS = "ON_PROGRESS"
    STATUS_REVISI = "REVISI"
    STATUS_DITOLAK = "DITOLAK"
    STATUS_SELESAI = "SELESAI"

    STATUS_CHOICES = [
        (STATUS_DRAFT, "Draft"),
        (STATUS_DIAJUKAN, "Diajukan"),
        (STATUS_MENUNGGU, "Menunggu Persetujuan"),
        (STATUS_ON_PROGRESS, "Dalam Proses"),
        (STATUS_REVISI, "Perlu Revisi"),
        (STATUS_DITOLAK, "Ditolak"),
        (STATUS_SELESAI, "Selesai"),
    ]

    slug = models.CharField(max_length=64, unique=True)
    nomor = models.CharField(max_length=120, unique=True, null=True, blank=True)
    org = models.ForeignKey(
        "organizations.Organization",
        on_delete=models.PROTECT,
        related_name="letters",
    )
    template = models.ForeignKey(
        "templates.LetterTemplate",
        on_delete=models.PROTECT,
        related_name="letters",
    )
    created_by = models.ForeignKey(
        "accounts.User",
        on_delete=models.PROTECT,
        related_name="created_letters",
    )
    target_official = models.ForeignKey(
        "officials.CampusOfficial",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="targeted_letters",
    )
    ketupel_user = models.ForeignKey(
        "accounts.User",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="ketupel_letters",
    )
    supersedes = models.ForeignKey(
        "self",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="superseded_by",
    )
    subject = models.CharField(max_length=255)
    status = models.CharField(max_length=32, choices=STATUS_CHOICES, default=STATUS_DRAFT)
    reject_category = models.CharField(max_length=48, blank=True, default="")
    sekretaris_sig_code = models.CharField(max_length=48, blank=True, default="")
    sekretaris_signed_at = models.DateTimeField(null=True, blank=True)
    submitted_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "kmt_letter"
        indexes = [
            models.Index(fields=["org", "status"], name="kmt_ltr_org_st_idx"),
            models.Index(fields=["status", "created_at"], name="kmt_ltr_st_dt_idx"),
        ]
        ordering = ["-created_at", "-id"]

    def save(self, *args, **kwargs):
        if not self.slug:
            self.slug = f"L-{uuid.uuid4().hex[:8].upper()}"
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.nomor or self.slug} — {self.subject}"


class LetterContent(models.Model):
    letter = models.OneToOneField(
        Letter,
        on_delete=models.CASCADE,
        related_name="content",
    )
    form_data = models.JSONField(default=dict, blank=True)
    rendered_body = models.TextField(blank=True, default="")
    extra_body = models.TextField(blank=True, default="")

    class Meta:
        db_table = "kmt_letter_content"


class LetterAttachment(models.Model):
    KIND_FILE = "file"
    KIND_TEXT = "text"
    KIND_TABLE = "table"
    KIND_CHOICES = [
        (KIND_FILE, "File"),
        (KIND_TEXT, "Text"),
        (KIND_TABLE, "Table"),
    ]

    letter = models.ForeignKey(
        Letter,
        on_delete=models.CASCADE,
        related_name="attachments",
    )
    title = models.CharField(max_length=180)
    kind = models.CharField(max_length=16, choices=KIND_CHOICES, default=KIND_FILE)
    file = models.FileField(upload_to="letter_attachments/", null=True, blank=True)
    file_name = models.CharField(max_length=255, blank=True, default="")
    mime_type = models.CharField(max_length=120, blank=True, default="")
    file_size = models.BigIntegerField(default=0)
    text_content = models.TextField(blank=True, default="")
    table_data = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "kmt_letter_attachment"


class LetterNumberSequence(models.Model):
    org = models.ForeignKey(
        "organizations.Organization",
        on_delete=models.CASCADE,
        related_name="number_sequences",
    )
    year = models.IntegerField()
    last_seq = models.IntegerField(default=0)

    class Meta:
        db_table = "kmt_letter_num_seq"
        constraints = [
            models.UniqueConstraint(fields=["org", "year"], name="kmt_numseq_org_yr_uq"),
        ]
