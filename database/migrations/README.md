# Database Migrations — KOMETA

Direktori ini mendokumentasikan skema migrasi relasional **Django ORM** yang digunakan untuk **MariaDB 10.11** (development) maupun **Oracle Database** pada Oracle Cloud Infrastructure (production).

## Lokasi File Migrasi Aktual

Seluruh file migrasi Django (`0001_initial.py`, dst.) berada di dalam masing-masing app pada `backend/apps/`:

- `backend/apps/accounts/migrations/` (`User`, `Role`)
- `backend/apps/organizations/migrations/` (`OrganizationCategory`, `Organization`, `OrganizationMember`)
- `backend/apps/officials/migrations/` (`CampusUnit`, `CampusOfficial`)
- `backend/apps/templates/migrations/` (`LetterTemplate`, `TemplateField`)
- `backend/apps/workflows/migrations/` (`ApprovalWorkflow`, `ApprovalWorkflowStage`, `ApprovalWorkflowApprover`)
- `backend/apps/letters/migrations/` (`Letter`, `LetterContent`, `LetterAttachment`, `LetterNumberSequence`)
- `backend/apps/approvals/migrations/` (`ApprovalInstance`, `ApprovalStep`, `ApprovalDecision`, `ApprovalQRCode`, `FinalVerification`)
- `backend/apps/notifications/migrations/` (`Notification`, `EmailLog`, `AuditLog`)
- `backend/apps/calendar/migrations/` (`Facility`, `CalendarEvent`, `FacilityBooking`)

## Aturan Kompatibilitas MariaDB & Oracle

1. Seluruh panjang `CharField` tidak melebihi batas aman Oracle (`max_length <= 255` atau `TextField`/`CLOB` untuk konten panjang).
2. Nama tabel (`db_table`) dan nama index/constraint menggunakan prefix pendek (`kmt_*`) agar tidak melampaui batas identifier Oracle 30/128 karakter.
3. Tidak ada raw SQL khusus MySQL/MariaDB maupun Oracle di dalam migrasi maupun query bisnis; seluruh operasi atomik menggunakan `transaction.atomic()` dan `select_for_update()`.
4. Untuk membuat/memeriksa konsistensi migrasi:

```bash
cd backend
python manage.py makemigrations --check --dry-run
python manage.py migrate
```
