# Panduan Cloudflare Tunnel (`cloudflared`) — Backend Django ke Frontend Vercel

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
3. Daftarkan DNS CNAME (contoh subdomain `api-kometa.domain-anda.com`):
   ```bash
   cloudflared tunnel route dns kometa-backend api-kometa.domain-anda.com
   ```
4. Salin `deployment/cloudflare/tunnel-config.example.yml` (atau `backend/cloudflared-config.example.yml`) ke `~/.cloudflared/config.yml` (atau `C:\Users\<USER>\.cloudflared\config.yml`) lalu sesuaikan `tunnel` UUID, path `credentials-file`, dan `hostname`.
5. Jalankan tunnel:
   ```bash
   cloudflared tunnel run kometa-backend
   ```

---

## 4. Sinkronisasi ke Django & Vercel Setelah URL Tunnel Tersedia

1. Di `backend/.env`:
   ```env
   FRONTEND_URL=https://kometa-nine.vercel.app
   BACKEND_URL=https://<URL-TUNNEL-ANDA>
   CORS_ALLOWED_ORIGINS=https://kometa-nine.vercel.app
   CSRF_TRUSTED_ORIGINS=https://kometa-nine.vercel.app
   ```
   *(Restart server Django agar `JWT_AUTH_COOKIE_SECURE=True`, `JWT_AUTH_COOKIE_SAMESITE='None'`, dan `CORS_ALLOW_CREDENTIALS=True` aktif untuk cookie `HttpOnly` lintas-origin.)*
2. Uji dari browser / jaringan seluler (HP tanpa Wi-Fi laptop):
   Buka `https://<URL-TUNNEL-ANDA>/api/health/` -> harus mengembalikan:
   ```json
   {"status": "ok", "database": true, "engine": "mysql"}
   ```
3. Di `frontend/` (`<meta name="kometa-api-base">` atau `window.KOMETA_CONFIG`):
   - Arahkan ke `https://<URL-TUNNEL-ANDA>/api` lalu deploy ke Vercel (`docs/deployment_vercel.md`).
