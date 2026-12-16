# KOMETA — Checklist Revisi, Deployment & Pengujian 15 Poin

## 1. Kelengkapan Artefak & Konfigurasi
- [x] Frontend React + Vite + TypeScript siap deploy ke Vercel (`frontend/vercel.json`, `frontend/.env.example`)
- [x] Teks halaman login diperbarui sesuai permintaan tanpa mengubah elemen visual lainnya
- [x] Backend Django + DRF dikonfigurasi untuk laptop pribadi (`PyMySQL`, `waitress`/`gunicorn`, `backend/.env.example`)
- [x] Konfigurasi & SQL inisialisasi MariaDB lokal (`database/mariadb/01_init.sql` untuk database `kometa` & user `kometa_django`)
- [x] Konfigurasi `CORS_ALLOWED_ORIGINS` ketat (`https://kometa-nine.vercel.app`), `CSRF_TRUSTED_ORIGINS`, `CORS_EXPOSE_HEADERS=['Content-Disposition']`, serta header `X-Forwarded-Proto` untuk Cloudflare Tunnel
- [x] Template & panduan Cloudflare Tunnel (`backend/cloudflared-config.example.yml`, `docs/deployment_cloudflare_tunnel.md`)
- [x] Zero seed data & clean initialization (tidak ada akun demo/dummy atau secret tertanam di kode)

## 2. Checklist Pengujian Wajib 15 Poin (Jalankan di Laptop + Perangkat Eksternal)
- [ ] **1.** Backend Django berjalan stabil di laptop pribadi (`127.0.0.1:8000`)
- [ ] **2.** Django berhasil terhubung ke MariaDB lokal (`kometa` di `127.0.0.1:3306`) via `python manage.py check --database default`
- [ ] **3.** `python manage.py migrate` & `init_reference_data` berhasil; seluruh 27 tabel & foreign key terverifikasi di phpMyAdmin
- [ ] **4.** Endpoint `http://127.0.0.1:8000/api/health/` mengembalikan `{"status": "ok", "database": true, "engine": "mysql"}`
- [ ] **5.** Cloudflare Tunnel (`cloudflared`) aktif dan terhubung ke `http://127.0.0.1:8000`
- [ ] **6.** Endpoint `https://<URL-TUNNEL>/api/health/` dapat diakses melalui HTTPS publik
- [ ] **7.** Frontend Vercel (`https://kometa-nine.vercel.app`) terhubung ke API via `VITE_API_BASE_URL` tanpa error CORS/CSRF/`Failed to fetch`
- [ ] **8.** Login & bootstrap Admin pertama berhasil (JWT tersimpan aman di memori, refresh token berjalan)
- [ ] **9.** Logout berhasil dan sesi terhapus bersih
- [ ] **10.** Seluruh fitur master data, pengajuan surat, revisi, dan persetujuan berjenjang berfungsi serta tersimpan di MariaDB
- [ ] **11.** QR verifikasi (per pejabat & final) terbit dan dapat diverifikasi publik di `#/verifikasi`
- [ ] **12.** Upload lampiran/logo dan download dokumen PDF/lampiran berfungsi lintas perangkat
- [ ] **13.** Notifikasi in-app dan email SMTP outbox berjalan sesuai konfigurasi
- [ ] **14.** Aplikasi dapat dibuka dan dioperasikan dari smartphone maupun laptop lain
- [ ] **15.** Pengujian dilakukan melalui jaringan internet berbeda (mis. data seluler HP, bukan hanya Wi-Fi/localhost laptop)
