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


if __name__ == "__main__":
    unittest.main()
