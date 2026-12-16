# Panduan Instalasi & Menjalankan KOMETA di Laptop Pribadi

Dokumen ini menjelaskan langkah lengkap menjalankan **KOMETA** dengan **MariaDB + phpMyAdmin** dan **Python Django + DRF** di laptop pribadi, terhubung ke **Frontend Vercel** melalui **Cloudflare Tunnel**.

---

## 1. Prasyarat Perangkat Lunak di Laptop

- **Python**: 3.11 atau 3.12 (`python --version` / `python3 --version`)
- **MariaDB Server + phpMyAdmin** (bawaan XAMPP/Laragon atau MariaDB Server terpisah)
- **Cloudflared** (Cloudflare Tunnel CLI — lihat `docs/deployment_cloudflare_tunnel.md`)
- **Node.js**: 20 LTS atau 22 LTS *(opsional jika ingin test/build frontend lokal)*
- **Git**

---

## 2. Siapkan Database MariaDB (`kometa`) via phpMyAdmin

1. Jalankan **MariaDB Server** dan **phpMyAdmin** di laptop.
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
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` (App Password jika memakai Gmail), `SMTP_FROM`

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

*(Penting: Jangan lupa menyalakan `cloudflared` agar frontend Vercel dapat mengakses server `127.0.0.1:8000` secara publik — lihat `docs/deployment_cloudflare_tunnel.md`.)*

---

## 4. Pengembangan Frontend Lokal (Opsional)

```bash
cd frontend
npm install
# Untuk test lokal ke http://127.0.0.1:8000/api (HANYA di laptop lokal, BUKAN untuk env Vercel production):
# echo 'VITE_API_BASE_URL=http://127.0.0.1:8000/api' > .env.local
npm run dev
```

---

## 5. Verifikasi Awal

1. Buka `http://127.0.0.1:8000/api/health/` -> harus mengembalikan `{"status": "ok", "database": true, "engine": "mysql"}`.
2. Buka `https://<URL-CLOUDFLARE-TUNNEL>/api/health/` dari jaringan HP/eksternal -> harus mengembalikan respon `200 OK` yang sama.
3. Buka URL Vercel Anda (`https://kometa-nine.vercel.app`) -> buat akun **Administrator pertama** lewat layar **Setup Pertama Kali** (atau jalankan `python manage.py createsuperuser`).
