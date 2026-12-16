# Panduan Instalasi & Menjalankan KOMETA

Dokumen ini menjelaskan langkah lengkap menjalankan **KOMETA** dengan **XAMPP MariaDB 10.11 + phpMyAdmin**, **Python Django + DRF**, dan **Frontend Statis HTML5/CSS3/Vanilla JS**.

---

## 1. Prasyarat Perangkat Lunak di Laptop

- **Python**: 3.11 atau 3.12 (`python --version` / `python3 --version`)
- **XAMPP MariaDB 10.11 + phpMyAdmin** (atau MariaDB Server lokal)
- **Cloudflared** (Cloudflare Tunnel CLI — lihat `docs/deployment_cloudflare_tunnel.md` dan `deployment/cloudflare/README.md`)
- **Git**

---

## 2. Siapkan Database MariaDB (`kometa`) via phpMyAdmin

1. Jalankan **MariaDB Server (MySQL)** dan **phpMyAdmin** di panel XAMPP.
2. Ikuti `docs/database_mariadb_local.md` (atau jalankan `database/mariadb/01_init.sql` setelah mengganti password) untuk membuat database **`kometa`** dan user khusus **`kometa_django`** dengan hak akses hanya pada `kometa.*`.

---

## 3. Siapkan Backend Django di Laptop

```bash
cd backend
python -m venv .venv

# Windows:
.venv\Scripts\activate
# macOS / Linux:
# source .venv/bin/activate

pip install -r requirements.txt
cp .env.example .env
```

Edit `backend/.env` dan isi:
- `DB_NAME=kometa`, `DB_USER=kometa_django`, `DB_PASSWORD=<password_lokal_anda>`, `DB_HOST=127.0.0.1`, `DB_PORT=3306`
- `DJANGO_SECRET_KEY`, `JWT_SECRET`, `QR_HMAC_SECRET` (string acak kuat)
- `FRONTEND_URL=https://kometa-nine.vercel.app`
- `BACKEND_URL=<URL HTTPS Cloudflare Tunnel Anda>`
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`

Jalankan migrasi & inisialisasi referensi dasar (0 akun dummy & 0 data contoh):

```bash
python manage.py check --database default
python manage.py migrate
python manage.py init_reference_data
```

### Menjalankan Server Django di Laptop
- **Untuk pengembangan lokal cepat (`development`)**:
  ```bash
  python manage.py runserver 127.0.0.1:8000
  ```
- **Untuk akses stabil via Cloudflare Tunnel (`production`, direkomendasikan)**:
  - **Windows** (menggunakan `waitress` dari `requirements.txt`):
    ```powershell
    python -m waitress --host=127.0.0.1 --port=8000 config.wsgi:application
    ```
  - **macOS / Linux** (menggunakan `gunicorn`):
    ```bash
    gunicorn config.wsgi:application --bind 127.0.0.1:8000 --workers 3 --timeout 120
    ```

---

## 4. Menjalankan Runtime Preview Terintegrasi (Tanpa Instalasi MariaDB/Django)

Jika ingin menjalankan backend + frontend statis langsung pada port `3000` dengan Python stdlib murni:

```bash
python3 backend/run_preview.py
```

Aplikasi terbuka langsung di `http://localhost:3000`.

---

## 5. Verifikasi Awal

1. Buka `http://127.0.0.1:8000/api/health/` -> harus mengembalikan `{"status": "ok", "database": true, "engine": "mysql"}` (pada Django + MariaDB).
2. Buka `https://<URL-CLOUDFLARE-TUNNEL>/api/health/` dari jaringan HP/eksternal -> harus mengembalikan respon `200 OK` yang sama.
3. Buka URL Vercel Anda (`https://kometa-nine.vercel.app`) -> buat akun **Administrator pertama** lewat layar **Setup Pertama Kali** (atau jalankan `python manage.py createsuperuser`).
