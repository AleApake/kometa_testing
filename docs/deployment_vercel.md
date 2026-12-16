# Panduan Deployment Frontend ke Vercel — KOMETA

Frontend KOMETA dibangun dengan **HTML5 + CSS3 + Vanilla JavaScript (ES Modules)** murni (tanpa React, TypeScript, Vite, atau bundler) di folder `frontend/` dan di-deploy sebagai situs statis ke **Vercel** (`https://kometa-nine.vercel.app`), sementara backend **Python Django** & **XAMPP MariaDB 10.11** berjalan di laptop/server melalui **Cloudflare Named Tunnel (HTTPS)**.

---

## 1. File Konfigurasi yang Tersedia

- `frontend/vercel.json`: Konfigurasi statis murni (`framework: null`, `buildCommand: ""`, `outputDirectory: "."`, `cleanUrls: true`), rewrite rute sub-halaman agar refresh URL langsung bekerja tanpa `404`, serta header keamanan (`X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy: camera=(self)`).
- `frontend/assets/js/core/config.js`: Mengatur resolusi endpoint API runtime dari `<meta name="kometa-api-base">` atau `window.KOMETA_CONFIG.apiBase` (default `/api` untuk preview same-origin).

---

## 2. Langkah Menghubungkan & Deploy ke Vercel

1. Push repository KOMETA hasil revisi ke repository GitHub Anda (**pastikan `.env` tidak ikut ter-commit**).
2. Di **Vercel Dashboard**, pilih project `kometa-nine` (atau **Add New Project**) -> hubungkan ke repository GitHub tersebut.
3. Pastikan konfigurasi build:
   - **Framework Preset**: `Other` (`null`)
   - **Root Directory**: `frontend`
   - **Build Command**: *(kosongkan / `""`)*
   - **Output Directory**: `.`
4. Arahkan base URL backend pada `<meta name="kometa-api-base" content="https://api-kometa.domain-anda.com/api" />` di file HTML `frontend/` (atau suntikkan `window.KOMETA_CONFIG = { apiBase: "https://api-kometa.domain-anda.com/api" }`):
   > **Dilarang** mengisi `localhost`, `127.0.0.1`, atau IP LAN laptop (`192.168.x.x`) pada konfigurasi produksi Vercel!
5. Klik **Deploy / Redeploy** di Vercel.

---

## 3. Verifikasi Pasca-Deploy (Dari Jaringan/Perangkat Berbeda)

1. Buka `https://kometa-nine.vercel.app` dari **smartphone** (data seluler, bukan Wi-Fi yang sama dengan laptop).
2. Periksa DevTools / perilaku halaman:
   - Halaman `/login.html` (atau **Setup Pertama Kali** pada database kosong) terbuka tanpa error `Failed to fetch` / CORS.
   - Uji login (cookie `HttpOnly` JWT persisten lintas refresh tanpa token di `localStorage`/`sessionStorage`), buat surat, unggah & unduh lampiran PDF, verifikasi QR di `/verifikasi`, serta refresh halaman pada sub-path seperti `/surat/daftar.html` atau `/admin/pengguna.html`.
3. Pastikan backend Django dan `cloudflared` di laptop sedang aktif selama pengujian dan penggunaan.
