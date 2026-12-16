# Panduan Deployment Frontend ke Vercel — KOMETA

Frontend KOMETA dibangun dengan **React 19 + Vite + TypeScript + Tailwind CSS** di folder `frontend/` dan di-deploy ke **Vercel** (`https://kometa-nine.vercel.app`), sementara backend Django & MariaDB berjalan di laptop pribadi melalui **Cloudflare Tunnel (HTTPS)**.

---

## 1. File Konfigurasi yang Tersedia

- `frontend/vercel.json`: SPA rewrite (`/(.*) -> /index.html` sehingga halaman tidak 404 saat di-refresh) + header keamanan (`X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy: camera=(self)`).
- `frontend/.env.example`: Template `VITE_API_BASE_URL`.
- `frontend/vite.config.ts`: Output build ke `dist/`.

---

## 2. Langkah Menghubungkan & Deploy ke Vercel

1. Push repository KOMETA hasil revisi ke repository GitHub Anda (**pastikan `.env` tidak ikut ter-commit**).
2. Di **Vercel Dashboard**, pilih project `kometa-nine` (atau **Add New Project**) -> hubungkan ke repository GitHub tersebut.
3. Pastikan konfigurasi build:
   - **Framework Preset**: `Vite`
   - **Root Directory**: `frontend`
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
4. Di **Settings -> Environment Variables**, tambahkan:
   - `VITE_API_BASE_URL`: URL HTTPS publik **Cloudflare Tunnel** backend Anda + `/api` (tanpa trailing slash), contoh:
     ```text
     https://api-kometa.domain-anda.com/api
     ```
     > **Dilarang** mengisi `localhost`, `127.0.0.1`, atau IP LAN laptop (`192.168.x.x`) pada environment variable Vercel produksi!
5. Klik **Redeploy** setiap kali Anda mengubah `VITE_API_BASE_URL` (karena Vite menyisipkan variabel `VITE_*` saat waktu build).

---

## 3. Verifikasi Pasca-Deploy (Dari Jaringan/Perangkat Berbeda)

1. Buka `https://kometa-nine.vercel.app` dari **smartphone** (data seluler, bukan Wi-Fi yang sama dengan laptop).
2. Periksa DevTools / perilaku halaman:
   - Halaman login atau **Setup Pertama Kali** terbuka tanpa error `Failed to fetch` / CORS.
   - Uji login, buat surat, unggah & unduh lampiran PDF, verifikasi QR, serta refresh halaman pada route sub-path.
3. Pastikan backend Django dan `cloudflared` di laptop sedang aktif selama pengujian dan penggunaan.
