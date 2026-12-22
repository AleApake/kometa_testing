#!/usr/bin/env python3
"""
Standalone Python unittest suite for KometaPreviewServer:
- Zero-seed bootstrap admin & duplicate bootstrap blocking
- HttpOnly cookie login (access + refresh not exposed in JSON body)
- Refresh token rotation & JTI revocation replay protection (401)
- Logout JTI revocation blocking subsequent access & refresh use (401)
- Master data, workflow validation & snapshot immutability
- Sequential & parallel approval workflow, QR HMAC verification, facility conflict check
- Immutable audit logs, PDF header & XLSX OpenXML ZIP generation
"""
from __future__ import annotations

import http.cookiejar
import json
import sys
import tempfile
import threading
import unittest
import unittest.mock
import urllib.error
import urllib.request
import zipfile
import io
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from run_preview import KometaPreviewServer  # noqa: E402


class KometaPreviewTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        tmp_path = Path(self.tmp.name)
        self.server = KometaPreviewServer(
            ("127.0.0.1", 0),
            db_path=tmp_path / "test.sqlite",
            upload_dir=tmp_path / "uploads",
            secret_key="kometa-test-secret-key-for-hmac-sha256",
        )
        self.port = self.server.server_address[1]
        self.base = f"http://127.0.0.1:{self.port}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.tmp.cleanup()

    def _new_client(self):
        jar = http.cookiejar.CookieJar()
        opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
        return opener, jar

    def _req(self, opener, method: str, path: str, body: dict | None = None, headers: dict[str, str] | None = None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        hdrs = {"Accept": "application/json", **(headers or {})}
        if data is not None:
            hdrs["Content-Type"] = "application/json"
        req = urllib.request.Request(f"{self.base}{path}", data=data, headers=hdrs, method=method)
        try:
            with opener.open(req) as resp:
                raw = resp.read()
                ctype = resp.headers.get("Content-Type", "")
                parsed = json.loads(raw.decode("utf-8")) if "application/json" in ctype and raw else raw
                return resp.status, dict(resp.headers.items()), parsed
        except urllib.error.HTTPError as err:
            raw = err.read()
            ctype = err.headers.get("Content-Type", "")
            parsed = json.loads(raw.decode("utf-8")) if "application/json" in ctype and raw else raw
            return err.code, dict(err.headers.items()), parsed

    def test_full_end_to_end_lifecycle_and_cookie_security(self) -> None:
        admin_cli, admin_jar = self._new_client()

        # 1. Zero-seed bootstrap status
        st, _, data = self._req(admin_cli, "GET", "/api/auth/bootstrap-status/")
        self.assertEqual(st, 200)
        self.assertTrue(data["needsAdminSetup"])

        # 2. Protected route blocked when unauthenticated
        st, _, _ = self._req(admin_cli, "GET", "/api/auth/me/")
        self.assertEqual(st, 401)

        # 3. Bootstrap first admin -> HttpOnly cookies set, no tokens in JSON
        st, _, data = self._req(
            admin_cli,
            "POST",
            "/api/auth/bootstrap-admin/",
            {"email": "admin@budiluhur.ac.id", "full_name": "Super Admin", "password": "Password123!"},
        )
        self.assertEqual(st, 201)
        self.assertNotIn("access", data)
        self.assertNotIn("refresh", data)
        self.assertEqual(data["user"]["role"], "admin")
        cookie_names = {c.name for c in admin_jar}
        self.assertIn("kometa_access", cookie_names)
        self.assertIn("kometa_refresh", cookie_names)

        # Duplicate bootstrap rejected
        anon_cli, _ = self._new_client()
        st, _, _ = self._req(
            anon_cli,
            "POST",
            "/api/auth/bootstrap-admin/",
            {"email": "rogue@budiluhur.ac.id", "full_name": "Rogue", "password": "Password123!"},
        )
        self.assertEqual(st, 403)

        # 4. Refresh rotation revokes old refresh JTI
        old_refresh = next(c.value for c in admin_jar if c.name == "kometa_refresh")
        st, _, _ = self._req(admin_cli, "POST", "/api/auth/refresh/", {})
        self.assertEqual(st, 200)
        new_refresh = next(c.value for c in admin_jar if c.name == "kometa_refresh")
        self.assertNotEqual(old_refresh, new_refresh)

        # Replay of old refresh token must fail 401
        replay_cli, _ = self._new_client()
        st, _, _ = self._req(replay_cli, "POST", "/api/auth/refresh/", {"refresh": old_refresh})
        self.assertEqual(st, 401)

        # 5. Master data creation
        st, _, unit = self._req(admin_cli, "POST", "/api/units/", {"name": "Fakultas Teknologi Informasi", "code": "FTI", "kind": "Fakultas"})
        self.assertEqual(st, 201)
        st, _, off1 = self._req(admin_cli, "POST", "/api/officials/", {"name": "Dr. Andi", "title": "Dekan FTI", "unitId": unit["id"], "nip": "19800101"})
        self.assertEqual(st, 201)
        st, _, off2 = self._req(admin_cli, "POST", "/api/officials/", {"name": "Dr. Budi", "title": "Wakil Rektor III", "nip": "19790202"})
        self.assertEqual(st, 201)
        st, _, _ = self._req(admin_cli, "POST", "/api/facilities/", {"name": "Auditorium Grha Mahardhika", "code": "AUD"})
        self.assertEqual(st, 201)
        st, _, org = self._req(
            admin_cli,
            "POST",
            "/api/organizations/",
            {"name": "Himpunan Mahasiswa Sistem Informasi", "short": "HIMSI", "code": "001", "category": "HIMA", "facultyUnitId": unit["id"]},
        )
        self.assertEqual(st, 201)

        # Users: Sekretaris & Pejabat 1 & Pejabat 2
        st, _, _ = self._req(
            admin_cli,
            "POST",
            "/api/users/",
            {"email": "sek.himsi@budiluhur.ac.id", "full_name": "Sekretaris HIMSI", "password": "Password123!", "role": "kbom", "kbom_role": "sekretaris", "org_id": org["id"]},
        )
        self.assertEqual(st, 201)
        st, _, _ = self._req(
            admin_cli,
            "POST",
            "/api/users/",
            {"email": "dekan.fti@budiluhur.ac.id", "full_name": "Dr. Andi", "password": "Password123!", "role": "pejabat", "official_id": off1["id"]},
        )
        self.assertEqual(st, 201)
        st, _, _ = self._req(
            admin_cli,
            "POST",
            "/api/users/",
            {"email": "wr3@budiluhur.ac.id", "full_name": "Dr. Budi", "password": "Password123!", "role": "pejabat", "official_id": off2["id"]},
        )
        self.assertEqual(st, 201)

        # Template & Workflow (sequential 2 stages)
        st, _, tpl = self._req(
            admin_cli,
            "POST",
            "/api/templates/",
            {
                "name": "Izin Kegiatan & Peminjaman Tempat",
                "code": "IK",
                "allowedCategories": ["HIMA", "BEM", "UKM"],
                "body": "Bersama ini kami mengajukan permohonan izin kegiatan.",
                "fields": ["Nama acara", "Tanggal mulai", "Tanggal selesai", "Waktu mulai", "Waktu selesai", "Tempat / Fasilitas"],
            },
        )
        self.assertEqual(st, 201)
        st, _, _ = self._req(
            admin_cli,
            "PUT",
            f"/api/workflows/{org['id']}/",
            {
                "isActive": True,
                "allowedTargets": [off2["id"]],
                "stages": [
                    {"order": 1, "phase": "tahap2", "mode": "sequential", "approvers": [off1["id"]]},
                    {"order": 2, "phase": "tahap3", "mode": "sequential", "approvers": [off2["id"]]},
                ],
            },
        )
        self.assertEqual(st, 200)

        # 6. Sekretaris creates & submits letter
        sek_cli, _ = self._new_client()
        st, _, _ = self._req(sek_cli, "POST", "/api/auth/login/", {"email": "sek.himsi@budiluhur.ac.id", "password": "Password123!"})
        self.assertEqual(st, 200)
        st, _, letter = self._req(
            sek_cli,
            "POST",
            "/api/letters/",
            {
                "orgId": org["id"],
                "typeId": tpl["id"],
                "targetId": off2["id"],
                "subject": "Seminar Nasional AI Kampus",
                "data": {
                    "Nama acara": "Seminar Nasional AI Kampus",
                    "Tanggal mulai": "2027-05-20",
                    "Tanggal selesai": "2027-05-20",
                    "Waktu mulai": "09.00",
                    "Waktu selesai": "12.00",
                    "Tempat / Fasilitas": "Auditorium Grha Mahardhika",
                },
                "submit": True,
            },
        )
        self.assertEqual(st, 201)
        self.assertEqual(letter["status"], "MENUNGGU_PERSETUJUAN")
        self.assertIsNotNone(letter["nomor"])
        self.assertEqual(len(letter["steps"]), 2)

        # Overlap check detects PENDING booking
        st, _, conflict_res = self._req(
            sek_cli,
            "GET",
            "/api/facilities/check-conflict/?facility=Auditorium%20Grha%20Mahardhika&start_date=2027-05-20&start_time=10.00&end_time=11.00",
        )
        self.assertEqual(st, 200)
        self.assertTrue(conflict_res["hasConflict"])

        # 7. Official 1 approves (Admin cannot decide -> 403, Official 2 out of turn -> 403)
        st, _, _ = self._req(admin_cli, "POST", f"/api/letters/{letter['id']}/decide/", {"decision": "setuju", "note": "admin"})
        self.assertEqual(st, 403)

        p2_cli, _ = self._new_client()
        self._req(p2_cli, "POST", "/api/auth/login/", {"email": "wr3@budiluhur.ac.id", "password": "Password123!"})
        st, _, _ = self._req(p2_cli, "POST", f"/api/letters/{letter['id']}/decide/", {"decision": "setuju", "note": "out of turn"})
        self.assertEqual(st, 403)

        p1_cli, _ = self._new_client()
        self._req(p1_cli, "POST", "/api/auth/login/", {"email": "dekan.fti@budiluhur.ac.id", "password": "Password123!"})
        st, _, l_step1 = self._req(p1_cli, "POST", f"/api/letters/{letter['id']}/decide/", {"decision": "setuju", "note": "Disetujui Dekan"})
        self.assertEqual(st, 200)
        self.assertEqual(l_step1["status"], "ON_PROGRESS")
        sig1 = l_step1["steps"][0]["approvers"][0]["sigCode"]
        self.assertTrue(sig1.startswith("SG-"))

        # Verify signer QR publicly
        st, _, qr1 = self._req(anon_cli, "GET", f"/api/verify/{sig1}/")
        self.assertEqual(st, 200)
        self.assertTrue(qr1["valid"])
        self.assertEqual(qr1["kind"], "signer")

        # 8. Official 2 final approval -> SELESAI + FinalVerification token + Calendar Event
        st, _, l_done = self._req(p2_cli, "POST", f"/api/letters/{letter['id']}/decide/", {"decision": "setuju", "note": "Disetujui WR III"})
        self.assertEqual(st, 200)
        self.assertEqual(l_done["status"], "SELESAI")
        ftok = l_done["verificationCode"]
        self.assertTrue(ftok.startswith("KM-"))

        st, _, fv = self._req(anon_cli, "GET", f"/api/verify/{ftok}/")
        self.assertEqual(st, 200)
        self.assertTrue(fv["valid"])
        self.assertEqual(fv["kind"], "final")
        self.assertEqual(len(fv["approvers"]), 2)

        # 9. PDF & XLSX binary export + Immutable audit log
        st, hdrs, pdf_bytes = self._req(admin_cli, "GET", f"/api/letters/{letter['id']}/pdf/")
        self.assertEqual(st, 200)
        self.assertTrue(pdf_bytes.startswith(b"%PDF-1.4"))

        st, hdrs, xlsx_bytes = self._req(admin_cli, "GET", "/api/analytics/export/xlsx/?period=all")
        self.assertEqual(st, 200)
        self.assertTrue(xlsx_bytes.startswith(b"PK\x03\x04"))
        with zipfile.ZipFile(io.BytesIO(xlsx_bytes), "r") as zf:
            self.assertIn("xl/workbook.xml", zf.namelist())
            self.assertIn("xl/worksheets/sheet4.xml", zf.namelist())

        st, _, _ = self._req(admin_cli, "POST", "/api/audit-logs/", {"action": "FAKE"})
        self.assertEqual(st, 405)

        # 10. Logout revokes active access + refresh cookies
        saved_access = next(c.value for c in admin_jar if c.name == "kometa_access")
        st, _, _ = self._req(admin_cli, "POST", "/api/auth/logout/", {})
        self.assertEqual(st, 200)
        st, _, _ = self._req(admin_cli, "GET", "/api/auth/me/")
        self.assertEqual(st, 401)
        st, _, _ = self._req(replay_cli, "GET", "/api/auth/me/", headers={"Authorization": f"Bearer {saved_access}"})
        self.assertEqual(st, 401)

    def test_origin_security_parallel_snapshot_revisi_reject_and_supersedes(self) -> None:
        with unittest.mock.patch.dict("os.environ", {"FRONTEND_URL": "https://frontend.example.com"}, clear=False):
            admin_cli, admin_jar = self._new_client()

            # Bootstrap Admin over local HTTP (browser/client stores HttpOnly cookies)
            st, hdrs, _ = self._req(
                admin_cli,
                "POST",
                "/api/auth/bootstrap-admin/",
                {"email": "admin@budiluhur.ac.id", "full_name": "Admin KOMETA", "password": "Password123!"},
                headers={"Origin": "https://frontend.example.com"},
            )
            self.assertEqual(st, 201)
            self.assertEqual(hdrs.get("Access-Control-Allow-Origin"), "https://frontend.example.com")
            self.assertIn("kometa_access", {c.name for c in admin_jar})

            # Verify HTTPS X-Forwarded-Proto issues HttpOnly; SameSite=None; Secure cookies
            https_cli, https_jar = self._new_client()
            st, _, _ = self._req(
                https_cli,
                "POST",
                "/api/auth/login/",
                {"email": "admin@budiluhur.ac.id", "password": "Password123!"},
                headers={"X-Forwarded-Proto": "https", "Origin": "https://frontend.example.com"},
            )
            self.assertEqual(st, 200)
            https_acc = next(c for c in https_jar if c.name == "kometa_access")
            self.assertTrue(https_acc.secure)
            self.assertTrue("HttpOnly" in str(https_acc._rest) or https_acc.has_nonstandard_attr("HttpOnly"))
            self.assertEqual(https_acc.get_nonstandard_attr("SameSite"), "None")

            # Allowed cross-domain Origin succeeds on cookie-authenticated write
            st, hdrs, _ = self._req(
                admin_cli,
                "PATCH",
                "/api/auth/me/preferences/",
                {"theme": "dark"},
                headers={"Origin": "https://frontend.example.com"},
            )
            self.assertEqual(st, 200)
            self.assertEqual(hdrs.get("Access-Control-Allow-Origin"), "https://frontend.example.com")

            # Untrusted cross-site Origin MUST be rejected 403 and NOT reflected in ACAO
            st, hdrs, _ = self._req(
                admin_cli,
                "PATCH",
                "/api/auth/me/preferences/",
                {"theme": "light"},
                headers={"Origin": "https://evil.example.com"},
            )
            self.assertEqual(st, 403)
            self.assertNotIn("Access-Control-Allow-Origin", hdrs)

        # Create Unit, Officials & all 4 KBOM Categories (HIMA, BEM, UKM, Komunitas)
        _, _, unit = self._req(admin_cli, "POST", "/api/units/", {"name": "Direktorat Kemahasiswaan", "code": "DKKA", "kind": "Direktorat"})
        _, _, off_a = self._req(admin_cli, "POST", "/api/officials/", {"name": "Pejabat A", "title": "Pembina UKM", "unitId": unit["id"], "nip": "101"})
        _, _, off_b = self._req(admin_cli, "POST", "/api/officials/", {"name": "Pejabat B", "title": "Ka. Biro Kemahasiswaan", "unitId": unit["id"], "nip": "102"})
        _, _, off_c = self._req(admin_cli, "POST", "/api/officials/", {"name": "Pejabat C", "title": "Direktur DKKA", "unitId": unit["id"], "nip": "103"})
        self._req(admin_cli, "POST", "/api/users/", {"email": "pa@budiluhur.ac.id", "full_name": "Pejabat A", "password": "Password123!", "role": "pejabat", "official_id": off_a["id"]})
        self._req(admin_cli, "POST", "/api/users/", {"email": "pb@budiluhur.ac.id", "full_name": "Pejabat B", "password": "Password123!", "role": "pejabat", "official_id": off_b["id"]})
        self._req(admin_cli, "POST", "/api/users/", {"email": "pc@budiluhur.ac.id", "full_name": "Pejabat C", "password": "Password123!", "role": "pejabat", "official_id": off_c["id"]})

        orgs = {}
        for short, code, cat in [
            ("HIMATIF", "001", "HIMA"),
            ("BEMU", "002", "BEM"),
            ("UKM-TEATER", "003", "UKM"),
            ("KOM-AI", "004", "Komunitas"),
        ]:
            st, _, org = self._req(
                admin_cli,
                "POST",
                "/api/organizations/",
                {"name": f"Organisasi {short}", "short": short, "code": code, "category": cat, "facultyUnitId": unit["id"]},
            )
            self.assertEqual(st, 201)
            orgs[cat] = org

        # Use UKM org with parallel stage (Pejabat A & B) + sequential final stage (Pejabat C)
        ukm = orgs["UKM"]
        self._req(admin_cli, "POST", "/api/users/", {"email": "sek.ukm@budiluhur.ac.id", "full_name": "Sek UKM", "password": "Password123!", "role": "kbom", "kbom_role": "sekretaris", "org_id": ukm["id"]})
        _, _, tpl = self._req(
            admin_cli,
            "POST",
            "/api/templates/",
            {"name": "Permohonan Dana Kegiatan", "code": "PD", "allowedCategories": ["HIMA", "BEM", "UKM", "Komunitas"], "body": "Permohonan dana.", "fields": ["Nama acara"]},
        )
        st, _, _ = self._req(
            admin_cli,
            "PUT",
            f"/api/workflows/{ukm['id']}/",
            {
                "isActive": True,
                "allowedTargets": [off_c["id"]],
                "stages": [
                    {"order": 1, "phase": "tahap2", "mode": "parallel", "approvers": [off_a["id"], off_b["id"]]},
                    {"order": 2, "phase": "tahap3", "mode": "sequential", "approvers": [off_c["id"]]},
                ],
            },
        )
        self.assertEqual(st, 200)

        sek_cli, _ = self._new_client()
        self._req(sek_cli, "POST", "/api/auth/login/", {"email": "sek.ukm@budiluhur.ac.id", "password": "Password123!"})
        st, _, ltr = self._req(
            sek_cli,
            "POST",
            "/api/letters/",
            {"orgId": ukm["id"], "typeId": tpl["id"], "targetId": off_c["id"], "subject": "Pentas Seni UKM", "data": {"Nama acara": "Pentas Seni UKM"}, "submit": True},
        )
        self.assertEqual(st, 201)
        self.assertEqual(len(ltr["steps"]), 2)

        # Snapshot immutability: admin modifies UKM workflow after submit, letter keeps 2 steps!
        self._req(
            admin_cli,
            "PUT",
            f"/api/workflows/{ukm['id']}/",
            {"isActive": True, "allowedTargets": [off_c["id"]], "stages": [{"order": 1, "phase": "tahap3", "mode": "sequential", "approvers": [off_c["id"]]}]},
        )
        _, _, ltr_snap = self._req(sek_cli, "GET", f"/api/letters/{ltr['id']}/")
        self.assertEqual(len(ltr_snap["steps"]), 2)
        self.assertEqual(ltr_snap["steps"][0]["mode"], "parallel")

        # Parallel stage: Pejabat A approves, step remains ACTIVE until Pejabat B also approves
        pa_cli, _ = self._new_client()
        pb_cli, _ = self._new_client()
        pc_cli, _ = self._new_client()
        self._req(pa_cli, "POST", "/api/auth/login/", {"email": "pa@budiluhur.ac.id", "password": "Password123!"})
        self._req(pb_cli, "POST", "/api/auth/login/", {"email": "pb@budiluhur.ac.id", "password": "Password123!"})
        self._req(pc_cli, "POST", "/api/auth/login/", {"email": "pc@budiluhur.ac.id", "password": "Password123!"})

        st, _, l_pa = self._req(pa_cli, "POST", f"/api/letters/{ltr['id']}/decide/", {"decision": "setuju", "note": "OK A"})
        self.assertEqual(st, 200)
        self.assertEqual(l_pa["steps"][0]["status"], "ACTIVE")

        # Pejabat B requests REVISI -> letter becomes REVISI -> Secretary resubmits
        st, _, l_rev = self._req(pb_cli, "POST", f"/api/letters/{ltr['id']}/decide/", {"decision": "revisi", "rejectCategory": "format", "note": "Perbaiki rincian anggaran"})
        self.assertEqual(st, 200)
        self.assertEqual(l_rev["status"], "REVISI")

        st, _, _ = self._req(sek_cli, "PATCH", f"/api/letters/{ltr['id']}/", {"subject": "Pentas Seni UKM (Revisi 1)"})
        self.assertEqual(st, 200)
        st, _, l_resub = self._req(sek_cli, "POST", f"/api/letters/{ltr['id']}/submit/", {})
        self.assertEqual(st, 200)
        self.assertEqual(l_resub["status"], "MENUNGGU_PERSETUJUAN")

        # Pejabat A & B approve parallel stage, then Pejabat C rejects (TOLAK) -> DITOLAK
        self._req(pa_cli, "POST", f"/api/letters/{ltr['id']}/decide/", {"decision": "setuju", "note": "Setuju"})
        st, _, l_p2 = self._req(pb_cli, "POST", f"/api/letters/{ltr['id']}/decide/", {"decision": "setuju", "note": "Setuju"})
        self.assertEqual(st, 200)
        self.assertEqual(l_p2["steps"][0]["status"], "APPROVED")
        self.assertEqual(l_p2["steps"][1]["status"], "ACTIVE")

        st, _, l_rej = self._req(pc_cli, "POST", f"/api/letters/{ltr['id']}/decide/", {"decision": "tolak", "rejectCategory": "substansi", "note": "Jadwal bentrok ujian"})
        self.assertEqual(st, 200)
        self.assertEqual(l_rej["status"], "DITOLAK")

        # Replacement letter (supersedes) linking to rejected letter
        st, _, l_rep = self._req(
            sek_cli,
            "POST",
            "/api/letters/",
            {
                "orgId": ukm["id"],
                "typeId": tpl["id"],
                "targetId": off_c["id"],
                "supersedesId": ltr["id"],
                "subject": "Pentas Seni UKM (Pengganti)",
                "data": {"Nama acara": "Pentas Seni UKM"},
                "submit": True,
            },
        )
        self.assertEqual(st, 201)
        self.assertEqual(l_rep["supersedesId"], ltr["id"])

        # Email outbox logs created for workflow notifications
        st, _, email_logs = self._req(admin_cli, "GET", "/api/email-logs/")
        self.assertEqual(st, 200)
        self.assertGreaterEqual(len(email_logs), 1)

    def test_readonly_storage_fallback_and_healthz_probe(self) -> None:
        from run_preview import _parse_env_port, _resolve_writable_storage

        st, _, h1 = self._req(self._new_client()[0], "GET", "/health")
        self.assertEqual(st, 200)
        self.assertEqual(h1["status"], "ok")

        st, _, h2 = self._req(self._new_client()[0], "GET", "/healthz")
        self.assertEqual(st, 200)
        self.assertEqual(h2["status"], "ok")

        with unittest.mock.patch("run_preview._dir_is_writable", return_value=False):
            db_p, up_p = _resolve_writable_storage(Path("/nonexistent_ro/kometa.sqlite"), Path("/nonexistent_ro/uploads"))
            self.assertIn("kometa_storage", str(db_p))
            self.assertIn("kometa_storage", str(up_p))

        with unittest.mock.patch.dict("os.environ", {"PORT": ""}, clear=False):
            self.assertEqual(_parse_env_port(3000), 3000)
        with unittest.mock.patch.dict("os.environ", {"PORT": "8080"}, clear=False):
            self.assertEqual(_parse_env_port(3000), 8080)

    def test_bootstrap_secret_guard_and_minimal_health_payload(self) -> None:
        cli, _ = self._new_client()
        st, _, health = self._req(cli, "GET", "/api/health/")
        self.assertEqual(st, 200)
        self.assertEqual(health, {"status": "ok", "database": True})
        self.assertNotIn("engine", health)

        with unittest.mock.patch.dict("os.environ", {"ADMIN_BOOTSTRAP_SECRET": "top-secret-bootstrap"}, clear=False):
            st, _, bs = self._req(cli, "GET", "/api/auth/bootstrap-status/")
            self.assertEqual(st, 200)
            self.assertTrue(bs["bootstrapSecretRequired"])

            # Missing or wrong secret MUST be denied 403
            st, _, _ = self._req(
                cli,
                "POST",
                "/api/auth/bootstrap-admin/",
                {"email": "admin@budiluhur.ac.id", "full_name": "Admin", "password": "Password123!"},
            )
            self.assertEqual(st, 403)
            st, _, _ = self._req(
                cli,
                "POST",
                "/api/auth/bootstrap-admin/",
                {"email": "admin@budiluhur.ac.id", "full_name": "Admin", "password": "Password123!"},
                headers={"X-Bootstrap-Secret": "wrong-secret"},
            )
            self.assertEqual(st, 403)

            # Valid secret succeeds once and locks permanently
            st, _, _ = self._req(
                cli,
                "POST",
                "/api/auth/bootstrap-admin/",
                {"email": "admin@budiluhur.ac.id", "full_name": "Admin", "password": "Password123!"},
                headers={"X-Bootstrap-Secret": "top-secret-bootstrap"},
            )
            self.assertEqual(st, 201)


if __name__ == "__main__":
    unittest.main()
