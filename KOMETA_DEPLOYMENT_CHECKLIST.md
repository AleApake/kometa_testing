# KOMETA — Checklist Revisi, Deployment & Pengujian 15 Poin

## 1. Kelengkapan Artefak & Konfigurasi
- [x] Frontend murni **HTML5 + CSS3 + Vanilla JS (ES Modules)** siap deploy statis ke Vercel (`frontend/vercel.json`, `frontend/assets/js/core/kometa-config.js`)
- [x] Zero TypeScript/React/Vite/Express di seluruh codebase (`backend/scripts/verify_build.py` & `lint_project.py`)
- [x] Backend Python + Django 5.2 + DRF dikonfigurasi untuk **XAMPP MariaDB 10.11** pada `127.0.0.1:3307` (`PyMySQL`, `waitress`, `backend/.env.example`)
- [x] Autentikasi **HttpOnly Cookie JWT** (`kometa_access`, `kometa_refresh`) + DB token revocation (`kmt_revoked_token`) tanpa penyimpanan token di `localStorage`/`sessionStorage`
- [x] Konfigurasi & SQL inisialisasi MariaDB lokal (`database/mariadb/01_init.sql` untuk database `kometa_db` & user `kometa_django`)
- [x] Konfigurasi `CORS_ALLOWED_ORIGINS` ketat (`https://YOUR-VERCEL-PROJECT.vercel.app`), `CORS_ALLOW_CREDENTIALS=True`, `CSRF_TRUSTED_ORIGINS`, `CORS_EXPOSE_HEADERS=['Content-Disposition']`, serta `X-Forwarded-Proto` untuk Tailscale Funnel
- [x] Skrip & panduan Tailscale Funnel (`backend/scripts/start_kometa.ps1`, `backend/scripts/start_tailscale_funnel.ps1`, `docs/TAILSCALE_DEPLOYMENT.md`, `docs/TAILSCALE_TROUBLESHOOTING.md`, `docs/TAILSCALE_MIGRATION_AUDIT.md`)
- [x] Zero seed data & clean initialization (tidak ada akun demo/dummy atau secret tertanam di kode)

## 2. Checklist Pengujian Wajib 15 Poin (Jalankan di Laptop + Perangkat Eksternal)
- [ ] **1.** Backend Django berjalan stabil di laptop pribadi (`127.0.0.1:8000` via `.\deployment\windows\start-all.ps1`)
- [ ] **2.** Django berhasil terhubung ke XAMPP MariaDB 10.11 lokal (`kometa_db` di `127.0.0.1:3307`) via `python scripts/check_mariadb.py` & `python manage.py check --database default`
- [ ] **3.** `python manage.py migrate` & `init_reference_data` berhasil; seluruh tabel `kmt_*` termasuk `kmt_revoked_token` & foreign key terverifikasi di phpMyAdmin
- [ ] **4.** Endpoint `http://127.0.0.1:8000/api/health/` mengembalikan `{"status": "ok", "database": true, "engine": "mysql"}`
- [ ] **5.** Tailscale Funnel aktif dan terhubung ke `http://127.0.0.1:8000` (port MariaDB `3307` TIDAK diekspos)
- [ ] **6.** Endpoint `https://YOUR-TAILSCALE-HOSTNAME.ts.net/api/health/` dapat diakses melalui HTTPS publik
- [ ] **7.** Frontend statis Vercel (`https://YOUR-VERCEL-PROJECT.vercel.app`) terhubung ke API via `window.KOMETA_CONFIG.apiBase` tanpa error CORS/CSRF/`Failed to fetch`
- [ ] **8.** Login & bootstrap Admin pertama berhasil (cookie `HttpOnly` JWT persisten lintas reload & multi-tab, 0 token di `localStorage`/`sessionStorage`)
- [ ] **9.** Logout mencabut token ke DB (`kmt_revoked_token`) dan menghapus cookie sesi dengan bersih
- [ ] **10.** Seluruh fitur master data, pengajuan surat, revisi, penolakan, surat pengganti, dan persetujuan berjenjang (sequential/parallel) berfungsi serta tersimpan di MariaDB
- [ ] **11.** QR verifikasi (per pejabat & final) terbit dan dapat diverifikasi publik di `/verifikasi`
- [ ] **12.** Upload lampiran/logo dan download dokumen PDF/lampiran berfungsi lintas perangkat
- [ ] **13.** Notifikasi in-app dan email SMTP outbox berjalan sesuai konfigurasi
- [ ] **14.** Aplikasi dapat dibuka dan dioperasikan dari smartphone maupun laptop lain
- [ ] **15.** Pengujian dilakukan melalui jaringan internet berbeda (mis. data seluler HP, bukan hanya Wi-Fi/localhost laptop)
