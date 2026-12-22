# Dokumentasi Migrasi Teknologi KOMETA (Section L — Capstone Compliance)

Dokumen ini merangkum transisi penuh **KOMETA (Korespondensi & Persetujuan KBOM Universitas Budi Luhur)** dari arsitektur prototipe React + TypeScript + Vite + Express.js ke arsitektur wajib sesuai proposal Capstone Project:

- **Backend**: **Python + Django 5.2 + Django REST Framework + Django ORM** (dikonfigurasi untuk **XAMPP MariaDB 10.11 & phpMyAdmin**, dengan runtime fallback Python murni `backend/run_preview.py` untuk kontainer tanpa Django/MariaDB).
- **Frontend**: **HTML5 + CSS3 + Vanilla JavaScript (ES Modules)** murni tanpa React, TypeScript, JSX/TSX, Vite, atau Node build step.
- **Deployment**: Frontend statis di **Vercel** (`frontend/vercel.json`) terhubung via HTTPS ke backend Django lokal melalui **Tailscale Funnel** (`https://YOUR-TAILSCALE-HOSTNAME.ts.net/`, panduan di `docs/TAILSCALE_DEPLOYMENT.md`).

---

## 1. Penghapusan Stack Terlarang (TS / React / Express)

Seluruh file berikut telah dihapus permanen dari repository:
- `/server.ts` (Express.js server)
- `/src/` dan `/frontend/src/` (seluruh komponen React `.tsx`, konteks, layanan `.ts`, dan unit test `.ts`)
- `/tsconfig.json`, `/frontend/tsconfig.json`, `/vite.config.ts`, `/frontend/vite.config.ts`, `/frontend/package.json`, `/frontend/.env.example`, `/index.html`

Root `/package.json` kini tidak memiliki dependensi React/TypeScript/Vite/Express dan hanya mengeksekusi runner Python (`backend/run_preview.py`, `backend/scripts/verify_build.py`, `backend/scripts/lint_project.py`).

---

## 2. Pemetaan Migrasi Frontend (React/TSX -> HTML5/CSS3/Vanilla JS)

| Halaman / Modul Sebelumnya (React TSX) | File HTML5 Baru (`frontend/`) | Modul ES JavaScript (`frontend/assets/js/`) |
|---|---|---|
| Entry redirect (`App.tsx`) | `index.html` | Pemeriksaan sesi `/api/auth/me/` -> redirect `/dashboard.html` atau `/login.html` |
| `LoginPage.tsx` | `login.html` | `pages/login.js` (Login + First-Time Atomic Admin Setup + tombol Verifikasi QR) |
| `DashboardPage.tsx` | `dashboard.html`, `admin/analytics.html` | `pages/dashboard.js` (KPI, chart SVG, breakdown kategori KBOM, ekspor PDF/XLSX, setup checklist) |
| `LetterListPage.tsx` | `surat/daftar.html`, `pejabat/persetujuan.html` | `pages/letter-list.js` (Antrian, Draft & Revisi, Riwayat, Arsip, Persetujuan Pejabat) |
| `CreateLetterPage.tsx` | `surat/buat.html` | `pages/letter-create.js` (Wizard 4 langkah, pilih template, cek bentrok fasilitas, upload lampiran, revisi/`supersedes`, preview `PaperSheet`) |
| `LetterDetailPage.tsx` | `surat/detail.html` | `pages/letter-detail.js` (Keputusan Setuju/Revisi/Tolak, Workflow Snapshot, Riwayat Revisi, 4 Lembar Pengesahan KBOM, QR Inspector, Unduh PDF/Lampiran) |
| `AdminUsersPage.tsx` | `admin/pengguna.html` | `pages/admin-users.js` (CRUD User, role & keanggotaan multi-KBOM, reset password, detail & aktivitas user) |
| `AdminUnitsPage.tsx`, `AdminKbomPage.tsx` | `admin/organisasi.html` | `pages/admin-orgs.js` (Tab Unit Kampus, Pejabat Kampus, Fasilitas Kampus, Organisasi & Anggota KBOM) |
| `AdminTemplatesPage.tsx` | `admin/template.html` | `pages/admin-templates.js` (CRUD Template surat, variabel dinamis, duplikasi, pratinjau) |
| `WorkflowPage.tsx` | `admin/workflow.html` | `pages/admin-workflow.js` (Konfigurasi alur berjenjang `sequential` & `parallel`, mode pengesahan 4 layout) |
| `CalendarPage.tsx` | `kalender.html` | `pages/calendar.js` (Kalender bulanan agenda disetujui + tabel peminjaman fasilitas) |
| `NotificationsPage.tsx` | `notifikasi.html` | `pages/notifications.js` (Kotak notifikasi in-app + tab Email Outbox & Retry SMTP Admin) |
| `SettingsPage.tsx` | `pengaturan.html` | `pages/settings.js` (Profil, tema terang/gelap, bahasa ID/EN, preferensi notifikasi, ganti sandi, kop & logo organisasi) |
| `AuditLogPage.tsx` | `audit-log.html` | `pages/audit-log.js` (Log audit immutable dengan filter aktor, tindakan, entitas, IP address) |
| `VerifyPage.tsx` | `verifikasi/index.html` | `pages/verify.js` (Verifikasi QR publik: kamera smartphone, upload gambar QR via `jsQR`, input manual, detail HMAC-SHA256) |
| Komponen & Utilitas Shared | `frontend/assets/css/kometa.css` | `frontend/services/api.js`, `frontend/assets/js/core/{config,i18n,icons,kometa-config,paper-sheet,qr,shell,workflow}.js`, `frontend/assets/js/vendor/{qrcode.browser,jsqr}.js` |

---

## 3. Keamanan Autentikasi: HttpOnly Cookie JWT & DB Token Revocation

1. **Zero Browser Token Storage**: Frontend Vanilla JS **tidak pernah** menyimpan token JWT `access` atau `refresh` di `localStorage`, `sessionStorage`, maupun JavaScript memory variabel global yang rentan XSS.
2. **HttpOnly Cookies**: Backend menerbitkan cookie `kometa_access` (30 menit) dan `kometa_refresh` (7 hari) dengan atribut `HttpOnly`, `Path=/`, `SameSite=Lax` (dev/localhost) atau `SameSite=None; Secure` (HTTPS tunnel). Semua request `fetch` memakai `credentials: 'include'`.
3. **Database-Persisted Token Revocation**:
   - Django model `RevokedToken` (tabel `kmt_revoked_token`, migrasi `accounts/migrations/0004_revokedtoken.py`) dan tabel `revoked_tokens` pada preview runtime menyimpan JTI yang diblacklist.
   - `POST /api/auth/logout/` mencabut JTI access & refresh secara persisten ke database dan menghapus cookie.
   - `POST /api/auth/refresh/` merotasi pasangan cookie baru dan mencabut JTI refresh lama (mencegah replay token bekas).
   - `CookieJWTAuthentication` di Django menolak token yang JTI-nya dicabut (`401 Unauthorized`) serta memvalidasi `Origin` / `Referer` / `Sec-Fetch-Site` untuk permintaan tulis lintas-origin berbasis cookie.
   - Endpoint `/api/auth/bootstrap-admin/`, `/api/auth/login/`, dan `/api/auth/refresh/` tidak lagi mengembalikan string token mentah pada JSON response body; token hanya berada pada cookie `HttpOnly`.

---

## 4. Konfigurasi Runtime API Origin (Vercel <-> Tailscale Funnel)

Satu sumber konfigurasi global API ditempatkan pada `frontend/assets/js/core/kometa-config.js` dan `frontend/assets/js/core/config.js`:
- **Lokal (`localhost`, `127.0.0.1`, `[::1]`)**: otomatis mengarah ke `/api` (same-origin).
- **Produksi (`YOUR-VERCEL-PROJECT.vercel.app` / Vercel)**: otomatis mengarah ke `https://YOUR-TAILSCALE-HOSTNAME.ts.net/api`.
- **Override Opsional**: melalui `window.KOMETA_CONFIG = { apiBase: "..." }` atau `<meta name="kometa-api-base" content="https://..." />` pada HTML.

Skrip operasional server Windows (Waitress + Celery + Tailscale Funnel + Backup/Restore MariaDB `3307`) tersedia di `backend/scripts/` dan `deployment/windows/`.
