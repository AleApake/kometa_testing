import uuid
from django.db import models


class OrganizationCategory(models.Model):
    code = models.CharField(max_length=24, unique=True)  # HIMA, BEM, UKM, Komunitas
    name = models.CharField(max_length=80)

    class Meta:
        db_table = "kmt_org_category"

    def __str__(self):
        return self.name


class Organization(models.Model):
    SCOPE_ORM = "ORM"
    SCOPE_UKM = "UKM"
    SCOPE_CHOICES = [
        (SCOPE_ORM, "ORM"),
        (SCOPE_UKM, "UKM"),
    ]

    slug = models.CharField(max_length=64, unique=True)
    name = models.CharField(max_length=160)
    short = models.CharField(max_length=48)
    code = models.CharField(max_length=16, default="001")
    org_scope = models.CharField(max_length=8, choices=SCOPE_CHOICES, default=SCOPE_ORM)
    periode_kepengurusan = models.CharField(max_length=32, blank=True, default="")
    secretary_user = models.ForeignKey(
        "accounts.User",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="secretary_of_orgs",
    )
    category = models.ForeignKey(
        OrganizationCategory,
        on_delete=models.PROTECT,
        related_name="organizations",
    )
    faculty_unit = models.ForeignKey(
        "officials.CampusUnit",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="organizations",
    )
    email = models.EmailField(max_length=180, blank=True, default="")
    address = models.CharField(max_length=255, blank=True, default="")
    phone = models.CharField(max_length=40, blank=True, default="")
    logo = models.FileField(upload_to="org_logos/", null=True, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        db_table = "kmt_organization"
        indexes = [models.Index(fields=["category", "is_active"], name="kmt_org_cat_idx")]

    def save(self, *args, **kwargs):
        if not self.slug:
            self.slug = f"org-{uuid.uuid4().hex[:6]}"
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.short} ({self.category.code})"


class OrganizationMember(models.Model):
    org = models.ForeignKey(
        Organization,
        on_delete=models.CASCADE,
        related_name="members",
    )
    name = models.CharField(max_length=150)
    member_role = models.CharField(max_length=64, default="Anggota")
    nim = models.CharField(max_length=32, blank=True, default="")
    phone = models.CharField(max_length=40, blank=True, default="")
    email = models.EmailField(max_length=180, blank=True, default="")
    user = models.ForeignKey(
        "accounts.User",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="memberships",
    )

    class Meta:
        db_table = "kmt_org_member"
        indexes = [models.Index(fields=["org", "member_role"], name="kmt_mem_org_idx")]

    def __str__(self):
        return f"{self.name} — {self.org.short}"
