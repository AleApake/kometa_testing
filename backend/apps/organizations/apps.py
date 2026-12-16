from django.apps import AppConfig
from django.db.models.signals import post_migrate


def _on_post_migrate(sender, **kwargs):
    from apps.organizations.models import OrganizationCategory

    for code, name in [
        ("HIMA", "Himpunan Mahasiswa"),
        ("BEM", "BEM Fakultas"),
        ("UKM", "Unit Kegiatan Mahasiswa"),
        ("Komunitas", "Komunitas Mahasiswa"),
    ]:
        OrganizationCategory.objects.get_or_create(code=code, defaults={"name": name})


class OrganizationsConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.organizations"

    def ready(self):
        post_migrate.connect(_on_post_migrate, sender=self)
