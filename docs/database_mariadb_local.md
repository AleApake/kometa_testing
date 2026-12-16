# Panduan Setup & Migrasi MariaDB Lokal + phpMyAdmin — KOMETA

Dokumen ini menjelaskan langkah menyiapkan database **MariaDB Server** dan **phpMyAdmin** di laptop pribadi untuk menjalankan backend **KOMETA**.

---

## 1. Menjalankan MariaDB & phpMyAdmin di Laptop
1. Pastikan service **MariaDB** (atau MySQL/MariaDB dari XAMPP, Laragon, Homebrew, atau MariaDB Server resmi) dan **Apache/phpMyAdmin** dalam keadaan aktif (`Running`).
2. Catat port TCP MariaDB yang digunakan (standar: `3306`).

---

## 2. Membuat Database `kometa` dan User Khusus `kometa_django`

### Opsi A — Melalui SQL Script (`database/mariadb/01_init.sql`)
1. Buka **phpMyAdmin** -> tab **SQL** (atau jalankan `mariadb -u root -p`).
2. Salin isi file `database/mariadb/01_init.sql`, **ganti `'CHANGE_ME_STRONG_LOCAL_PASSWORD'`** dengan password kuat pilihan Anda, lalu jalankan:
   ```sql
   CREATE DATABASE IF NOT EXISTS `kometa`
     CHARACTER SET utf8mb4
     COLLATE utf8mb4_unicode_ci;

   CREATE USER IF NOT EXISTS 'kometa_django'@'127.0.0.1' IDENTIFIED BY 'PASSWORD_LOKAL_ANDA';
   CREATE USER IF NOT EXISTS 'kometa_django'@'localhost' IDENTIFIED BY 'PASSWORD_LOKAL_ANDA';

   GRANT ALL PRIVILEGES ON `kometa`.* TO 'kometa_django'@'127.0.0.1';
   GRANT ALL PRIVILEGES ON `kometa`.* TO 'kometa_django'@'localhost';
   FLUSH PRIVILEGES;
   ```
   > **Keamanan**: User `kometa_django` hanya memiliki hak akses pada database `kometa.*`, bukan seluruh database server (`*.*`).

### Opsi B — Melalui UI phpMyAdmin
1. Klik **New** -> buat database bernama `kometa` dengan Collation `utf8mb4_unicode_ci`.
2. Masuk ke **User accounts** -> **Add user account**:
   - User name: `kometa_django`
   - Host name: `127.0.0.1` *(ulangi atau pastikan koneksi memakai `127.0.0.1`)*
   - Password: isi password kuat Anda
   - Jangan centang *Global privileges*. Setelah dibuat, buka **Edit privileges -> Database** dan berikan hak akses **hanya** ke database `kometa`.

---

## 3. Menghubungkan Django & Menjalankan Migration

1. Pastikan `backend/.env` berisi:
   ```env
   DB_NAME=kometa
   DB_USER=kometa_django
   DB_PASSWORD=<password_kometa_django_anda>
   DB_HOST=127.0.0.1
   DB_PORT=3306
   ```
2. Backup database lama terlebih dahulu jika sudah ada data (lihat bagian Backup di bawah).
3. Jalankan perintah berikut dari folder `backend/` (di dalam virtualenv aktif):
   ```bash
   python manage.py check --database default
   python manage.py showmigrations
   python manage.py makemigrations --check --dry-run
   python manage.py migrate
   python manage.py init_reference_data
   ```
   - `init_reference_data` **hanya** mengisi lookup statis (`Role`: `admin/pejabat/kbom` dan `OrganizationCategory`: `HIMA/BEM/UKM/Komunitas`), tanpa akun contoh dan tanpa data dummy.

---

## 4. Verifikasi Tabel & Relasi Antartabel

Buka **phpMyAdmin -> pilih database `kometa`**:
1. Pastikan seluruh tabel `km_*` beserta tabel bawaan Django (`django_migrations`, `django_content_type`, `django_session`) sudah terbentuk (total 27 tabel entitas aplikasi + tabel sistem Django).
2. Klik menu **More -> Designer** di phpMyAdmin atau jalankan query di tab **SQL**:
   ```sql
   SELECT TABLE_NAME, COLUMN_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
   FROM information_schema.KEY_COLUMN_USAGE
   WHERE TABLE_SCHEMA = 'kometa' AND REFERENCED_TABLE_NAME IS NOT NULL
   ORDER BY TABLE_NAME;
   ```
   Pastikan seluruh foreign key (`km_letter.org_id`, `km_apr_inst.letter_id`, `km_apr_step.instance_id`, `km_apr_dec.step_id`, dst.) terdaftar lengkap.
