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
| `ADMIN_BOOTSTRAP_SECRET` | **Rahasia** | *(string acak kuat)* | Wajib diisi di produksi agar `POST /api/auth/bootstrap-admin/` diizinkan (atau gunakan `python manage.py createsuperuser`) |
| `DB_NAME` | Wajib | `kometa_db` | Nama database XAMPP MariaDB lokal |
| `DB_USER` | Wajib | `kometa_django` | User MariaDB khusus dengan akses hanya ke `kometa_db.*` |
| `DB_PASSWORD` | **Rahasia** | *(password user MariaDB)* | Password lokal untuk `kometa_django` |
| `DB_HOST` | Wajib | `127.0.0.1` | Host MariaDB lokal di laptop |
| `DB_PORT` | Wajib | `3307` | Port MariaDB XAMPP lokal (`127.0.0.1:3307`) |
| `DB_CONNECT_TIMEOUT` | Wajib | `10` | Timeout koneksi (detik) |
| `DB_CONN_MAX_AGE` | Wajib | `60` | Umur koneksi persisten Django ORM (detik) |
| `FRONTEND_URL` | Wajib | `https://YOUR-VERCEL-PROJECT.vercel.app` | Origin Vercel asli untuk CORS, CSRF, & tautan email/QR (jangan isi domain palsu) |
| `BACKEND_URL` | **Wajib (Produksi)** | `https://YOUR-TAILSCALE-HOSTNAME.ts.net` | URL HTTPS Tailscale Funnel aktual setelah diaktifkan manual (otomatis ditambahkan ke `ALLOWED_HOSTS`, `CSRF_TRUSTED_ORIGINS`, dan mengaktifkan cookie `SameSite=None; Secure`) |
| `ALLOWED_HOSTS` | Wajib | `localhost,127.0.0.1,YOUR-TAILSCALE-HOSTNAME.ts.net` | Host yang diizinkan menerima HTTP request |
| `CORS_ALLOWED_ORIGINS` | Wajib | `https://YOUR-VERCEL-PROJECT.vercel.app` | **Hanya** izinkan origin frontend KOMETA (`CORS_ALLOW_CREDENTIALS = True`, tanpa wildcard `*`) |
| `CSRF_TRUSTED_ORIGINS` | Wajib | `https://YOUR-VERCEL-PROJECT.vercel.app,https://YOUR-TAILSCALE-HOSTNAME.ts.net` | Origin terpercaya untuk proteksi CSRF/Origin |
| `USE_X_FORWARDED_HOST` | Opsional | `False` | Biarkan `False` secara default; ubah ke `True` hanya di belakang proxy tunggal lokal (Tailscale Funnel ke `127.0.0.1:8000`) |
| `CELERY_TASK_ALWAYS_EAGER` | Wajib | `True` | `True` mengirim email SMTP langsung; set `False` hanya jika Redis + Celery worker berjalan aktif |
| `REDIS_URL` | Opsional | `redis://127.0.0.1:6379/0` | Broker Redis bila `CELERY_TASK_ALWAYS_EAGER=False` |
| `SMTP_HOST` | Wajib | `smtp.gmail.com` | Server SMTP pengirim email |
| `SMTP_PORT` | Wajib | `587` | Port STARTTLS |
| `SMTP_USE_TLS` | Wajib | `True` | Aktifkan STARTTLS |
| `SMTP_USER` | Wajib | `noreply@example.com` | Alamat akun pengirim SMTP |
| `SMTP_PASS` | **Rahasia** | *(App Password Gmail)* | Wajib 16-karakter Google App Password |
| `SMTP_FROM` | Wajib | `KOMETA UBL <noreply@example.com>` | Header pengirim email notifikasi |

---

## 2. Frontend Statis HTML5 + Vanilla JS (`frontend/`)

Konfigurasi API origin dipusatkan pada `frontend/assets/js/core/kometa-config.js` dan `frontend/assets/js/core/config.js` sesuai urutan prioritas berikut:

1. `window.KOMETA_CONFIG = { apiBase: "https://..." }` (override eksplisit).
2. Tag `<meta name="kometa-api-base" content="https://..." />` bila diisi nilai non-kosong dan bukan `/api`.
3. Resolusi otomatis berbasis hostname:
   - `localhost`, `127.0.0.1`, `[::1]` -> `/api` (same-origin).
   - Host non-lokal (mis. Vercel) -> **string kosong `""`** (tidak pernah menebak hostname Tailscale; frontend menampilkan pesan konfigurasi yang jelas jika belum diatur).

> **Catatan `VITE_API_BASE_URL`:** Karena frontend KOMETA adalah situs statis HTML5/CSS3/Vanilla JS tanpa Vite/bundler, browser tidak membaca variabel build `VITE_API_BASE_URL` secara langsung. Lihat [`docs/tailscale-setup-guide.md`](tailscale-setup-guide.md) untuk opsi injeksi env saat deploy Vercel atau penggunaan tag `<meta name="kometa-api-base">`.
