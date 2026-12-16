# Cloudflare Tunnel (`cloudflared`) — KOMETA Backend Tunnel

Direktori ini berisi template konfigurasi **Cloudflare Named Tunnel** untuk mengekspos backend **Python Django** (`127.0.0.1:8000`) ke frontend statis **Vercel** (`https://kometa-nine.vercel.app`) melalui HTTPS tanpa membuka port router.

## 1. Prasyarat
- Backend Django aktif di `127.0.0.1:8000` (terhubung ke **XAMPP MariaDB 10.11** pada `127.0.0.1:3306`).
- `cloudflared` terpasang pada sistem operasi Anda.

## 2. Langkah Named Tunnel
```bash
cloudflared tunnel login
cloudflared tunnel create kometa-backend
cloudflared tunnel route dns kometa-backend api-kometa.domain-anda.com
```

Salin `tunnel-config.example.yml` ke `~/.cloudflared/config.yml` (atau `C:\Users\<USER>\.cloudflared\config.yml`), isi UUID tunnel & path credentials JSON, lalu jalankan:

```bash
cloudflared tunnel run kometa-backend
```

## 3. Pengaturan Cookies Lintas-Domain (HttpOnly JWT)
Karena autentikasi KOMETA menggunakan **HttpOnly Cookie** (`kometa_access`, `kometa_refresh`) antara frontend Vercel (`https://kometa-nine.vercel.app`) dan tunnel backend (`https://api-kometa.domain-anda.com`):
- Pastikan `BACKEND_URL` di `backend/.env` menggunakan `https://` agar `JWT_AUTH_COOKIE_SECURE = True` dan `JWT_AUTH_COOKIE_SAMESITE = 'None'` aktif otomatis.
- Pastikan `CORS_ALLOW_CREDENTIALS = True` dan `CORS_ALLOWED_ORIGINS` mencantumkan origin Vercel exact (tanpa `*` atau trailing `/`).
- Di frontend (`frontend/*.html`), isi `<meta name="kometa-api-base" content="https://api-kometa.domain-anda.com/api" />` (atau set `window.KOMETA_CONFIG = { apiBase: "https://api-kometa.domain-anda.com/api" }`).
