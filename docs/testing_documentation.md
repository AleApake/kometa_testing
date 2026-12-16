# Dokumentasi Pengujian (Testing) — KOMETA

Dokumen ini merangkum seluruh lapisan pengujian otomatis yang tersedia beserta cakupan dan batasan pengujian lingkungan.

---

## 1. Backend Automated Tests (Django Test Suite)

Lokasi: `backend/tests/test_kometa_e2e.py`

Menjalankan seluruh suite test Django secara lokal/CI (membutuhkan environment Python dengan `requirements.txt` terpasang):
```bash
cd backend
DJANGO_TEST_SQLITE=1 python manage.py test
```
*(Untuk menguji terhadap XAMPP MariaDB 10.11 lokal, siapkan `kometa_test` user grants lalu jalankan `python manage.py test` tanpa `DJANGO_TEST_SQLITE=1`.)*

### Skenario yang Diuji Otomatis
1. Admin bootstrap atomik (`zero-seed`) & pembuatan akun KBOM (`ketupel`, `sekretaris`, `ketua`) serta Pejabat Kampus.
2. Pengelolaan Organisasi KBOM, Unit Kampus, Template Surat, dan Workflow (`sequential` & `parallel`).
3. Autentikasi **HttpOnly Cookie JWT** (`kometa_access`, `kometa_refresh`), rotasi refresh token, serta pencabutan token persisten ke database (`RevokedToken` / `kmt_revoked_token`) saat logout.
4. Verifikasi Outbox `EmailLog`: turn-based recipient, paralel stage broadcast, serta kegagalan SMTP tidak membatalkan transaksi persetujuan.
5. Dua lapis QR HMAC-SHA256 (`ApprovalQRCode` berantai per pejabat & `FinalVerification` saat `SELESAI`) serta verifikasi publik.
6. Penolakan (`TOLAK`), revisi (`REVISI`) + pengajuan ulang, relasi `supersedes`, proteksi double approval (`400`/`409`), RBAC `403`, validasi upload file, pencegahan bentrok fasilitas, dan audit log immutable.

---

## 2. Pure-Python Preview Runtime & Build/Lint Tests

Dijalankan langsung dengan Python 3 stdlib & Node syntax check (tanpa React/TS/Vite):

- Compile check seluruh kode Python:
  ```bash
  python3 -m compileall -q backend
  ```
- Verifikasi build & larangan artefak TS/React/Express:
  ```bash
  python3 backend/scripts/verify_build.py
  ```
- Lint Python AST, ES module syntax JS (`node --check`), dan pelarangan penyimpanan token di `localStorage`/`sessionStorage`:
  ```bash
  python3 backend/scripts/lint_project.py
  ```
- Unit test konfigurasi API produksi & penanganan HTTP `401`/`403`/`502`/`503` frontend (`tests/frontend_api_config.test.mjs`):
  ```bash
  node --test tests/frontend_api_config.test.mjs
  ```
- Unit & HTTP integration test pure-Python preview server (`backend/tests/test_preview_server.py`, mencakup bootstrap admin, HttpOnly cookie login/refresh/logout revocation, RBAC, full letter lifecycle, sequential/parallel workflow, facility conflict, audit log, analytics export PDF/XLSX, dan public QR verification):
  ```bash
  KOMETA_QUIET_LOG=1 python3 -m unittest discover -s backend/tests -p "test_preview*.py" -v
  ```

---

## 3. Browser End-to-End Verification (Playwright)

Pengujian tampilan dan alur multi-role interaktif dijalankan menggunakan `playwright-cli` pada `http://localhost:3000` (desktop `1440x900` dan mobile `390x844`), mencakup perbandingan visual terhadap `Prototype14`, bootstrap admin pada database kosong, verifikasi nol token di `localStorage`/`sessionStorage`, master data, pengajuan surat + cek konflik fasilitas, persetujuan pejabat, kalender, notifikasi, pengaturan, audit log, analitik, serta verifikasi QR publik.

---

## 4. Pemisahan Tes yang Membutuhkan Kredensial Eksternal

| Komponen | Pengujian Otomatis Kontainer / Lokal | Pengujian Membutuhkan Lingkungan Windows / Jaringan Pemilik |
|---|---|---|
| ORM, Migrations, RBAC, Workflow, QR, PDF, Excel | Teruji via pure-Python preview runtime (`test_preview_server.py`) & skrip Django (`test_kometa_e2e.py` — butuh Django terpasang) | `migrate --check`, `check --database default`, & CRUD langsung terhadap **XAMPP MariaDB 10.11** (`127.0.0.1:3306`) di Windows |
| Email Outbox & Celery/Redis | Teruji via `test_preview_server.py` & mock SMTP/broker di `test_kometa_e2e.py` | Pengiriman inbox nyata via **Gmail SMTP** + App Password (dan Redis bila `CELERY_TASK_ALWAYS_EAGER=False`) |
| Koneksi Publik & Multi-Perangkat | Teruji via `tests/frontend_api_config.test.mjs` & `playwright-cli` di `http://localhost:3000` | Pengujian nyata **Cloudflare Named Tunnel** (`https://api.kometa.DOMAIN-UTAMA`) + **Vercel** (`https://kometa.DOMAIN-UTAMA`) |
