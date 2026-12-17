-- KOMETA Local MariaDB 10.11 Initialization Script (XAMPP / phpMyAdmin / MariaDB CLI)
-- Target XAMPP MariaDB lokal: 127.0.0.1:3307 (pastikan DB_PORT=3307 di backend/.env).
-- Jalankan sebagai user root MariaDB sebelum menjalankan `python manage.py migrate`.

CREATE DATABASE IF NOT EXISTS `kometa_db`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

-- User khusus Django yang hanya memiliki hak akses ke database `kometa_db`
-- Ganti 'CHANGE_ME_STRONG_LOCAL_PASSWORD' dengan password pilihan Anda (samakan dengan backend/.env -> DB_PASSWORD)
CREATE USER IF NOT EXISTS 'kometa_django'@'127.0.0.1' IDENTIFIED BY 'CHANGE_ME_STRONG_LOCAL_PASSWORD';
CREATE USER IF NOT EXISTS 'kometa_django'@'localhost' IDENTIFIED BY 'CHANGE_ME_STRONG_LOCAL_PASSWORD';

GRANT ALL PRIVILEGES ON `kometa_db`.* TO 'kometa_django'@'127.0.0.1';
GRANT ALL PRIVILEGES ON `kometa_db`.* TO 'kometa_django'@'localhost';

FLUSH PRIVILEGES;

USE `kometa_db`;
SET SESSION sql_mode = 'STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION';

-- Setelah script ini dijalankan, jalankan dari folder backend/:
--   python manage.py migrate
--   python manage.py init_reference_data
-- Migrasi Django akan membuat seluruh tabel relasional KOMETA termasuk:
--   kmt_role, kmt_user, kmt_user_org_membership, kmt_revoked_token (blacklist JWT HttpOnly),
--   kmt_org_category, kmt_organization, kmt_organization_member, kmt_campus_unit,
--   kmt_campus_official, kmt_letter_template, kmt_approval_workflow, kmt_workflow_step,
--   kmt_letter_number_seq, kmt_letter, kmt_letter_attachment, kmt_approval_instance,
--   kmt_approval_step, kmt_approval_decision, kmt_approval_qr, kmt_final_verification,
--   kmt_facility, kmt_facility_booking, kmt_calendar_event, kmt_notification,
--   kmt_email_log, kmt_audit_log.
