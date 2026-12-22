# Audit Fidelitas Prototype14 — KOMETA (HTML5 + CSS3 + Vanilla JS)

Dokumen ini merangkum hasil perbandingan visual dan fungsional secara langsung antara referensi **Prototype14** (`public/assets/aistudio/KOMETA_Prototype14_2bb72114.html`) dan implementasi produksi **KOMETA** (`frontend/`) menggunakan headless Chromium (`playwright-cli`) pada viewport desktop (`1440x900`) serta responsif mobile (`390x844`).

## 1. Metode Pengujian Visual & Fungsional

- Referensi Prototype14 dijalankan melalui Chromium dan diambil tangkapan layar pada layar Login (`#/login`), Dasbor Admin, Wizard Buat Surat (`#/buat`), dan Detail Surat (`#/surat/L1`).
- Implementasi produksi KOMETA (`/frontend/*.html`) diuji end-to-end terhadap server backend pada kondisi **Zero-Seed (0 data awal)**:
  1. Setup Pertama Kali Administrator pada `/login.html` (`Setup Pertama Kali`).
  2. Pembuatan master data nyata via API terautentikasi (`Unit`, `Pejabat`, `Fasilitas`, `Organisasi KBOM`, `Pengguna`, `Template`, `Alur Persetujuan`).
  3. Pengajuan surat dan lampiran oleh Sekretaris melalui `/surat/buat.html`.
  4. Persetujuan berjenjang berurutan oleh Pejabat 1 dan Pejabat 2 hingga status `SELESAI`.
  5. Verifikasi QR publik (`KM-2026-BBC54A`) pada `/verifikasi/index.html` serta pengecekan layout mobile (`390x844`, `scrollWidth <= innerWidth`).

## 2. Elemen Prototype14 yang Dipertahankan

| Komponen / Halaman | Kesesuaian dengan Prototype14 | Lokasi Implementasi |
| :--- | :--- | :--- |
| **Identitas Visual & Tipografi** | Gradien latar biru tua (`#0C2352`), emblem emas membulat, tipografi bersih, tombol aksi biru navy, serta kartu membulat dengan border tipis | `frontend/assets/css/kometa.css` |
| **Shell Navigasi & Topbar** | Sidebar kiri terkelompok (`RINGKASAN`, `KORESPONDENSI`, `ADMINISTRASI`, `AGENDA & AKUN`), kartu akun di sudut kiri bawah, tombol collapse, switcher bahasa (`ID`), toggle tema, ikon notifikasi dengan badge jumlah, dan menu profil kanan atas | `frontend/assets/js/core/shell.js` |
| **Halaman Masuk (`/login.html`)** | Tata letak dua kolom (panel identitas kiri + panel form kanan) lengkap dengan tautan langsung Verifikasi QR Surat Publik | `frontend/login.html`, `frontend/assets/js/pages/login.js` |
| **Dasbor & Analitik (`/dashboard.html`)** | 4 kartu KPI utama, baris filter (`Periode`, `Kategori`, `Organisasi`) terpisah rapi di atas 4 tab analitik (`Ringkasan & Tren`, `Keberhasilan & Penolakan`, `Kecepatan & Bottleneck`, `Organisasi & Fasilitas`), grafik tren SVG, donat distribusi status, dan grafik batang volume per jenis surat | `frontend/dashboard.html`, `frontend/assets/js/pages/dashboard.js` |
| **Wizard Buat Surat 4 Tahap (`/surat/buat.html`)** | Indikator 4 langkah (`1. Jenis Surat`, `2. Data & Kegiatan`, `3. Isi & Lampiran`, `4. Pratinjau & Kirim`), kartu Organisasi Pengaju dengan pratinjau format nomor KBOM-2025, pilihan kartu template, cek bentrok fasilitas, dan pratinjau kertas | `frontend/surat/buat.html`, `frontend/assets/js/pages/letter-create.js` |
| **Detail Surat, Timeline QR & Kertas A4 (`/surat/detail.html`)** | Kartu Informasi Surat + QR akhir, snapshot alur + QR tanda tangan per tahap (`SG-L-...`), daftar lampiran, jejak audit aktivitas, serta pratinjau dokumen resmi multi-lembar dengan kontrol tab (`Semua`, `Lembar 1`, `Lembar 2`, `Lembar 3`) | `frontend/surat/detail.html`, `frontend/assets/js/pages/letter-detail.js`, `frontend/assets/js/core/paper-sheet.js` |
| **Verifikasi QR Publik (`/verifikasi/index.html`)** | Input token QR, tombol Pindai Kamera QR & Unggah Gambar QR, status hijau `DOKUMEN / TANDA TANGAN SAH`, rincian nomor/perihal/organisasi, serta rantai tanda tangan pejabat (`Tahap 1` -> `Tahap 2`), maupun penolakan `TIDAK VALID / TIDAK DITEMUKAN` untuk token tidak dikenal | `frontend/verifikasi/index.html`, `frontend/assets/js/pages/verify.js` |
| **Responsif Mobile (`390x844`)** | Kartu KPI tersusun vertikal rapi 1 kolom tanpa horizontal overflow (`document.documentElement.scrollWidth <= window.innerWidth`) | `frontend/assets/css/kometa.css` |

## 3. Penyesuaian Arsitektur & Keamanan Produksi (Disengaja)

Perbedaan berikut merupakan penyesuaian wajib agar aplikasi sesuai dengan arsitektur produksi Python/Django + MariaDB dan bebas celah keamanan demo:

1. **Penghapusan Akun Demo & Quick-Switch Header**:
   - *Prototype14* menampilkan 20+ tombol `"Masuk cepat"` pada halaman login serta banner `"Mode Akses Cepat / Akun Demo"` di dasbor dan detail surat yang berjalan di sisi klien.
   - *KOMETA Produksi* menghapus seluruh mekanisme bypass tersebut, menggantinya dengan **Zero-Seed Initial State** (`Setup Pertama Kali` untuk Administrator pertama saat 0 akun terdaftar) dan autentikasi **HttpOnly Cookie JWT** tervalidasi backend Django.
2. **Panduan Konfigurasi Awal & Kartu Master Database**:
   - Ketika database masih kosong pada login pertama Admin, dasbor menampilkan **Panduan Konfigurasi Awal Sistem KOMETA (0/7 Selesai)** dan ringkasan entri master (`Total Pengguna`, `Fakultas / Unit · Pejabat`, `Organisasi KBOM`, `Template · Alur Aktif`) yang mengambil hitungan langsung dari database.
3. **Konfigurasi API Terpusat Tanpa Storage Token**:
   - Seluruh request autentikasi memakai cookie `HttpOnly` (`credentials: 'include'`) dengan sumber URL global tunggal (`frontend/assets/js/core/kometa-config.js` + `frontend/assets/js/core/config.js`), mengarah otomatis ke `/api` secara lokal dan `https://YOUR-TAILSCALE-HOSTNAME.ts.net/api` pada deployment produksi. `localStorage` hanya menyimpan preferensi UI non-sensitif (`kometa_ui_*`).
4. **Perbaikan Tata Letak Selama Audit**:
   - Baris filter (`Periode`, `Kategori`, `Organisasi`) pada `frontend/assets/js/pages/dashboard.js` dipisahkan menjadi satu baris mandiri di atas segmented tabs analitik agar dropdown `Organisasi` tidak turun terpotong pada lebar `1440px` (memulihkan keselarasan Prototype14).
   - Logo organisasi pada `frontend/assets/js/pages/settings.js` diperbaiki pembacaan propertinya (`userOrg?.logoUrl || userOrg?.logo_url`).
