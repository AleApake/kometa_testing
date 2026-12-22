from unittest.mock import patch

from django.core import mail
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TransactionTestCase, override_settings
from rest_framework.test import APIClient

from apps.accounts.models import Role, User, UserOrganizationMembership
from apps.approvals.models import ApprovalQRCode, FinalVerification
from apps.calendar.models import CalendarEvent, Facility
from apps.letters.models import Letter
from apps.notifications.models import EmailLog, Notification
from apps.officials.models import CampusOfficial, CampusUnit
from apps.organizations.models import Organization, OrganizationCategory
from apps.templates.models import LetterTemplate
from apps.workflows.models import ApprovalWorkflow
from apps.workflows.services import allocate_letter_number


@override_settings(
    EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
    CELERY_TASK_ALWAYS_EAGER=True,
    PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"],
    ADMIN_BOOTSTRAP_SECRET="kometa-test-bootstrap-secret",
)
class KometaCleanInitializationAndPersistenceTests(TransactionTestCase):
    """
    Tests 1-7: Verifies clean zero-seed initialization, first-run Admin bootstrap,
    full admin operational setup from scratch, end-to-end approval & PDF/QR lifecycle,
    delete dependency guards, multi-org KBOM membership, and DB persistence.
    """

    def _bootstrap_first_admin(self, email="admin.utama@budiluhur.ac.id", pw="AdminBaru!2026") -> APIClient:
        anon = APIClient()
        r_status = anon.get("/api/auth/bootstrap-status/")
        self.assertEqual(r_status.status_code, 200)
        self.assertTrue(r_status.data["needsAdminSetup"])

        r_boot = anon.post(
            "/api/auth/bootstrap-admin/",
            {"full_name": "Administrator Utama KOMETA", "email": email, "password": pw},
            HTTP_X_KOMETA_BOOTSTRAP_SECRET="kometa-test-bootstrap-secret",
            format="json",
        )
        self.assertEqual(r_boot.status_code, 201, r_boot.content)

        # Tokens must be delivered strictly in HttpOnly cookies, never in JSON body
        self.assertNotIn("access", r_boot.data)
        self.assertNotIn("refresh", r_boot.data)
        self.assertIn("kometa_access", anon.cookies)
        self.assertIn("kometa_refresh", anon.cookies)

        # Second attempt MUST be locked permanently
        r_second = APIClient().post(
            "/api/auth/bootstrap-admin/",
            {"full_name": "Attacker Admin", "email": "evil@budiluhur.ac.id", "password": "Password99!"},
            HTTP_X_KOMETA_BOOTSTRAP_SECRET="kometa-test-bootstrap-secret",
            format="json",
        )
        self.assertEqual(r_second.status_code, 403)
        return anon

    def _login(self, email: str, password: str) -> APIClient:
        c = APIClient()
        res = c.post("/api/auth/login/", {"email": email, "password": password}, format="json")
        self.assertEqual(res.status_code, 200, res.content)
        self.assertNotIn("access", res.data)
        self.assertNotIn("refresh", res.data)
        self.assertIn("kometa_access", c.cookies)
        self.assertIn("kometa_refresh", c.cookies)
        return c

    def test_bootstrap_rejects_missing_or_invalid_secret(self):
        payload = {
            "full_name": "Administrator Uji",
            "email": "bootstrap-secret@budiluhur.ac.id",
            "password": "AdminBaru!2026",
        }
        client = APIClient()
        missing = client.post("/api/auth/bootstrap-admin/", payload, format="json")
        self.assertEqual(missing.status_code, 403)
        self.assertEqual(User.objects.count(), 0)

        invalid = client.post(
            "/api/auth/bootstrap-admin/",
            payload,
            format="json",
            HTTP_X_KOMETA_BOOTSTRAP_SECRET="wrong-secret",
        )
        self.assertEqual(invalid.status_code, 403)
        self.assertEqual(User.objects.count(), 0)

        valid = client.post(
            "/api/auth/bootstrap-admin/",
            payload,
            format="json",
            HTTP_X_KOMETA_BOOTSTRAP_SECRET="kometa-test-bootstrap-secret",
        )
        self.assertEqual(valid.status_code, 201)
        self.assertEqual(User.objects.filter(role__code=Role.ADMIN).count(), 1)

    def test_01_zero_seed_clean_state_and_bootstrap_lock(self):
        # Verify reference lookups exist (Role & OrganizationCategory), ZERO operational records
        self.assertGreaterEqual(Role.objects.count(), 3)
        self.assertGreaterEqual(OrganizationCategory.objects.count(), 4)
        self.assertEqual(User.objects.count(), 0)
        self.assertEqual(CampusUnit.objects.count(), 0)
        self.assertEqual(CampusOfficial.objects.count(), 0)
        self.assertEqual(Organization.objects.count(), 0)
        self.assertEqual(LetterTemplate.objects.count(), 0)
        self.assertEqual(ApprovalWorkflow.objects.count(), 0)
        self.assertEqual(Facility.objects.count(), 0)
        self.assertEqual(Letter.objects.count(), 0)
        self.assertEqual(CalendarEvent.objects.count(), 0)
        self.assertEqual(Notification.objects.count(), 0)

        # Bootstrap status reports needsAdminSetup=True, 0 users
        anon = APIClient()
        r_status = anon.get("/api/auth/bootstrap-status/")
        self.assertEqual(r_status.status_code, 200)
        self.assertTrue(r_status.data["needsAdminSetup"])
        self.assertEqual(r_status.data["adminCount"], 0)
        self.assertEqual(r_status.data["userCount"], 0)

        # Bootstrap Admin + verify Analytics reflects 0 operational totals
        admin_c = self._bootstrap_first_admin()
        r_status_after = anon.get("/api/auth/bootstrap-status/")
        self.assertFalse(r_status_after.data["needsAdminSetup"])
        self.assertEqual(r_status_after.data["adminCount"], 1)

        r_an = admin_c.get("/api/analytics/overview/?period=all&org=all")
        self.assertEqual(r_an.status_code, 200)
        self.assertEqual(r_an.data["kpi"]["total"], 0)
        self.assertEqual(r_an.data["kpi"]["selesai"], 0)
        r_arc = admin_c.get("/api/archives/")
        self.assertEqual(r_arc.status_code, 200)
        self.assertEqual(r_arc.data["count"], 0)
        self.assertEqual(len(r_arc.data["results"]), 0)

    def test_02_full_from_scratch_setup_submission_revisi_approval_and_persistence(self):
        mail.outbox.clear()
        admin_c = self._bootstrap_first_admin()
        pw = "SandiKuat!2026"

        # Test 2 & 3: Admin configures Fakultas/Unit, Pejabat, Facility, Organisasi, Users, Template, Workflow
        self.assertEqual(
            admin_c.post("/api/units/", {"slug": "unit-fti", "name": "Fakultas Teknologi Informasi", "code": "FTI", "kind": "Fakultas"}, format="json").status_code,
            201,
        )
        self.assertEqual(
            admin_c.post("/api/units/", {"slug": "unit-dkka", "name": "Direktorat Kemahasiswaan, Karir, dan Alumni", "code": "DKKA", "kind": "Direktorat"}, format="json").status_code,
            201,
        )

        self.assertEqual(
            admin_c.post(
                "/api/officials/",
                {
                    "slug": "of-kaprodi-ti",
                    "name": "Dr. Achmad Solichin",
                    "title": "Ka. Program Studi Teknik Informatika",
                    "unitId": "unit-fti",
                    "nip": "198101012008011001",
                    "email": "kaprodi.ti@budiluhur.ac.id",
                    "authorities": ["Persetujuan Surat HIMA", "Rekomendasi Akademik"],
                },
                format="json",
            ).status_code,
            201,
        )
        self.assertEqual(
            admin_c.post(
                "/api/officials/",
                {
                    "slug": "of-dekan-fti",
                    "name": "Dr. Deni Mahdiana",
                    "title": "Dekan FTI",
                    "unitId": "unit-fti",
                    "nip": "197905052005011002",
                    "email": "dekan.fti@budiluhur.ac.id",
                    "authorities": ["Persetujuan Surat HIMA/BEM", "Izin Penggunaan Fasilitas Fakultas"],
                },
                format="json",
            ).status_code,
            201,
        )
        self.assertEqual(
            admin_c.post(
                "/api/officials/",
                {
                    "slug": "of-dkka",
                    "name": "Dr. Suryanto",
                    "title": "Direktur Kemahasiswaan, Karir, dan Alumni",
                    "unitId": "unit-dkka",
                    "nip": "197701012002011003",
                    "email": "dkka@budiluhur.ac.id",
                    "authorities": ["Persetujuan Final KBOM", "Izin Sarana Kampus"],
                },
                format="json",
            ).status_code,
            201,
        )

        # Facility
        r_fac = admin_c.post("/api/facilities/", {"name": "Aula Budi Luhur", "code": "AULA"}, format="json")
        self.assertEqual(r_fac.status_code, 201)

        # Pejabat user accounts
        for off_slug, email, full_name in [
            ("of-kaprodi-ti", "kaprodi.ti@budiluhur.ac.id", "Dr. Achmad Solichin"),
            ("of-dekan-fti", "dekan.fti@budiluhur.ac.id", "Dr. Deni Mahdiana"),
            ("of-dkka", "dkka@budiluhur.ac.id", "Dr. Suryanto"),
        ]:
            ru = admin_c.post(
                "/api/users/",
                {"email": email, "full_name": full_name, "role_code": Role.PEJABAT, "official_slug": off_slug, "password": pw},
                format="json",
            )
            self.assertEqual(ru.status_code, 201, ru.content)

        # Organization HIMATIF (ORM, 002) & BEM FTI (ORM, 001)
        r_org1 = admin_c.post(
            "/api/organizations/",
            {
                "slug": "org-himatif",
                "name": "Himpunan Mahasiswa Teknik Informatika",
                "short": "HIMATIF",
                "code": "002",
                "orgScope": "ORM",
                "periodeKepengurusan": "2025/2026",
                "category": "HIMA",
                "facultyUnitId": "unit-fti",
                "email": "himatif@budiluhur.ac.id",
            },
            format="json",
        )
        self.assertEqual(r_org1.status_code, 201, r_org1.content)

        r_org2 = admin_c.post(
            "/api/organizations/",
            {
                "slug": "org-bemfti",
                "name": "Badan Eksekutif Mahasiswa FTI",
                "short": "BEM FTI",
                "code": "001",
                "orgScope": "ORM",
                "periodeKepengurusan": "2025/2026",
                "category": "BEM",
                "facultyUnitId": "unit-fti",
                "email": "bemfti@budiluhur.ac.id",
            },
            format="json",
        )
        self.assertEqual(r_org2.status_code, 201)

        # Multi-org KBOM Sekretaris + Ketua Umum + Ketupel
        r_sekre = admin_c.post(
            "/api/users/",
            {
                "email": "sekre.fti@budiluhur.ac.id",
                "full_name": "Nadia Putri",
                "role_code": Role.KBOM,
                "kbom_role": "sekretaris",
                "org_slug": "org-himatif",
                "password": pw,
                "memberships_input": [
                    {"orgId": "org-himatif", "kbom_role": "sekretaris", "position_title": "Sekretaris Umum HIMATIF", "is_primary": True},
                    {"orgId": "org-bemfti", "kbom_role": "sekretaris", "position_title": "Sekretaris Bidang BEM FTI", "is_primary": False},
                ],
            },
            format="json",
        )
        self.assertEqual(r_sekre.status_code, 201, r_sekre.content)
        self.assertEqual(UserOrganizationMembership.objects.filter(user__email="sekre.fti@budiluhur.ac.id").count(), 2)

        r_ketua = admin_c.post(
            "/api/users/",
            {
                "email": "ketua.himatif@budiluhur.ac.id",
                "full_name": "Bagus Pratama",
                "role_code": Role.KBOM,
                "kbom_role": "ketua",
                "org_slug": "org-himatif",
                "password": pw,
            },
            format="json",
        )
        self.assertEqual(r_ketua.status_code, 201)

        # Template restricted to HIMA & BEM
        r_tpl = admin_c.post(
            "/api/templates/",
            {
                "slug": "pinjam-fasilitas",
                "name": "Permohonan Peminjaman Fasilitas Kampus",
                "code": "P",
                "active": True,
                "target": "Direktur DKKA / Dekan Fakultas",
                "desc": "Surat permohonan peminjaman ruangan dan fasilitas.",
                "body": "Dengan ini kami mengajukan permohonan peminjaman {{tempat}} untuk kegiatan {{nama_acara}}.",
                "allowedCategories": ["HIMA", "BEM"],
                "layoutConfig": {"showKop": True, "showPengesahan": True, "qrPosition": "right"},
                "questions_input": [{"label": "Estimasi Peserta", "type": "number", "req": 1}],
                "fields_input": [{"label": "Kebutuhan Teknis", "type": "text", "req": 0}],
            },
            format="json",
        )
        self.assertEqual(r_tpl.status_code, 201, r_tpl.content)

        # Activating an empty workflow MUST fail validation (400)
        r_bad_wf = admin_c.put(
            "/api/workflows/org-himatif/",
            {"isActive": True, "allowedTargets": ["of-dkka"], "stages": []},
            format="json",
        )
        self.assertEqual(r_bad_wf.status_code, 400)

        # Complete workflow succeeds
        r_wf = admin_c.put(
            "/api/workflows/org-himatif/",
            {
                "isActive": True,
                "allowedTargets": ["of-dkka", "of-dekan-fti"],
                "stages": [
                    {"phase": "tahap2", "mode": "sequential", "approvers": ["of-kaprodi-ti"]},
                    {"phase": "tahap2", "mode": "sequential", "approvers": ["of-dekan-fti"]},
                    {"phase": "tahap2", "mode": "sequential", "approvers": ["of-dkka"]},
                ],
            },
            format="json",
        )
        self.assertEqual(r_wf.status_code, 200, r_wf.content)

        # Test 4: KBOM Sekretaris logs in -> submits letter -> Ketum -> Kaprodi -> Revisi -> Resubmit -> Final Approval
        sekre_c = self._login("sekre.fti@budiluhur.ac.id", pw)
        r_draft = sekre_c.post(
            "/api/letters/",
            {
                "orgId": "org-himatif",
                "typeId": "pinjam-fasilitas",
                "subject": "Peminjaman Aula Seminar Cloud Computing",
                "targetId": "of-dkka",
                "data": {
                    "Nama acara": "Seminar Cloud Computing",
                    "Tempat / Fasilitas": "Aula Budi Luhur",
                    "Tanggal mulai": "2026-12-20",
                    "Tanggal selesai": "2026-12-20",
                    "Waktu mulai": "09.00",
                    "Waktu selesai": "12.00",
                    "Nama PIC": "Nadia Putri",
                    "Q:Estimasi Peserta": "150",
                },
                "submit": False,
            },
            format="json",
        )
        self.assertEqual(r_draft.status_code, 201, r_draft.content)
        slug = r_draft.data["id"]

        pdf_stub = SimpleUploadedFile("rundown.pdf", b"%PDF-1.4\n%%EOF", content_type="application/pdf")
        self.assertEqual(
            sekre_c.post(f"/api/letters/{slug}/attachments/", {"title": "Rundown Acara", "kind": "file", "file": pdf_stub}, format="multipart").status_code,
            201,
        )

        # Cannot submit for org-bemfti because org-bemfti has NO active workflow!
        r_no_wf = sekre_c.post(
            "/api/letters/",
            {"orgId": "org-bemfti", "typeId": "pinjam-fasilitas", "subject": "Tanpa Alur", "targetId": "of-dkka", "submit": True},
            format="json",
        )
        self.assertEqual(r_no_wf.status_code, 400)

        # Submit HIMATIF letter -> allocates P/UBL/ORM/002/001/...
        r_sub = sekre_c.post(f"/api/letters/{slug}/submit/", {}, format="json")
        self.assertEqual(r_sub.status_code, 200, r_sub.content)
        self.assertIn("P/UBL/ORM/002/", r_sub.data["nomor"])

        # Unauthorized official blocked (Kaprodi cannot skip Ketua)
        kaprodi_c = self._login("kaprodi.ti@budiluhur.ac.id", pw)
        self.assertEqual(kaprodi_c.post(f"/api/letters/{slug}/decide/", {"decision": "setuju"}, format="json").status_code, 403)

        # Ketua approves
        ketua_c = self._login("ketua.himatif@budiluhur.ac.id", pw)
        self.assertEqual(ketua_c.post(f"/api/letters/{slug}/decide/", {"decision": "setuju", "note": "ACC Ketum"}, format="json").status_code, 200)

        # Kaprodi requests Revisi -> Sekretaris resubmits -> Kaprodi approves -> Dekan approves -> DKKA approves
        self.assertEqual(
            kaprodi_c.post(
                f"/api/letters/{slug}/decide/",
                {"decision": "revisi", "rejectCategory": "dokumen_kurang", "note": "Lengkapi jumlah kursi."},
                format="json",
            ).status_code,
            200,
        )
        self.assertEqual(sekre_c.post(f"/api/letters/{slug}/submit/", {"subject": "Peminjaman Aula Seminar Cloud Computing (Revisi)"}, format="json").status_code, 200)
        # Prior Ketua QR approval is preserved; resubmit resumes directly at Kaprodi (the revised stage)
        self.assertEqual(ApprovalQRCode.objects.filter(decision__step__instance__letter__slug=slug).count(), 1)
        self.assertEqual(kaprodi_c.post(f"/api/letters/{slug}/decide/", {"decision": "setuju", "note": "ACC Kaprodi"}, format="json").status_code, 200)

        dekan_c = self._login("dekan.fti@budiluhur.ac.id", pw)
        self.assertEqual(dekan_c.post(f"/api/letters/{slug}/decide/", {"decision": "setuju", "note": "ACC Dekan"}, format="json").status_code, 200)

        dkka_c = self._login("dkka@budiluhur.ac.id", pw)
        r_final = dkka_c.post(f"/api/letters/{slug}/decide/", {"decision": "setuju", "note": "Disetujui"}, format="json")
        self.assertEqual(r_final.status_code, 200)
        self.assertEqual(r_final.data["status"], "SELESAI")
        fv_token = r_final.data["verificationCode"]
        self.assertTrue(fv_token.startswith("KM-"))

        # Test 5: Re-query DB ORM directly to prove physical persistence across models & foreign keys
        ltr_db = Letter.objects.select_related("org", "template", "created_by").get(slug=slug)
        self.assertEqual(ltr_db.status, Letter.STATUS_SELESAI)
        self.assertEqual(ltr_db.org.code, "002")
        self.assertEqual(ltr_db.org.org_scope, "ORM")
        self.assertTrue(FinalVerification.objects.filter(letter=ltr_db, token=fv_token).exists())
        self.assertTrue(CalendarEvent.objects.filter(letter=ltr_db, approved=True).exists())
        self.assertGreaterEqual(ApprovalQRCode.objects.filter(decision__step__instance__letter=ltr_db).count(), 4)

        # Official handled letters endpoint
        r_handled = admin_c.get("/api/officials/of-dkka/letters/")
        self.assertEqual(r_handled.status_code, 200)
        self.assertEqual(len(r_handled.data), 1)
        self.assertEqual(r_handled.data[0]["id"], slug)

        # Admin password reset + activity check
        self.assertEqual(
            admin_c.post(f"/api/users/{r_sekre.data['slug']}/reset-password/", {"new_password": "ResetSandi!99"}, format="json").status_code,
            200,
        )
        sekre_relogin = self._login("sekre.fti@budiluhur.ac.id", "ResetSandi!99")
        r_me = sekre_relogin.get("/api/auth/me/")
        self.assertEqual(r_me.status_code, 200)
        self.assertEqual(len(r_me.data["memberships"]), 2)

        r_act = admin_c.get(f"/api/users/{r_sekre.data['slug']}/activity/")
        self.assertEqual(r_act.status_code, 200)
        self.assertGreaterEqual(len(r_act.data), 1)

        # PDF download + Public QR Verify
        r_pdf = sekre_relogin.get(f"/api/letters/{slug}/pdf/")
        self.assertEqual(r_pdf.status_code, 200)
        self.assertTrue(r_pdf.content.startswith(b"%PDF-"))

        r_verify = APIClient().get(f"/api/verify/{fv_token}/")
        self.assertEqual(r_verify.status_code, 200)
        self.assertTrue(r_verify.data["valid"])

    def test_03_parallel_stage_delete_guards_and_numbering_uniqueness(self):
        admin_c = self._bootstrap_first_admin()
        pw = "UjiParalel!2026"

        admin_c.post("/api/units/", {"slug": "unit-ukm", "name": "Direktorat Kemahasiswaan", "code": "DKKA", "kind": "Direktorat"}, format="json")
        admin_c.post("/api/officials/", {"slug": "of-pembina", "name": "Pembina UKM", "title": "Pembina UKM", "unitId": "unit-ukm", "email": "pembina@budiluhur.ac.id"}, format="json")
        admin_c.post("/api/officials/", {"slug": "of-wapresma", "name": "Wapresma UBL", "title": "Wakil Presiden Mahasiswa", "unitId": "unit-ukm", "email": "wapresma@budiluhur.ac.id"}, format="json")
        admin_c.post("/api/officials/", {"slug": "of-unused", "name": "Pejabat Kosong", "title": "Staf", "unitId": "unit-ukm"}, format="json")

        admin_c.post("/api/users/", {"email": "pembina@budiluhur.ac.id", "full_name": "Pembina UKM", "role_code": Role.PEJABAT, "official_slug": "of-pembina", "password": pw}, format="json")
        admin_c.post("/api/users/", {"email": "wapresma@budiluhur.ac.id", "full_name": "Wapresma UBL", "role_code": Role.PEJABAT, "official_slug": "of-wapresma", "password": pw}, format="json")

        admin_c.post(
            "/api/organizations/",
            {"slug": "org-ukm", "name": "UKM Robotika", "short": "UKM Robotika", "code": "015", "orgScope": "UKM", "category": "UKM", "facultyUnitId": "unit-ukm"},
            format="json",
        )
        r_ukm_sekre = admin_c.post(
            "/api/users/",
            {"email": "robot@budiluhur.ac.id", "full_name": "Sekre Robot", "role_code": Role.KBOM, "kbom_role": "sekretaris", "org_slug": "org-ukm", "password": pw},
            format="json",
        )
        admin_c.post(
            "/api/users/",
            {"email": "ketua.robot@budiluhur.ac.id", "full_name": "Ketua Robot", "role_code": Role.KBOM, "kbom_role": "ketua", "org_slug": "org-ukm", "password": pw},
            format="json",
        )

        admin_c.post(
            "/api/templates/",
            {"slug": "surat-ukm", "name": "Surat Umum UKM", "code": "U", "active": True, "allowedCategories": ["UKM"], "body": "Isi {{nama_acara}}"},
            format="json",
        )
        admin_c.put(
            "/api/workflows/org-ukm/",
            {
                "isActive": True,
                "allowedTargets": ["of-pembina"],
                "stages": [{"phase": "tahap2", "mode": "parallel", "approvers": ["of-pembina", "of-wapresma"]}],
            },
            format="json",
        )

        # Atomic numbering for UKM scope
        org_ukm = Organization.objects.get(slug="org-ukm")
        tpl_ukm = LetterTemplate.objects.get(slug="surat-ukm")
        nomors = [allocate_letter_number(org_ukm, tpl_ukm) for _ in range(4)]
        self.assertEqual(len(nomors), len(set(nomors)))
        self.assertTrue(all("/UBL/UKM/015/" in n for n in nomors))

        # Submit UKM letter -> Ketua approves -> Parallel stage (Pembina + Wapresma)
        robot_c = self._login("robot@budiluhur.ac.id", pw)
        r_l = robot_c.post(
            "/api/letters/",
            {"typeId": "surat-ukm", "subject": "Lomba Robot", "targetId": "of-pembina", "submit": True},
            format="json",
        )
        self.assertEqual(r_l.status_code, 201)
        slug = r_l.data["id"]

        ketua_c = self._login("ketua.robot@budiluhur.ac.id", pw)
        ketua_c.post(f"/api/letters/{slug}/decide/", {"decision": "setuju"}, format="json")

        pembina_c = self._login("pembina@budiluhur.ac.id", pw)
        r_p1 = pembina_c.post(f"/api/letters/{slug}/decide/", {"decision": "setuju"}, format="json")
        self.assertEqual(r_p1.data["status"], "ON_PROGRESS")

        wapresma_c = self._login("wapresma@budiluhur.ac.id", pw)
        r_p2 = wapresma_c.post(f"/api/letters/{slug}/decide/", {"decision": "setuju"}, format="json")
        self.assertEqual(r_p2.data["status"], "SELESAI")

        # Delete dependency guards: used objects return 400; unused official can be deleted cleanly
        self.assertEqual(admin_c.delete(f"/api/users/{r_ukm_sekre.data['slug']}/").status_code, 400)
        self.assertEqual(admin_c.delete("/api/templates/surat-ukm/").status_code, 400)
        self.assertEqual(admin_c.delete("/api/units/unit-ukm/").status_code, 400)
        self.assertEqual(admin_c.delete("/api/officials/of-pembina/").status_code, 400)
        self.assertEqual(admin_c.delete("/api/officials/of-unused/").status_code, 204)

    def test_04_email_failure_resilience_and_db_health_failure(self):
        admin_c = self._bootstrap_first_admin()
        pw = "EmailTest!2026"
        admin_c.post("/api/units/", {"slug": "u-fti", "name": "FTI", "code": "FTI", "kind": "Fakultas"}, format="json")
        admin_c.post("/api/officials/", {"slug": "of-dk", "name": "Dekan", "title": "Dekan FTI", "unitId": "u-fti", "email": "dekan@budiluhur.ac.id"}, format="json")
        admin_c.post("/api/users/", {"email": "dekan@budiluhur.ac.id", "full_name": "Dekan", "role_code": Role.PEJABAT, "official_slug": "of-dk", "password": pw}, format="json")
        admin_c.post("/api/organizations/", {"slug": "org-a", "name": "HIMA A", "short": "HIMA A", "code": "010", "category": "HIMA", "facultyUnitId": "u-fti"}, format="json")
        admin_c.post("/api/users/", {"email": "sekre@budiluhur.ac.id", "full_name": "Sekre", "role_code": Role.KBOM, "kbom_role": "sekretaris", "org_slug": "org-a", "password": pw}, format="json")
        admin_c.post("/api/templates/", {"slug": "tpl-a", "name": "Izin", "code": "I", "active": True}, format="json")
        admin_c.put("/api/workflows/org-a/", {"isActive": True, "stages": [{"phase": "tahap2", "mode": "sequential", "approvers": ["of-dk"]}]}, format="json")

        sekre_c = self._login("sekre@budiluhur.ac.id", pw)
        with patch("django.core.mail.EmailMessage.send", side_effect=RuntimeError("SMTP unavailable")):
            r_sub = sekre_c.post("/api/letters/", {"typeId": "tpl-a", "subject": "Uji SMTP Fail", "targetId": "of-dk", "submit": True}, format="json")
        self.assertEqual(r_sub.status_code, 201)
        self.assertTrue(EmailLog.objects.filter(letter__slug=r_sub.data["id"], status=EmailLog.STATUS_FAILED).exists())

        with patch("django.db.backends.utils.CursorWrapper.execute", side_effect=RuntimeError("DB down")):
            self.assertEqual(APIClient().get("/api/health/").status_code, 503)

    def test_05_facility_conflict_audit_immutability_and_category_analytics(self):
        admin_c = self._bootstrap_first_admin()
        pw = "GapCheck!2026"
        admin_c.post("/api/units/", {"slug": "u-ft", "name": "FTI", "code": "FTI", "kind": "Fakultas"}, format="json")
        admin_c.post("/api/officials/", {"slug": "of-dkn", "name": "Dekan", "title": "Dekan FTI", "unitId": "u-ft", "email": "dkn@budiluhur.ac.id"}, format="json")
        admin_c.post("/api/users/", {"email": "dkn@budiluhur.ac.id", "full_name": "Dekan", "role_code": Role.PEJABAT, "official_slug": "of-dkn", "password": pw}, format="json")
        admin_c.post("/api/facilities/", {"name": "Auditorium Utama", "code": "AUD"}, format="json")
        admin_c.post("/api/organizations/", {"slug": "org-him", "name": "HIMA TI", "short": "HIMTI", "code": "007", "category": "HIMA", "facultyUnitId": "u-ft"}, format="json")
        admin_c.post("/api/users/", {"email": "s@budiluhur.ac.id", "full_name": "Sekre", "role_code": Role.KBOM, "kbom_role": "sekretaris", "org_slug": "org-him", "password": pw}, format="json")
        admin_c.post("/api/templates/", {"slug": "p-fac", "name": "Pinjam Tempat", "code": "P", "active": True}, format="json")
        admin_c.put("/api/workflows/org-him/", {"isActive": True, "stages": [{"phase": "tahap2", "mode": "sequential", "approvers": ["of-dkn"]}]}, format="json")

        s_c = self._login("s@budiluhur.ac.id", pw)
        # Letter 1 reserves Auditorium Utama 2026-12-25 09.00-12.00
        r1 = s_c.post(
            "/api/letters/",
            {
                "typeId": "p-fac",
                "subject": "Agenda 1",
                "targetId": "of-dkn",
                "data": {
                    "Nama acara": "Workshop A",
                    "Tempat / Fasilitas": "Auditorium Utama",
                    "Tanggal mulai": "2026-12-25",
                    "Tanggal selesai": "2026-12-25",
                    "Waktu mulai": "09.00",
                    "Waktu selesai": "12.00",
                    "Nama PIC": "Sekre",
                },
                "submit": True,
            },
            format="json",
        )
        self.assertEqual(r1.status_code, 201, r1.content)

        # Conflict check returns True for overlapping slot, False for non-overlapping slot
        r_chk_hit = s_c.get("/api/facilities/check-conflict/?facility=Auditorium%20Utama&start_date=2026-12-25&end_date=2026-12-25&start_time=10.00&end_time=13.00")
        self.assertEqual(r_chk_hit.status_code, 200)
        self.assertTrue(r_chk_hit.data["hasConflict"])

        r_chk_ok = s_c.get("/api/facilities/check-conflict/?facility=Auditorium%20Utama&start_date=2026-12-25&end_date=2026-12-25&start_time=13.00&end_time=15.00")
        self.assertEqual(r_chk_ok.status_code, 200)
        self.assertFalse(r_chk_ok.data["hasConflict"])

        # Overlapping submission must be rejected (400)
        r2 = s_c.post(
            "/api/letters/",
            {
                "typeId": "p-fac",
                "subject": "Agenda Bentrok",
                "targetId": "of-dkn",
                "data": {
                    "Nama acara": "Workshop B",
                    "Tempat / Fasilitas": "Auditorium Utama",
                    "Tanggal mulai": "2026-12-25",
                    "Tanggal selesai": "2026-12-25",
                    "Waktu mulai": "11.00",
                    "Waktu selesai": "14.00",
                    "Nama PIC": "Sekre",
                },
                "submit": True,
            },
            format="json",
        )
        self.assertEqual(r2.status_code, 400)

        # Facility bookings list works
        r_bk = s_c.get("/api/facility-bookings/")
        self.assertEqual(r_bk.status_code, 200)
        self.assertEqual(len(r_bk.data), 1)
        self.assertEqual(r_bk.data[0]["status"], "PENDING")

        # Category analytics filter works
        r_an = admin_c.get("/api/analytics/overview/?period=all&org=all&category=HIMA")
        self.assertEqual(r_an.status_code, 200)
        self.assertEqual(r_an.data["scopeCategory"], "HIMA")
        self.assertEqual(r_an.data["kpi"]["total"], 2)  # r1 submitted + r2 created draft before conflict check raised
        self.assertTrue(any(c["category"] == "HIMA" and c["total"] >= 1 for c in r_an.data["byCategory"]))

        # AuditLog endpoint is Admin-only & immutable (GET allowed for admin, 403 for KBOM, 405 for POST/DELETE)
        self.assertEqual(s_c.get("/api/audit-logs/").status_code, 403)
        self.assertEqual(admin_c.post("/api/audit-logs/", {}, format="json").status_code, 405)
        r_aud = admin_c.get("/api/audit-logs/?action=BOOTSTRAP_ADMIN")
        self.assertEqual(r_aud.status_code, 200)
        self.assertGreaterEqual(len(r_aud.data), 1)

    def test_06_cookie_jwt_refresh_and_token_revocation(self):
        c = APIClient()
        r_boot = c.post(
            "/api/auth/bootstrap-admin/",
            {"full_name": "Admin Cookie", "email": "cookie@budiluhur.ac.id", "password": "CookiePass!2026"},
            HTTP_X_KOMETA_BOOTSTRAP_SECRET="kometa-test-bootstrap-secret",
            format="json",
        )
        self.assertEqual(r_boot.status_code, 201)
        self.assertNotIn("access", r_boot.data)
        self.assertNotIn("refresh", r_boot.data)
        self.assertIn("kometa_access", c.cookies)
        self.assertIn("kometa_refresh", c.cookies)
        old_refresh = c.cookies["kometa_refresh"].value

        # Bootstrap status reports authenticated=True when valid cookie is attached
        r_st = c.get("/api/auth/bootstrap-status/")
        self.assertEqual(r_st.status_code, 200)
        self.assertTrue(r_st.data["authenticated"])

        # Cookie authentication works without Authorization header
        r_me = c.get("/api/auth/me/")
        self.assertEqual(r_me.status_code, 200)
        self.assertEqual(r_me.data["email"], "cookie@budiluhur.ac.id")

        # Legitimate cross-origin cookie write from configured Vercel frontend Origin must succeed (200)
        from django.conf import settings as _dj_settings
        allowed_fe = getattr(_dj_settings, "FRONTEND_URL", "") or "http://testserver"
        r_csrf_ok = c.post(
            "/api/auth/me/preferences/",
            {"theme": "dark"},
            format="json",
            HTTP_ORIGIN=allowed_fe,
            HTTP_SEC_FETCH_SITE="same-site",
        )
        self.assertEqual(r_csrf_ok.status_code, 200)

        # HTTPS forwarded header issues SameSite=None; Secure cookies for cross-subdomain Vercel <-> Tunnel
        https_c = APIClient()
        r_https_login = https_c.post(
            "/api/auth/login/",
            {"email": "cookie@budiluhur.ac.id", "password": "CookiePass!2026"},
            format="json",
            HTTP_X_FORWARDED_PROTO="https",
        )
        self.assertEqual(r_https_login.status_code, 200)
        self.assertTrue(https_c.cookies["kometa_access"]["httponly"])
        self.assertTrue(https_c.cookies["kometa_access"]["secure"])
        self.assertEqual(https_c.cookies["kometa_access"]["samesite"], "None")

        # Cross-origin cookie write from untrusted Origin must be blocked (403)
        r_csrf_block = c.post(
            "/api/auth/me/preferences/",
            {"theme": "dark"},
            format="json",
            HTTP_ORIGIN="https://evil.example.com",
        )
        self.assertEqual(r_csrf_block.status_code, 403)

        # Refresh rotates token and revokes old refresh JTI
        r_ref = c.post("/api/auth/refresh/", {}, format="json")
        self.assertEqual(r_ref.status_code, 200)
        self.assertNotIn("access", r_ref.data)
        self.assertNotIn("refresh", r_ref.data)
        self.assertNotEqual(c.cookies["kometa_refresh"].value, old_refresh)
        captured_access = c.cookies["kometa_access"].value

        # Replay of old refresh token MUST fail with 401
        replay = APIClient()
        r_replay = replay.post("/api/auth/refresh/", {"refresh": old_refresh}, format="json")
        self.assertEqual(r_replay.status_code, 401)

        # Logout revokes active access + refresh tokens and clears cookies
        r_out = c.post("/api/auth/logout/", {}, format="json")
        self.assertEqual(r_out.status_code, 200)
        self.assertEqual(c.get("/api/auth/me/").status_code, 401)

        # Replaying captured access token after logout MUST fail
        bearer_replay = APIClient()
        bearer_replay.credentials(HTTP_AUTHORIZATION=f"Bearer {captured_access}")
        self.assertEqual(bearer_replay.get("/api/auth/me/").status_code, 401)


