# Laporan Kesiapan Produksi — KOMETA (`DEPLOYMENT_READINESS.md`)

Dokumen ini mencatat status kesiapan deployment aplikasi **KOMETA** sesuai arsitektur target:

- **Backend**: Python 3.11 + Django 5.2 + Django REST Framework + Waitress (`127.0.0.1:8000` pada Windows)
- **Database**: XAMPP MariaDB 10.11 (`django.db.backends.mysql`)
- **Frontend**: HTML5 + CSS3 + Vanilla JavaScript (statis di Vercel, contoh `https://kometa.DOMAIN-UTAMA`)
- **Ingress Backend**: Cloudflare Named Tunnel (`https://api.kometa.DOMAIN-UTAMA` -> `http://127.0.0.1:8000`)

---

## Ringkasan Status 8 Aspek Utama

| # | Aspek Audit | Status | Rincian Verifikasi & Bukti Teknis |
| :- | :--- | :--- | :--- |
| 1 | **Fidelitas UI & Alur Prototype14** | **Passed** | Diuji via Chromium headless (`playwright-cli`) pada `1440x900` dan `390x844` (login/bootstrap, dasbor analitik + perbaikan posisi filter, wizard surat, detail surat + QR per tahap + tab `Semua`/`Lembar 1`/`Lembar 2`/`Lembar 3`, verifikasi QR publik, 0 horizontal overflow di mobile). |
| 2 | **Frontend Production API Config & Error Handling** | **Passed** | Seluruh 17 halaman HTML memuat `/assets/js/core/kometa-config.js` sebelum modul JS; `/api` dipakai lokal dan `https://api.kometa.DOMAIN-UTAMA/api` dipakai otomatis saat non-lokal. Teruji lewat `node --test tests/frontend_api_config.test.mjs` (3/3 pass) untuk skenario `401` refresh + redirect, `403` tanpa logout, supresi body HTML proxy `502`/`503`, dan kegagalan jaringan. |
| 3 | **Keamanan HttpOnly JWT & Proteksi Origin** | **Passed** | Token `access` & `refresh` tidak pernah dikirim dalam body JSON maupun disimpan di `localStorage`/`sessionStorage`; cookie memakai `HttpOnly`, rotasi `JTI`, dan pencabutan saat logout. `validate_cookie_request_origin` menolak origin lintas domain tak tepercaya pada method tulis (`403`). |
| 4 | **Hardening Django Production & Waitress** | **Passed (Konfigurasi) / Not Tested in Container (Runtime Waitress & Django Live)** | `DEBUG=False`, secret via environment, `ALLOWED_HOSTS`, `X_FRAME_OPTIONS = "DENY"`, `SECURE_REFERRER_POLICY`, `LOGGING` ke `backend/logs/kometa.log`, dan `/api/health/` yang menyembunyikan detail eksepsi DB (HTTP 503 aman). Waitress + paket Python `django` tidak terpasang di container Linux preview, sehingga eksekusi `waitress-serve` wajib dijalankan di host Windows target. |
| 5 | **Kompatibilitas XAMPP MariaDB 10.11 & Migrasi** | **Not Tested in Container (Tested on Preview SQLite; MariaDB Requires Windows Host)** | Pengaturan MariaDB (`django.db.backends.mysql`, `utf8mb4`, `STRICT_TRANS_TABLES`, port `3306`) serta seluruh migrasi tersedia di repo, tetapi server `mariadb`/`mysql` dan driver `mysqlclient` tidak terpasang di container Linux sehingga `manage.py check --database default` dan `migrate --check` terhadap MariaDB 10.11 wajib dijalankan di Windows/XAMPP target. |
| 6 | **Cloudflare Named Tunnel (`api.kometa.DOMAIN-UTAMA`)** | **Passed (Template & Dokumentasi) / Requires Owner Configuration** | Seluruh template YAML & panduan telah distandarkan (`kometa.DOMAIN-UTAMA` & `api.kometa.DOMAIN-UTAMA` -> `http://127.0.0.1:8000`, port `3306` tidak pernah diekspos, tanpa UUID atau kredensial palsu). Eksekusi `cloudflared tunnel create` dan DNS CNAME tetap memerlukan akun Cloudflare pemilik domain. |
| 7 | **Skrip Operasional Windows PowerShell (`deployment/windows/`)** | **Passed (Artefak Dibuat) / Not Tested in Container** | Seluruh 8 skrip PowerShell tersedia (`start-backend.ps1`, `stop-backend.ps1`, `start-cloudflare.ps1`, `stop-cloudflare.ps1`, `install-cloudflare-service.ps1`, `health-check.ps1`, `backup-database.ps1`, `restore-database.ps1`). Runtime `pwsh`/Windows Services belum diuji di container Linux. |
| 8 | **Resiliensi Email, SMTP & Celery Worker** | **Passed (Kode & Penanganan Error) / Requires Owner Configuration** | `EmailLogRetryView` menangani kegagalan koneksi broker/Redis dengan menandai `EmailLog` berstatus `FAILED` dan mengembalikan HTTP `503` aman tanpa crash. Kredensial SMTP dan layanan Redis Windows harus diisi oleh administrator di `.env`. |

---

## Hasil Pemeriksaan Otomatis di Container

- `python3 backend/scripts/verify_build.py` — **Passed** (verifikasi struktur Python + Pure HTML5/CSS3/Vanilla JS, bebas React/TS/Express).
- `python3 backend/scripts/lint_project.py` — **Passed** (`0 errors`).
- `KOMETA_QUIET_LOG=1 python3 -m unittest discover -s backend/tests -p "test_preview*.py" -v` — **Passed** (`test_full_end_to_end_lifecycle_and_cookie_security`).
- `node --test tests/frontend_api_config.test.mjs` — **Passed** (3/3 subtests).
- `compile_applet` & `lint_applet` — Dijalankan sebagai verifikasi akhir applet.

---

## Daftar Periksa Pemilik Sistem Sebelum Go-Live (Windows + XAMPP + Cloudflare + Vercel)

1. **Siapkan Environment Produksi Backend (`backend/.env`)**:
   - Salin `backend/.env.example` ke `backend/.env`.
   - Isi `DJANGO_SECRET_KEY` (nilai acak >= 50 karakter), kredensial MariaDB (`DB_NAME=kometa_db`, `DB_USER`, `DB_PASSWORD`, `DB_HOST=127.0.0.1`, `DB_PORT=3306`), `ALLOWED_HOSTS`, `FRONTEND_URL=https://kometa.DOMAIN-UTAMA`, serta kredensial SMTP nyata.
2. **Siapkan Database XAMPP MariaDB 10.11**:
   - Jalankan MariaDB pada XAMPP Control Panel, buat database `kometa_db` (`utf8mb4_unicode_ci`).
   - Jalankan:
     ```powershell
     python manage.py check --database default
     python manage.py showmigrations
     python manage.py migrate
     python manage.py migrate --check
     python manage.py test
     ```
3. **Jalankan Backend Waitress (Windows)**:
   - Pastikan server hanya listen di `127.0.0.1:8000` dengan `.\deployment\windows\start-backend.ps1` atau `waitress-serve --host=127.0.0.1 --port=8000 config.wsgi:application`.
4. **Konfigurasi Cloudflare Named Tunnel**:
   - Autentikasi `cloudflared tunnel login`, buat tunnel `kometa-api`, salin `deployment/cloudflare/tunnel-config.example.yml` dengan UUID tunnel asli + path credentials JSON yang benar, lalu pasang layanan Windows via `.\deployment\windows\install-cloudflare-service.ps1`.
   - Verifikasi port `3306` MariaDB tidak memiliki ingress publik di konfigurasi Cloudflare.
5. **Deploy Frontend ke Vercel & Buat Admin Pertama**:
   - Deploy direktori `frontend/` ke Vercel dan hubungkan domain `https://kometa.DOMAIN-UTAMA` (sesuaikan `PRODUCTION_API_BASE` di `frontend/assets/js/core/kometa-config.js` dan `frontend/assets/js/core/config.js` bila menggunakan domain khusus selain `DOMAIN-UTAMA`).
   - Buka `https://kometa.DOMAIN-UTAMA/login.html` dan selesaikan form **Setup Pertama Kali** (atau jalankan `python manage.py createsuperuser` di server) sebelum membuka akses ke organisasi KBOM.
6. **Jadwalkan Backup Otomatis**:
   - Daftarkan `.\deployment\windows\backup-database.ps1` pada Windows Task Scheduler dan uji pemulihan berkala menggunakan `.\deployment\windows\restore-database.ps1`.
