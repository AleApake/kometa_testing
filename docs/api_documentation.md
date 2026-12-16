# Dokumentasi REST API — KOMETA

Base URL: `/api/`  
Dokumentasi interaktif Swagger/OpenAPI tersedia otomatis pada backend Django:
- Swagger UI: `GET /api/docs/`
- ReDoc: `GET /api/redoc/`
- OpenAPI Schema YAML/JSON: `GET /api/schema/`

Seluruh endpoint terproteksi mewajibkan header:
```http
Authorization: Bearer <access_token>
```

---

## 1. Authentication (`/api/auth/`)
| Method | Endpoint | Akses | Deskripsi |
|---|---|---|---|
| `POST` | `/api/auth/login/` | Publik | Autentikasi email + password -> mengembalikan `access`, `refresh`, dan profil `user` (rate-limited). |
| `POST` | `/api/auth/refresh/` | Publik | Menukar `refresh` token menjadi `access` token baru. |
| `POST` | `/api/auth/logout/` | Auth | Mencatat audit logout & invalidasi sesi client. |
| `GET` | `/api/auth/me/` | Auth | Mengambil profil pengguna aktif beserta scope organisasi/pejabat. |
| `PATCH` | `/api/auth/me/preferences/` | Auth | Mengubah preferensi tema (`light`/`dark`), bahasa (`id`/`en`), kanal notifikasi, dan profil pribadi. |
| `POST` | `/api/auth/change-password/` | Auth | Mengubah kata sandi akun sendiri (memerlukan `old_password`). |

## 2. Users (`/api/users/`)
| Method | Endpoint | Akses | Deskripsi |
|---|---|---|---|
| `GET` | `/api/users/` | Admin | Daftar pengguna dengan pagination, search (`?search=`), filter role/active/org. |
| `POST` | `/api/users/` | Admin | Membuat akun KBOM (`ketupel`/`sekretaris`/`ketua`), Pejabat Kampus, atau Admin baru. |
| `GET` | `/api/users/{id}/` | Admin / Self | Detail pengguna beserta ringkasan aktivitas pengajuan/keputusan. |
| `PATCH` | `/api/users/{id}/` | Admin | Mengubah data user, unit, organisasi, atau status `active`. |
| `DELETE` | `/api/users/{id}/` | Admin | Soft-delete / menonaktifkan akun (tidak dapat menghapus diri sendiri). |

## 3. Organizations & Members (`/api/organizations/`)
| Method | Endpoint | Akses | Deskripsi |
|---|---|---|---|
| `GET` | `/api/organizations/` | Auth | Daftar KBOM (`Himpunan`, `BEM Fakultas`, `UKM`, `Komunitas`) sesuai scope. |
| `POST` | `/api/organizations/` | Admin | Membuat organisasi KBOM baru. |
| `GET` | `/api/organizations/{id}/` | Auth | Detail profil organisasi, anggota, dan surat terkait. |
| `PATCH` | `/api/organizations/{id}/` | Admin / Ketua Umum Org | Memperbarui profil organisasi, sekretariat, email, atau mengunggah logo (`logo`). |
| `POST` | `/api/organizations/{id}/members/` | Admin / Ketua Umum Org | Menambahkan anggota organisasi. |
| `PATCH` / `DELETE` | `/api/organizations/{id}/members/{member_id}/` | Admin / Ketua Umum Org | Mengubah / menghapus anggota organisasi. |

## 4. Campus Units & Officials (`/api/units/`, `/api/officials/`)
| Method | Endpoint | Akses | Deskripsi |
|---|---|---|---|
| `GET` / `POST` | `/api/units/` | Auth (GET), Admin (POST) | Daftar & tambah Unit Kampus. |
| `GET` / `PATCH` / `DELETE` | `/api/units/{id}/` | Auth (GET), Admin (write) | Detail, ubah, hapus Unit Kampus. |
| `GET` / `POST` | `/api/officials/` | Auth (GET), Admin (POST) | Daftar & tambah Pejabat Kampus beserta mapping `unit` & `user`. |
| `GET` / `PATCH` / `DELETE` | `/api/officials/{id}/` | Auth (GET), Admin (write) | Detail, ubah, hapus Pejabat Kampus. |

## 5. Letter Templates (`/api/templates/`)
| Method | Endpoint | Akses | Deskripsi |
|---|---|---|---|
| `GET` | `/api/templates/` | Auth | Daftar jenis/template surat (filter `?active=true`, `?search=`). |
| `POST` | `/api/templates/` | Admin | Tambah template surat baru beserta definisi `TemplateField` dinamis. |
| `GET` / `PATCH` / `DELETE` | `/api/templates/{id}/` | Auth (GET), Admin (write) | Detail, ubah kolom/body/pertanyaan, aktif/nonaktif template. |

## 6. Workflows (`/api/workflows/`)
| Method | Endpoint | Akses | Deskripsi |
|---|---|---|---|
| `GET` | `/api/workflows/` | Auth | Daftar konfigurasi alur persetujuan per kategori/organisasi/jenis surat (`sequential` atau `parallel`). |
| `PUT` | `/api/workflows/{org_id}/` | Admin | Memperbarui `allowedTargets`, override `byType`, urutan tahap, serta mode `sequential`/`parallel`. Tidak mengubah snapshot surat yang sudah diajukan! |

## 7. Letters, Drafts, Submissions & Attachments (`/api/letters/`)
| Method | Endpoint | Akses | Deskripsi |
|---|---|---|---|
| `GET` | `/api/letters/` | Auth (scoped) | Daftar surat (filter `status`, `type`, `org`, `scope`, `search`, pagination). |
| `POST` | `/api/letters/` | KBOM (Sekretaris) | Menyimpan `DRAFT` atau langsung mengajukan surat (`submit=true`). |
| `GET` | `/api/letters/{id}/` | Auth (RBAC scoped) | Detail surat, snapshot workflow, tahapan, keputusan, QR, riwayat aktivitas. |
| `PATCH` | `/api/letters/{id}/` | KBOM Owner (DRAFT/REVISI) | Memperbarui draft atau merevisi surat sebelum diajukan ulang. |
| `POST` | `/api/letters/{id}/submit/` | KBOM Sekretaris Owner | Mengajukan draft atau mengajukan ulang surat `REVISI` (mengunci nomor surat atomik & snapshot workflow). |
| `POST` | `/api/letters/{id}/attachments/` | KBOM Owner (DRAFT/REVISI) | Mengunggah file lampiran nyata (`multipart/form-data`) atau lampiran terstruktur (`table`, `notes`). |
| `GET` | `/api/letters/{id}/attachments/{att_id}/download/` | Auth (RBAC scoped) | Mengunduh file lampiran dari persistent storage. |
| `GET` | `/api/letters/{id}/pdf/` | Auth (RBAC scoped) | Menghasilkan dan mengunduh dokumen surat resmi PDF beserta lembar pengesahan dan QR code persetujuan + QR final (jika `SELESAI`). |
| `GET` | `/api/archives/` | Auth (scoped) | Daftar surat selesai/ditolak untuk kebutuhan arsip. |

## 8. Approvals, Revisions, Rejections & Reminders (`/api/letters/{id}/...`)
| Method | Endpoint | Akses | Deskripsi |
|---|---|---|---|
| `POST` | `/api/letters/{id}/decide/` | Active Approver Only | Memberikan keputusan `SETUJU`, `REVISI` (wajib kategori + catatan), atau `TOLAK` (wajib kategori + alasan). Berjalan dalam `transaction.atomic()` + `select_for_update()`. |
| `POST` | `/api/letters/{id}/remind/` | KBOM Owner / Admin | Mengirim pengingat email & notifikasi in-app ke pejabat yang sedang mendapat giliran aktif saat ini (dengan anti-spam cooldown). |

## 9. Public QR Verification (`/api/verify/`)
| Method | Endpoint | Akses | Deskripsi |
|---|---|---|---|
| `GET` | `/api/verify/{token}/` | Publik | Verifikasi keaslian token `FinalVerification` atau kode `ApprovalQRCode` terhadap database. Tidak menampilkan data privat atau token rahasia. |

## 10. Calendar, Facilities, Audit Logs, Notifications, Analytics & Reports
| Method | Endpoint | Akses | Deskripsi |
|---|---|---|---|
| `GET` | `/api/calendar/events/` | Auth | Daftar agenda tervalidasi & jadwal kegiatan terverifikasi. |
| `GET` / `POST` | `/api/facilities/` | Auth (GET), Admin (POST) | Daftar & kelola master fasilitas kampus. |
| `GET` | `/api/facility-bookings/` | Auth | Riwayat & status peminjaman fasilitas (`PENDING`, `APPROVED`, `REJECTED`). |
| `GET` | `/api/facilities/check-conflict/` | Auth | Cek bentrok jadwal peminjaman fasilitas sebelum pengajuan (`?facility=...&start_date=...`). |
| `GET` | `/api/audit-logs/` | Admin | Log aktivitas sistem bersifat read-only & immutable (`?action=&entity_type=&actor=&q=`). Method `POST`/`PATCH`/`DELETE` mengembalikan `405`. |
| `GET` | `/api/notifications/` | Auth | Kotak masuk notifikasi milik pengguna login. |
| `POST` | `/api/notifications/{id}/read/` | Auth | Tandai notifikasi dibaca (`read-all/` untuk semua). |
| `GET` | `/api/analytics/overview/` | Auth (scoped) | Agregasi statistik nyata dari database (`?period=all\|30\|90\|year&org=all\|<org_id>&category=all\|HIMA\|BEM\|UKM\|Komunitas`). |
| `GET` | `/api/analytics/export/pdf/` | Auth (scoped) | Unduh laporan analitik PDF sesuai filter periode, kategori KBOM, & organisasi. |
| `GET` | `/api/analytics/export/xlsx/` | Auth (scoped) | Unduh laporan analitik Excel (`.xlsx`) sesuai filter periode, kategori KBOM, & organisasi. |
| `GET` | `/api/email-logs/` | Admin | Monitoring status `EmailLog` (`PENDING`, `SENT`, `FAILED`) & tombol retry. |
| `POST` | `/api/email-logs/{id}/retry/` | Admin | Memicu ulang pengiriman email gagal berdasarkan idempotency key yang sama. |
| `GET` | `/api/health/` | Publik | Health check server & koneksi database. |

