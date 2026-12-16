# Cross-Repository Feature Gap Analysis & Integrasi — KOMETA Universitas Budi Luhur

## 1. Status Akses & Ruang Lingkup Audit Repository

| Repository | URL | Status Akses Saat Audit | Peran |
|---|---|---|---|
| Repository Utama (`kometa`) | `https://github.com/AleApake/kometa` | **HTTP 404** (tidak dapat diakses publik / privat / tidak tersedia) | Target revisi aplikasi utama KOMETA |
| Repository Referensi (`Kometa_Project`) | `https://github.com/AleApake/Kometa_Project` | **HTTP 200** (berhasil diaudit penuh) | Referensi fitur, model data, service layer, arsitektur Django |

**Metodologi Integrasi & Migrasi Capstone (Section B2 + Section L):**
Seluruh arsitektur referensi terbaik dari `AleApake/Kometa_Project` diaudit terhadap spesifikasi fitur **A–J**, lalu seluruh celah diimplementasikan penuh dan dimigrasikan 100% ke stack wajib proposal Capstone Project (lihat [`docs/TECHNOLOGY_MIGRATION.md`](TECHNOLOGY_MIGRATION.md)):
- **Backend Produksi**: Python + Django 5.2 + Django REST Framework + SimpleJWT (`HttpOnly` Cookies + `RevokedToken`) + XAMPP MariaDB 10.11 (`/backend/`, `/database/mariadb/`)
- **Runtime Preview Kontainer**: Pure-Python stdlib HTTP server (`/backend/run_preview.py`) dengan paritas API, skema SQLite, dan `HttpOnly` cookie revocation
- **Frontend Statis**: HTML5 + CSS3 + Vanilla JavaScript ES Modules (`/frontend/`) tanpa React, TypeScript, JSX/TSX, Vite, maupun Express.js

---

## 2. Perbandingan Model Database, API/Serializer, Service Layer, & Autentikasi

### 2.1 Model Database
| Domain | Entitas pada `Kometa_Project` | Penambahan & Sinkronisasi Hasil Gap Closure | Engine & Transaksi |
|---|---|---|---|
| **Accounts & KBOM** | `Role`, `User`, `UserOrganizationMembership`, `OrganizationCategory`, `Organization`, `OrganizationMember`, `CampusUnit`, `CampusOfficial`, `RevokedToken` | Disinkronkan di Python `run_preview.py` & Django ORM (`XAMPP MariaDB 10.11`). Zero dummy/seed akun. | MariaDB (`InnoDB`) + SQLite WAL |
| **Templates & Workflows** | `LetterTemplate`, `TemplateField`, `ApprovalWorkflow`, `WorkflowStage`, `WorkflowStageApprover` | Snapshot workflow permanen (`snapshot_meta_json` / `ApprovalInstance.snapshot_meta`) disinkronkan agar tampil di API & UI. | Atomic snapshot lock saat submit |
| **Letters & Numbering** | `LetterNumberSequence`, `Letter`, `LetterContent`, `LetterAttachment` | Penomoran atomik per organisasi & tahun (`SELECT FOR UPDATE` di MariaDB, `BEGIN IMMEDIATE` di SQLite), `supersedes` relasi surat pengganti, dan `revisionCount`/`revisionHistory` dari `AuditLog`. | `transaction.atomic()` + `select_for_update()` |
| **Approvals & QR** | `ApprovalInstance`, `ApprovalStep`, `ApprovalDecision`, `ApprovalQRCode`, `FinalVerification` | Dua lapis QR HMAC-SHA256 (`SG-*` per pejabat berantai & `KM-*` final hanya saat `SELESAI`), proteksi double approval. | `BEGIN IMMEDIATE` / `select_for_update()` |
| **Calendar & Facilities** | `Facility`, `FacilityBooking`, `CalendarEvent` | Tabel & logika `facility_bookings` penuh, validasi konflik jadwal (`PENDING`/`APPROVED`), serta lifecycle status (`PENDING` saat submit -> `APPROVED` saat selesai / `REJECTED` saat tolak). | Conflict validation atomic |
| **Notifications & Audit** | `Notification`, `EmailLog`, `AuditLog` | Kolom `AuditLog.status` (`SUCCESS`/`FAILED`), `ip_address`, pencatatan `LOGIN` gagal, `CHANGE_ROLE`, `UPDATE_DRAFT`, dan endpoint read-only immutable `GET /api/audit-logs/`. | Append-only immutable audit log |

### 2.2 API, Serializer, & Service Layer Comparison
- **Approval & Workflow Service (`apps/workflows/services.py`, `apps/approvals/services.py`, `run_preview.py`)**:
  - `submit_letter_with_snapshot` & `decide_letter` memastikan snapshot alur terkunci saat pengajuan pertama dan memeriksa bentrok fasilitas sebelum nomor/step disahkan.
- **Letter Serializer (`apps/letters/serializers.py`, `run_preview.py`)**:
  - Menyertakan `revisionCount`, `revisionHistory`, dan `workflowSnapshot` tanpa menduplikasi tabel.
- **Analytics Service (`apps/analytics/views.py`, `run_preview.py`)**:
  - Query agregasi aktual dari database untuk `total`, `selesai`, `ditolak`, `revisi`, `inProgress`, `successRate`, `rejectionRate`, `totalRevisions`, `avgHours`, `monthlySeries`, `byType`, `byCategory` (`HIMA`, `BEM`, `UKM`, `Komunitas`), `byOrg`, `rejectBreakdown`, `bottlenecks`, dan `facilities` dengan filter `period`, `org`, dan `category`.
- **OpenAPI / Swagger**:
  - Django menyediakan `/api/schema/`, `/api/docs/`, `/api/redoc/`; runtime Python `run_preview.py` juga menyediakan `/api/openapi.json`, `/api/schema/`, dan `/api/docs/`.

### 2.3 Autentikasi & RBAC
- First-Run Admin Bootstrap one-time (terkunci permanen setelah 1 Admin terdaftar, memakai `SELECT FOR UPDATE` / `BEGIN IMMEDIATE`).
- **HttpOnly Cookie JWT** (`kometa_access`, `kometa_refresh`) + pencabutan JTI persisten di DB (`RevokedToken` / `kmt_revoked_token`), dengan `credentials: 'include'` pada `frontend/services/api.js` dan nol token di `localStorage`/`sessionStorage`.
- Pemisahan tegas hak akses:
  - `admin`: konfigurasi master data, alur, template, analitik, monitoring EmailLog & AuditLog (dilarang memutuskan approval surat — `403`).
  - `pejabat`: memutuskan tahap aktif miliknya saja, kalender, arsip terkait.
  - `kbom` (`sekretaris` vs `ketua` vs `ketupel`): hanya Sekretaris aktif organisasi yang menyusun/mengajukan surat; Ketua/Ketupel memutuskan tahap internal sesuai snapshot.

---

## 3. Feature Gap Matrix & Status Implementasi (Bagian A–J)

| Kategori & Fitur | Status Awal (`Kometa_Project`) | Status Setelah Gap Closure & Migrasi Stack | Lokasi Implementasi & Bukti |
|---|---|---|---|
| **A.1** Sequential & Parallel Approval + `ApprovalInstance` / `ApprovalStep` / `ApprovalDecision` | `Sudah ada dan berfungsi` | `Sudah ada dan berfungsi` | `backend/apps/approvals/`, `run_preview.py`, `frontend/assets/js/pages/admin-workflow.js` |
| **A.2** Workflow Snapshot permanen saat submit (termasuk metadata di UI) | `Sudah ada tetapi belum terintegrasi` | `Sudah ada dan berfungsi` | `workflows/services.py`, `letters/serializers.py`, `frontend/assets/js/pages/letter-detail.js` |
| **A.3** Revision history terstruktur + `revisionCount` + Mandatory notes & Reject category | `Belum lengkap` | `Sudah ada dan berfungsi` | `letters/serializers.py`, `frontend/assets/js/pages/letter-detail.js` |
| **A.4** Relasi surat pengganti (`supersedes`) + Proteksi double approval + Atomic transaction | `Belum lengkap` | `Sudah ada dan berfungsi` | `run_preview.py`, `approvals/services.py`, `frontend/assets/js/pages/letter-create.js` |
| **B.1** Dua lapis QR (`ApprovalQRCode` berantai + `FinalVerification` HMAC-SHA256) | `Sudah ada dan berfungsi` | `Sudah ada dan berfungsi` | `approvals/services.py`, `approvals/views.py`, `run_preview.py` |
| **B.2** Scan kamera, Upload gambar QR (`jsQR`), Input manual & Verifikasi publik | `Sudah ada dan berfungsi` | `Sudah ada dan berfungsi` | `frontend/verifikasi/index.html`, `frontend/assets/js/pages/verify.js` |
| **C.1** Email Outbox, `EmailLog`, Idempotency key, Retry gagal, Audit status | `Sudah ada dan berfungsi` | `Sudah ada dan berfungsi` | `notifications/models.py`, `notifications/services.py`, `frontend/assets/js/pages/notifications.js` |
| **C.2** Celery async dispatch + Fallback tahan gagal SMTP (tanpa rollback transaksi) | `Sudah ada dan berfungsi` | `Sudah ada dan berfungsi` | `notifications/tasks.py`, `test_kometa_e2e.py`, `run_preview.py` |
| **D.1** Dashboard Analytics Admin dari query DB aktual | `Sudah ada dan berfungsi` | `Sudah ada dan berfungsi` | `analytics/views.py`, `run_preview.py`, `frontend/assets/js/pages/dashboard.js` |
| **D.2** Statistik Per Kategori Organisasi (`HIMA`, `BEM`, `UKM`, `Komunitas`), Filter Kategori, `rejectionRate`, & `totalRevisions` | `Belum ada` | `Sudah ada dan berfungsi` | `analytics/views.py`, `run_preview.py`, `frontend/assets/js/pages/dashboard.js` |
| **D.3** Export PDF & Excel (`.xlsx`) termasuk metrik kategori | `Sudah ada dan berfungsi` | `Sudah ada dan berfungsi` | `analytics/views.py`, `run_preview.py`, `frontend/assets/js/pages/dashboard.js` |
| **E.1** Advanced PDF A4, Kop Organisasi, Lampiran terstruktur, 4 Layout Lembar Pengesahan KBOM, QR per pejabat & QR final | `Sudah ada dan berfungsi` | `Sudah ada dan berfungsi` | `pdf_service.py`, `run_preview.py`, `frontend/assets/js/core/paper-sheet.js` |
| **F.1** `LetterNumberSequence` berurutan, unik per org & tahun, atomic lock, tetap stabil saat revisi | `Sudah ada dan berfungsi` | `Sudah ada dan berfungsi` | `workflows/services.py`, `run_preview.py` |
| **G.1** Manajemen User, Organisasi, Anggota, Unit, Pejabat, RBAC, Profil, Preferensi, Multi-org membership | `Sudah ada dan berfungsi` | `Sudah ada dan berfungsi` | `accounts/`, `organizations/`, `officials/`, `frontend/assets/js/pages/admin-*.js` |
| **H.1** Kalender agenda tervalidasi & Master Fasilitas Kampus | `Sudah ada dan berfungsi` | `Sudah ada dan berfungsi` | `calendar/models.py`, `frontend/assets/js/pages/calendar.js`, `admin-orgs.js` |
| **H.2** `FacilityBooking` status (`PENDING`/`APPROVED`/`REJECTED`), deteksi bentrok jadwal real-time & proteksi backend | `Belum lengkap` | `Sudah ada dan berfungsi` | `calendar/views.py`, `frontend/assets/js/pages/letter-create.js`, `calendar.js` |
| **I.1** `AuditLog` global immutable (`GET /api/audit-logs/` + `405` write block), `ipAddress`, `status`, Halaman Audit Log Admin | `Belum lengkap` | `Sudah ada dan berfungsi` | `notifications/views.py`, `accounts/views.py`, `run_preview.py`, `audit-log.js` |
| **J.1** API Docs (`/api/docs/`, `/api/schema/`), Production configs (Vercel + Cloudflare + XAMPP MariaDB) & Clean init SQL | `Sudah ada tetapi belum terintegrasi` | `Sudah ada dan berfungsi` | `config/urls.py`, `run_preview.py`, `database/mariadb/01_init.sql` |

---

## 4. Ringkasan Status Pengujian & Verifikasi

- **Python Build, Lint & Pure-Python Preview Suite**: `python3 backend/scripts/verify_build.py`, `python3 backend/scripts/lint_project.py`, serta `python3 -m unittest discover -s backend/tests -p "test_preview*.py" -v` memverifikasi 0 artefak TypeScript/React/Express, validitas AST Python & JS ES modules, HttpOnly cookie revocation, dan seluruh siklus korespondensi end-to-end.
- **Backend Django Test Suite (`backend/tests/test_kometa_e2e.py`)**: Menguji `test_01` s.d. `test_05` terhadap Django ORM saat dijalankan di lingkungan Python dengan Django terpasang.
- **Browser Verification (`playwright-cli`)**: Verifikasi langsung UI HTML5/CSS3/Vanilla JS pada `http://localhost:3000` (desktop `1440x900` & mobile `390x844`) mencakup bootstrap admin, master data, pengajuan surat + cek konflik fasilitas, persetujuan pejabat, verifikasi QR, kalender, notifikasi, pengaturan, audit log, dan analitik.
