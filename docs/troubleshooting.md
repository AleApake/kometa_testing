# Panduan Troubleshooting Koneksi & Deployment — KOMETA

Dokumen ini merangkum penyebab dan solusi untuk seluruh potensi error pada arsitektur **Vercel (Frontend Statis) -> Cloudflare Tunnel (HTTPS) -> Django (Laptop) -> XAMPP MariaDB 10.11 (Laptop)**.

---

## 1. `TypeError: Failed to fetch` / `ERR_CONNECTION_TIMED_OUT` / `502 Bad Gateway`
- **Penyebab**:
  1. Server Django di laptop belum dijalankan, atau laptop sedang sleep/mati/terputus dari internet.
  2. Proses `cloudflared` belum berjalan atau URL Quick Tunnel (`trycloudflare.com`) berubah setelah restart.
  3. `<meta name="kometa-api-base">` atau `window.KOMETA_CONFIG.apiBase` di `frontend/` belum mengarah ke URL HTTPS tunnel yang aktif (atau masih memakai `localhost`/`127.0.0.1`).
- **Solusi**:
  1. Pastikan Django berjalan pada `127.0.0.1:8000` dan `cloudflared` aktif (`deployment/cloudflare/README.md`).
  2. Uji langsung `https://<URL-TUNNEL>/api/health/` di browser HP.
  3. Perbarui konfigurasi `kometa-api-base` pada frontend statis -> redeploy ke Vercel.

## 2. `CORS policy blocked` (`No 'Access-Control-Allow-Origin' header`)
- **Penyebab**: `FRONTEND_URL` atau `CORS_ALLOWED_ORIGINS` di `backend/.env` tidak cocok persis dengan origin Vercel, atau `CORS_ALLOW_CREDENTIALS` tidak `True`, atau `SECURE_SSL_REDIRECT=True` membelokkan preflight `OPTIONS`.
- **Solusi**:
  - Set `FRONTEND_URL=https://kometa-nine.vercel.app`, `CORS_ALLOWED_ORIGINS=https://kometa-nine.vercel.app` (tanpa trailing `/`), dan pastikan `CORS_ALLOW_CREDENTIALS = True`.
  - Pastikan `SECURE_SSL_REDIRECT=False` saat memakai Cloudflare Tunnel (default di `production.py`).

## 3. Cookie `HttpOnly` JWT Tidak Tersimpan Lintas-Domain (Vercel <-> Tunnel)
- **Penyebab**: Frontend Vercel dan backend Cloudflare Tunnel berbeda domain, tetapi cookie dikirim tanpa `SameSite=None; Secure`, atau `BACKEND_URL` di `backend/.env` masih `http://`.
- **Solusi**:
  - Set `BACKEND_URL=https://<domain-tunnel-anda>` di `backend/.env` agar `JWT_AUTH_COOKIE_SECURE=True` dan `JWT_AUTH_COOKIE_SAMESITE='None'` aktif otomatis.
  - Pastikan seluruh `fetch` di `frontend/services/api.js` menggunakan `credentials: 'include'`.

## 4. `403 CSRF verification failed` atau `DisallowedHost` (`400 Bad Request`)
- **Penyebab**: Domain tunnel Cloudflare belum masuk ke `ALLOWED_HOSTS` / `CSRF_TRUSTED_ORIGINS`.
- **Solusi**: Isi `BACKEND_URL=https://<domain-tunnel-anda>` di `backend/.env` lalu restart Django.

## 5. `ERR_CONNECTION_REFUSED` / Database Connection Error (`2002` / `2003` / `1045`)
- **Penyebab**: Service MariaDB di XAMPP belum dinyalakan, `DB_PORT` berbeda (misal `3307`), atau user `kometa_django@127.0.0.1` belum dibuat.
- **Solusi**: Jalankan MySQL/MariaDB di XAMPP Control Panel, cek status di phpMyAdmin (`127.0.0.1`), dan jalankan `python manage.py check --database default`.

## 6. `401 Unauthorized` / Sesi Kadaluarsa atau Dicabut
- **Penyebab**: Token akses berakhir (30 menit) & refresh cookie sudah dicabut di tabel `kmt_revoked_token` setelah logout, atau `JWT_SECRET` berubah saat server restart.
- **Solusi**: Pastikan `JWT_SECRET` di `backend/.env` diisi nilai tetap (bukan random per proses), lalu login ulang melalui `/login.html`.

## 7. `404 Not Found` saat Refresh Halaman di Vercel atau Saat Memanggil API
- **Penyebab**: Root Directory Vercel tidak diset ke `frontend`, `frontend/vercel.json` belum terpasang, atau `<meta name="kometa-api-base">` salah.
- **Solusi**: Pastikan Root Directory Vercel adalah `frontend`, `vercel.json` tersedia (`cleanUrls: true` + `rewrites`), dan `kometa-api-base` mengarah ke URL tunnel yang benar.

## 8. Upload / Download Dokumen atau Logo Gagal
- **Penyebab**: Ukuran lampiran melebihi 10 MB (atau logo > 2 MB), ekstensi tidak didukung, folder `backend/media/` tidak writable, atau `CORS_EXPOSE_HEADERS` tidak menyertakan `Content-Disposition`.
- **Solusi**: `CORS_EXPOSE_HEADERS = ["Content-Disposition"]` dan route `/media/org_logos/` sudah dikonfigurasi di `backend/config/settings/base.py` dan `backend/config/urls.py`.

## 9. Email Tidak Terkirim (`EmailLog.status = FAILED`)
- **Penyebab**: Memakai password login Gmail biasa alih-alih **Google App Password** 16 karakter, atau `SMTP_PASS` kosong.
- **Solusi**: Isi `SMTP_PASS` dengan Google App Password di `backend/.env`, restart Django, lalu klik **Kirim Ulang** di menu Admin -> Notifikasi -> Email Outbox.
