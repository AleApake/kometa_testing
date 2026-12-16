from django.core.management.base import BaseCommand
from django.db import transaction

from apps.accounts.models import Role
from apps.organizations.models import OrganizationCategory


def ensure_structural_reference_data():
    """
    Hanya memastikan baris referensi struktural statis (Role & OrganizationCategory) ada.
    TIDAK pernah membuat akun Admin/KBOM/Pejabat, organisasi, unit, template, workflow,
    fasilitas, surat, atau data operasional apa pun.
    """
    roles = [
        (Role.ADMIN, "Administrator"),
        (Role.PEJABAT, "Pejabat Kampus"),
        (Role.KBOM, "KBOM"),
    ]
    for code, name in roles:
        Role.objects.get_or_create(code=code, defaults={"name": name})

    categories = [
        ("HIMA", "Himpunan Mahasiswa"),
        ("BEM", "BEM Fakultas"),
        ("UKM", "Unit Kegiatan Mahasiswa"),
        ("Komunitas", "Komunitas Mahasiswa"),
    ]
    for code, name in categories:
        OrganizationCategory.objects.get_or_create(code=code, defaults={"name": name})


class Command(BaseCommand):
    help = "Inisialisasi referensi struktural minimal KOMETA (Role & Kategori KBOM saja — ZERO data operasional/seed)."

    @transaction.atomic
    def handle(self, *args, **options):
        ensure_structural_reference_data()
        self.stdout.write(
            self.style.SUCCESS(
                "Referensi struktural KOMETA siap (Role: admin/pejabat/kbom, Kategori: HIMA/BEM/UKM/Komunitas). "
                "Database operasional 100% kosong (0 pengguna, 0 organisasi, 0 unit, 0 pejabat, 0 template, 0 workflow, 0 surat)."
            )
        )
