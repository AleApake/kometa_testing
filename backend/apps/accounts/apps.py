from django.apps import AppConfig
from django.db.models.signals import post_migrate


def _on_post_migrate(sender, **kwargs):
    from apps.accounts.models import Role

    for code, name in [
        (Role.ADMIN, "Administrator"),
        (Role.PEJABAT, "Pejabat Kampus"),
        (Role.KBOM, "KBOM"),
    ]:
        Role.objects.get_or_create(code=code, defaults={"name": name})


class AccountsConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.accounts"

    def ready(self):
        post_migrate.connect(_on_post_migrate, sender=self)
