# Laporan Kesiapan Produksi — KOMETA (`DEPLOYMENT_READINESS.md`)

Dokumen ini merangkum status kesiapan produksi **KOMETA** sesuai arsitektur target:

- **Backend**: Python 3.11 + Django 5.2 + Django REST Framework + Waitress (`127.0.0.1:8000` di Windows)
- **Database**: XAMPP MariaDB 10.11 Lokal (`127.0.0.1:3307`, `DB_NAME=kometa_db`, `DB_USER=kometa_django`)
- **Frontend**: HTML5 + CSS3 + Vanilla JavaScript Statis (`https://YOUR-VERCEL-PROJECT.vercel.app` di Vercel)
- **Ingress Backend**: Tailscale Funnel (`https://YOUR-TAILSCALE-HOSTNAME.ts.net/` -> `http://127.0.0.1:8000`)

---

## Ringkasan Status Audit (Standar Status: `PASS` / `PARTIAL` / `NOT TESTED`)

| # | Komponen / Aspek Pengujian | Status | Bukti & Batasan Verifikasi |
| :- | :--- | :--- | :--- |
| 1 | **Standarisasi Port MariaDB `3307` & `kometa_db`** | **PASS** | Seluruh konfigurasi (`backend/.env.example`, `backend/config/settings/base.py`, `backend/scripts/check_mariadb.py`, `database/mariadb/01_init.sql`, `database/database_documentation.md`, skrip Windows PowerShell, `.github/workflows/ci.yml`, dan dokumentasi) membaca `DB_PORT` dari environment/`.env` dengan default `3307` dan `DB_NAME=kometa_db`. Audit `grep -rn "3306"` hanya menyisakan mapping container internal Docker `3307:3306` di `.github/workflows/ci.yml`. |
| 2 | **Validasi Koneksi, Migrasi, FK, Backup & Restore pada XAMPP MariaDB 10.11 (`127.0.0.1:3307`)** | **NOT TESTED** *(pada server MariaDB nyata)* / **PARTIAL** *(via preflight unit test & preview SQLite)* | Server `mariadb`/XAMPP, driver `MySQLdb`, `mysqldump`, dan runtime Django tidak terpasang di container Linux ini sehingga koneksi TCP/auth/migrasi/FK/transaksi/backup/restore terhadap **XAMPP MariaDB 10.11 (`127.0.0.1:3307`)** belum dijalankan dan wajib dieksekusi di laptop Windows pemilik. `backend/tests/test_check_mariadb.py` (5/5 test) memverifikasi parser versi `>= 10.11` dan pembacaan `DB_PORT=3307` dengan mock, sedangkan test SQLite tidak diklaim sebagai bukti MariaDB. |
| 3 | **Fidelitas Prototype14, Alur Bisnis KBOM, QR, PDF, & Analitik** | **PASS** | Diuji melalui `test_preview_server.py` (4/4 test) dan headless Chromium (`playwright-cli` pada `1440x900` dan `390x844`): seluruh 4 kategori KBOM (`HIMA`, `BEM`, `UKM`, `Komunitas`), persetujuan sequential & parallel, snapshot workflow, `REVISI` + pengajuan ulang, `TOLAK`, surat pengganti (`supersedes`), QR tahap (`SG-*`) + QR final (`KM-*`), PDF, export XLSX, EmailLog, dan bentrok fasilitas (`400`/`hasConflict`) lulus dengan 0 horizontal overflow di mobile. |
| 4 | **Keamanan Autentikasi HttpOnly JWT, Bootstrap Guard, & Origin** | **PASS** *(lokal & header simulasi)* / **NOT TESTED** *(lintas situs `*.vercel.app` ↔ `*.ts.net` nyata)* | Cookie `HttpOnly` (`kometa_access`, `kometa_refresh`), 0 token di `localStorage`/`sessionStorage`, guard `ADMIN_BOOTSTRAP_SECRET` (`hmac.compare_digest`), `USE_X_FORWARDED_HOST` opt-in (`False` default), dan payload minimal `/api/health/`. Risiko pemblokiran third-party cookie di Safari/Firefox/Incognito wajib diuji langsung pada domain live. |
| 5 | **Frontend Production API Config & Error Handling** | **PASS** | Seluruh halaman HTML memuat `/assets/js/core/kometa-config.js` sebelum modul lain (`/api` lokal; `PRODUCTION_API_BASE` default `''` tanpa hostname hardcoded dan melempar `ApiError` eksplisit jika belum dikonfigurasi lewat `<meta name="kometa-api-base">` / `window.KOMETA_CONFIG.apiBase`). Diuji via `node --test tests/frontend_api_config.test.mjs` (3/3 pass). |
| 6 | **GitHub Actions CI (`.github/workflows/ci.yml`)** | **PARTIAL** | File workflow memuat seluruh tahapan wajib (compile Python, Django checks, `node --check` JS, `frontend_api_config.test.mjs`, preview tests, `test_check_mariadb.py`, serta job terpisah `mariadb:10.11` di `127.0.0.1:3307` dengan `BACKEND_URL=https://backend.example.com` dan `ADMIN_BOOTSTRAP_SECRET` terisolasi). Namun, container ini tidak memiliki `.git` maupun akses API GitHub sehingga status run terbaru belum dapat diambil dari server GitHub. |
| 7 | **Tailscale Funnel (`https://YOUR-TAILSCALE-HOSTNAME.ts.net/`)** | **NOT TESTED** *(live)* / **PARTIAL** *(skrip & dokumentasi siap)* | Skrip `backend/scripts/start_tailscale_funnel.ps1` hanya mengekspos port `8000` (menolak port `3307`/`3306`), mewajibkan switch opt-in `-ConfirmEnable`, dan membaca URL aktual dari CLI tanpa menebak/tanpa auth key. Aktivasi Funnel nyata, HTTPS Certificates, dan uji publik wajib dijalankan manual oleh pemilik proyek. |
| 8 | **Skrip Startup & Operasional Windows (`backend/scripts/`, `deployment/windows/`)** | **PARTIAL** *(skrip lengkap)* / **NOT TESTED** *(eksekusi PowerShell Windows)* | `check-prerequisites.ps1`, `start-backend.ps1`, `health-check.ps1`, `start-all.ps1` (tidak mengaktifkan Funnel otomatis), dan `stop-all.ps1` (hanya menghentikan proses PID-tracked) sudah lengkap, termasuk penghapusan skrip Cloudflare usang. Eksekusi langsung PowerShell/Waitress/`tailscale` belum dijalankan di container Linux. |

---

## Ringkasan Pengujian Otomatis di Container

- `python3 backend/scripts/verify_build.py` — **PASS** (Python compile + JS syntax check + nol artefak React/TS/Express).
- `python3 backend/scripts/lint_project.py` — **PASS** (`0 errors`, termasuk pemeriksaan AST Python, JS syntax, dan larangan token di Web Storage).
- `node --test tests/frontend_api_config.test.mjs` — **PASS** (`3/3` subtests).
- `KOMETA_QUIET_LOG=1 python3 -m unittest discover -s backend/tests -p "test_preview*.py" -v` — **PASS** (`4/4` E2E & security tests pada Preview server, termasuk guard `ADMIN_BOOTSTRAP_SECRET` dan minimal `/api/health/`).
- `python3 -m unittest backend/tests/test_check_mariadb.py -v` — **PASS** (`5/5` preflight tests, port default `3307`, override env `DB_PORT`, dan mock koneksi MariaDB `10.11`).
- Browser E2E (`playwright-cli` Chromium headless `1440x900` & `390x844`) — **PASS**.
- `compile_applet` & `lint_applet` — Dijalankan sebagai verifikasi akhir applet.

---

## Daftar Pekerjaan yang Wajib Dijalankan di Laptop Pemilik (Windows + XAMPP + Tailscale Funnel + Vercel)

1. **Aktifkan XAMPP MariaDB 10.11 di Port `3307`**:
   - Pastikan service MySQL/MariaDB XAMPP listen pada `127.0.0.1:3307` (`my.ini` -> `port=3307`) dan jalankan `database/mariadb/01_init.sql` melalui phpMyAdmin (ganti password user `kometa_django`).
2. **Lengkapi `backend/.env` & Uji MariaDB + Django Nyata**:
   ```powershell
   cd backend
   copy .env.example .env
   # Isi DJANGO_SECRET_KEY, JWT_SECRET, QR_HMAC_SECRET, DB_PASSWORD, DB_PORT=3307, FRONTEND_URL, BACKEND_URL, SMTP_*
   python scripts/check_mariadb.py
   python manage.py check --database default
   python manage.py migrate
   python manage.py init_reference_data
   python manage.py migrate --check
   python manage.py test tests.test_kometa_e2e tests.test_check_mariadb
   ```
3. **Uji Backup & Restore Nyata terhadap `kometa_db` (`127.0.0.1:3307`)**:
   ```powershell
   .\deployment\windows\backup-database.ps1
   .\deployment\windows\restore-database.ps1 -SqlFile .\database\backups\<file_backup>.sql -ConfirmText RESTORE-KOMETA
   ```
4. **Jalankan Backend Lokal & Aktifkan Tailscale Funnel secara Manual**:
   ```powershell
   .\deployment\windows\start-all.ps1
   # Lalu, bila ingin membuka akses publik secara manual:
   tailscale up
   .\backend\scripts\start_tailscale_funnel.ps1 -ConfirmEnable
   ```
   *(Panduan lengkap: `docs/tailscale-setup-guide.md`, `docs/TAILSCALE_DEPLOYMENT.md`, & `docs/TAILSCALE_TROUBLESHOOTING.md`.)*
5. **Deploy `frontend/` ke Vercel & Uji Lintas Jaringan**:
   - Deploy direktori `frontend/` ke Vercel (`https://YOUR-VERCEL-PROJECT.vercel.app`), isi domain Vercel asli tersebut ke `FRONTEND_URL`, `CORS_ALLOWED_ORIGINS`, dan `CSRF_TRUSTED_ORIGINS` di `backend/.env`, buka dari perangkat berbeda & jaringan seluler, lakukan Bootstrap Admin pertama, lalu cek log run GitHub Actions di tab **Actions** setelah push branch `feature/tailscale-deployment`.
