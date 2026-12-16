-- KOMETA Local MariaDB Initialization Script (Laptop / phpMyAdmin / MariaDB CLI)
-- Jalankan sebagai user root MariaDB sebelum menjalankan `python manage.py migrate`.

CREATE DATABASE IF NOT EXISTS `kometa`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

-- User khusus Django yang hanya memiliki hak akses ke database `kometa`
-- Ganti 'CHANGE_ME_STRONG_LOCAL_PASSWORD' dengan password pilihan Anda (lalu samakan di backend/.env -> DB_PASSWORD)
CREATE USER IF NOT EXISTS 'kometa_django'@'127.0.0.1' IDENTIFIED BY 'CHANGE_ME_STRONG_LOCAL_PASSWORD';
CREATE USER IF NOT EXISTS 'kometa_django'@'localhost' IDENTIFIED BY 'CHANGE_ME_STRONG_LOCAL_PASSWORD';

GRANT ALL PRIVILEGES ON `kometa`.* TO 'kometa_django'@'127.0.0.1';
GRANT ALL PRIVILEGES ON `kometa`.* TO 'kometa_django'@'localhost';

FLUSH PRIVILEGES;

USE `kometa`;
SET SESSION sql_mode = 'STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION';
