# Panduan Manual Tailscale Funnel — KOMETA

Panduan ini menjelaskan cara mengaktifkan, memverifikasi, mengonfigurasi, dan menonaktifkan **Tailscale Funnel** secara **mandiri** oleh pemilik project.

> **Penting:** AI agent **tidak** mengaktifkan Funnel secara publik, **tidak** mengubah DNS, dan **tidak** menebak atau meng-hardcode hostname Tailscale Anda. Seluruh langkah di bawah dijalankan sendiri di perangkat Windows pemilik project.

---

## 1. Arsitektur Target

```text
Internet (HTTPS)
  -> Tailscale Funnel (https://<YOUR-TAILSCALE-HOSTNAME>.ts.net)
  -> Waitress / Django 5.2 (http://127.0.0.1:8000)
  -> XAMPP MariaDB 10.11 lokal (127.0.0.1:3307, database kometa_db)
```

- **Port `8000`** hanya mendengarkan `127.0.0.1:8000` (tidak perlu port forwarding router).
- **Port MariaDB `3307`** tetap lokal dan **DILARANG** diekspos melalui Funnel.

---

## 2. Prasyarat Sebelum Mengaktifkan Funnel

1. Jalankan pemeriksaan lokal (read-only):
   ```powershell
   .\deployment\windows\check-prerequisites.ps1
   ```
2. Pasang Tailscale di Windows jika belum terpasang (`https://tailscale.com/download/windows` atau `winget install Tailscale.Tailscale`).
3. Login ke akun Tailscale Anda secara mandiri:
   ```powershell
   tailscale up
   tailscale status
   ```
4. Di **Tailscale Admin Console**:
   - **DNS (`https://login.tailscale.com/admin/dns`)**: aktifkan **MagicDNS** dan **HTTPS Certificates**.
   - **Access Controls (`https://login.tailscale.com/admin/acls`)**: pastikan `nodeAttrs` mengizinkan atribut `funnel` untuk node/user Anda.
5. Pastikan backend lokal sudah berjalan dan sehat terlebih dahulu:
   ```powershell
   .\deployment\windows\start-all.ps1
   Invoke-RestMethod http://127.0.0.1:8000/api/health/
   ```
   *(Catatan: `start-all.ps1` **tidak** mengaktifkan Funnel secara otomatis.)*

---

## 3. Aktivasi Manual Tailscale Funnel

Periksa versi Tailscale Anda terlebih dahulu (`tailscale version`), lalu jalankan secara manual salah satu cara berikut:

**Opsi A — CLI Tailscale langsung:**
```powershell
tailscale funnel --bg 8000
```

**Opsi B — Skrip aman dengan konfirmasi eksplisit:**
```powershell
.\backend\scripts\start_tailscale_funnel.ps1 -ConfirmEnable
```

---

## 4. Verifikasi & Mengambil Hostname Resmi

Jalankan:
```powershell
tailscale funnel status
```

Pastikan output menunjukkan `Funnel on` dan proxy mengarah **hanya** ke `http://127.0.0.1:8000` (bukan `No serve config` dan bukan port `3307`). Catat hostname HTTPS aktual `https://<YOUR-TAILSCALE-HOSTNAME>.ts.net` yang ditampilkan CLI.

Perbarui `backend\.env` dengan hostname asli tersebut (tanpa garis miring di akhir):
```env
BACKEND_URL=https://<YOUR-TAILSCALE-HOSTNAME>.ts.net
ALLOWED_HOSTS=localhost,127.0.0.1,<YOUR-TAILSCALE-HOSTNAME>.ts.net
FRONTEND_URL=https://<YOUR-VERCEL-PROJECT>.vercel.app
CORS_ALLOWED_ORIGINS=https://<YOUR-VERCEL-PROJECT>.vercel.app
CSRF_TRUSTED_ORIGINS=https://<YOUR-VERCEL-PROJECT>.vercel.app,https://<YOUR-TAILSCALE-HOSTNAME>.ts.net
USE_X_FORWARDED_HOST=True
ADMIN_BOOTSTRAP_SECRET=<secret-acak-kuat>
```

Restart backend agar env terbaru dimuat:
```powershell
.\deployment\windows\stop-all.ps1
.\deployment\windows\start-all.ps1 -CheckPublic
```

Uji dari jaringan eksternal (mis. data seluler HP):
```powershell
Invoke-RestMethod https://<YOUR-TAILSCALE-HOSTNAME>.ts.net/api/health/
```
Respons yang benar hanya mengembalikan `{"status": "ok", "database": true}` tanpa membocorkan credential atau jenis/engine database.

---

## 5. Menghubungkan Frontend Statis Vercel (`VITE_API_BASE_URL`)

KOMETA memakai **HTML5 + CSS3 + Vanilla JavaScript murni (tanpa Vite/React/bundler)** sehingga browser tidak membaca `process.env` atau `VITE_API_BASE_URL` secara langsung di runtime.

Dua cara aman menghubungkan frontend Vercel ke URL Funnel asli Anda:
1. **Override HTML (paling sederhana)**: isi `<meta name="kometa-api-base" content="https://<YOUR-TAILSCALE-HOSTNAME>.ts.net/api" />` atau `window.KOMETA_CONFIG = { apiBase: "https://<YOUR-TAILSCALE-HOSTNAME>.ts.net/api" }`.
2. **Injeksi dari Vercel Environment Variable `VITE_API_BASE_URL` saat deploy** (tanpa menambah Vite/bundler): tambahkan env var `VITE_API_BASE_URL=https://<YOUR-TAILSCALE-HOSTNAME>.ts.net/api` di Vercel Dashboard dan gunakan build command satu baris opsional yang menulis ulang tag meta `<meta name="kometa-api-base">`.

> Bila URL belum dikonfigurasi pada host non-lokal (Vercel), frontend akan menampilkan pesan kesalahan konfigurasi yang jelas dan tidak akan menebak URL backend.

---

## 6. Analisis Risiko Third-Party Cookies (Vercel <-> `*.ts.net`)

- Autentikasi KOMETA saat ini menggunakan **HttpOnly Cookie JWT** (`kometa_access`, `kometa_refresh`) dengan `SameSite=None; Secure` saat request masuk melalui HTTPS (`X-Forwarded-Proto: https`).
- Karena domain `*.vercel.app` dan `*.ts.net` adalah **different eTLD+1 (cross-site)**, browser modern seperti **Safari (ITP)**, **Firefox**, dan mode privasi **Chrome** dapat memblokir atau mempartisi *third-party cookies*.
- **Belum dapat diklaim kompatibel di semua browser sebelum diuji pada browser sebenarnya** melalui domain Vercel dan URL Tailscale Funnel live.
- **Opsi mitigasi yang menjaga keamanan** (jika pengujian nyata menunjukkan cookie terblokir):
  1. Uji terlebih dahulu di Chrome, Firefox, dan Safari (desktop & HP) memakai URL HTTPS asli.
  2. Gunakan custom domain milik organisasi yang sama (mis. `kometa.<domain-anda>` dan `api.<domain-anda>`), atau pertimbangkan `Partitioned` (CHIPS) pada browser yang mendukung.
  3. Hanya jika diperlukan setelah evaluasi keamanan dan pengujian menyeluruh, pertimbangkan migrasi ke `Authorization: Bearer` di memori JS (jangan simpan token JWT di `localStorage`/`sessionStorage`).

---

## 7. Menonaktifkan Tailscale Funnel

Untuk menghentikan akses publik kapan saja:
```powershell
# Hentikan Funnel di background (periksa terlebih dahulu dengan tailscale funnel status)
tailscale funnel --bg off
# Atau jika menggunakan versi CLI yang mendukung reset:
tailscale funnel reset
# Verifikasi sudah tidak ada serve/funnel aktif:
tailscale funnel status
```

Untuk menghentikan backend KOMETA yang dikelola skrip:
```powershell
.\deployment\windows\stop-all.ps1
```

---

## 8. Troubleshooting Singkat

Lihat panduan lengkap di [`docs/TAILSCALE_TROUBLESHOOTING.md`](TAILSCALE_TROUBLESHOOTING.md) untuk error `502 Bad Gateway`, `No serve config`, `Connection closed unexpectedly`, verifikasi MariaDB `127.0.0.1:3307`, CORS/CSRF/`DisallowedHost`, dan pemulihan pasca-reboot Windows.
