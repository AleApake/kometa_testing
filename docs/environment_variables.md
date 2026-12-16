# Daftar Environment Variables — KOMETA (Backend Django & Frontend Statis)

Dokumen ini merangkum seluruh environment variables yang harus dikonfigurasi di `backend/.env` (pada laptop/server lokal) dan konfigurasi API runtime pada frontend statis Vercel. **Jangan pernah menyimpan password/secret asli di GitHub atau percakapan.**

---

## 1. Backend Django (`backend/.env` di Laptop Pribadi / XAMPP MariaDB)

| Variabel | Status | Nilai / Contoh | Keterangan |
|---|---|---|---|
| `DJANGO_SETTINGS_MODULE` | Wajib | `config.settings.production` | Mode keamanan production (atau `config.settings.development` saat dev lokal) |
| `DEBUG` | Wajib | `False` | Matikan debug saat diakses publik via tunnel |
| `TIME_ZONE` | Wajib | `Asia/Jakarta` | Zona waktu Indonesia Barat |
| `DJANGO_SECRET_KEY` | **Rahasia** | *(min. 50 karakter acak)* | Kunci kriptografi inti Django |
| `JWT_SECRET` | **Rahasia** | *(min. 64 karakter acak)* | Signing key terpisah untuk SimpleJWT (`HS256` + `HttpOnly` Cookies) |
| `QR_HMAC_SECRET` | **Rahasia** | *(min. 32 karakter acak)* | Kunci HMAC verifikasi keaslian QR surat |
| `DB_NAME` | Wajib | `kometa` | Nama database XAMPP MariaDB lokal |
| `DB_USER` | Wajib | `kometa_django` | User MariaDB khusus dengan akses hanya ke `kometa.*` |
| `DB_PASSWORD` | **Rahasia** | *(password user MariaDB)* | Password lokal untuk `kometa_django` |
| `DB_HOST` | Wajib | `127.0.0.1` | Host MariaDB lokal di laptop |
| `DB_PORT` | Wajib | `3306` | Port MariaDB lokal (sesuaikan jika memakai port lain di XAMPP) |
| `DB_CONNECT_TIMEOUT` | Wajib | `10` | Timeout koneksi (detik) |
| `DB_CONN_MAX_AGE` | Wajib | `60` | Umur koneksi persisten Django ORM (detik) |
| `FRONTEND_URL` | Wajib | `https://kometa-nine.vercel.app` | Origin Vercel untuk CORS, CSRF, & tautan email/QR |
| `BACKEND_URL` | **Wajib** | `https://<url-tunnel-anda>` | URL HTTPS Cloudflare Tunnel (otomatis ditambahkan ke `ALLOWED_HOSTS`, `CSRF_TRUSTED_ORIGINS`, dan mengaktifkan cookie `SameSite=None; Secure`) |
| `ALLOWED_HOSTS` | Wajib | `localhost,127.0.0.1` | Host lokal tambahan |
| `CORS_ALLOWED_ORIGINS` | Wajib | `https://kometa-nine.vercel.app` | **Hanya** izinkan origin Vercel KOMETA (`CORS_ALLOW_CREDENTIALS = True`) |
| `CSRF_TRUSTED_ORIGINS` | Wajib | `https://kometa-nine.vercel.app` | Origin terpercaya untuk proteksi CSRF |
| `CELERY_TASK_ALWAYS_EAGER` | Wajib | `True` | `True` mengirim email SMTP langsung tanpa harus menjalankan Redis/Celery worker terpisah |
| `SMTP_HOST` | Wajib | `smtp.gmail.com` | Server SMTP pengirim email |
| `SMTP_PORT` | Wajib | `587` | Port STARTTLS |
| `SMTP_USE_TLS` | Wajib | `True` | Aktifkan STARTTLS |
| `SMTP_USER` | Wajib | `jalerbelajar@gmail.com` | Alamat akun pengirim SMTP |
| `SMTP_PASS` | **Rahasia** | *(App Password Gmail)* | Wajib 16-karakter Google App Password |
| `SMTP_FROM` | Wajib | `KOMETA UBL <jalerbelajar@gmail.com>` | Header pengirim email notifikasi |

---

## 2. Frontend Statis HTML5 + Vanilla JS (`frontend/`)

Karena frontend tidak lagi menggunakan bundler Vite, konfigurasi API origin dibaca langsung oleh `frontend/assets/js/core/config.js` sesuai prioritas berikut:

1. `window.KOMETA_CONFIG = { apiBase: "https://<url-tunnel-anda>/api" }`
2. Tag `<meta name="kometa-api-base" content="https://<url-tunnel-anda>/api" />` pada file HTML halaman.
3. Fallback default `/api` (untuk same-origin preview lokal via `python3 backend/run_preview.py`).
