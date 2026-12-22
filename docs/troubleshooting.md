# Panduan Troubleshooting Koneksi & Deployment — KOMETA

Dokumen ini merangkum penyebab dan solusi untuk seluruh potensi error pada arsitektur **Vercel (Frontend Statis) -> Tailscale Funnel (HTTPS) -> Django (Laptop) -> XAMPP MariaDB 10.11 (Laptop)**. Untuk diagnosis mendalam `502 Bad Gateway`, `No serve config`, dan `Connection closed unexpectedly`, lihat [`docs/TAILSCALE_TROUBLESHOOTING.md`](TAILSCALE_TROUBLESHOOTING.md).

---

## 1. `TypeError: Failed to fetch` / `ERR_CONNECTION_TIMED_OUT` / `502 Bad Gateway`
- **Penyebab**:
  1. Server Waitress Django di Windows belum dijalankan, atau laptop/server sedang sleep/terputus dari internet.
  2. Proses Tailscale Funnel belum aktif atau `tailscale funnel status` menampilkan `No serve config`.
  3. Konfigurasi di `frontend/assets/js/core/kometa-config.js` atau override `<meta name="kometa-api-base">` tidak sesuai URL Funnel aktif.
- **Solusi**:
  1. Pastikan Waitress berjalan pada `127.0.0.1:8000` dan Tailscale Funnel aktif (`.\backend\scripts\start_tailscale_funnel.ps1` atau lihat `docs/TAILSCALE_TROUBLESHOOTING.md`).
  2. Jalankan `.\deployment\windows\health-check.ps1 -CheckTailscale -CheckMariaDbVersion` atau uji langsung `https://YOUR-TAILSCALE-HOSTNAME.ts.net/api/health/` dari browser HP.
  3. Pastikan `frontend/assets/js/core/kometa-config.js` menunjuk ke `https://YOUR-TAILSCALE-HOSTNAME.ts.net/api` lalu redeploy ke Vercel.

## 2. `CORS policy blocked` (`No 'Access-Control-Allow-Origin' header`)
- **Penyebab**: `FRONTEND_URL` atau `CORS_ALLOWED_ORIGINS` di `backend/.env` tidak cocok persis dengan origin frontend (`https://YOUR-VERCEL-PROJECT.vercel.app`), atau `CORS_ALLOW_CREDENTIALS` tidak `True`, atau `SECURE_SSL_REDIRECT=True` membelokkan preflight `OPTIONS`.
- **Solusi**:
  - Set `FRONTEND_URL=https://YOUR-VERCEL-PROJECT.vercel.app`, `CORS_ALLOWED_ORIGINS=https://YOUR-VERCEL-PROJECT.vercel.app` (tanpa trailing `/`), dan pastikan `CORS_ALLOW_CREDENTIALS = True`.
  - Pastikan `SECURE_SSL_REDIRECT=False` saat memakai Tailscale Funnel (default di `production.py`).

## 3. Cookie `HttpOnly` JWT Tidak Tersimpan Lintas-Domain (`YOUR-VERCEL-PROJECT.vercel.app` <-> `YOUR-TAILSCALE-HOSTNAME.ts.net`)
- **Penyebab**: Frontend dan backend Funnel berbeda domain, tetapi cookie dikirim tanpa `SameSite=None; Secure`, atau `BACKEND_URL` di `backend/.env` masih `http://`.
- **Solusi**:
  - Set `BACKEND_URL=https://YOUR-TAILSCALE-HOSTNAME.ts.net` di `backend/.env` agar cookie `HttpOnly; Secure; SameSite=None` aktif otomatis.
  - Pastikan seluruh `fetch` di `frontend/services/api.js` menggunakan `credentials: 'include'`.

## 4. `403 Origin tidak diizinkan` atau `DisallowedHost` (`400 Bad Request`)
- **Penyebab**: Domain Tailscale Funnel atau origin Vercel belum masuk ke `ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS`, atau `CSRF_TRUSTED_ORIGINS`.
- **Solusi**: Isi `FRONTEND_URL=https://YOUR-VERCEL-PROJECT.vercel.app` dan `BACKEND_URL=https://YOUR-TAILSCALE-HOSTNAME.ts.net` di `backend/.env` lalu restart Waitress.

## 5. `ERR_CONNECTION_REFUSED` / Database Connection Error (`2002` / `2003` / `1045`)
- **Penyebab**: Service MariaDB di XAMPP belum dinyalakan, `DB_PORT` berbeda (misal `3307`), atau user `kometa_django@127.0.0.1` belum dibuat.
- **Solusi**: Jalankan MySQL/MariaDB di XAMPP Control Panel, cek status di phpMyAdmin (`127.0.0.1`), dan jalankan `python manage.py check --database default`.

## 6. `401 Unauthorized` / Sesi Kadaluarsa atau Dicabut
- **Penyebab**: Token akses berakhir (30 menit) & refresh cookie sudah dicabut di tabel `kmt_revoked_token` setelah logout, atau `JWT_SECRET` berubah saat server restart.
- **Solusi**: Pastikan `JWT_SECRET` di `backend/.env` diisi nilai tetap (bukan random per proses), lalu login ulang melalui `/login.html`.

## 7. `404 Not Found` saat Refresh Halaman di Vercel atau Saat Memanggil API
- **Penyebab**: Root Directory Vercel tidak diset ke `frontend`, `frontend/vercel.json` belum terpasang, atau konfigurasi di `kometa-config.js` salah.
- **Solusi**: Pastikan Root Directory Vercel adalah `frontend`, `vercel.json` tersedia (`cleanUrls: true` + `rewrites`), dan `kometa-config.js` mengarah ke URL tunnel yang benar.

## 8. Upload / Download Dokumen atau Logo Gagal
- **Penyebab**: Ukuran lampiran melebihi 10 MB (atau logo > 2 MB), ekstensi tidak didukung, folder `backend/media/` tidak writable, atau `CORS_EXPOSE_HEADERS` tidak menyertakan `Content-Disposition`.
- **Solusi**: `CORS_EXPOSE_HEADERS = ["Content-Disposition"]` dan route `/media/org_logos/` sudah dikonfigurasi di `backend/config/settings/base.py` dan `backend/config/urls.py`.

## 9. Email Tidak Terkirim (`EmailLog.status = FAILED`)
- **Penyebab**: Memakai password login Gmail biasa alih-alih **Google App Password** 16 karakter, atau `SMTP_PASS` kosong.
- **Solusi**: Isi `SMTP_PASS` dengan Google App Password di `backend/.env`, restart Django, lalu klik **Kirim Ulang** di menu Admin -> Notifikasi -> Email Outbox.
