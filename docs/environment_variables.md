# Daftar Environment Variables — KOMETA (Backend Laptop & Frontend Vercel)

Dokumen ini merangkum seluruh environment variables yang harus dikonfigurasi di `backend/.env` (pada laptop pribadi) dan **Vercel Dashboard -> Environment Variables**. **Jangan pernah menyimpan password/secret asli di GitHub atau percakapan.**

---

## 1. Backend Django (`backend/.env` di Laptop Pribadi)

| Variabel | Status | Nilai / Contoh | Keterangan |
|---|---|---|---|
| `DJANGO_SETTINGS_MODULE` | Wajib | `config.settings.production` | Mode keamanan production (atau `config.settings.development` saat dev lokal) |
| `DEBUG` | Wajib | `False` | Matikan debug saat diakses publik via tunnel |
| `TIME_ZONE` | Wajib | `Asia/Jakarta` | Zona waktu Indonesia Barat |
| `DJANGO_SECRET_KEY` | **Rahasia** | *(min. 50 karakter acak)* | Kunci kriptografi inti Django |
| `JWT_SECRET` | **Rahasia** | *(min. 64 karakter acak)* | Signing key terpisah untuk SimpleJWT (`HS256`) |
| `QR_HMAC_SECRET` | **Rahasia** | *(min. 32 karakter acak)* | Kunci HMAC verifikasi keaslian QR surat |
| `DB_NAME` | Wajib | `kometa` | Nama database MariaDB lokal |
| `DB_USER` | Wajib | `kometa_django` | User MariaDB khusus dengan akses hanya ke `kometa.*` |
| `DB_PASSWORD` | **Rahasia** | *(password user MariaDB)* | Password lokal untuk `kometa_django` |
| `DB_HOST` | Wajib | `127.0.0.1` | Host MariaDB lokal di laptop |
| `DB_PORT` | Wajib | `3306` | Port MariaDB lokal (sesuaikan jika memakai port lain) |
| `DB_CONNECT_TIMEOUT` | Wajib | `10` | Timeout koneksi (detik) |
| `DB_CONN_MAX_AGE` | Wajib | `60` | Umur koneksi persisten Django ORM (detik) |
| `FRONTEND_URL` | Wajib | `https://kometa-nine.vercel.app` | Origin Vercel untuk CORS, CSRF, & tautan email/QR |
| `BACKEND_URL` | **Wajib** | `https://<url-tunnel-anda>` | URL HTTPS Cloudflare Tunnel (otomatis ditambahkan ke `ALLOWED_HOSTS` & `CSRF_TRUSTED_ORIGINS`) |
| `ALLOWED_HOSTS` | Wajib | `localhost,127.0.0.1` | Host lokal tambahan (domain dari `BACKEND_URL` otomatis ikut diizinkan) |
| `CORS_ALLOWED_ORIGINS` | Wajib | `https://kometa-nine.vercel.app` | **Hanya** izinkan origin Vercel KOMETA (jangan isi `*`) |
| `CSRF_TRUSTED_ORIGINS` | Wajib | `https://kometa-nine.vercel.app` | Origin terpercaya untuk proteksi CSRF |
| `CELERY_TASK_ALWAYS_EAGER` | Wajib | `True` | `True` mengirim email SMTP langsung tanpa harus menjalankan Redis/Celery worker terpisah |
| `SMTP_HOST` | Wajib | `smtp.gmail.com` | Server SMTP pengirim email |
| `SMTP_PORT` | Wajib | `587` | Port STARTTLS |
| `SMTP_USE_TLS` | Wajib | `True` | Aktifkan STARTTLS |
| `SMTP_USER` | Wajib | `jalerbelajar@gmail.com` | Alamat akun pengirim SMTP |
| `SMTP_PASS` | **Rahasia** | *(App Password Gmail)* | Wajib 16-karakter Google App Password (bukan password login akun Google) |
| `SMTP_FROM` | Wajib | `KOMETA UBL <jalerbelajar@gmail.com>` | Header pengirim email notifikasi |

---

## 2. Frontend React/Vite (Vercel Dashboard -> Settings -> Environment Variables)

| Variabel | Status | Nilai / Contoh | Keterangan |
|---|---|---|---|
| `VITE_API_BASE_URL` | **Wajib** | `https://<url-tunnel-anda>/api` | URL HTTPS publik Cloudflare Tunnel menuju laptop (dilarang memakai `localhost`/`127.0.0.1`) |
