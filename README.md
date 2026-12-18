# KOMETA — Sistem Korespondensi & Administrasi Organisasi Kemahasiswaan
**Universitas Budi Luhur**

Aplikasi web full-stack multi-user untuk pengelolaan surat kemahasiswaan, birokrasi persetujuan berjenjang per kategori KBOM (`Himpunan`, `BEM Fakultas`, `UKM`, `Komunitas`), tanda tangan QR per pejabat & verifikasi publik kriptografis HMAC-SHA256, notifikasi email outbox otomatis berbasis giliran aktif, kalender peminjaman fasilitas, audit log immutable, serta analitik eksekutif dengan ekspor PDF & Excel (`.xlsx`).

---

## Arsitektur Sistem (Capstone Stack)

1. **Frontend (`frontend/`)**: **HTML5 + CSS3 + Vanilla JavaScript (ES Modules)** murni (tanpa React, TypeScript, JSX/TSX, atau Vite) — siap deploy statis di **Vercel** (`frontend/vercel.json`) untuk desktop dan smartphone.
2. **Backend (`backend/`)**: **Python + Django 5.2 + Django REST Framework + SimpleJWT (`HttpOnly` Cookies + `RevokedToken`)** — terhubung ke **XAMPP MariaDB 10.11** lokal (`127.0.0.1:3307`, `kometa_db`) dan diekspos aman via **HTTPS Tailscale Funnel** (`https://jaler.tail5fa615.ts.net/` -> `http://127.0.0.1:8000`).
   - Untuk live preview tanpa instalasi Django/MariaDB, tersedia pure-Python stdlib server `backend/run_preview.py` dengan paritas API, skema SQLite, dan `HttpOnly` cookie revocation.
3. **Database (`database/`)**: **XAMPP MariaDB Server 10.11** (dikelola via **phpMyAdmin**), database **`kometa`**, user khusus **`kometa_django`**.

```text
KOMETA/
├── frontend/                  # HTML5 + CSS3 + Vanilla JS ES Modules siap deploy statis ke Vercel
│   ├── index.html, login.html, dashboard.html, kalender.html, notifikasi.html, pengaturan.html, audit-log.html
│   ├── surat/{daftar,buat,detail}.html
│   ├── admin/{pengguna,organisasi,template,workflow,analytics}.html
│   ├── pejabat/persetujuan.html
│   ├── verifikasi/index.html
│   ├── assets/{css,js/{core,pages,vendor}}/
│   ├── services/api.js
│   └── vercel.json
├── backend/                   # Aplikasi Python Django 5.2 + DRF + SimpleJWT HttpOnly + pure-Python preview runtime
├── deployment/windows/        # Skrip startup, health-check, backup & restore MariaDB 3307 Windows
├── deployment/cloudflare/     # Arsip lama (deprecated) — digantikan Tailscale Funnel
├── database/                  # Mermaid ERD, SQL inisialisasi XAMPP MariaDB 10.11 (`kometa_db`), dokumentasi
├── docs/                      # Dokumentasi migrasi, Tailscale Funnel, MariaDB, Vercel, API, QR, testing
├── README.md
└── KOMETA_DEPLOYMENT_CHECKLIST.md
```

---

## Quick Start (XAMPP MariaDB 3307 + Django + Tailscale Funnel + Vercel)

1. **Siapkan XAMPP MariaDB 10.11 `kometa` di phpMyAdmin / MariaDB CLI**: lihat [`docs/database_mariadb_local.md`](docs/database_mariadb_local.md) dan jalankan `database/mariadb/01_init.sql` (setelah mengganti password).
2. **Konfigurasi & Jalankan Backend Django**:
   ```bash
   cd backend
   python -m venv .venv
   # Windows: .venv\Scripts\activate  |  macOS/Linux: source .venv/bin/activate
   pip install -r requirements.txt
   cp .env.example .env
   # Edit .env: isi DB_PASSWORD, DJANGO_SECRET_KEY, JWT_SECRET, QR_HMAC_SECRET, SMTP_PASS, BACKEND_URL
   python manage.py migrate
   python manage.py init_reference_data
   # Windows: python -m waitress --host=127.0.0.1 --port=8000 config.wsgi:application
   # macOS/Linux: gunicorn config.wsgi:application --bind 127.0.0.1:8000 --workers 3
   ```
3. **Jalankan Preview Runtime (Alternatif Tanpa Django/MariaDB Lokal)**:
   ```bash
   python3 backend/run_preview.py
   ```
4. **Aktifkan Tailscale Funnel**: jalankan `.\backend\scripts\start_kometa.ps1 -Background` lalu `.\backend\scripts\start_tailscale_funnel.ps1` (atau `.\deployment\windows\start-all.ps1`). Lihat [`docs/TAILSCALE_DEPLOYMENT.md`](docs/TAILSCALE_DEPLOYMENT.md).
5. **Hubungkan Frontend Statis Vercel**: `frontend/assets/js/core/kometa-config.js` dan `config.js` otomatis memakai `https://jaler.tail5fa615.ts.net/api` di domain produksi dan `/api` di `localhost`/`127.0.0.1` (`docs/deployment_vercel.md`).

### Clean Initialization (Tanpa Akun Seed / Data Dummy)
- Database awal berisi **0 data operasional** (hanya lookup `Role` dan `OrganizationCategory`).
- Saat pertama kali dibuka, form **Setup Pertama Kali** (`POST /api/auth/bootstrap-admin/`) mengizinkan pembuatan **1 akun Administrator pertama** secara atomik (terkunci permanen setelah Admin pertama dibuat), atau jalankan `python manage.py createsuperuser`.

---

## Dokumentasi Lengkap

- [`docs/TECHNOLOGY_MIGRATION.md`](docs/TECHNOLOGY_MIGRATION.md) — Migrasi Stack (Python Django + Vanilla HTML5/CSS3/JS + HttpOnly Cookies)
- [`docs/installation.md`](docs/installation.md) — Panduan Instalasi & Menjalankan di Laptop Pribadi
- [`docs/database_mariadb_local.md`](docs/database_mariadb_local.md) — Setup XAMPP MariaDB 10.11, phpMyAdmin, Migrasi & Verifikasi Relasi
- [`docs/TAILSCALE_DEPLOYMENT.md`](docs/TAILSCALE_DEPLOYMENT.md) — Panduan Deployment Rp0 dengan Tailscale Funnel (`https://jaler.tail5fa615.ts.net/`)
- [`docs/TAILSCALE_TROUBLESHOOTING.md`](docs/TAILSCALE_TROUBLESHOOTING.md) — Troubleshooting `502`, `No serve config`, `Connection closed`, MariaDB `3307`
- [`docs/TAILSCALE_MIGRATION_AUDIT.md`](docs/TAILSCALE_MIGRATION_AUDIT.md) — Audit Lengkap Migrasi Cloudflare Tunnel -> Tailscale Funnel
- [`docs/deployment_vercel.md`](docs/deployment_vercel.md) — Deployment Frontend Statis HTML/JS ke Vercel
- [`docs/environment_variables.md`](docs/environment_variables.md) — Daftar Environment Variables Backend & Konfigurasi API Origin Frontend
- [`docs/api_documentation.md`](docs/api_documentation.md) — Spesifikasi REST API & Swagger
- [`docs/workflow_documentation.md`](docs/workflow_documentation.md) — Birokrasi KBOM, 4 Lembar Pengesahan, Sequential & Parallel
- [`docs/email_documentation.md`](docs/email_documentation.md) — Email SMTP Turn-Based & Outbox Idempotency
- [`docs/qr_documentation.md`](docs/qr_documentation.md) — QR Persetujuan Per Pejabat & Verifikasi Final HMAC-SHA256
- [`docs/testing_documentation.md`](docs/testing_documentation.md) — Suite Pengujian Otomatis, Preview Unit Test & Playwright E2E
- [`docs/troubleshooting.md`](docs/troubleshooting.md) — Penanganan Error Koneksi, CORS, Cookie HttpOnly, MariaDB & Tunnel
- [`database/database_documentation.md`](database/database_documentation.md) — ERD & Panduan Backup/Restore MariaDB
