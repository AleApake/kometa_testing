# Panduan Troubleshooting Tailscale Funnel & KOMETA

Dokumen ini membahas penyebab dan langkah perbaikan cepat untuk masalah umum pada arsitektur **Vercel -> Tailscale Funnel (`https://YOUR-TAILSCALE-HOSTNAME.ts.net/`) -> Waitress Django (`127.0.0.1:8000`) -> XAMPP MariaDB 10.11 (`127.0.0.1:3307`)**.

---

## 1. Error `502 Bad Gateway`

**Arti:** Tailscale Funnel aktif dan berhasil menerima request HTTPS dari internet, tetapi gagal menghubungi backend Django di `http://127.0.0.1:8000`.

**Langkah diagnosis:**
```powershell
# 1. Cek apakah ada proses listen di port 8000
Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue

# 2. Uji endpoint lokal secara langsung
Invoke-RestMethod http://127.0.0.1:8000/api/health/

# 3. Cek log error Waitress jika dijalankan di background
Get-Content backend\logs\waitress.err.log -Tail 40
```

**Solusi:**
1. Jika port `8000` kosong, jalankan ulang backend:
   ```powershell
   .\backend\scripts\start_kometa.ps1 -Background
   ```
2. Jika `tailscale funnel status` mengarah ke port yang salah (mis. bukan `8000`), perbaiki mapping Funnel:
   ```powershell
   .\backend\scripts\start_tailscale_funnel.ps1 -ForceReplaceRoot
   ```
3. Pastikan `waitress` dijalankan di `127.0.0.1:8000` dan MariaDB `3307` aktif.

---

## 2. Error `No serve config` saat Menjalankan `tailscale funnel status`

**Arti:** Belum ada aturan proxy Funnel/Serve yang disimpan pada node Tailscale Windows ini (atau konfigurasi sempat di-reset).

**Solusi:**
1. Pastikan **MagicDNS**, **HTTPS Certificates**, dan izin ACL `funnel` sudah aktif di Tailscale Admin Console (`https://login.tailscale.com/admin/dns` dan `/admin/acls`).
2. Pastikan Tailscale sudah berjalan:
   ```powershell
   tailscale status
   ```
3. Aktifkan Funnel di background menuju port `8000`:
   ```powershell
   tailscale funnel --bg 8000
   ```
   *(Atau jalankan `.\backend\scripts\start_tailscale_funnel.ps1`.)*
4. Verifikasi kembali:
   ```powershell
   tailscale funnel status
   ```
   Harus muncul `https://YOUR-TAILSCALE-HOSTNAME.ts.net (Funnel on)` dan `proxy http://127.0.0.1:8000`.

---

## 3. Error `Connection closed unexpectedly`

**Penyebab umum:**
1. Layanan Windows `Tailscale` sempat restart/sleep, atau koneksi Wi-Fi/internet laptop terputus sesaat.
2. Backend Waitress crash/restart saat request HTTPS sedang mengalir.
3. Versi Tailscale client lama atau sesi login tailnet kedaluwarsa.

**Langkah perbaikan:**
```powershell
# 1. Periksa layanan Tailscale Windows
Get-Service Tailscale

# 2. Restart layanan bila status tidak Running / bermasalah
Restart-Service Tailscale
Start-Sleep -Seconds 3

# 3. Pastikan status kembali Running
tailscale status

# 4. Pastikan konfigurasi Funnel masih mengarah ke port 8000
tailscale funnel status
# Jika tertulis "No serve config":
.\backend\scripts\start_tailscale_funnel.ps1

# 5. Pastikan Waitress tetap hidup di port 8000
.\deployment\windows\health-check.ps1 -CheckTailscale -CheckMariaDbVersion
```
> Jika muncul berulang setelah laptop diam lama, matikan mode **Sleep** Windows saat terhubung ke listrik (*Settings -> System -> Power & battery*).

---

## 4. Verifikasi Database XAMPP MariaDB 10.11 (`127.0.0.1:3307`)

```powershell
# Cek port TCP 3307
Test-NetConnection -ComputerName 127.0.0.1 -Port 3307

# Jalankan preflight versi & akses kometa_db
.\backend\.venv\Scripts\python.exe backend\scripts\check_mariadb.py

# Jalankan Django DB check & status migrasi
cd backend
.\.venv\Scripts\python.exe manage.py check --database default
.\.venv\Scripts\python.exe manage.py migrate --check
```

- Pastikan `my.ini` di XAMPP menggunakan `port=3307` dan `backend\.env` berisi `DB_HOST=127.0.0.1`, `DB_PORT=3307`, `DB_NAME=kometa_db`, `DB_USER=kometa_django`.
- **Jangan** mengekspos port `3307` ke internet atau menjalankan `tailscale funnel 3307`.

---

## 5. Error `CORS policy blocked` / `403 Origin tidak diizinkan` / `DisallowedHost`

1. Pastikan `backend\.env` cocok persis dengan URL Vercel dan Tailscale Funnel (**tanpa trailing `/`**):
   ```env
   FRONTEND_URL=https://YOUR-VERCEL-PROJECT.vercel.app
   BACKEND_URL=https://YOUR-TAILSCALE-HOSTNAME.ts.net
   ALLOWED_HOSTS=localhost,127.0.0.1,YOUR-TAILSCALE-HOSTNAME.ts.net
   CORS_ALLOWED_ORIGINS=https://YOUR-VERCEL-PROJECT.vercel.app
   CSRF_TRUSTED_ORIGINS=https://YOUR-VERCEL-PROJECT.vercel.app,https://YOUR-TAILSCALE-HOSTNAME.ts.net
   ```
2. Pastikan `SECURE_SSL_REDIRECT=False` (default `config/settings/production.py`) agar preflight `OPTIONS` tidak di-redirect oleh Django.
3. Restart Waitress setelah mengubah `backend\.env`:
   ```powershell
   .\deployment\windows\stop-backend.ps1
   .\backend\scripts\start_kometa.ps1 -Background
   ```

---

## 6. Cookie `HttpOnly` JWT Tidak Tersimpan Lintas Domain (Vercel <-> `*.ts.net`)

- Tailscale Funnel meneruskan header `X-Forwarded-Proto: https` sehingga Django otomatis menerbitkan cookie `HttpOnly; Secure; SameSite=None` ketika `BACKEND_URL` berawalan `https://`.
- Pastikan tidak ada request HTTP biasa (`http://jaler...`) dari frontend; seluruh URL di `kometa-config.js` & `config.js` wajib `https://`.
- Pastikan seluruh permintaan API memakai `frontend/services/api.js` (`credentials: 'include'`).

---

## 7. Port `8000` Sudah Digunakan

```powershell
# Cari PID yang memakai port 8000
Get-NetTCPConnection -LocalPort 8000 -State Listen | Select-Object LocalAddress,LocalPort,OwningProcess
Get-Process -Id <PID>

# Hentikan proses lama yang tertinggal bila memang Waitress lama
.\deployment\windows\stop-backend.ps1
```

---

## 8. Prosedur Pemulihan Lengkap Setelah Laptop Reboot

Jalankan berurutan setelah Windows menyala kembali:
1. Buka **XAMPP Control Panel** -> start **MySQL (MariaDB 10.11)** pada port `3307`.
2. Pastikan **Tailscale** aktif di system tray (`tailscale status` -> Running).
3. Jalankan orkestrator startup:
   ```powershell
   .\deployment\windows\start-all.ps1
   ```
4. Verifikasi akhir dari browser HP menggunakan jaringan seluler:
   - API Health: `https://YOUR-TAILSCALE-HOSTNAME.ts.net/api/health/`
   - Frontend Vercel: `https://YOUR-VERCEL-PROJECT.vercel.app`
