# Audit Migrasi Cloudflare Tunnel ke Tailscale Funnel — KOMETA

Dokumen ini mencatat hasil audit seluruh referensi **Cloudflare / `cloudflared` / `trycloudflare` / domain lama (`api.kometa.DOMAIN-UTAMA`, `kometa.DOMAIN-UTAMA`) / Vercel URL** pada repository KOMETA sebelum dan sesudah migrasi ke **Tailscale Funnel** (`https://jaler.tail5fa615.ts.net/` -> `http://127.0.0.1:8000`).

**Prinsip Audit:**
- Tidak dilakukan find-and-replace membabi buta.
- Setiap kemunculan dikategorikan berdasarkan fungsi aktualnya.
- File template/skrip/dokumentasi Cloudflare lama **tidak dihapus sembarangan**, melainkan ditandai sebagai arsip/deprecated agar jejak keputusan tetap jelas dan tidak ada ketergantungan runtime aktif ke Cloudflare.
- Domain frontend Vercel tidak direkayasa; seluruh konfigurasi produksi memakai placeholder eksplisit `https://DOMAIN-FRONTEND-VERCEL` (atau `https://frontend.example.com` khusus pada job CI terisolasi).
- Konfigurasi XAMPP MariaDB 10.11 (`DB_NAME=kometa_db`, `DB_USER=kometa_django`, `DB_HOST=127.0.0.1`, `DB_PORT=3307`) dipertahankan tanpa perubahan dan **tidak pernah diekspos** melalui Tailscale Funnel.

---

## Ringkasan Hasil Audit (35 File Ditemukan pada Pencarian Awal)

| # | File | Kategori Awal | Tindakan Migrasi | Status Akhir |
| :- | :--- | :--- | :--- | :--- |
| 1 | `frontend/assets/js/core/kometa-config.js` | **Aktif (URL lama)** | `PRODUCTION_API_BASE` diubah dari `https://api.kometa.DOMAIN-UTAMA/api` ke `https://jaler.tail5fa615.ts.net/api` (tetap `/api` untuk `localhost`/`127.0.0.1`, normalisasi mencegah `/api/api/`). | **Dimigrasikan** |
| 2 | `frontend/assets/js/core/config.js` | **Aktif (URL lama)** | `PRODUCTION_API_BASE` diubah dari `https://api.kometa.DOMAIN-UTAMA/api` ke `https://jaler.tail5fa615.ts.net/api`. | **Dimigrasikan** |
| 3 | `frontend/services/api.js` | **Aktif (pesan error user)** | Pesan error HTTP `502` dan kegagalan jaringan diubah dari `Cloudflare Tunnel` ke `Tailscale Funnel`. | **Dimigrasikan** |
| 4 | `backend/.env.example` | **Aktif (template env)** | Diperbarui ke `BACKEND_URL=https://jaler.tail5fa615.ts.net`, `ALLOWED_HOSTS=localhost,127.0.0.1,jaler.tail5fa615.ts.net`, `FRONTEND_URL=https://DOMAIN-FRONTEND-VERCEL`, `CORS_ALLOWED_ORIGINS=https://DOMAIN-FRONTEND-VERCEL`, `CSRF_TRUSTED_ORIGINS=https://DOMAIN-FRONTEND-VERCEL,https://jaler.tail5fa615.ts.net`. `DB_PORT=3307` tetap. | **Dimigrasikan** |
| 5 | `.env.example` | **Komentar referensi** | Referensi komentar baris 16 diubah dari Cloudflare Named Tunnel ke Tailscale Funnel (`docs/TAILSCALE_DEPLOYMENT.md`). | **Dimigrasikan** |
| 6 | `backend/config/settings/base.py` | **Aktif (default `FRONTEND_URL`)** | Default `FRONTEND_URL` diubah dari `https://kometa.DOMAIN-UTAMA` menjadi `""` agar tidak memasukkan domain fiktif ke `CORS_ALLOWED_ORIGINS`/`CSRF_TRUSTED_ORIGINS` saat variabel env belum diset. `ALLOWED_HOSTS` tetap otomatis membaca hostname dari `BACKEND_URL`. | **Dimigrasikan** |
| 7 | `backend/config/settings/production.py` | **Komentar & pesan error** | Pesan `ImproperlyConfigured` dan komentar terminasi TLS diubah dari `Cloudflare Tunnel` ke `Tailscale Funnel`. `SECURE_SSL_REDIRECT` tetap `False` secara default. | **Dimigrasikan** |
| 8 | `backend/config/urls.py` | **Komentar** | Komentar route `/media/org_logos/` diubah dari `Cloudflare Tunnel` ke `Tailscale Funnel`. | **Dimigrasikan** |
| 9 | `backend/run_preview.py` | **Aktif (allowlist origin preview)** | `_allowed_cookie_origins()` diperbarui agar mengizinkan `https://jaler.tail5fa615.ts.net` dan `https://domain-frontend-vercel` (selain membaca env `FRONTEND_URL`, `CORS_ALLOWED_ORIGINS`, `CSRF_TRUSTED_ORIGINS`). | **Dimigrasikan** |
| 10 | `server.mjs` | **Aktif (fallback JSON 503)** | Pesan JSON `503` pada static fallback server diubah dari Cloudflare Named Tunnel ke Tailscale Funnel (`https://jaler.tail5fa615.ts.net/api`). | **Dimigrasikan** |
| 11 | `deployment/windows/start-all.ps1` | **Aktif (orkestrator Windows)** | Default `PublicHealthUrl` diubah ke `https://jaler.tail5fa615.ts.net/api/health/`, langkah `[5/6]` diubah memanggil `backend/scripts/start_tailscale_funnel.ps1` (tidak lagi memanggil `cloudflared`). | **Dimigrasikan** |
| 12 | `deployment/windows/health-check.ps1` | **Aktif (health check Windows)** | Default `PublicHealthUrl` diubah ke `https://jaler.tail5fa615.ts.net/api/health/`, ditambahkan switch `-CheckTailscale`, label output diperbarui ke `Tailscale Funnel HTTPS`, switch lama `-CheckCloudflareService` dipertahankan opsional agar tidak memutus skrip lama pengguna. | **Dimigrasikan** |
| 13 | `.github/workflows/ci.yml` | **Aktif (CI env)** | `BACKEND_URL` diubah ke `https://jaler.tail5fa615.ts.net`, `ALLOWED_HOSTS` ke `localhost,127.0.0.1,jaler.tail5fa615.ts.net`, `FRONTEND_URL`/`CORS_ALLOWED_ORIGINS` ke `https://frontend.example.com` (RFC placeholder non-fiktif), `CSRF_TRUSTED_ORIGINS` ke keduanya. `DB_PORT: "3307"` tetap. | **Dimigrasikan** |
| 14 | `tests/frontend_api_config.test.mjs` | **Test** | Assertion diperbarui ke `https://jaler.tail5fa615.ts.net/api`, pencegahan double `/api/api/`, dan pesan error `Tailscale Funnel`. | **Dimigrasikan** |
| 15 | `backend/tests/test_preview_server.py` | **Test** | Origin uji lintas-domain diperbarui ke `https://DOMAIN-FRONTEND-VERCEL` (dan verifikasi cookie `HttpOnly; SameSite=None; Secure`). | **Dimigrasikan** |
| 16 | `backend/tests/test_kometa_e2e.py` | **Test** | Origin uji lintas-domain menggunakan `getattr(settings, "FRONTEND_URL", "") or "https://frontend.example.com"` (sesuai env CI tanpa hardcode domain lama). | **Dimigrasikan** |
| 17 | `README.md` | **Dokumentasi** | Diperbarui ke arsitektur Tailscale Funnel + tautan ke `docs/TAILSCALE_DEPLOYMENT.md`, `docs/TAILSCALE_TROUBLESHOOTING.md`, dan `docs/TAILSCALE_MIGRATION_AUDIT.md`. | **Diperbarui** |
| 18 | `KOMETA_DEPLOYMENT_CHECKLIST.md` | **Dokumentasi** | Checklist diperbarui ke Tailscale Funnel (`https://jaler.tail5fa615.ts.net/api/health/`). | **Diperbarui** |
| 19 | `docs/deployment_vercel.md` | **Dokumentasi** | Diperbarui ke integrasi Vercel <-> Tailscale Funnel. | **Diperbarui** |
| 20 | `docs/troubleshooting.md` | **Dokumentasi** | Diperbarui dengan rujukan ke `docs/TAILSCALE_TROUBLESHOOTING.md`. | **Diperbarui** |
| 21 | `docs/environment_variables.md` | **Dokumentasi** | Diperbarui ke `BACKEND_URL=https://jaler.tail5fa615.ts.net` dan `FRONTEND_URL=https://DOMAIN-FRONTEND-VERCEL`. | **Diperbarui** |
| 22 | `docs/installation.md` | **Dokumentasi** | Diperbarui ke prasyarat Tailscale CLI & skrip `backend/scripts/start_kometa.ps1` + `start_tailscale_funnel.ps1`. | **Diperbarui** |
| 23 | `docs/DEPLOYMENT_READINESS.md` | **Dokumentasi** | Diperbarui ke status kesiapan arsitektur Tailscale Funnel. | **Diperbarui** |
| 24 | `docs/TECHNOLOGY_MIGRATION.md` | **Dokumentasi** | Diperbarui ke arsitektur deployment Tailscale Funnel. | **Diperbarui** |
| 25 | `docs/testing_documentation.md` | **Dokumentasi** | Diperbarui ke pengujian Tailscale Funnel + Vercel. | **Diperbarui** |
| 26 | `docs/PROTOTYPE14_FIDELITY_AUDIT.md` | **Dokumentasi** | Diperbarui URL API produksi ke `https://jaler.tail5fa615.ts.net/api`. | **Diperbarui** |
| 27 | `docs/FEATURE_GAP_ANALYSIS.md` | **Dokumentasi** | Diperbarui catatan baris J.1 dari Cloudflare Named Tunnel ke Tailscale Funnel. | **Diperbarui** |
| 28 | `backend/cloudflared-config.example.yml` | **Tidak dipakai (legacy template)** | Tidak dipanggil oleh kode runtime maupun skrip startup. Dipertahankan sebagai arsip referensi lama. | **Legacy / Tidak Dipakai** |
| 29 | `deployment/cloudflare/README.md` | **Tidak dipakai (legacy docs)** | Diberi banner **DEPRECATED / ARSIP** yang mengarahkan pembaca ke `docs/TAILSCALE_DEPLOYMENT.md`. | **Deprecated (Arsip)** |
| 30 | `deployment/cloudflare/tunnel-config.example.yml` | **Tidak dipakai (legacy template)** | Dipertahankan sebagai arsip lama (tidak dirujuk runtime/startup). | **Legacy / Tidak Dipakai** |
| 31 | `deployment/windows/install-cloudflare-service.ps1` | **Tidak dipakai (legacy script)** | Tidak lagi dipanggil oleh `start-all.ps1`. Dipertahankan sementara bila suatu saat ingin kembali memakai Cloudflare. | **Legacy / Tidak Dipakai** |
| 32 | `deployment/windows/start-cloudflare.ps1` | **Tidak dipakai (legacy script)** | Tidak lagi dipanggil oleh `start-all.ps1`. Dipertahankan sebagai arsip. | **Legacy / Tidak Dipakai** |
| 33 | `deployment/windows/stop-cloudflare.ps1` | **Tidak dipakai (legacy script)** | Tidak lagi dipanggil oleh skrip startup aktif. Dipertahankan sebagai arsip. | **Legacy / Tidak Dipakai** |
| 34 | `docs/CLOUDFLARE_TUNNEL.md` | **Tidak dipakai (legacy docs)** | Arsip panduan Cloudflare lama (diberi banner deprecated di bagian atas). | **Deprecated (Arsip)** |
| 35 | `docs/deployment_cloudflare_tunnel.md` | **Tidak dipakai (legacy docs)** | Arsip panduan Cloudflare lama (diberi banner deprecated di bagian atas). | **Deprecated (Arsip)** |

---

## File Baru yang Ditambahkan untuk Tailscale Funnel

- `backend/scripts/start_kometa.ps1` — Skrip startup backend Windows (cek Python/venv, baca `.env` tanpa membocorkan secret, cek MariaDB `DB_PORT`/3307, cek port `8000`, Django check, Waitress, verifikasi `/api/health/`).
- `backend/scripts/start_tailscale_funnel.ps1` — Skrip aktivasi & verifikasi Tailscale Funnel (cek CLI, status, hindari menimpa konfigurasi Serve lain, aktifkan `--bg 8000`, baca URL aktual dari CLI tanpa menebak/tanpa auth key, verifikasi `/api/health/`).
- `docs/TAILSCALE_MIGRATION_AUDIT.md` — Dokumen audit ini.
- `docs/TAILSCALE_DEPLOYMENT.md` — Panduan deployment end-to-end Rp0 (Windows + XAMPP MariaDB 10.11 + Waitress + Tailscale Funnel + Vercel).
- `docs/TAILSCALE_TROUBLESHOOTING.md` — Panduan penanganan error `502 Bad Gateway`, `Connection closed unexpectedly`, `No serve config`, CORS/CSRF/Cookie, MariaDB `3307`, dan pemulihan pasca-reboot.

---

## Verifikasi Tidak Ada Ketergantungan Aktif Cloudflare

Setelah migrasi:
- **Frontend (`frontend/`)**: 0 referensi aktif ke Cloudflare / `api.kometa.DOMAIN-UTAMA` / `trycloudflare`.
- **Backend aktif (`backend/config/`, `backend/apps/`, `backend/run_preview.py`, `backend/.env.example`)**: 0 referensi aktif ke Cloudflare.
- **Startup utama Windows (`backend/scripts/start_kometa.ps1`, `backend/scripts/start_tailscale_funnel.ps1`, `deployment/windows/start-all.ps1`)**: 0 ketergantungan ke `cloudflared`.
- **CI (`.github/workflows/ci.yml`)**: 0 referensi ke Cloudflare atau `api.kometa.DOMAIN-UTAMA`.
- **MariaDB**: tetap `127.0.0.1:3307` (`kometa_db`, `kometa_django`) dan tidak diekspos ke internet.
