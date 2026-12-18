# [DEPRECATED / ARSIP] Panduan Cloudflare Named Tunnel (`cloudflared`) — Backend KOMETA Windows

> **STATUS: TIDAK DIPAKAI (DEPRECATED).** Arsitektur ingress publik aktif KOMETA telah dimigrasikan ke **Tailscale Funnel** (`https://jaler.tail5fa615.ts.net/` -> `http://127.0.0.1:8000`). Lihat [`TAILSCALE_DEPLOYMENT.md`](TAILSCALE_DEPLOYMENT.md), [`TAILSCALE_TROUBLESHOOTING.md`](TAILSCALE_TROUBLESHOOTING.md), dan [`TAILSCALE_MIGRATION_AUDIT.md`](TAILSCALE_MIGRATION_AUDIT.md).

Dokumen ini menjadi panduan standar penyambungan backend lokal **Python Django + Waitress (`127.0.0.1:8000`)** yang terhubung ke **XAMPP MariaDB 10.11 (`127.0.0.1:3307`)** ke frontend statis **Vercel (`https://kometa.DOMAIN-UTAMA`)** melalui **Cloudflare Named Tunnel (`https://api.kometa.DOMAIN-UTAMA`)**.

---

## 1. Arsitektur Jaringan & Keamanan Port

```
Browser Pengguna
   │
   ├──► https://kometa.DOMAIN-UTAMA        (Vercel Static Frontend: HTML5/CSS3/Vanilla JS)
   │
   └──► https://api.kometa.DOMAIN-UTAMA    (Cloudflare Edge HTTPS + CORS + HttpOnly Secure Cookie)
             │
             ▼ Cloudflare Named Tunnel (TLS Outbound dari Windows)
        http://127.0.0.1:8000              (Waitress WSGI Server · config.wsgi:application)
             │
             ▼ Loopback Lokal Saja (TIDAK PERNAH diekspos ke Tunnel/Internet)
        127.0.0.1:3307                     (XAMPP MariaDB 10.11)
```

> **Aturan Keras:** Port `3307` (MariaDB) dan phpMyAdmin **dilarang** didaftarkan ke rules `ingress` Cloudflare Tunnel maupun port forwarding router.

---

## 2. Instalasi & Pembuatan Named Tunnel di Windows

1. Instal `cloudflared` melalui PowerShell:
   ```powershell
   winget install --id Cloudflare.cloudflared
   ```
2. Login ke akun Cloudflare pemilik domain `DOMAIN-UTAMA`:
   ```powershell
   cloudflared tunnel login
   ```
3. Buat Named Tunnel `kometa-backend` dan catat UUID yang dihasilkan:
   ```powershell
   cloudflared tunnel create kometa-backend
   ```
4. Daftarkan record DNS CNAME otomatis ke subdomain API:
   ```powershell
   cloudflared tunnel route dns kometa-backend api.kometa.DOMAIN-UTAMA
   ```
5. Salin template `deployment/cloudflare/tunnel-config.example.yml` ke `C:\Users\<WINDOWS_USER>\.cloudflared\config.yml`, lalu ganti `REPLACE_WITH_TUNNEL_UUID` dan `REPLACE_WITH_PATH_TO_TUNNEL_UUID.json` dengan UUID tunnel asli milik Anda.

---

## 3. Menjalankan Tunnel & Memasang Sebagai Windows Service

- **Startup Terurut 7 Langkah (Direkomendasikan di Windows):**
  ```powershell
  .\deployment\windows\start-all.ps1
  ```
  Menjalankan berurutan dengan mekanisme retry: cek port MariaDB (`127.0.0.1:3307` / `DB_PORT`) -> validasi MariaDB 10.11 & `kometa_db` (`backend/scripts/check_mariadb.py`) -> `manage.py check --database default` -> Waitress `127.0.0.1:8000` -> health check lokal -> Cloudflare Named Tunnel -> health check HTTPS publik.
- **Uji Manual Tunnel Saja (Foreground / Background):**
  ```powershell
  .\deployment\windows\start-cloudflare.ps1
  # atau latar belakang:
  .\deployment\windows\start-cloudflare.ps1 -Background
  ```
- **Menghentikan Tunnel:**
  ```powershell
  .\deployment\windows\stop-cloudflare.ps1
  ```
- **Pemasangan Permanen Sebagai Windows Service (Run as Administrator):**
  ```powershell
  .\deployment\windows\install-cloudflare-service.ps1
  ```
  Skrip ini memvalidasi UUID/credentials JSON nyata, menyalin konfigurasi ke `C:\ProgramData\cloudflared\config.yml`, membatasi izin ACL (`icacls`), mengatur `StartType = Automatic` dan `sc.exe failure` recovery restart otomatis, lalu memverifikasi status `Running`.

---

## 4. Sinkronisasi Django, Celery/Redis, & Frontend Vercel

1. **Backend (`backend/.env`):**
   ```env
   DJANGO_SETTINGS_MODULE=config.settings.production
   DEBUG=False
   DB_NAME=kometa_db
   DB_USER=kometa_django
   DB_HOST=127.0.0.1
   DB_PORT=3307
   FRONTEND_URL=https://kometa.DOMAIN-UTAMA
   BACKEND_URL=https://api.kometa.DOMAIN-UTAMA
   ALLOWED_HOSTS=localhost,127.0.0.1,api.kometa.DOMAIN-UTAMA
   CORS_ALLOWED_ORIGINS=https://kometa.DOMAIN-UTAMA
   CSRF_TRUSTED_ORIGINS=https://kometa.DOMAIN-UTAMA,https://api.kometa.DOMAIN-UTAMA
   CELERY_TASK_ALWAYS_EAGER=True
   ```
   *(Jika Anda menjalankan Redis + Celery worker di Windows, ubah `CELERY_TASK_ALWAYS_EAGER=False` lalu jalankan `.\deployment\windows\start-backend.ps1 -Background -WithCelery`.)*

2. **Frontend (`frontend/assets/js/core/kometa-config.js` & `frontend/assets/js/core/config.js`):**
   Frontend menggunakan satu sumber konfigurasi global yang otomatis mengarah ke `https://api.kometa.DOMAIN-UTAMA/api` saat dibuka pada domain non-lokal (`kometa.DOMAIN-UTAMA` / Vercel) dan `/api` saat dibuka pada `localhost` / `127.0.0.1`.

3. **Verifikasi Kesehatan Menyeluruh:**
   ```powershell
   .\deployment\windows\health-check.ps1 -CheckMariaDbVersion -CheckCloudflareService
   ```

---

## 5. Troubleshooting Umum

| Gejala | Kemungkinan Penyebab | Solusi |
|---|---|---|
| **HTTP 502 Bad Gateway** dari `api.kometa.DOMAIN-UTAMA` | Waitress (`127.0.0.1:8000`) mati atau tunnel menunjuk port salah | Jalankan `.\deployment\windows\start-backend.ps1` lalu cek `http://127.0.0.1:8000/api/health/` |
| **HTTP 503 Service Unavailable** pada `/api/health/` | MariaDB XAMPP (`127.0.0.1:3307`) belum menyala atau kredensial `.env` keliru | Nyalakan MySQL/MariaDB di XAMPP Control Panel dan cek `backend/logs/kometa.log` |
| **Login berhasil namun request berikutnya 401** | Cookie `HttpOnly` lintas-domain terblokir karena tidak HTTPS atau `CORS_ALLOWED_ORIGINS` tidak cocok | Pastikan akses melalui HTTPS `https://kometa.DOMAIN-UTAMA` -> `https://api.kometa.DOMAIN-UTAMA` dan `BACKEND_URL` diawali `https://` |
| **HTTP 403 saat POST/PATCH** | `Origin` request tidak terdaftar pada `CORS_ALLOWED_ORIGINS` / `CSRF_TRUSTED_ORIGINS` | Tambahkan origin frontend persis (tanpa trailing `/`) ke `backend/.env` dan restart Waitress |
| **Email status `FAILED`** | SMTP kredensial belum valid atau Redis mati ketika `CELERY_TASK_ALWAYS_EAGER=False` | Periksa `SMTP_*` di `.env` atau set `CELERY_TASK_ALWAYS_EAGER=True` jika tidak memakai worker Redis |
