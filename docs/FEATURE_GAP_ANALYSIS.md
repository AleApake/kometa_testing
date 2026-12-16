# Cross-Repository Feature Gap Analysis & Integrasi — KOMETA Universitas Budi Luhur

## 1. Status Akses & Ruang Lingkup Audit Repository

| Repository | URL | Status Akses Saat Audit | Peran |
|---|---|---|---|
| Repository Utama (`kometa`) | `https://github.com/AleApake/kometa` | **HTTP 404** (tidak dapat diakses publik / privat / tidak tersedia) | Target revisi aplikasi utama KOMETA |
| Repository Referensi (`Kometa_Project`) | `https://github.com/AleApake/Kometa_Project` | **HTTP 200** (berhasil diaudit penuh) | Referensi fitur, model data, service layer, arsitektur Django/React |

**Metodologi Integrasi:**
Karena `AleApake/kometa` mengembalikan HTTP 404 saat diakses dari lingkungan build dan proyek diawali dari template Vite kosong, seluruh arsitektur referensi terbaik dari `AleApake/Kometa_Project` diaudit secara menyeluruh terhadap seluruh spesifikasi fitur **A–J**, diidentifikasi celah/kekurangan implementasinya (baik pada backend Django, server Express runtime AI Studio, maupun UI React), lalu seluruh fitur yang belum lengkap atau belum ada diimplementasikan secara penuh dan sinkron di:
- Runtime Preview AI Studio (`/server.ts` + `/src/`)
- Target Deployment Produksi Frontend (`/frontend/src/`)
- Target Deployment Produksi Backend Django (`/backend/`) & Skema MariaDB (`/database/mariadb/`)

---

## 2. Perbandingan Model Database, API/Serializer, Service Layer, & Autentikasi

### 2.1 Model Database
| Domain | Entitas pada `Kometa_Project` | Penambahan & Sinkronisasi Hasil Gap Closure | Engine & Transaksi |
|---|---|---|---|
| **Accounts & KBOM** | `Role`, `User`, `UserOrganizationMembership`, `OrganizationCategory`, `Organization`, `OrganizationMember`, `CampusUnit`, `CampusOfficial` | Disinkronkan di SQLite (`server.ts`) & Django ORM (`MariaDB`). Zero dummy/seed akun. | MariaDB (`InnoDB`) + SQLite WAL |
| **Templates & Workflows** | `LetterTemplate`, `TemplateField`, `ApprovalWorkflow`, `WorkflowStage`, `WorkflowStageApprover` | Snapshot workflow permanen (`snapshot_meta_json` / `ApprovalInstance.snapshot_meta`) disinkronkan agar tampil di API & UI. | Atomic snapshot lock saat submit |
| **Letters & Numbering** | `LetterNumberSequence`, `Letter`, `LetterContent`, `LetterAttachment` | Penomoran atomik per organisasi & tahun (`SELECT FOR UPDATE` di MariaDB, `BEGIN IMMEDIATE` di SQLite), `supersedes` relasi surat pengganti, dan `revisionCount`/`revisionHistory` dari `AuditLog`. | `transaction.atomic()` + `select_for_update()` |
| **Approvals & QR** | `ApprovalInstance`, `ApprovalStep`, `ApprovalDecision`, `ApprovalQRCode`, `FinalVerification` | Dua lapis QR HMAC-SHA256 (`SG-*` per pejabat berantai & `KM-*` final hanya saat `SELESAI`), proteksi double approval. | `BEGIN IMMEDIATE` / `select_for_update()` |
| **Calendar & Facilities** | `Facility`, `FacilityBooking`, `CalendarEvent` | **Gap Ditutup:** Ditambahkan tabel & logika `facility_bookings` penuh ke `server.ts`, validasi konflik jadwal (`PENDING`/`APPROVED`), serta lifecycle status (`PENDING` saat submit -> `APPROVED` saat selesai / `REJECTED` saat tolak). | Conflict validation atomic |
| **Notifications & Audit** | `Notification`, `EmailLog`, `AuditLog` | **Gap Ditutup:** Ditambahkan kolom `AuditLog.status` (`SUCCESS`/`FAILED`), `ip_address` di `server.ts`, pencatatan `LOGIN` gagal, `CHANGE_ROLE`, `UPDATE_DRAFT`, dan endpoint read-only immutable `GET /api/audit-logs/`. | Append-only immutable audit log |

### 2.2 API, Serializer, & Service Layer Comparison
- **Approval & Workflow Service (`apps/workflows/services.py`, `apps/approvals/services.py`, `server.ts`)**:
  - `submit_letter_with_snapshot` & `decide_letter` memastikan snapshot alur terkunci saat pengajuan pertama dan memeriksa bentrok fasilitas (`find_facility_conflicts` / `findFacilityConflicts`) sebelum nomor/step disahkan.
- **Letter Serializer (`apps/letters/serializers.py`, `serializeLetter`)**:
  - Diperluas dengan `revisionCount`, `revisionHistory`, dan `workflowSnapshot` tanpa menduplikasi tabel yang sudah ada.
- **Analytics Service (`apps/analytics/views.py`, `computeAnalytics`)**:
  - Query agregasi aktual dari database untuk `total`, `selesai`, `ditolak`, `revisi`, `inProgress`, `successRate`, `rejectionRate`, `totalRevisions`, `avgHours`, `monthlySeries`, `byType`, `byCategory` (`HIMA`, `BEM`, `UKM`, `Komunitas`), `byOrg`, `rejectBreakdown`, `bottlenecks`, dan `facilities` dengan filter `period`, `org`, dan `category`.
- **OpenAPI / Swagger (`drf-spectacular` + Express OpenAPI)**:
  - Django menyediakan `/api/schema/`, `/api/docs/`, `/api/redoc/`; runtime `server.ts` juga kini menyediakan `/api/openapi.json`, `/api/schema/`, dan `/api/docs/`.

### 2.3 Autentikasi & RBAC
- First-Run Admin Bootstrap one-time (terkunci permanen setelah 1 Admin terdaftar, memakai `SELECT FOR UPDATE` / `BEGIN IMMEDIATE`).
- JWT Bearer in-memory only pada frontend (`src/services/api.ts`), tanpa `localStorage`/`sessionStorage` untuk token maupun transaksi.
- Pemisahan tegas hak akses:
  - `admin`: konfigurasi master data, alur, template, analitik, monitoring EmailLog & AuditLog (dilarang memutuskan approval surat — `403`).
  - `pejabat`: memutuskan tahap aktif miliknya saja, kalender, arsip terkait.
  - `kbom` (`sekretaris` vs `ketua` vs `ketupel`): hanya Sekretaris aktif organisasi yang menyusun/mengajukan surat; Ketua/Ketupel memutuskan tahap internal sesuai snapshot.

---

## 3. Feature Gap Matrix & Status Implementasi (Bagian A–J)

| Kategori & Fitur | Status Awal (`Kometa_Project`) | Status Setelah Gap Closure | Lokasi Implementasi & Bukti |
|---|---|---|---|
| **A.1** Sequential & Parallel Approval + `ApprovalInstance` / `ApprovalStep` / `ApprovalDecision` | `Sudah ada dan berfungsi` | `Sudah ada dan berfungsi` | `backend/apps/approvals/`, `server.ts`, `WorkflowPage.tsx` |
| **A.2** Workflow Snapshot permanen saat submit (termasuk metadata di UI) | `Sudah ada tetapi belum terintegrasi` | `Sudah ada dan berfungsi` | `workflows/services.py`, `letters/serializers.py` (`workflowSnapshot`), `LetterDetailPage.tsx` |
| **A.3** Revision history terstruktur + `revisionCount` + Mandatory notes & Reject category | `Belum lengkap` | `Sudah ada dan berfungsi` | `letters/serializers.py` (`revisionHistory`), `LetterDetailPage.tsx` (`Riwayat Revisi`) |
| **A.4** Relasi surat pengganti (`supersedes`) + Proteksi double approval + Atomic transaction (`BEGIN IMMEDIATE` / `select_for_update`) | `Belum lengkap` | `Sudah ada dan berfungsi` | `server.ts` (`withImmediateTransaction`), `approvals/services.py`, `CreateLetterPage.tsx` |
| **B.1** Dua lapis QR (`ApprovalQRCode` berantai + `FinalVerification` HMAC-SHA256) | `Sudah ada dan berfungsi` | `Sudah ada dan berfungsi` | `approvals/services.py`, `approvals/views.py`, `server.ts` |
| **B.2** Scan kamera, Upload gambar QR (`jsQR`), Input manual & Verifikasi publik | `Sudah ada dan berfungsi` | `Sudah ada dan berfungsi` | `VerifyPage.tsx`, `QrCanvas.tsx` |
| **C.1** Email Outbox, `EmailLog`, Idempotency key, Retry gagal, Audit status | `Sudah ada dan berfungsi` | `Sudah ada dan berfungsi` | `notifications/models.py`, `notifications/services.py`, `EmailLogsPage.tsx` |
| **C.2** Celery async dispatch + Fallback tahan gagal SMTP (tanpa rollback transaksi) | `Sudah ada dan berfungsi` | `Sudah ada dan berfungsi` | `notifications/tasks.py` (`CELERY_TASK_ALWAYS_EAGER` Windows-safe), `test_kometa_e2e.py` (`test_04`) |
| **D.1** Dashboard Analytics Admin (Total, Status, Organisasi, Jenis, Bulanan, Bottleneck, Durasi) dari query DB aktual | `Sudah ada dan berfungsi` | `Sudah ada dan berfungsi` | `analytics/views.py`, `server.ts`, `DashboardPage.tsx` |
| **D.2** Statistik Per Kategori Organisasi (`HIMA`, `BEM`, `UKM`, `Komunitas`), Filter Kategori, `rejectionRate`, & `totalRevisions` | `Belum ada` | `Sudah ada dan berfungsi` | `analytics/views.py` (`byCategory`, `?category=`), `server.ts`, `DashboardPage.tsx` |
| **D.3** Export PDF & Excel (`.xlsx`) termasuk metrik kategori | `Sudah ada dan berfungsi` | `Sudah ada dan berfungsi` | `analytics/views.py`, `server.ts`, `DashboardPage.tsx` |
| **E.1** Advanced PDF A4, Kop Organisasi, Lampiran terstruktur, 4 Layout Lembar Pengesahan KBOM, QR per pejabat & QR final | `Sudah ada dan berfungsi` | `Sudah ada dan berfungsi` | `pdf_service.py`, `server.ts`, `PaperSheet.tsx` |
| **F.1** `LetterNumberSequence` berurutan, unik per org & tahun, atomic lock, tetap stabil saat revisi | `Sudah ada dan berfungsi` | `Sudah ada dan berfungsi` | `workflows/services.py` (`allocate_letter_number`), `server.ts` |
| **G.1** Manajemen User, Organisasi, Anggota, Unit, Pejabat, RBAC, Profil, Preferensi, Multi-org membership | `Sudah ada dan berfungsi` | `Sudah ada dan berfungsi` | `accounts/`, `organizations/`, `officials/`, `UsersPage.tsx`, `KbomPage.tsx`, `UnitsPage.tsx` |
| **H.1** Kalender agenda tervalidasi & Master Fasilitas Kampus | `Sudah ada dan berfungsi` | `Sudah ada dan berfungsi` | `calendar/models.py`, `CalendarPage.tsx`, `UnitsPage.tsx` |
| **H.2** `FacilityBooking` status (`PENDING`/`APPROVED`/`REJECTED`), deteksi bentrok jadwal real-time & proteksi backend | `Belum lengkap` | `Sudah ada dan berfungsi` | `calendar/views.py` (`/api/facility-bookings/`, `/api/facilities/check-conflict/`), `CreateLetterPage.tsx`, `CalendarPage.tsx` |
| **I.1** `AuditLog` global immutable (`GET /api/audit-logs/` + `405` write block), `ipAddress`, `status`, logging `CHANGE_ROLE` & failed `LOGIN`, serta Halaman Audit Log Admin | `Belum lengkap` | `Sudah ada dan berfungsi` | `notifications/views.py`, `accounts/views.py`, `server.ts`, `AuditLogPage.tsx` |
| **J.1** API Docs (`/api/docs/`, `/api/schema/`), Production configs (Vercel + Render/Local MariaDB + Gunicorn/WhiteNoise) & Clean init SQL | `Sudah ada tetapi belum terintegrasi` | `Sudah ada dan berfungsi` | `config/urls.py`, `server.ts` (`/api/openapi.json`, `/api/docs/`), `database/mariadb/01_init.sql` |

---

## 4. Ringkasan Status Pengujian & Verifikasi

- **Unit Tests (`src/utils/kometa.test.ts`)**: Menguji rendering template, format penomoran KBOM-2025, kelengkapan workflow, 4 layout pengesahan KBOM + aturan Presma/Wapresma, inferensi kategori penolakan, perhitungan hari, otorisasi `waitingOnUser`, parsing token QR, resolusi URL tunnel/API, dan deteksi konflik jadwal (`hasScheduleOverlap`).
- **Backend E2E Tests (`backend/tests/test_kometa_e2e.py`)**: Menguji `test_01` s.d. `test_05` (zero-seed bootstrap lock, full setup & lifecycle approval+revisi, parallel approval & delete guards, resiliensi gagal SMTP + DB health check, serta pencegahan bentrok fasilitas, immutabilitas AuditLog, dan analitik kategori).
- **TypeScript Build & Lint**: `vite build` & `eslint` / `tsc --noEmit` terverifikasi bersih.
- **Browser Verification (`playwright-cli`)**: Verifikasi langsung UI alur admin bootstrap, konfigurasi master data, cek konflik jadwal, persetujuan surat, verifikasi QR, kalender peminjaman fasilitas, audit log Admin, dan analitik kategori.
