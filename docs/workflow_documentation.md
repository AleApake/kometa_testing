# Dokumentasi Workflow & Birokrasi Persetujuan — KOMETA

> **Catatan Transparansi Sumber**: File `Buku Panduan Korespondensi & Birokrasi KBOM 2025.pdf` tidak terdapat di dalam direktori lampiran workspace (`/public/assets/aistudio/`). Aturan birokrasi dan 4 tata letak lembar pengesahan yang diimplementasikan bersumber langsung dari definisi resmi yang sudah tertanam di dalam `KOMETA_Prototype14_2bb72114.html` serta `Bedah_Fitur_KOMETA_a19dd05c.pdf`.

---

## 1. Kategori Organisasi & Lembar Pengesahan

KOMETA membedakan tata letak **Lembar Pengesahan** dan rantai persetujuan menurut kategori organisasi:

1. **Himpunan**
   - Rantai default: `Ketua Pelaksana (internal)` -> `Ketua Umum Himpunan (internal)` -> `Ketua BEM Fakultas (bila surat memakai BEM)` / `Wakil Presiden Mahasiswa` -> `Pembina Himpunan` -> `Dekan Fakultas` -> `Direktur Kemahasiswaan (DKPK)` (bervariasi per jenis surat sesuai `ApprovalWorkflow` organisasi).
2. **BEM Fakultas**
   - Rantai default: `Ketua Pelaksana (internal)` -> `Ketua Umum BEM Fakultas (internal)` -> `Wakil Presiden Mahasiswa` -> `Dekan Fakultas` -> `Direktur Kemahasiswaan (DKPK)`.
3. **UKM (Unit Kegiatan Mahasiswa)**
   - Tidak selalu memerlukan tahap Ketua Pelaksana jika bersifat administrasi umum; rantai umum: `Ketua Umum UKM (internal)` -> `Wakil Presiden Mahasiswa` -> `Pembina UKM` -> `Direktur Kemahasiswaan (DKPK)`.
4. **Komunitas**
   - Rantai ringkas: `Ketua Umum Komunitas (internal)` -> `Wakil Presiden Mahasiswa` -> `Direktur Kemahasiswaan (DKPK)`.

Setiap organisasi dapat memiliki override per **Jenis Surat** (`byType`) dan konfigurasi **mode persetujuan** pada setiap tahap (`sequential` atau `parallel`), serta daftar **pejabat tujuan (`allowedTargets`)**.

---

## 2. Aturan Pejabat "Tertuju" vs Pejabat Penandatangan

- Field **"Kepada Yth. (Tertuju)"** memilih pejabat tujuan surat (`target_official`).
- Jika pejabat Tertuju bukan bagian dari rantai penandatangan (`ApprovalStep`), pejabat tersebut **tidak menandatangani lembar pengesahan**.
- Surat otomatis diteruskan sebagai pemberitahuan baca-saja (`Notification`) setelah seluruh tahap persetujuan selesai (`SELESAI`).

---

## 3. Diagram Alur State Surat

```mermaid
stateDiagram-v2
    [*] --> DRAFT: Sekretaris buat draft
    DRAFT --> DIAJUKAN: Sekretaris submit (lock nomor & snapshot workflow)
    DIAJUKAN --> MENUNGGU_PERSETUJUAN: Tahap 1 aktif + email tahap 1 dikirim
    MENUNGGU_PERSETUJUAN --> DALAM_PROSES: Tahap i disetujui (masih ada tahap i+1)
    DALAM_PROSES --> DALAM_PROSES: Tahap berikutnya disetujui
    DALAM_PROSES --> SELESAI: Seluruh tahap disetujui -> QR Final & PDF
    MENUNGGU_PERSETUJUAN --> SELESAI: 1 tahap & langsung disetujui

    MENUNGGU_PERSETUJUAN --> REVISI: Pejabat aktif pilih Revisi (kategori + catatan)
    DALAM_PROSES --> REVISI: Pejabat aktif pilih Revisi (kategori + catatan)
    REVISI --> MENUNGGU_PERSETUJUAN: Sekretaris perbaiki & ajukan ulang (histori tetap utuh)

    MENUNGGU_PERSETUJUAN --> DITOLAK: Pejabat aktif pilih Tolak (terminal, tanpa QR final)
    DALAM_PROSES --> DITOLAK: Pejabat aktif pilih Tolak (terminal, tanpa QR final)
    DITOLAK --> [*]: Re-pengajuan wajib membuat surat baru (supersedes)
```

---

## 4. Isolasi Snapshot Workflow

Pada saat Sekretaris mengklik **Ajukan Surat**:
1. Sistem mengunci nomor surat sekuensial pada `LetterNumberSequence` menggunakan `transaction.atomic()` + `select_for_update()`.
2. Sistem menyalin konfigurasi workflow saat itu menjadi `ApprovalInstance` + daftar `ApprovalStep` permanen pada surat tersebut.
3. Jika di kemudian hari Admin mengubah atau menonaktifkan `ApprovalWorkflow` organisasi, surat yang **sudah diajukan** tetap berjalan pada snapshot aslinya.

---

## 5. Penanganan Revisi & Penolakan

- **7 Kategori Terstruktur**: `jadwal_bentrok`, `fasilitas_penuh`, `dokumen_kurang`, `format_surat`, `alur_pejabat`, `substansi_kegiatan`, `lainnya`.
- **REVISI**: Surat kembali ke Sekretaris; histori keputusan (`ApprovalDecision`) sebelumnya tetap tersimpan permanen. Saat diajukan ulang, sistem mencatat versi revisi dan melanjutkan dari tahap persetujuan sesuai kebijakan alur tanpa menghapus rekam jejak lama.
- **TOLAK**: Bersifat **terminal**. Surat tidak dapat direvisi ulang atau disetujui, dan **tidak menerbitkan `FinalVerification` QR**. Untuk mengajukan ulang, Sekretaris harus membuat pengajuan surat baru yang mereferensikan `supersedes_id` surat terdahulu.
