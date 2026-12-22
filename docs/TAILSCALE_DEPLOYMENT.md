# Panduan Deployment KOMETA dengan Tailscale Funnel (Rp0)

Panduan ini menjelaskan langkah demi langkah menjalankan **KOMETA** dengan arsitektur biaya **Rp0**:

| Layer | Teknologi | Alamat / Target |
| :--- | :--- | :--- |
| **Frontend** | HTML5 + CSS3 + Vanilla JS (ES Modules) di **Vercel** | `https://YOUR-VERCEL-PROJECT.vercel.app` *(isi domain Vercel asli Anda)* |
| **HTTPS Public Ingress** | **Tailscale Funnel** | `https://YOUR-TAILSCALE-HOSTNAME.ts.net/` -> `http://127.0.0.1:8000` |
| **Backend API** | **Python + Django 5.2 + DRF + Waitress** (Windows) | `http://127.0.0.1:8000` *(perangkat `jaler`, Tailscale IP `100.80.99.24`)* |
| **Database** | **XAMPP MariaDB 10.11** (Windows, phpMyAdmin) | `127.0.0.1:3307`, DB `kometa_db`, user `kometa_django` |

> **Peringatan Keamanan:** Port database MariaDB **`3307`** **TIDAK BOLEH** diekspos melalui Tailscale Funnel atau port forwarding router. Hanya port backend Django/Waitress **`8000`** yang diteruskan oleh Tailscale Funnel. Jangan pernah menyimpan `backend/.env`, password database, atau Tailscale auth key ke Git.

---

## 1. Instalasi & Login Tailscale di Windows

1. Unduh dan pasang **Tailscale for Windows** dari [https://tailscale.com/download/windows](https://tailscale.com/download/windows) atau via PowerShell:
   ```powershell
   winget install Tailscale.Tailscale
   ```
2. Buka aplikasi Tailscale di system tray atau jalankan di PowerShell:
   ```powershell
   tailscale up
   ```
3. Selesaikan autentikasi di browser hingga perangkat muncul aktif di **Tailscale Admin Console** (`https://login.tailscale.com/admin/machines`).
4. Verifikasi status koneksi:
   ```powershell
   tailscale status
   ```

---

## 2. Mengaktifkan MagicDNS, HTTPS Certificates, dan Tailscale Funnel

1. Buka **Tailscale Admin Console -> DNS** (`https://login.tailscale.com/admin/dns`):
   - Pastikan **MagicDNS** dalam keadaan **Enabled**.
   - Aktifkan **HTTPS Certificates** (**Enable HTTPS**).
2. Buka **Tailscale Admin Console -> Access Controls (ACL)** (`https://login.tailscale.com/admin/acls`):
   - Pastikan kebijakan ACL mengizinkan atribut `funnel` untuk node Anda (contoh bagian `nodeAttrs` standar dari dokumentasi resmi Tailscale):
     ```json
     "nodeAttrs": [
       {
         "target": ["autogroup:member"],
         "attr": ["funnel"]
       }
     ]
     ```
   - Simpan perubahan ACL jika sebelumnya belum aktif.

---

## 3. Menjalankan XAMPP MariaDB 10.11 (`127.0.0.1:3307`)

1. Buka **XAMPP Control Panel** -> klik **Start** pada **MySQL** (MariaDB 10.11).
2. Pastikan XAMPP menggunakan port **`3307`** (bukan `3306`) pada konfigurasi `my.ini` (`port=3307`).
3. Verifikasi database `kometa_db` dan user `kometa_django` sudah ada (melalui **phpMyAdmin** atau `database/mariadb/01_init.sql`).
4. Validasi koneksi dari PowerShell:
   ```powershell
   cd C:\path\ke\kometa_testing\backend
   .\.venv\Scripts\python.exe scripts\check_mariadb.py
   ```
   Output harus menunjukkan versi MariaDB `>= 10.11` dan status OK pada `127.0.0.1:3307/kometa_db`.

---

## 4. Konfigurasi `backend\.env`

Salin template jika belum ada:
```powershell
Copy-Item backend\.env.example backend\.env
```

Isi variabel utama di `backend\.env` (jangan pernah di-commit ke Git):
```env
DJANGO_SETTINGS_MODULE=config.settings.production
DJANGO_SECRET_KEY=<isi-string-acak-minimal-50-karakter>
JWT_SECRET=<isi-string-acak-minimal-64-karakter>
QR_HMAC_SECRET=<isi-string-acak-minimal-32-karakter>
DEBUG=False
TIME_ZONE=Asia/Jakarta

FRONTEND_URL=https://YOUR-VERCEL-PROJECT.vercel.app
BACKEND_URL=https://YOUR-TAILSCALE-HOSTNAME.ts.net
ALLOWED_HOSTS=localhost,127.0.0.1,YOUR-TAILSCALE-HOSTNAME.ts.net
CORS_ALLOWED_ORIGINS=https://YOUR-VERCEL-PROJECT.vercel.app
CSRF_TRUSTED_ORIGINS=https://YOUR-VERCEL-PROJECT.vercel.app,https://YOUR-TAILSCALE-HOSTNAME.ts.net

DB_NAME=kometa_db
DB_USER=kometa_django
DB_PASSWORD=<password-lokal-mariadb>
DB_HOST=127.0.0.1
DB_PORT=3307
```

> Ganti `https://YOUR-VERCEL-PROJECT.vercel.app` dengan URL Vercel Anda yang asli (tanpa garis miring di akhir). Jika memakai preview URL Vercel tambahan, pisahkan dengan koma pada `CORS_ALLOWED_ORIGINS` dan `CSRF_TRUSTED_ORIGINS`.

---

## 5. Menjalankan Backend Django + Waitress

Jalankan skrip startup aman (akan memeriksa Python, `.venv`, MariaDB `3307`, port `8000`, `manage.py check`, `migrate --check`, lalu menyalakan Waitress dan menguji `/api/health/`):

```powershell
# Mode background (direkomendasikan saat dipasangkan dengan skrip Funnel):
.\backend\scripts\start_kometa.ps1 -Background

# Atau mode foreground (melihat log langsung di terminal):
.\backend\scripts\start_kometa.ps1
```

Uji endpoint lokal secara manual:
```powershell
Invoke-RestMethod http://127.0.0.1:8000/api/health/
```
Respons yang diharapkan: `status: "ok"`, `database: true`, `engine: "mysql"`.

*(Jika ini instalasi baru dan migrasi belum diterapkan, jalankan `.\backend\.venv\Scripts\python.exe backend\manage.py migrate` lalu `init_reference_data` terlebih dahulu — **jangan** menghapus migrasi atau melakukan flush database produksi.)*

---

## 6. Mengaktifkan Tailscale Funnel & Mendapatkan URL Resmi

Jalankan skrip otomatis (tidak menimpa konfigurasi Serve lain secara diam-diam dan membaca URL aktual langsung dari CLI):

```powershell
.\backend\scripts\start_tailscale_funnel.ps1
```

Atau secara manual melalui CLI:
```powershell
tailscale funnel --bg 8000
tailscale funnel status
```

Verifikasi bahwa output menampilkan mapping ke `http://127.0.0.1:8000` (atau `localhost:8000`) dan **bukan** `No serve config`:
```text
https://YOUR-TAILSCALE-HOSTNAME.ts.net (Funnel on)
|-- / proxy http://127.0.0.1:8000
```

Uji endpoint HTTPS publik dari laptop **dan** dari jaringan seluler HP (bukan Wi-Fi yang sama):
```powershell
Invoke-RestMethod https://YOUR-TAILSCALE-HOSTNAME.ts.net/api/health/
```

---

## 7. Menghubungkan Frontend Statis Vercel

1. Sumber konfigurasi API global frontend berada di:
   - `frontend/assets/js/core/kometa-config.js`
   - `frontend/assets/js/core/config.js`
   Nilai produksi default sudah mengarah ke:
   ```js
   PRODUCTION_API_BASE = '';
   ```
   - Saat dibuka di `localhost`/`127.0.0.1`, otomatis memakai `/api`.
   - Saat dibuka di domain Vercel (non-lokal), URL API **wajib** diset melalui `<meta name="kometa-api-base">` atau `window.KOMETA_CONFIG.apiBase` (bila kosong, aplikasi melempar error konfigurasi yang jelas dan tidak menebak hostname).
2. Pasang URL backend Tailscale aktual Anda per deployment melalui tag HTML:
   ```html
   <meta name="kometa-api-base" content="https://<nama-node>.ts.net/api" />
   ```
3. Pastikan konfigurasi project di **Vercel Dashboard**:
   - **Framework Preset**: `Other`
   - **Root Directory**: `frontend`
   - **Build Command**: *(kosong, atau injeksi `<meta>` dari `VITE_API_BASE_URL` saat build)*
   - **Output Directory**: `.`
4. Setelah deploy, salin URL Vercel asli (mis. `https://nama-project-anda.vercel.app`) ke `FRONTEND_URL`, `CORS_ALLOWED_ORIGINS`, dan `CSRF_TRUSTED_ORIGINS` di `backend\.env`, lalu restart Waitress.

> **Catatan Environment Variable Vercel:** Karena frontend KOMETA berupa HTML/CSS/Vanilla JS statis tanpa bundler (`Vite`/`Next.js`), browser tidak membaca `VITE_API_BASE_URL` / `process.env` secara langsung. Gunakan `<meta name="kometa-api-base">`, `window.KOMETA_CONFIG.apiBase`, atau langkah injeksi build-time ringan di Vercel (detail: `docs/tailscale-setup-guide.md`).

---

## 8. Orkestrasi Startup Harian (Lokal) & Pengaturan Daya Laptop

Untuk memeriksa prasyarat, menjalankan backend Waitress di `127.0.0.1:8000`, dan memeriksa health lokal (**tidak** mengaktifkan Funnel secara otomatis):

```powershell
.\deployment\windows\start-all.ps1
```

Agar server di laptop tidak terputus saat beroperasi:
1. Di **Windows Settings -> System -> Power & battery**, atur **When plugged in, put my device to sleep after** menjadi **Never**.
2. Gunakan koneksi charger saat layanan KOMETA diakses dari luar.
3. Simpan perubahan konfigurasi kode di branch lokal `feature/tailscale-deployment` sebelum push ke GitHub:
   ```powershell
   git checkout -b feature/tailscale-deployment
   git status
   ```
