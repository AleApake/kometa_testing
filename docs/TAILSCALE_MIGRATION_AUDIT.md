# Audit Migrasi Cloudflare Tunnel ke Tailscale Funnel — KOMETA

Dokumen ini mencatat hasil audit menyeluruh dan status akhir migrasi **KOMETA** dari **Cloudflare Tunnel (`cloudflared`)** ke **Tailscale Funnel** (aktivasi manual oleh pemilik proyek, tanpa hostname Tailscale yang di-hardcode).

- **Arsitektur Target**:
  - Frontend: HTML5 + CSS3 + Vanilla JavaScript statis (tanpa React/TypeScript/Vite) di **Vercel** (`https://YOUR-VERCEL-PROJECT.vercel.app`)
  - Backend: Python + Django 5.2 + DRF + Waitress lokal pada `127.0.0.1:8000`
  - Database: XAMPP MariaDB 10.11 lokal pada `127.0.0.1:3307` (`DB_NAME=kometa_db`, `DB_USER=kometa_django`, tidak diekspos publik)
  - Ingress Publik: Tailscale Funnel (`https://YOUR-TAILSCALE-HOSTNAME.ts.net` -> `http://127.0.0.1:8000`, hanya diaktifkan manual oleh pemilik proyek)

---

## 1. Klasifikasi Temuan Cloudflare & Artefak Lama

| Kategori | Item / File | Status Akhir | Keterangan |
| :--- | :--- | :--- | :--- |
| **1. Dihapus (tidak terpakai)** | `backend/cloudflared-config.example.yml` | **Deleted** | Template konfigurasi `cloudflared` tidak lagi dipakai oleh runtime maupun skrip startup. |
| **1. Dihapus (tidak terpakai)** | `deployment/cloudflare/README.md` | **Deleted** | Dokumentasi Cloudflare Tunnel usang (direktori `deployment/cloudflare/` turut dihapus). |
| **1. Dihapus (tidak terpakai)** | `deployment/cloudflare/tunnel-config.example.yml` | **Deleted** | Template tunnel lama tidak digunakan. |
| **1. Dihapus (tidak terpakai)** | `deployment/windows/install-cloudflare-service.ps1` | **Deleted** | Instalasi Windows Service `cloudflared` tidak dipakai lagi. |
| **1. Dihapus (tidak terpakai)** | `deployment/windows/start-cloudflare.ps1` | **Deleted** | Startup `cloudflared` lama tidak dipakai lagi. |
| **1. Dihapus (tidak terpakai)** | `deployment/windows/stop-cloudflare.ps1` | **Deleted** | Stop `cloudflared` lama tidak dipakai lagi. |
| **1. Dihapus (tidak terpakai)** | `docs/CLOUDFLARE_TUNNEL.md` | **Deleted** | Panduan Cloudflare lama digantikan `docs/tailscale-setup-guide.md`. |
| **1. Dihapus (tidak terpakai)** | `docs/deployment_cloudflare_tunnel.md` | **Deleted** | Panduan deployment Cloudflare lama digantikan `docs/tailscale-setup-guide.md`. |
| **1. Dihapus (flag skrip)** | Switch `-CheckCloudflareService` di `deployment/windows/health-check.ps1` | **Deleted** | Digantikan pengecekan Tailscale dan parameter `-PublicHealthUrl` eksplisit. |
| **2. Diganti dengan Tailscale / Konfigurasi Netral** | `frontend/assets/js/core/kometa-config.js`, `frontend/assets/js/core/config.js` | **Migrated** | Hostname hardcoded (`jaler.tail5fa615.ts.net`) dihapus. `PRODUCTION_API_BASE` diset `''` (fail-loud pada host non-lokal bila belum dikonfigurasi lewat `<meta name="kometa-api-base">` atau `window.KOMETA_CONFIG.apiBase`). |
| **2. Diganti dengan Tailscale / Konfigurasi Netral** | `frontend/services/api.js` | **Migrated** | Pesan error `502`/jaringan mengacu ke Tailscale Funnel; melempar `ApiError` eksplisit bila `getApiBase()` kosong. |
| **2. Diganti dengan Tailscale / Konfigurasi Netral** | `backend/.env.example`, `.github/workflows/ci.yml` | **Migrated** | Seluruh contoh URL memakai placeholder netral (`YOUR-TAILSCALE-HOSTNAME.ts.net`, `YOUR-VERCEL-PROJECT.vercel.app`, `https://backend.example.com` di CI). `DB_PORT=3307` tetap. |
| **2. Diganti dengan Tailscale / Konfigurasi Netral** | `backend/config/settings/production.py`, `backend/config/urls.py` | **Migrated** | Komentar & pesan error TLS mengacu ke Tailscale Funnel; `SECURE_SSL_REDIRECT` tetap `False`. |
| **2. Diganti dengan Tailscale / Konfigurasi Netral** | `server.mjs`, `backend/run_preview.py` | **Migrated** | Menghapus hostname hardcoded dari fallback `503` dan `_allowed_cookie_origins()`. |
| **2. Diganti dengan Tailscale / Konfigurasi Netral** | `deployment/windows/start-all.ps1`, `health-check.ps1`, `backend/scripts/start_kometa.ps1`, `start_tailscale_funnel.ps1` | **Migrated** | `start-all.ps1` **tidak** mengaktifkan Funnel otomatis. `start_tailscale_funnel.ps1` mewajibkan `-ConfirmEnable` eksplisit. |
| **3. Dipertahankan** | Arsitektur Django 5.2 + DRF + MariaDB 10.11 (`127.0.0.1:3307`) + Vanilla HTML/CSS/JS + Prototype14 | **Retained** | Tidak ada migrasi ke React/TS/Vite/Node backend dan tidak ada redesign UI/UX. |
| **3. Dipertahankan** | Allowlist & batas ukuran upload file (`letters/views.py` 10 MB, `organizations/views.py` 2 MB) | **Retained** | Sudah tervalidasi aman di backend. |
| **4. Memerlukan Tindakan Manual Pemilik** | Aktivasi `tailscale up` & `tailscale funnel --bg 8000` (atau `start_tailscale_funnel.ps1 -ConfirmEnable`), konfigurasi `backend/.env`, migrasi MariaDB `3307`, deployment Vercel, dan uji cookie lintas situs | **Manual** | Lihat `docs/tailscale-setup-guide.md` dan checklist manual deployment. |

---

## 2. Hardening Keamanan Tambahan

1. **Penghapusan Hostname Hardcoded**: Seluruh kemunculan `jaler.tail5fa615.ts.net` telah dihapus dari runtime, config, CI, test, dan dokumentasi; digantikan placeholder netral `YOUR-TAILSCALE-HOSTNAME.ts.net`.
2. **Proteksi Bootstrap Admin (`ADMIN_BOOTSTRAP_SECRET`)**:
   - `backend/config/settings/base.py` menambahkan `ADMIN_BOOTSTRAP_SECRET` (default kosong).
   - `BootstrapStatusView` hanya mengembalikan flag boolean `bootstrapSecretRequired` (tanpa nilai rahasia).
   - `BootstrapAdminView` memverifikasi secret melalui `hmac.compare_digest` (header `X-Bootstrap-Secret` atau field `bootstrap_secret`). Saat `DEBUG=False` dan `ADMIN_BOOTSTRAP_SECRET` belum dikonfigurasi, bootstrap via HTTP ditolak `403`.
   - `frontend/assets/js/pages/login.js` menampilkan kolom `bootstrap_secret` **hanya** saat `bootstrapSecretRequired === true`.
3. **Minimalisasi Payload `/api/health/`**: `HealthCheckView` tidak lagi mengekspos field `engine` (hanya `{"status": "ok", "database": true}`).
4. **Opt-in `USE_X_FORWARDED_HOST`**: Default diubah ke `False` di `backend/config/settings/base.py` agar header proxy tidak dipercaya tanpa konfigurasi eksplisit.
5. **Analisis Risiko Third-Party Cookie (`*.vercel.app` ↔ `*.ts.net`)**: Dokumentasi `docs/tailscale-setup-guide.md` mencatat bahwa cookie `HttpOnly; SameSite=None; Secure` lintas situs dapat diblokir di Safari ITP / Firefox ETP / mode Incognito ketat — wajib diuji nyata di browser sebelum produksi.

---

## 3. Verifikasi Otomatis

- `grep` repo (di luar file audit ini) mengonfirmasi **0** referensi aktif ke `jaler.tail5fa615`, `cloudflared`, `trycloudflare`, `deployment/cloudflare`, `CheckCloudflareService`, maupun `resp.engine`.
- `node --test tests/frontend_api_config.test.mjs` — **PASS (3/3)**.
- `KOMETA_QUIET_LOG=1 python3 -m unittest discover -s backend/tests -p "test_preview*.py" -v` — **PASS (4/4)**.
- `python3 -m unittest backend/tests/test_check_mariadb.py -v` — **PASS (5/5)**.
- `compile_applet` & `lint_applet` — **PASS (0 errors)**.
