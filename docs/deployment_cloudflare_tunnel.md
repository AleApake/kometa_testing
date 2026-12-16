# Panduan Cloudflare Tunnel (`cloudflared`) — Backend Laptop ke Frontend Vercel

Karena frontend KOMETA di-deploy di **Vercel (HTTPS)** sedangkan backend Django dan MariaDB berjalan di **laptop pribadi (`127.0.0.1:8000`)**, **Cloudflare Tunnel** dipakai agar backend memiliki alamat HTTPS publik yang aman tanpa perlu membuka port router (port forwarding) atau memiliki IP publik statis.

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
4. **Catatan**: Setiap kali Quick Tunnel dihentikan/laptop restart, URL `trycloudflare.com` akan berubah sehingga `BACKEND_URL` di `backend/.env` dan `VITE_API_BASE_URL` di Vercel harus diperbarui serta di-redeploy.

---

## 3. Mode B — Named Tunnel (Disarankan untuk Operasional Permanen)

Jika Anda memiliki domain sendiri yang dikelola di Cloudflare DNS, URL backend tidak akan pernah berubah saat laptop direstart:

1. Login dari terminal:
   ```bash
   cloudflared tunnel login
   ```
2. Buat tunnel bernama `kometa-laptop`:
   ```bash
   cloudflared tunnel create kometa-laptop
   ```
3. Daftarkan DNS CNAME (contoh subdomain `api-kometa.domain-anda.com`):
   ```bash
   cloudflared tunnel route dns kometa-laptop api-kometa.domain-anda.com
   ```
4. Salin `backend/cloudflared-config.example.yml` ke `~/.cloudflared/config.yml` (atau `C:\Users\<USER>\.cloudflared\config.yml`) lalu sesuaikan `tunnel` UUID, path `credentials-file`, dan `hostname`.
5. Jalankan tunnel:
   ```bash
   cloudflared tunnel run kometa-laptop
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
   *(Restart server Django agar env var terbaru dibaca.)*
2. Uji dari browser / jaringan seluler (HP tanpa Wi-Fi laptop):
   Buka `https://<URL-TUNNEL-ANDA>/api/health/` -> harus mengembalikan:
   ```json
   {"status": "ok", "database": true, "engine": "mysql"}
   ```
3. Di **Vercel Dashboard -> Project KOMETA -> Settings -> Environment Variables**:
   - Isi `VITE_API_BASE_URL` = `https://<URL-TUNNEL-ANDA>/api`
   - Klik **Redeploy** agar bundle frontend memakai URL HTTPS tunnel tersebut.
