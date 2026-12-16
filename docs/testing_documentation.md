# Dokumentasi Pengujian (Testing) — KOMETA

Dokumen ini merangkum seluruh lapisan pengujian otomatis yang tersedia beserta cakupan dan batasan pengujian lingkungan.

---

## 1. Backend Automated Tests (Django Test Suite)

Lokasi: `backend/tests/test_kometa_e2e.py`

Menjalankan seluruh suite test secara lokal/CI:
```bash
cd backend
DJANGO_TEST_SQLITE=1 python manage.py test
```
*(Untuk menguji terhadap MariaDB 10.11 lokal, siapkan `kometa_test` user grants lalu jalankan `python manage.py test` tanpa `DJANGO_TEST_SQLITE=1`.)*

### Skenario yang Diuji Otomatis (21 Skenario Wajib + Edge Cases)
1. Admin membuat akun KBOM (`ketupel`, `sekretaris`, `ketua`) & akun Pejabat Kampus.
2. Admin membuat & mengelola Organisasi KBOM, Unit Kampus, Template Surat, dan Workflow (`sequential` & `parallel`).
3. KBOM login via JWT -> membuat draft -> mengunggah lampiran nyata -> mengajukan surat (nomor otomatis unik & snapshot workflow).
4. Verifikasi Outbox `EmailLog`:
   - Tahap 1 aktif: **hanya** Pejabat tahap 1 yang memiliki `EmailLog`, Pejabat tahap 2+ **tidak** menerima email.
   - Tahap paralel aktif: seluruh anggota tahap paralel mendapat email bersamaan.
   - Simulasi kegagalan SMTP (`FAILED` pada `EmailLog`) **tidak membatalkan transaksi persetujuan** yang sudah tersimpan.
5. Pejabat menyetujui bertahap -> setiap persetujuan membuat `ApprovalQRCode` unik dengan urutan `"Disetujui setelah siapa"` sesuai workflow.
6. Seluruh pejabat setuju -> status `SELESAI`, `FinalVerification` token terbit, Sekretaris mendapat email hasil, jadwal terblokir di `CalendarEvent`/`FacilityBooking`, PDF surat & analytics PDF/XLSX berhasil digenerate.
7. Verifikasi QR publik (`GET /api/verify/<token>/`) -> token valid lulus, token tidak valid/surat ditolak ditolak tegas.
8. Uji **Penolakan (`TOLAK`)**: status terminal `DITOLAK`, tanpa QR final, alasan wajib, email Sekretaris terkirim, re-pengajuan mewajibkan surat baru (`supersedes`).
9. Uji **Revisi (`REVISI`) & Pengajuan Ulang**: catatan revisi tersimpan, histori keputusan lama tetap utuh, surat dapat diajukan ulang.
10. Uji Keamanan & Konkurensi:
    - Pejabat tidak berwenang / belum gilirannya ditolak HTTP `403`.
    - Double approval ditolak HTTP `400`/`409`.
    - File upload berekstensi terlarang / melebihi batas ukuran ditolak `400`.
    - Perubahan konfigurasi workflow Admin setelah surat diajukan tidak mengubah snapshot surat berjalan.
    - Simulasi konkurensi penomoran & approval paralel dan handling error koneksi database.

---

## 2. Frontend Unit & Build Tests

- Pure logic & rule tests (`node:test` + `tsx`):
  ```bash
  npx --yes tsx --test src/utils/kometa.test.ts
  ```
- TypeScript & Vite production build:
  ```bash
  cd frontend && npm run build
  ```

---

## 3. Browser End-to-End Verification (Playwright)

Pengujian tampilan dan alur multi-role interaktif dijalankan menggunakan `playwright-cli` pada `http://localhost:3000` (desktop `1440x900` dan mobile `390x844`), mencakup login multi-role, pembuatan surat wizard + upload, keputusan pejabat + QR modal, dashboard analytics + export laporan, halaman verifikasi QR publik, serta zero console errors.

---

## 4. Pemisahan Tes yang Membutuhkan Kredensial Eksternal

| Komponen | Pengujian Otomatis Lokal | Pengujian Membutuhkan Lingkungan Laptop / Jaringan Eksternal |
|---|---|---|
| ORM, Migrations, RBAC, Workflow, QR, PDF, Excel | Teruji via Django Test Runner (`DJANGO_TEST_SQLITE=1`) & Node live preview | Migrasi & CRUD langsung terhadap **MariaDB Server lokal** (`127.0.0.1:3306`, db `kometa`) di laptop Anda |
| Email Outbox & Idempotency | Teruji via Django `locmem` & simulasi exception SMTP | Pengiriman inbox nyata via **Gmail SMTP** (`jalerbelajar@gmail.com` + App Password) |
| Koneksi Publik & Multi-Perangkat | Unit test `normalizeApiBase`/`resolveMediaUrl` & Vite build lokal | Pengujian nyata **Cloudflare Tunnel** + **Vercel** (`https://kometa-nine.vercel.app`) dari smartphone/jaringan berbeda |


