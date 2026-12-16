# KOMETA Relational Database Documentation (MariaDB Lokal + phpMyAdmin)

## 1. Engine Strategy
KOMETA menggunakan **MariaDB Server lokal** yang berjalan di laptop pemilik proyek (`127.0.0.1:3306`) dan dikelola melalui **phpMyAdmin**, terhubung ke Django melalui Django ORM (`django.db.backends.mysql` dengan driver `PyMySQL` + `cryptography`), charset `utf8mb4`, `STRICT_TRANS_TABLES`, dan `TIME_ZONE=Asia/Jakarta`:
- **Production / Live Tunnel (Laptop Backend)**: Database `kometa` dengan user khusus `kometa_django` (`GRANT ALL PRIVILEGES ON kometa.*`). `production.py` melarang SQLite.
- **Offline Automated Test (`DJANGO_TEST_SQLITE=1`)**: Digunakan **hanya** untuk menjalankan test suite otomatis terisolasi bila daemon MariaDB tidak aktif.

## 2. Entity Inventory (27 Models)
1. `Role` (`km_role`): `admin`, `pejabat`, `kbom`.
2. `User` (`km_user`): Email login, PBKDF2 password hash, `kbom_role` (`sekretaris` | `ketua` | `ketupel`), linked `Organization` / `CampusOfficial`.
3. `UserOrganizationMembership` (`km_user_org_mem`): Multi-keanggotaan user KBOM lintas organisasi.
4. `OrganizationCategory` (`km_org_cat`): `HIMA`, `BEM`, `UKM`, `Komunitas`.
5. `Organization` (`km_org`): KBOM entity with unique `code` (used in letter numbering), `faculty_unit`, secretariat contact, and logo file path.
6. `OrganizationMember` (`km_org_member`): Roster linked optionally to a `User` account (`Ketua Umum`, `Sekretaris Umum`, `Ketua Pelaksana`, `Sekretaris Pelaksana`, `Anggota`).
7. `CampusUnit` (`km_unit`): Faculties, Directorates, Bureaus, Lembaga Kemahasiswaan, Pembina.
8. `CampusOfficial` (`km_official`): Campus officials holding signing or Tertuju authority.
9. `LetterTemplate` (`km_template`): Official KBOM letter types + admin-added templates.
10. `TemplateField` (`km_tpl_field`): Dynamic custom fields (`fields`) and letter-specific questions (`questions`).
11. `ApprovalWorkflow` (`km_workflow`): Per-org (and category default) chain + `allowed_target_ids` + per-type BEM U overrides.
12. `ApprovalWorkflowStage` (`km_wf_stage`): Ordered stage supporting `sequential` or `parallel` approval mode.
13. `ApprovalWorkflowApprover` (`km_wf_approver`): Official(s) assigned to a workflow stage.
14. `Letter` (`km_letter`): Core correspondence entity with unique `nomor`, `status`, `reject_category`, `sekretaris_sig_code`, `supersedes` self-FK.
15. `LetterContent` (`km_letter_content`): Dynamic JSON `form_data`, `rendered_body`, and `extra_body`.
16. `LetterAttachment` (`km_attachment`): Persistent file metadata/storage path (`file`) and structured interactive tables (`tabel`).
17. `LetterNumberSequence` (`km_num_seq`): Row-locked (`SELECT ... FOR UPDATE`) atomic sequence per `(org, year)` preventing duplicate `nomor`.
18. `ApprovalInstance` (`km_apr_inst`): Immutable snapshot created at submission so admin workflow edits never mutate in-flight or historical letters.
19. `ApprovalStep` (`km_apr_step`): Snapshot stage (`ketupel`, `ketua`, `tahap2`) with `mode` (`sequential`/`parallel`), `status`, `activated_at`, `completed_at`.
20. `ApprovalDecision` (`km_apr_dec`): Slot decision (`setuju`, `revisi`, `tolak`) with `reject_category`, mandatory note on revise/reject, timestamp, and signer FK.
21. `ApprovalQRCode` (`km_apr_qr`): Unique QR record per approved slot storing `sig_code`, signer identity, `approval_order`, and `approved_after_text`.
22. `FinalVerification` (`km_final_ver`): Unguessable token + HMAC-SHA256 signature issued strictly when all workflow steps reach `SELESAI`.
23. `Notification` (`km_notif`): In-app notification inbox per User/Org/Official.
24. `EmailLog` (`km_email_log`): Outbox pattern with unique `idempotency_key`, `pending` / `sent` / `failed`, `retry_count`, `error_message`.
25. `AuditLog` (`km_audit_log`): Immutable security & workflow audit trail.
26. `Facility` (`km_facility`): Campus venues.
27. `FacilityBooking` (`km_fac_booking`) & `CalendarEvent` (`km_cal_event`): Approved reservation & campus agenda.

## 3. Verifikasi Tabel & Relasi Foreign Key di MariaDB / phpMyAdmin
Setelah menjalankan `python manage.py migrate`, verifikasi melalui **phpMyAdmin -> Database `kometa` -> SQL** (atau MariaDB CLI):
```sql
SHOW TABLES;

SELECT TABLE_NAME, COLUMN_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
FROM information_schema.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA = 'kometa' AND REFERENCED_TABLE_NAME IS NOT NULL
ORDER BY TABLE_NAME;
```

## 4. Backup & Restore MariaDB Lokal
```bash
# Backup database `kometa` sebelum perubahan atau berkala:
mysqldump -h 127.0.0.1 -P 3306 -u kometa_django -p \
  --single-transaction --routines --triggers kometa > kometa_backup_$(date +%F).sql

# Restore jika diperlukan:
mysql -h 127.0.0.1 -P 3306 -u kometa_django -p kometa < kometa_backup_YYYY-MM-DD.sql
```
*(Backup juga dapat dilakukan langsung dari **phpMyAdmin -> Export -> Quick/SQL**.)*
