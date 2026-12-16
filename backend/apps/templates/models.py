import uuid
from django.db import models


class LetterTemplate(models.Model):
    slug = models.CharField(max_length=64, unique=True)
    name = models.CharField(max_length=160)
    code = models.CharField(max_length=8, default="I")
    description = models.TextField(blank=True, default="")
    default_body = models.TextField(blank=True, default="")
    target_summary = models.CharField(max_length=255, blank=True, default="")
    upload_name = models.CharField(max_length=180, blank=True, default="")
    upload_size = models.BigIntegerField(default=0)
    allowed_categories = models.JSONField(default=list, blank=True)
    layout_config = models.JSONField(default=dict, blank=True)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "kmt_letter_template"

    def save(self, *args, **kwargs):
        if not self.slug:
            self.slug = f"tpl-{uuid.uuid4().hex[:6]}"
        super().save(*args, **kwargs)

    def __str__(self):
        return f"[{self.code}] {self.name}"


class TemplateField(models.Model):
    KIND_QUESTION = "question"
    KIND_FIELD = "field"
    KIND_CHOICES = [(KIND_QUESTION, "Question"), (KIND_FIELD, "Field")]

    template = models.ForeignKey(
        LetterTemplate,
        on_delete=models.CASCADE,
        related_name="template_fields",
    )
    kind = models.CharField(max_length=16, choices=KIND_CHOICES, default=KIND_QUESTION)
    label = models.CharField(max_length=120)
    field_type = models.CharField(max_length=24, default="text")  # text|textarea|number|date|select
    is_required = models.BooleanField(default=False)
    options_csv = models.TextField(blank=True, default="")
    sort_order = models.IntegerField(default=0)

    class Meta:
        db_table = "kmt_template_field"
        ordering = ["sort_order", "id"]

    def __str__(self):
        return f"{self.template.code}: {self.label}"
