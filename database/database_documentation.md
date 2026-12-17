# KOMETA Relational Database Documentation (MariaDB 10.11 Lokal + phpMyAdmin)

## 1. Engine Strategy
KOMETA menggunakan **XAMPP MariaDB 10.11 lokal** yang berjalan di laptop pemilik proyek (`127.0.0.1:3307`) dan dikelola melalui **phpMyAdmin**, terhubung ke Django melalui Django ORM (`django.db.backends.mysql` dengan driver `PyMySQL` + `cryptography`), charset `utf8mb4`, `STRICT_TRANS_TABLES`, dan `TIME_ZONE=Asia/Jakarta`:
- **Production / Live Tunnel (Laptop Backend)**: Database `kometa_db` pada `127.0.0.1:3307` dengan user khusus `kometa_django` (`GRANT ALL PRIVILEGES ON kometa_db.*`). `production.py` melarang SQLite (`DJANGO_TEST_SQLITE=1`).
- **Offline Automated Test (`DJANGO_TEST_SQLITE=1`)**: Digunakan **hanya** untuk menjalankan test suite otomatis terisolasi bila daemon MariaDB tidak aktif (bukan bukti kompatibilitas MariaDB produksi).

## 2. Entity Inventory (28 Tables / Prefix `kmt_*`)
1. `Role` (`kmt_role`): `admin`, `pejabat`, `kbom`.
2. `User` (`kmt_user`): Email login, PBKDF2 password hash, `kbom_role` (`sekretaris` | `ketua` | `ketupel`), linked `Organization` / `CampusOfficial`.
3. `UserOrganizationMembership` (`kmt_user_org_membership`): Multi-keanggotaan user KBOM lintas organisasi.
4. `RevokedToken` (`kmt_revoked_token`): Blacklist JTI token `HttpOnly` JWT persisten saat refresh rotation & logout.
5. `OrganizationCategory` (`kmt_org_category`): `HIMA`, `BEM`, `UKM`, `Komunitas`.
6. `Organization` (`kmt_organization`): KBOM entity with unique `code` (used in letter numbering), `faculty_unit`, secretariat contact, and logo file path.
7. `OrganizationMember` (`kmt_org_member`): Roster linked optionally to a `User` account (`Ketua Umum`, `Sekretaris Umum`, `Ketua Pelaksana`, `Sekretaris Pelaksana`, `Anggota`).
8. `CampusUnit` (`kmt_campus_unit`): Faculties, Directorates, Bureaus, Lembaga Kemahasiswaan, Pembina.
9. `CampusOfficial` (`kmt_campus_official`): Campus officials holding signing or Tertuju authority.
10. `LetterTemplate` (`kmt_letter_template`): Official KBOM letter types + admin-added templates.
11. `TemplateField` (`kmt_template_field`): Dynamic custom fields (`fields`) and letter-specific questions (`questions`).
12. `ApprovalWorkflow` (`kmt_approval_workflow`): Per-org (and category default) chain + `allowed_target_ids` + per-type BEM U overrides.
13. `ApprovalWorkflowStage` (`kmt_wf_stage`): Ordered stage supporting `sequential` or `parallel` approval mode.
14. `ApprovalWorkflowApprover` (`kmt_wf_approver`): Official(s) assigned to a workflow stage.
15. `Letter` (`kmt_letter`): Core correspondence entity with unique `nomor`, `status`, `reject_category`, `sekretaris_sig_code`, `supersedes` self-FK.
16. `LetterContent` (`kmt_letter_content`): Dynamic JSON `form_data`, `rendered_body`, and `extra_body`.
17. `LetterAttachment` (`kmt_letter_attachment`): Persistent file metadata/storage path (`file`) and structured interactive tables (`tabel`).
18. `LetterNumberSequence` (`kmt_letter_num_seq`): Row-locked (`SELECT ... FOR UPDATE`) atomic sequence per `(org, year)` preventing duplicate `nomor`.
19. `ApprovalInstance` (`kmt_approval_instance`): Immutable snapshot created at submission so admin workflow edits never mutate in-flight or historical letters.
20. `ApprovalStep` (`kmt_approval_step`): Snapshot stage (`ketupel`, `ketua`, `tahap2`) with `mode` (`sequential`/`parallel`), `status`, `activated_at`, `completed_at`.
21. `ApprovalDecision` (`kmt_approval_decision`): Slot decision (`setuju`, `revisi`, `tolak`) with `reject_category`, mandatory note on revise/reject, timestamp, and signer FK.
22. `ApprovalQRCode` (`kmt_approval_qr`): Unique QR record per approved slot storing `sig_code`, signer identity, `approval_order`, and `approved_after_text`.
23. `FinalVerification` (`kmt_final_verification`): Unguessable token + HMAC-SHA256 signature issued strictly when all workflow steps reach `SELESAI`.
24. `Notification` (`kmt_notification`): In-app notification inbox per User/Org/Official.
25. `EmailLog` (`kmt_email_log`): Outbox pattern with unique `idempotency_key`, `pending` / `sent` / `failed`, `retry_count`, `error_message`.
26. `AuditLog` (`kmt_audit_log`): Immutable security & workflow audit trail.
27. `Facility` (`kmt_facility`): Campus venues.
28. `FacilityBooking` (`kmt_facility_booking`) & `CalendarEvent` (`kmt_calendar_event`): Approved reservation & campus agenda.

## 3. Verifikasi Tabel & Relasi Foreign Key di MariaDB / phpMyAdmin
Setelah menjalankan `python manage.py migrate`, verifikasi melalui **phpMyAdmin -> Database `kometa_db` -> SQL** (atau MariaDB CLI pada `127.0.0.1:3307`):
```sql
SHOW TABLES;

SELECT TABLE_NAME, COLUMN_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
FROM information_schema.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA = 'kometa_db' AND REFERENCED_TABLE_NAME IS NOT NULL
ORDER BY TABLE_NAME;
```

## 4. Backup & Restore MariaDB Lokal (Port `3307`)
Disarankan memakai skrip resmi `.\deployment\windows\backup-database.ps1` dan `.\deployment\windows\restore-database.ps1` yang membaca `DB_PORT` dari `backend/.env`. Contoh manual:
```bash
# Backup database `kometa_db` sebelum perubahan atau berkala:
mysqldump -h 127.0.0.1 -P 3307 -u kometa_django -p \
  --single-transaction --routines --triggers kometa_db > kometa_db_backup_$(date +%F).sql

# Restore jika diperlukan:
mysql -h 127.0.0.1 -P 3307 -u kometa_django -p kometa_db < kometa_db_backup_YYYY-MM-DD.sql
```
*(Backup juga dapat dilakukan langsung dari **phpMyAdmin -> Export -> Quick/SQL**.)*
