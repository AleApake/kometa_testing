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
- Unit & HTTP integration test pure-Python preview server (`backend/tests/test_preview_server.py`) dan validator versi MariaDB (`backend/tests/test_check_mariadb.py`):
  ```bash
  KOMETA_QUIET_LOG=1 python3 -m unittest discover -s backend/tests -p "test_preview*.py" -v
  python3 -m unittest backend/tests/test_check_mariadb.py -v
  ```

---

## 3. Browser End-to-End Verification (Playwright)

Pengujian tampilan dan alur multi-role interaktif dijalankan menggunakan `playwright-cli` pada `http://localhost:3000` (desktop `1440x900` dan mobile `390x844`), mencakup perbandingan visual terhadap `Prototype14`, bootstrap admin pada database kosong, verifikasi sesi multi-tab, refresh browser, tutup & buka ulang browser, verifikasi nol token di `localStorage`/`sessionStorage`, seluruh 4 kategori KBOM (HIMA, BEM, UKM, Komunitas), persetujuan sequential & parallel, revisi, penolakan, surat pengganti (`supersedes`), QR persetujuan & final, PDF, kalender/bentrok fasilitas, notifikasi, pengaturan, audit log, dan analitik.

---

## 4. Pipeline Otomatis GitHub Actions (`.github/workflows/ci.yml`)

Pipeline CI memisahkan pengujian menjadi tiga job independen:
1. `syntax-lint-frontend-and-preview`: Python compile & AST lint, `node --check` pada seluruh file JS/MJS, `node --test tests/frontend_api_config.test.mjs`, serta unit test preview & MariaDB version parser.
2. `django-isolated-sqlite-tests`: Menjalankan `manage.py check`, `makemigrations --check --dry-run`, `migrate --check`, dan `test_kometa_e2e` memakai SQLite in-memory terisolasi (bukan bukti kesiapan MariaDB produksi).
3. `django-mariadb-1011-tests`: Menjalankan `mariadb:10.11` service container (`kometa_db`), `scripts/check_mariadb.py`, `manage.py check --database default`, `migrate`, `init_reference_data`, `migrate --check`, serta seluruh test Django langsung pada engine **MariaDB 10.11**.

---

## 5. Pemisahan Tes yang Membutuhkan Kredensial Eksternal

| Komponen | Pengujian Otomatis Kontainer / Lokal | Pengujian Membutuhkan Lingkungan Windows / Jaringan Pemilik |
|---|---|---|
| ORM, Migrations, RBAC, Workflow, QR, PDF, Excel | Teruji via pure-Python preview runtime (`test_preview_server.py`); pipeline Django + MariaDB 10.11 tersedia di `.github/workflows/ci.yml` | `check_mariadb.py`, `migrate --check`, `check --database default`, & CRUD langsung terhadap **XAMPP MariaDB 10.11** (`127.0.0.1:3307` / `kometa_db`) di Windows |
| Email Outbox & Celery/Redis | Teruji via `test_preview_server.py` & mock SMTP/broker di `test_kometa_e2e.py` | Pengiriman inbox nyata via **Gmail SMTP** + App Password (dan Redis bila `CELERY_TASK_ALWAYS_EAGER=False`) |
| Koneksi Publik & Multi-Perangkat | Teruji via `tests/frontend_api_config.test.mjs` & `playwright-cli` di `http://localhost:3000` | Pengujian nyata **Tailscale Funnel** (`https://YOUR-TAILSCALE-HOSTNAME.ts.net/api/health/`) + **Vercel** (`https://YOUR-VERCEL-PROJECT.vercel.app`) |
