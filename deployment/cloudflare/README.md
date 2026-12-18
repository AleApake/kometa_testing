# [DEPRECATED / ARSIP] Cloudflare Named Tunnel (`cloudflared`) — KOMETA Backend Tunnel

> **STATUS: TIDAK DIPAKAI (DEPRECATED).** Arsitektur ingress publik aktif KOMETA telah dimigrasikan ke **Tailscale Funnel** (`https://jaler.tail5fa615.ts.net/` -> `http://127.0.0.1:8000`). Lihat [`docs/TAILSCALE_DEPLOYMENT.md`](../../docs/TAILSCALE_DEPLOYMENT.md), [`docs/TAILSCALE_TROUBLESHOOTING.md`](../../docs/TAILSCALE_TROUBLESHOOTING.md), dan [`docs/TAILSCALE_MIGRATION_AUDIT.md`](../../docs/TAILSCALE_MIGRATION_AUDIT.md). Direktori ini disimpan hanya sebagai arsip referensi lama.

Direktori ini berisi template konfigurasi **Cloudflare Named Tunnel** untuk mengekspos backend **Python Django + Waitress** (`127.0.0.1:8000`) ke frontend statis **Vercel** (`https://kometa.DOMAIN-UTAMA`) melalui HTTPS permanen (`https://api.kometa.DOMAIN-UTAMA`) tanpa membuka port router.

> **Keamanan Jaringan:** MariaDB XAMPP (`127.0.0.1:3307`) **tidak boleh** dimasukkan ke aturan `ingress` Cloudflare Tunnel.

## 1. Prasyarat
- Backend Django + Waitress aktif di `127.0.0.1:8000` (terhubung ke **XAMPP MariaDB 10.11** pada `127.0.0.1:3307`).
- `cloudflared` terpasang pada Windows (`winget install --id Cloudflare.cloudflared`).

## 2. Langkah Named Tunnel
```powershell
cloudflared tunnel login
cloudflared tunnel create kometa-backend
cloudflared tunnel route dns kometa-backend api.kometa.DOMAIN-UTAMA
```

Salin `tunnel-config.example.yml` ke `C:\Users\<WINDOWS_USER>\.cloudflared\config.yml`, isi UUID tunnel & path credentials JSON, lalu jalankan skrip Windows di `deployment/windows/start-cloudflare.ps1` atau pasang sebagai Windows Service melalui `deployment/windows/install-cloudflare-service.ps1`.

Panduan lengkap instalasi, Windows Service, dan troubleshooting tersedia di [`docs/CLOUDFLARE_TUNNEL.md`](../../docs/CLOUDFLARE_TUNNEL.md).

## 3. Pengaturan Cookies Lintas-Domain (HttpOnly JWT)
Karena autentikasi KOMETA menggunakan **HttpOnly Cookie** (`kometa_access`, `kometa_refresh`) antara frontend (`https://kometa.DOMAIN-UTAMA`) dan tunnel backend (`https://api.kometa.DOMAIN-UTAMA`):
- Pastikan `BACKEND_URL=https://api.kometa.DOMAIN-UTAMA` dan `FRONTEND_URL=https://kometa.DOMAIN-UTAMA` pada `backend/.env`.
- Header `X-Forwarded-Proto: https` dari Cloudflare Edge otomatis mengaktifkan cookie `HttpOnly; Secure; SameSite=None` di Django.
- Di frontend, satu sumber konfigurasi global berada di `frontend/assets/js/core/kometa-config.js` dan `frontend/assets/js/core/config.js` (otomatis memakai `https://api.kometa.DOMAIN-UTAMA/api` di domain produksi dan `/api` di `localhost`/`127.0.0.1`).
