# Laporan Kesiapan Produksi — KOMETA (`DEPLOYMENT_READINESS.md`)

Dokumen ini merangkum status kesiapan produksi **KOMETA** sesuai arsitektur target:

- **Backend**: Python 3.11 + Django 5.2 + Django REST Framework + Waitress (`127.0.0.1:8000` di Windows)
- **Database**: XAMPP MariaDB 10.11 Lokal (`127.0.0.1:3307`, `DB_NAME=kometa_db`, `DB_USER=kometa_django`)
- **Frontend**: HTML5 + CSS3 + Vanilla JavaScript Statis (`https://kometa.DOMAIN-UTAMA` di Vercel)
- **Ingress Backend**: Cloudflare Named Tunnel (`https://api.kometa.DOMAIN-UTAMA` -> `http://127.0.0.1:8000`)

---

## Ringkasan Status Audit (Standar Status: `PASS` / `PARTIAL` / `NOT TESTED`)

| # | Komponen / Aspek Pengujian | Status | Bukti & Batasan Verifikasi |
| :- | :--- | :--- | :--- |
| 1 | **Standarisasi Port MariaDB `3307` & `kometa_db`** | **PASS** | Seluruh konfigurasi (`backend/.env.example`, `backend/config/settings/base.py`, `backend/scripts/check_mariadb.py`, `database/mariadb/01_init.sql`, `database/database_documentation.md`, skrip Windows PowerShell, `.github/workflows/ci.yml`, dan dokumentasi) membaca `DB_PORT` dari environment/`.env` dengan default `3307` dan `DB_NAME=kometa_db`. Audit `grep -rn "3306"` hanya menyisakan mapping container internal Docker `3307:3306` di `.github/workflows/ci.yml`. |
| 2 | **Validasi Koneksi, Migrasi, FK, Backup & Restore pada XAMPP MariaDB 10.11 (`127.0.0.1:3307`)** | **NOT TESTED** *(pada server MariaDB nyata)* / **PARTIAL** *(via preflight unit test & preview SQLite)* | Server `mariadb`/XAMPP, driver `MySQLdb`, `mysqldump`, dan runtime Django tidak terpasang di container Linux ini sehingga koneksi TCP/auth/migrasi/FK/transaksi/backup/restore terhadap **XAMPP MariaDB 10.11 (`127.0.0.1:3307`)** belum dijalankan dan wajib dieksekusi di laptop Windows pemilik. `backend/tests/test_check_mariadb.py` (5/5 test) memverifikasi parser versi `>= 10.11` dan pembacaan `DB_PORT=3307` dengan mock, sedangkan test SQLite tidak diklaim sebagai bukti MariaDB. |
| 3 | **Fidelitas Prototype14, Alur Bisnis KBOM, QR, PDF, & Analitik** | **PASS** | Diuji melalui `test_preview_server.py` (2/2 test) dan headless Chromium (`playwright-cli` pada `1440x900` dan `390x844`): seluruh 4 kategori KBOM (`HIMA`, `BEM`, `UKM`, `Komunitas`), persetujuan sequential & parallel, snapshot workflow, `REVISI` + pengajuan ulang, `TOLAK`, surat pengganti (`supersedes`), QR tahap (`SG-*`) + QR final (`KM-*`), PDF, export XLSX, EmailLog, dan bentrok fasilitas (`400`/`hasConflict`) lulus dengan 0 horizontal overflow di mobile. |
| 4 | **Keamanan Autentikasi HttpOnly JWT, Multi-Tab, Reload, Reopen & Origin** | **PASS** *(lokal & header simulasi)* / **PARTIAL** *(lintas subdomain live)* | Diuji di Chromium: bootstrap admin zero-seed, cookie `HttpOnly` (`kometa_access`, `kometa_refresh`), 0 token di `localStorage`/`sessionStorage`, sesi persisten lintas reload, lintas tab, dan simulasi tutup/buka ulang browser (`storageState`), logout mencabut token dan mengarahkan balik ke `/login.html`. `run_preview.py` & Django `authentication.py` menolak `Origin` tak tepercaya (`403`) dan menerbitkan `SameSite=None; Secure` saat `X-Forwarded-Proto: https`. |
| 5 | **Frontend Production API Config & Error Handling** | **PASS** | Seluruh halaman HTML memuat `/assets/js/core/kometa-config.js` sebelum modul lain (`/api` lokal; `https://api.kometa.DOMAIN-UTAMA/api` otomatis di non-lokal). Diuji via `node --test tests/frontend_api_config.test.mjs` (3/3 pass) untuk `401` refresh, `403`, supresi HTML `502`/`503`, dan kegagalan jaringan. |
| 6 | **GitHub Actions CI (`.github/workflows/ci.yml`)** | **PARTIAL** | File workflow memuat seluruh tahapan wajib (compile Python, Django checks, `node --check` JS, `frontend_api_config.test.mjs`, preview tests, `test_check_mariadb.py`, serta job terpisah `mariadb:10.11` di `127.0.0.1:3307`). Namun, container ini tidak memiliki `.git` maupun akses API GitHub sehingga status run terbaru di GitHub Actions tidak dapat diambil langsung dari server GitHub. |
| 7 | **Cloudflare Named Tunnel (`api.kometa.DOMAIN-UTAMA`)** | **PARTIAL** | Template YAML (`deployment/cloudflare/tunnel-config.example.yml`, `backend/cloudflared-config.example.yml`) dan skrip service (`install-cloudflare-service.ps1`) hanya mengekspos `http://127.0.0.1:8000` dengan fallback `404` dan tidak pernah mengekspos MariaDB `3307`. Pembuatan tunnel nyata, DNS CNAME, dan eksekusi service tetap membutuhkan akun Cloudflare di laptop pemilik. |
| 8 | **Skrip Startup & Operasional Windows (`deployment/windows/`)** | **PARTIAL** *(skrip lengkap)* / **NOT TESTED** *(eksekusi PowerShell Windows)* | `start-all.ps1` menjalankan 6 langkah berurutan (preflight MariaDB port `DB_PORT`/3307 -> Django check -> Waitress `127.0.0.1:8000` -> local health check -> Cloudflare Named Tunnel -> public health check). Eksekusi langsung `pwsh`/Waitress/`cloudflared` belum dijalankan di container Linux. |

---

## Ringkasan Pengujian Otomatis di Container

- `python3 backend/scripts/verify_build.py` — **PASS** (Python compile + JS syntax check + nol artefak React/TS/Express).
- `python3 backend/scripts/lint_project.py` — **PASS** (`0 errors`, termasuk pemeriksaan AST Python, JS syntax, dan larangan token di Web Storage).
- `node --test tests/frontend_api_config.test.mjs` — **PASS** (`3/3` subtests).
- `KOMETA_QUIET_LOG=1 python3 -m unittest discover -s backend/tests -p "test_preview*.py" -v` — **PASS** (`2/2` E2E tests pada Preview server + Origin security).
- `python3 -m unittest backend/tests/test_check_mariadb.py -v` — **PASS** (`5/5` preflight tests, port default `3307`, override env `DB_PORT`, dan mock koneksi MariaDB `10.11`).
- Browser E2E (`playwright-cli` Chromium headless `1440x900` & `390x844`) — **PASS**.
- `compile_applet` & `lint_applet` — Dijalankan sebagai verifikasi akhir applet.

---

## Daftar Pekerjaan yang Wajib Dijalankan di Laptop Pemilik (Windows + XAMPP + Cloudflare + Vercel)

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
4. **Pasang & Uji Cloudflare Named Tunnel (`api.kometa.DOMAIN-UTAMA`) + Startup 6 Tahap**:
   ```powershell
   cloudflared tunnel login
   cloudflared tunnel create kometa-backend
   cloudflared tunnel route dns kometa-backend api.kometa.DOMAIN-UTAMA
   # Salin deployment/cloudflare/tunnel-config.example.yml ke %USERPROFILE%\.cloudflared\config.yml & isi UUID asli
   .\deployment\windows\install-cloudflare-service.ps1   # Run PowerShell as Administrator
   .\deployment\windows\start-all.ps1
   ```
5. **Deploy `frontend/` ke Vercel & Uji Lintas Jaringan**:
   - Deploy direktori `frontend/` ke `https://kometa.DOMAIN-UTAMA`, buka dari perangkat berbeda & jaringan seluler, lakukan Bootstrap Admin pertama, lalu cek log run GitHub Actions di tab **Actions** pada repository GitHub setelah push.
