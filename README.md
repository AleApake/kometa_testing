# KOMETA — Sistem Korespondensi & Administrasi Organisasi Kemahasiswaan
**Universitas Budi Luhur**

Aplikasi web full-stack multi-user untuk pengelolaan surat kemahasiswaan, birokrasi persetujuan berjenjang per kategori KBOM (`Himpunan`, `BEM Fakultas`, `UKM`, `Komunitas`), tanda tangan QR per pejabat & verifikasi publik kriptografis, notifikasi email otomatis berbasis giliran aktif, kalender peminjaman fasilitas, serta analitik eksekutif dengan ekspor PDF & Excel (`.xlsx`).

---

## Arsitektur Sistem

1. **Frontend (`frontend/`)**: React 19 + Vite + TypeScript — di-deploy di **Vercel** (`https://kometa-nine.vercel.app`), dapat diakses melalui laptop dan smartphone.
2. **Backend (`backend/`)**: Python + Django 5.2 + Django REST Framework + SimpleJWT — berjalan di **laptop pribadi pemilik proyek** (`127.0.0.1:8000`) dan diekspos aman via **HTTPS Cloudflare Tunnel**.
3. **Database (`database/`)**: **MariaDB Server lokal** di laptop (dikelola via **phpMyAdmin**), database **`kometa`**, user khusus **`kometa_django`**. *(Tidak menggunakan SQLite untuk produksi maupun database cloud eksternal.)*

```text
KOMETA/
├── frontend/                  # Aplikasi React + Vite + TypeScript siap deploy ke Vercel
├── backend/                   # Aplikasi Django 5.2 + DRF + SimpleJWT + Waitress/Gunicorn + cloudflared example
├── database/                  # Mermaid ERD, SQL inisialisasi MariaDB lokal (`kometa`), dokumentasi & backup
├── docs/                      # Panduan instalasi, MariaDB & phpMyAdmin, Cloudflare Tunnel, Vercel, env, API, QR, testing
├── src/ & server.ts           # Live AI Studio preview bundle
├── README.md
└── KOMETA_DEPLOYMENT_CHECKLIST.md
```

---

## Quick Start (Laptop + MariaDB + Cloudflare Tunnel + Vercel)

1. **Siapkan MariaDB `kometa` di phpMyAdmin / MariaDB CLI**: lihat [`docs/database_mariadb_local.md`](docs/database_mariadb_local.md) dan jalankan `database/mariadb/01_init.sql` (setelah mengganti password).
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
3. **Aktifkan Cloudflare Tunnel**: lihat [`docs/deployment_cloudflare_tunnel.md`](docs/deployment_cloudflare_tunnel.md).
4. **Hubungkan Frontend Vercel**: set `VITE_API_BASE_URL=https://<url-tunnel>/api` di Vercel lalu redeploy (`docs/deployment_vercel.md`).

### Clean Initialization (Tanpa Akun Seed / Data Dummy)
- Database awal berisi **0 data operasional** (hanya lookup `Role` dan `OrganizationCategory`).
- Saat pertama kali dibuka di Vercel, form **Setup Pertama Kali** (`POST /api/auth/bootstrap-admin/`) mengizinkan pembuatan **1 akun Administrator pertama** secara atomik (terkunci permanen setelah Admin pertama dibuat), atau jalankan `python manage.py createsuperuser`.

---

## Dokumentasi Lengkap

- [`docs/installation.md`](docs/installation.md) — Panduan Instalasi & Menjalankan di Laptop Pribadi
- [`docs/database_mariadb_local.md`](docs/database_mariadb_local.md) — Setup MariaDB Lokal, phpMyAdmin, Migrasi & Verifikasi Relasi
- [`docs/deployment_cloudflare_tunnel.md`](docs/deployment_cloudflare_tunnel.md) — Setup Cloudflare Tunnel (`cloudflared`) HTTPS
- [`docs/deployment_vercel.md`](docs/deployment_vercel.md) — Deployment Frontend React/Vite ke Vercel
- [`docs/environment_variables.md`](docs/environment_variables.md) — Daftar Environment Variables Backend Laptop & Vercel
- [`docs/api_documentation.md`](docs/api_documentation.md) — Spesifikasi REST API & Swagger
- [`docs/workflow_documentation.md`](docs/workflow_documentation.md) — Birokrasi KBOM, 4 Lembar Pengesahan, Sequential & Parallel
- [`docs/email_documentation.md`](docs/email_documentation.md) — Email SMTP Turn-Based & Outbox Idempotency
- [`docs/qr_documentation.md`](docs/qr_documentation.md) — QR Persetujuan Per Pejabat & Verifikasi Final
- [`docs/testing_documentation.md`](docs/testing_documentation.md) — Suite Pengujian Otomatis & Batasan Lingkungan
- [`docs/troubleshooting.md`](docs/troubleshooting.md) — Penanganan Error Koneksi, CORS, CSRF, MariaDB & Tunnel
- [`database/database_documentation.md`](database/database_documentation.md) — ERD & Panduan Backup/Restore MariaDB
