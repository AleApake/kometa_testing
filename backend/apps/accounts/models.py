import uuid
from django.contrib.auth.base_user import BaseUserManager
from django.contrib.auth.models import AbstractBaseUser, PermissionsMixin
from django.db import models
from django.utils import timezone


class Role(models.Model):
    ADMIN = "admin"
    PEJABAT = "pejabat"
    KBOM = "kbom"
    CHOICES = [
        (ADMIN, "Administrator"),
        (PEJABAT, "Pejabat Kampus"),
        (KBOM, "KBOM"),
    ]
    code = models.CharField(max_length=32, unique=True, choices=CHOICES)
    name = models.CharField(max_length=80)

    class Meta:
        db_table = "kmt_role"

    def __str__(self):
        return self.name


class UserManager(BaseUserManager):
    use_in_migrations = True

    def _create_user(self, email, password, **extra_fields):
        if not email:
            raise ValueError("Email wajib diisi.")
        email = self.normalize_email(email)
        role_code = extra_fields.pop("role_code", Role.KBOM)
        if "role" not in extra_fields or extra_fields["role"] is None:
            role_obj, _ = Role.objects.get_or_create(
                code=role_code,
                defaults={"name": dict(Role.CHOICES).get(role_code, role_code.title())},
            )
            extra_fields["role"] = role_obj
        user = self.model(email=email, **extra_fields)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_user(self, email, password=None, **extra_fields):
        extra_fields.setdefault("is_staff", False)
        extra_fields.setdefault("is_superuser", False)
        return self._create_user(email, password, **extra_fields)

    def create_superuser(self, email, password=None, **extra_fields):
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        extra_fields.setdefault("role_code", Role.ADMIN)
        return self._create_user(email, password, **extra_fields)


class User(AbstractBaseUser, PermissionsMixin):
    KBOM_SEKRETARIS = "sekretaris"
    KBOM_KETUA = "ketua"
    KBOM_KETUPEL = "ketupel"
    KBOM_CHOICES = [
        ("", "Non-KBOM"),
        (KBOM_SEKRETARIS, "Sekretaris Umum"),
        (KBOM_KETUA, "Ketua Umum"),
        (KBOM_KETUPEL, "Ketua Pelaksana"),
    ]

    slug = models.CharField(max_length=64, unique=True, default="")
    email = models.EmailField(max_length=180, unique=True)
    full_name = models.CharField(max_length=150)
    role = models.ForeignKey(Role, on_delete=models.PROTECT, related_name="users")
    kbom_role = models.CharField(max_length=24, blank=True, default="", choices=KBOM_CHOICES)
    org = models.ForeignKey(
        "organizations.Organization",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="users",
    )
    official = models.ForeignKey(
        "officials.CampusOfficial",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="accounts",
    )
    theme = models.CharField(max_length=16, default="light")
    lang = models.CharField(max_length=8, default="id")
    notif_prefs = models.JSONField(default=dict, blank=True)
    is_active = models.BooleanField(default=True)
    is_staff = models.BooleanField(default=False)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)

    objects = UserManager()

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = ["full_name"]

    class Meta:
        db_table = "kmt_user"
        indexes = [
            models.Index(fields=["role", "is_active"], name="kmt_usr_role_act_idx"),
            models.Index(fields=["org", "kbom_role"], name="kmt_usr_org_kr_idx"),
        ]

    def save(self, *args, **kwargs):
        if not self.slug:
            self.slug = f"u-{uuid.uuid4().hex[:8].lower()}"
        if not self.notif_prefs:
            self.notif_prefs = {"app": True, "email": True}
        super().save(*args, **kwargs)

    @property
    def role_code(self) -> str:
        return self.role.code if self.role_id else ""

    def __str__(self):
        return f"{self.full_name} ({self.email})"


class UserOrganizationMembership(models.Model):
    user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name="org_memberships",
    )
    org = models.ForeignKey(
        "organizations.Organization",
        on_delete=models.CASCADE,
        related_name="user_memberships",
    )
    kbom_role = models.CharField(max_length=24, blank=True, default="", choices=User.KBOM_CHOICES)
    position_title = models.CharField(max_length=80, blank=True, default="")
    is_primary = models.BooleanField(default=False)

    class Meta:
        db_table = "kmt_user_org_membership"
        unique_together = [("user", "org")]

    def __str__(self):
        return f"{self.user.email} @ {self.org.short} ({self.kbom_role or self.position_title})"


class RevokedToken(models.Model):
    ACCESS = "access"
    REFRESH = "refresh"
    TOKEN_TYPES = [
        (ACCESS, "Access"),
        (REFRESH, "Refresh"),
    ]

    jti = models.CharField(max_length=128, unique=True)
    token_type = models.CharField(max_length=16, choices=TOKEN_TYPES, default=REFRESH)
    user = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="revoked_tokens",
    )
    expires_at = models.DateTimeField(null=True, blank=True)
    revoked_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "kmt_revoked_token"
        indexes = [
            models.Index(fields=["jti"], name="kmt_revtok_jti_idx"),
            models.Index(fields=["expires_at"], name="kmt_revtok_exp_idx"),
        ]

    def __str__(self):
        return f"{self.token_type}:{self.jti}"


