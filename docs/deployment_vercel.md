# Panduan Deployment Frontend ke Vercel — KOMETA

Frontend KOMETA dibangun dengan **HTML5 + CSS3 + Vanilla JavaScript (ES Modules)** murni (tanpa React, TypeScript, Vite, atau bundler) di folder `frontend/` dan di-deploy sebagai situs statis ke **Vercel** (`https://kometa.DOMAIN-UTAMA`), sementara backend **Python Django + Waitress** & **XAMPP MariaDB 10.11** berjalan di Windows melalui **Cloudflare Named Tunnel (`https://api.kometa.DOMAIN-UTAMA`)**.

---

## 1. File Konfigurasi yang Tersedia

- `frontend/vercel.json`: Konfigurasi statis murni (`framework: null`, `buildCommand: ""`, `outputDirectory: "."`, `cleanUrls: true`), rewrite rute sub-halaman agar refresh URL langsung bekerja tanpa `404`, serta header keamanan (`X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy: camera=(self)`).
- `frontend/assets/js/core/kometa-config.js` & `frontend/assets/js/core/config.js`: Satu sumber konfigurasi API runtime global yang otomatis mengarah ke `https://api.kometa.DOMAIN-UTAMA/api` di domain produksi dan `/api` di `localhost`/`127.0.0.1`.

---

## 2. Langkah Menghubungkan & Deploy ke Vercel

1. Push repository KOMETA ke repository GitHub Anda (**pastikan `backend/.env` tidak ikut ter-commit**).
2. Di **Vercel Dashboard**, hubungkan project ke repository GitHub tersebut dan tautkan custom domain `kometa.DOMAIN-UTAMA`.
3. Pastikan konfigurasi build:
   - **Framework Preset**: `Other` (`null`)
   - **Root Directory**: `frontend`
   - **Build Command**: *(kosongkan / `""`)*
   - **Output Directory**: `.`
4. Pastikan `frontend/assets/js/core/kometa-config.js` mengarah ke `https://api.kometa.DOMAIN-UTAMA/api` (otomatis untuk seluruh halaman non-lokal):
   > **Dilarang** mengisi `localhost`, `127.0.0.1`, atau IP LAN (`192.168.x.x`) sebagai target API produksi Vercel!
5. Klik **Deploy / Redeploy** di Vercel.

---

## 3. Verifikasi Pasca-Deploy (Dari Jaringan/Perangkat Berbeda)

1. Buka `https://kometa.DOMAIN-UTAMA` dari **smartphone** (data seluler, bukan Wi-Fi yang sama dengan server Windows).
2. Periksa DevTools / perilaku halaman:
   - Halaman `/login.html` (atau **Setup Pertama Kali** pada database kosong) terbuka tanpa error `Failed to fetch` / CORS.
   - Uji login (cookie `HttpOnly` JWT persisten lintas refresh tanpa token di `localStorage`/`sessionStorage`), buat surat, unggah & unduh lampiran PDF, verifikasi QR di `/verifikasi`, serta refresh halaman pada sub-path seperti `/surat/daftar.html` atau `/admin/pengguna.html`.
3. Pastikan Waitress dan `cloudflared` di server Windows sedang aktif selama pengujian dan operasional.
