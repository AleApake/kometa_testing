import uuid
from django.db import models


class CampusUnit(models.Model):
    slug = models.CharField(max_length=64, unique=True)
    name = models.CharField(max_length=160)
    code = models.CharField(max_length=32, unique=True)
    kind = models.CharField(max_length=64, default="Fakultas")
    is_active = models.BooleanField(default=True)

    class Meta:
        db_table = "kmt_campus_unit"

    def save(self, *args, **kwargs):
        if not self.slug:
            self.slug = f"unit-{uuid.uuid4().hex[:6]}"
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.code} — {self.name}"


class CampusOfficial(models.Model):
    slug = models.CharField(max_length=64, unique=True)
    name = models.CharField(max_length=150)
    title = models.CharField(max_length=180)
    unit = models.ForeignKey(
        CampusUnit,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="officials",
    )
    nip = models.CharField(max_length=48, blank=True, default="")
    email = models.EmailField(max_length=180, blank=True, default="")
    tahap = models.CharField(max_length=24, default="tahap2")
    authorities = models.JSONField(default=list, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        db_table = "kmt_campus_official"
        indexes = [models.Index(fields=["unit", "is_active"], name="kmt_off_unit_idx")]

    def save(self, *args, **kwargs):
        if not self.slug:
            self.slug = f"of-{uuid.uuid4().hex[:6]}"
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.name} ({self.title})"
