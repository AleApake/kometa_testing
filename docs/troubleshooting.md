# Panduan Troubleshooting Koneksi & Deployment — KOMETA

Dokumen ini merangkum penyebab dan solusi untuk seluruh potensi error pada arsitektur **Vercel (Frontend) -> Cloudflare Tunnel (HTTPS) -> Django (Laptop) -> MariaDB (Laptop)**.

---

## 1. `TypeError: Failed to fetch` / `ERR_CONNECTION_TIMED_OUT` / `502 Bad Gateway`
- **Penyebab**:
  1. Server Django di laptop belum dijalankan, atau laptop sedang sleep/mati/terputus dari internet.
  2. Proses `cloudflared` belum berjalan atau URL Quick Tunnel (`trycloudflare.com`) berubah setelah restart.
  3. `VITE_API_BASE_URL` di Vercel belum diset atau masih mengarah ke URL lama / `localhost` / `127.0.0.1`.
- **Solusi**:
  1. Pastikan Django berjalan pada `127.0.0.1:8000` dan `cloudflared` aktif.
  2. Uji langsung `https://<URL-TUNNEL>/api/health/` di browser HP.
  3. Perbarui `VITE_API_BASE_URL` di Vercel -> lakukan **Redeploy**.

## 2. `CORS policy blocked` (`No 'Access-Control-Allow-Origin' header`)
- **Penyebab**: `FRONTEND_URL` atau `CORS_ALLOWED_ORIGINS` di `backend/.env` tidak cocok persis dengan origin Vercel (misal ada trailing slash `/` di akhir, atau salah `http` vs `https`), atau `SECURE_SSL_REDIRECT=True` menyebabkan redirect pada request `OPTIONS`.
- **Solusi**:
  - Set `FRONTEND_URL=https://kometa-nine.vercel.app` dan `CORS_ALLOWED_ORIGINS=https://kometa-nine.vercel.app` (tanpa trailing slash).
  - Pastikan `SECURE_SSL_REDIRECT=False` saat memakai Cloudflare Tunnel (default di `production.py`).

## 3. `403 CSRF verification failed` atau `DisallowedHost` (`400 Bad Request`)
- **Penyebab**: Domain tunnel Cloudflare belum masuk ke `ALLOWED_HOSTS` / `CSRF_TRUSTED_ORIGINS`.
- **Solusi**: Isi `BACKEND_URL=https://<domain-tunnel-anda>` di `backend/.env` lalu restart Django (`base.py` otomatis mendaftarkan hostname `BACKEND_URL` ke `ALLOWED_HOSTS` dan origin-nya ke `CSRF_TRUSTED_ORIGINS`).

## 4. `ERR_CONNECTION_REFUSED` / Database Connection Error (`2002` / `2003` / `1045`)
- **Penyebab**:
  - Service MariaDB di laptop belum dinyalakan di XAMPP/Laragon/service manager.
  - `DB_PORT` di `backend/.env` berbeda dengan port aktual MariaDB Anda (misal `3307`).
  - User `kometa_django@127.0.0.1` belum dibuat atau password di `DB_PASSWORD` tidak cocok.
- **Solusi**: Cek status MariaDB di phpMyAdmin (`127.0.0.1`), cek port pada `my.ini`/`my.cnf`, dan jalankan `python manage.py check --database default`.

## 5. `401 Unauthorized` / JWT Authentication Error
- **Penyebab**: Token akses berakhir (30 menit) & refresh token gagal, atau `JWT_SECRET` berubah saat server restart.
- **Solusi**: Pastikan `JWT_SECRET` di `backend/.env` diisi nilai tetap (bukan random per proses), lalu login ulang.

## 6. `404 Not Found` saat Refresh Halaman di Vercel atau Saat Memanggil API
- **Penyebab**: `VITE_API_BASE_URL` salah atau `vercel.json` belum terpasang di `frontend/`.
- **Solusi**: Pastikan Root Directory Vercel adalah `frontend`, `vercel.json` tersedia, dan `VITE_API_BASE_URL` mengarah ke URL tunnel yang benar.

## 7. Upload / Download Dokumen atau Logo Gagal
- **Penyebab**:
  - Ukuran lampiran melebihi 10 MB (atau logo > 2 MB) atau ekstensi tidak didukung.
  - Folder `backend/media/` tidak memiliki izin tulis, atau `CORS_EXPOSE_HEADERS` tidak menyertakan `Content-Disposition`.
- **Solusi**: `CORS_EXPOSE_HEADERS = ["Content-Disposition"]` dan route `/media/org_logos/` sudah dikonfigurasi di `backend/config/settings/base.py` dan `backend/config/urls.py`.

## 8. Email Tidak Terkirim (`EmailLog.status = FAILED`)
- **Penyebab**: Memakai password login Gmail biasa alih-alih **Google App Password** 16 karakter, atau `SMTP_PASS` kosong.
- **Solusi**: Isi `SMTP_PASS` dengan Google App Password di `backend/.env`, restart Django, lalu klik **Retry** di menu Admin -> Email Logs.
