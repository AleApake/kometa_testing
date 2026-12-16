# Dokumentasi Sistem Email Otomatis — KOMETA

Sistem email KOMETA dibangun menggunakan **Django Email Backend (SMTP)** yang dieksekusi melalui **Celery Background Worker** dengan pola **Outbox + Idempotency Key**.

---

## 1. Aturan Pengiriman Berbasis Giliran (Strict Turn-Based)

- Ketika surat diajukan (`submit`), email **HANYA** dikirim ke pejabat yang berada pada **tahap ke-1 yang aktif**.
- Pejabat pada tahap ke-2, ke-3, dan seterusnya **dilarang** menerima email sebelum tahap sebelumnya selesai disetujui.
- Apabila suatu tahap dikonfigurasikan sebagai **`parallel`**, email dikirim bersamaan kepada seluruh pejabat anggota tahap paralel tersebut ketika tahap tersebut menjadi aktif.
- Ketika keputusan akhir tercapai (`SELESAI`, `REVISI`, atau `TOLAK`), sistem mengirim email otomatis kepada **Sekretaris organisasi pengaju**.

---

## 2. Alur Outbox & Non-Rollback

```
[Transaksi DB: submit / decide]
   ├── Commit perubahan status surat, ApprovalDecision, ApprovalQRCode
   ├── Insert EmailLog (status = PENDING, idempotency_key unik)
   └── transaction.on_commit(...) -> enqueue Celery task send_email_log(email_log_id)
                                          ├── SMTP sukses -> update EmailLog (SENT, sent_at)
                                          └── SMTP gagal  -> update EmailLog (FAILED, error_message, retry_count++)
                                                             (Transaksi persetujuan TETAP TERSIMPAN)
```

Kegagalan SMTP (timeout jaringan, kredensial belum diisi, server email sementara down) **tidak pernah membatalkan transaksi persetujuan** yang sudah di-commit. Admin atau sistem dapat menjalankan retry tanpa risiko duplikasi berkat `idempotency_key` unik pada tabel `EmailLog`.

---

## 3. Konten Email & Keamanan Tautan

Setiap email persetujuan berisi:
- Identitas organisasi pengaju
- Nomor surat otomatis
- Jenis surat & perihal
- Nama pengaju & tanggal pengajuan
- Status menunggu persetujuan
- Tautan langsung ke halaman detail/review pada domain frontend (`{FRONTEND_URL}/surat/detail.html?id={letter_slug}`)

**Keamanan tautan**: Membuka tautan email tetap mewajibkan login JWT dan pemeriksaan RBAC backend. Apabila pengguna belum login, frontend menyimpan target rute (`next`) dan mengarahkan kembali ke halaman review surat setelah autentikasi sukses.

---

## 4. Konfigurasi SMTP

Di `backend/.env`:

```env
EMAIL_BACKEND=django.core.mail.backends.smtp.EmailBackend
EMAIL_HOST=smtp.gmail.com
EMAIL_PORT=587
EMAIL_USE_TLS=True
EMAIL_HOST_USER=notifikasi@kampus.example
EMAIL_HOST_PASSWORD=<app-password-dari-secret-manager>
DEFAULT_FROM_EMAIL=KOMETA Universitas Budi Luhur <notifikasi@kampus.example>
```
