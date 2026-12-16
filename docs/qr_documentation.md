# Dokumentasi Sistem QR Code Pengesahan & Verifikasi Publik — KOMETA

KOMETA menggunakan dua lapisan QR Code kriptografis yang seluruhnya bersumber dari transaksi database nyata:

---

## 1. QR Persetujuan Per Pejabat (`ApprovalQRCode`)

Setiap kali seorang pejabat yang berwenang memberikan keputusan **`SETUJU`**:
1. Sistem menerbitkan satu record `ApprovalQRCode` unik yang terikat 1-to-1 dengan `ApprovalDecision`.
2. Jumlah QR persetujuan pada Lembar Pengesahan **selalu sama persis** dengan jumlah pejabat yang telah menyetujui (belum disetujui = kotak menunggu, bukan QR).
3. Data yang tersimpan dan dapat diinspeksi saat QR diklik:
   - `sig_code` (ID persetujuan unik, contoh: `SG-ABCD1234`)
   - Nomor surat (`letter.nomor`)
   - Nama pejabat penanda tangan & NIP/NIM
   - Jabatan & unit penanda tangan
   - Tanggal & jam persetujuan (`decided_at`)
   - Urutan persetujuan (`approval_order`, contoh: `Tahap 2 dari 5`)
   - **Disetujui setelah siapa (`approved_after_text`)**: dihitung berdasarkan **urutan workflow aktual** pada `ApprovalStep`, BUKAN alfabetis. Untuk tahap pertama: `"Tahap pertama (tidak ada pejabat pendahulu)"`.
   - Status persetujuan (`APPROVED`) dan `signature_hmac`.

Payload QR mengarah langsung ke URL verifikasi publik `{FRONTEND_URL}/verifikasi/{sig_code}`.

---

## 2. QR Verifikasi Final (`FinalVerification`)

- Hanya diterbitkan jika **seluruh** tahapan pada `ApprovalInstance` berstatus disetujui dan status surat menjadi **`SELESAI`**.
- **Surat yang `DITOLAK`, `REVISI`, atau masih `DALAM_PROSES` dilarang menerbitkan `FinalVerification`.**
- Menggunakan token kriptografis berentropi tinggi (`KM-{YEAR}-{RANDOM_16HEX}`) serta `signature_hmac` (`HMAC-SHA256` menggunakan `QR_HMAC_SECRET` server) sehingga tidak dapat ditebak atau dipalsukan.
- Tidak menyimpan kata sandi, kunci rahasia, atau data sensitif di dalam payload QR.

---

## 3. Halaman Verifikasi Publik (`/verifikasi/index.html` & `/verifikasi/:token`)

Dapat diakses tanpa login melalui:
1. Memindai QR dengan kamera perangkat (`getUserMedia` + decoder `jsqr`)
2. Mengunggah file gambar PNG/JPG QR code (`jsqr`)
3. Memasukkan kode token verifikasi secara manual

Endpoint backend `GET /api/verify/{token}/` memvalidasi:
- Keberadaan token di `FinalVerification` atau `ApprovalQRCode`
- Status surat aktual (`SELESAI` vs `DITOLAK` / `REVISI` / `DIBATALKAN`)
- Kecocokan `signature_hmac`
- Mengembalikan data publik yang aman: status keaslian, nomor surat, perihal, nama organisasi, tanggal surat, status akhir, serta daftar lengkap pejabat yang telah menyetujui beserta jabatan, timestamp, dan urutan workflow.
