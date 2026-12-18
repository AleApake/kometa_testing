# [DEPRECATED / ARSIP] Panduan Cloudflare Tunnel (`cloudflared`) — Backend Django ke Frontend Vercel

> **STATUS: TIDAK DIPAKAI (DEPRECATED).** Arsitektur ingress publik aktif KOMETA telah dimigrasikan ke **Tailscale Funnel** (`https://jaler.tail5fa615.ts.net/` -> `http://127.0.0.1:8000`). Lihat [`TAILSCALE_DEPLOYMENT.md`](TAILSCALE_DEPLOYMENT.md), [`TAILSCALE_TROUBLESHOOTING.md`](TAILSCALE_TROUBLESHOOTING.md), dan [`TAILSCALE_MIGRATION_AUDIT.md`](TAILSCALE_MIGRATION_AUDIT.md).

Karena frontend statis KOMETA di-deploy di **Vercel (HTTPS)** sedangkan backend **Python Django** dan **XAMPP MariaDB 10.11** berjalan di **laptop/server lokal (`127.0.0.1:8000`)**, **Cloudflare Tunnel** dipakai agar backend memiliki alamat HTTPS publik yang aman tanpa membuka port router atau memiliki IP publik statis.

---

## 1. Instalasi `cloudflared` di Laptop
- **Windows (PowerShell / winget)**:
  ```powershell
  winget install --id Cloudflare.cloudflared
  ```
- **macOS (Homebrew)**:
  ```bash
  brew install cloudflared
  ```
- **Linux (Debian/Ubuntu)**: Unduh paket `.deb` resmi Cloudflare (`cloudflared-linux-amd64.deb`) lalu `sudo dpkg -i cloudflared-linux-amd64.deb`.

---

## 2. Mode A — Quick Tunnel (Cepat untuk Uji Coba, URL Sementara)

1. Jalankan backend Django di terminal 1 pada `127.0.0.1:8000`.
2. Di terminal 2, jalankan:
   ```bash
   cloudflared tunnel --url http://127.0.0.1:8000
   ```
3. `cloudflared` akan menampilkan URL HTTPS acak, misalnya `https://random-words-here.trycloudflare.com`.
4. **Catatan**: Setiap kali Quick Tunnel dihentikan/laptop restart, URL `trycloudflare.com` berubah sehingga `BACKEND_URL` di `backend/.env` dan `<meta name="kometa-api-base">` / `window.KOMETA_CONFIG.apiBase` di frontend harus diperbarui.

---

## 3. Mode B — Named Tunnel (Direkomendasikan untuk Operasional Permanen)

Jika Anda memiliki domain di Cloudflare DNS, URL backend bersifat permanen:

1. Login dari terminal:
   ```bash
   cloudflared tunnel login
   ```
2. Buat tunnel bernama `kometa-backend`:
   ```bash
   cloudflared tunnel create kometa-backend
   ```
3. Daftarkan DNS CNAME (contoh subdomain `api.kometa.DOMAIN-UTAMA`):
   ```powershell
   cloudflared tunnel route dns kometa-backend api.kometa.DOMAIN-UTAMA
   ```
4. Salin `deployment/cloudflare/tunnel-config.example.yml` (atau `backend/cloudflared-config.example.yml`) ke `C:\Users\<WINDOWS_USER>\.cloudflared\config.yml` lalu sesuaikan `tunnel` UUID dan `credentials-file`.
5. Jalankan dengan skrip `.\deployment\windows\start-cloudflare.ps1` atau pasang Windows Service dengan `.\deployment\windows\install-cloudflare-service.ps1`.
   Panduan operasional lengkap dan troubleshooting tersedia di [`docs/CLOUDFLARE_TUNNEL.md`](CLOUDFLARE_TUNNEL.md).

---

## 4. Sinkronisasi ke Django & Vercel Setelah URL Tunnel Tersedia

1. Di `backend/.env`:
   ```env
   FRONTEND_URL=https://kometa.DOMAIN-UTAMA
   BACKEND_URL=https://api.kometa.DOMAIN-UTAMA
   ALLOWED_HOSTS=localhost,127.0.0.1,api.kometa.DOMAIN-UTAMA
   CORS_ALLOWED_ORIGINS=https://kometa.DOMAIN-UTAMA
   CSRF_TRUSTED_ORIGINS=https://kometa.DOMAIN-UTAMA,https://api.kometa.DOMAIN-UTAMA
   ```
   *(Restart server Waitress agar cookie `HttpOnly; Secure; SameSite=None` dan `CORS_ALLOW_CREDENTIALS=True` aktif untuk sesi lintas-origin.)*
2. Uji dari terminal atau jaringan seluler (`.\deployment\windows\health-check.ps1`):
   Buka `https://api.kometa.DOMAIN-UTAMA/api/health/` -> harus mengembalikan:
   ```json
   {"status": "ok", "database": true, "engine": "mysql"}
   ```
3. Frontend menggunakan sumber konfigurasi global tunggal di `frontend/assets/js/core/kometa-config.js` & `frontend/assets/js/core/config.js` yang otomatis mengarah ke `https://api.kometa.DOMAIN-UTAMA/api` saat dijalankan di domain non-lokal.
