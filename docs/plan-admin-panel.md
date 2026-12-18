# Rencana panel administrator platform (tim Zenhosta)

Ditulis 18 Desember 2026. Ini rincian komponen **B9 (panel operator)** di `docs/plan-model-bisnis.md`.

Panel ini untuk **tim Zenhosta yang mengelola platform**, bukan untuk pelanggan.

| | Administrator platform (dokumen ini) | Admin workspace (sudah ada) | Agent (sudah ada) |
|---|---|---|---|
| Siapa | Pemilik dan tim Zenhosta | Pemilik bisnis pelanggan | Staf CS pelanggan |
| Mengelola | Semua workspace, keuangan, harga, platform | Workspace-nya sendiri: nomor, AI, pengguna, billing | Chat di workspace-nya |
| Masuk lewat | Area terpisah (`/ops` atau `ops.zenhosta.com`), wajib 2FA | `crm.zenhosta.com` | `crm.zenhosta.com` |

---

## 1. Peran di dalam tim Zenhosta

| Peran | Bisa | Tidak bisa |
|---|---|---|
| **Owner** (pemilik) | Semua, termasuk harga, kredensial platform, dan mengelola akun tim | — |
| **Support** | Lihat workspace, perpanjang trial, catatan internal, bantu onboarding, kirim link reset password, suspend karena pelanggaran | Mengubah saldo, harga, kredensial platform |
| **Finance** | Konfirmasi top-up manual, refund, penyesuaian saldo, laporan keuangan dan pajak | Mengubah pengaturan nomor atau AI pelanggan |
| **Viewer** | Melihat dashboard dan laporan saja | Tindakan apa pun |

**Aturan keamanan**
- Wajib **2FA** (aplikasi authenticator) untuk semua akun tim.
- Sesi singkat (misalnya 8 jam).
- IP allowlist opsional.
- **Setiap tindakan tercatat di audit log**: siapa, kapan, apa, dan alasannya.
- Tindakan bernilai uang (penyesuaian saldo dan refund di atas batas tertentu) butuh **persetujuan orang kedua** (Owner).
- Akun tim terpisah dari akun pelanggan. Login, token, dan middleware-nya juga terpisah.

---

## 2. Fitur panel

| # | Modul | Yang bisa dilakukan | Peran | Fase |
|---|---|---|---|---|
| **P1** | **Dashboard platform** | Workspace aktif, trial berjalan, masa tenggang, suspend. **Konversi trial → deposit**. Top-up harian dan bulanan. **Total saldo pelanggan** (uang yang masih menjadi kewajiban kita). Biaya AI vs pendapatan AI. Nomor tersambung. Peringatan: error webhook, error Meta, callback Duitku gagal | Semua | 1 |
| **P2** | **Daftar workspace** | Cari berdasarkan nama bisnis, email, atau nomor. Filter: trial, aktif, saldo rendah, masa tenggang, suspend, tutup. Urutkan berdasarkan pemakaian atau saldo | Semua | 1 |
| **P3** | **Detail workspace** | Profil bisnis dan admin-nya. Nomor tersambung (WABA, quality rating, messaging limit, **metode bayar Meta sudah ada atau belum**). Status trial dan sisa kuota. Saldo dan riwayat ledger. Pemakaian per meteran. Checklist onboarding. Catatan internal tim | Semua | 1 |
| **P4** | **Tindakan pada workspace** | **Perpanjang trial** atau ubah kuota trial (dengan alasan). **Suspend / buka suspend** (jeda AI, broadcast, dan pengiriman; data tetap). Tutup akun. Kirim **link reset password** ke admin workspace (operator tidak pernah melihat password). Ekspor data workspace. Nyalakan fitur beta untuk workspace tertentu | Support, Owner | 1 |
| **P5** | **Keuangan: top-up** | Daftar semua top-up Duitku: pending, paid, expired, failed. Cek ulang status ke Duitku. Lihat payload callback (`payment_events`). **Konfirmasi top-up manual** dari transfer bank, dengan bukti terlampir | Finance, Owner | 1 (manual), 2 (Duitku) |
| **P6** | **Keuangan: penyesuaian** | Tambah atau kurangi saldo (kompensasi, koreksi, bonus) **dengan alasan wajib**. Di atas batas, perlu persetujuan Owner. Refund sisa saldo saat tutup akun. Semua tercatat sebagai entri ledger, tidak pernah mengedit saldo langsung | Finance, Owner | 1 |
| **P7** | **Keuangan: laporan** | Rekap bulanan pendapatan per meteran, top-up per metode, biaya Duitku, refund. Ekspor CSV untuk pembukuan dan pajak. Daftar invoice. **Rekonsiliasi harian** dengan Duitku, dan selisih ditandai | Finance, Owner | 2 |
| **P8** | **Harga dan aturan** | Ubah harga meteran (berlaku mulai tanggal tertentu, harga lama tetap tercatat). Kuota trial. Deposit minimal. Masa tenggang. Bonus top-up. Kode referral dan promo | Owner | 2 |
| **P9** | **Lead dan onboarding** | Antrean "Minta akses" dan permintaan trial dari landing/WhatsApp. Ubah lead menjadi workspace dengan satu klik. Checklist onboarding per workspace: nomor tersambung, metode bayar Meta, knowledge terisi, AI aktif, deposit pertama. Pengingat ke tim kalau ada yang macet lebih dari 48 jam | Support | 2 |
| **P10** | **Kualitas dan kepatuhan** | Nomor dengan quality rating turun atau messaging limit diturunkan Meta. Workspace dengan opt-out tinggi, volume broadcast tidak wajar, atau biaya AI melonjak. Tindakan: jeda broadcast workspace, hubungi pelanggan, suspend | Support, Owner | 3 |
| **P11** | **Akses ke isi workspace (impersonation)** | Masuk sebagai admin workspace untuk membantu menyelesaikan masalah. **Wajib isi alasan**, default **hanya-baca**, waktunya dibatasi (misalnya 30 menit), tercatat di audit log, dan admin workspace mendapat pemberitahuan | Support, Owner | 3 |
| **P12** | **Pengaturan platform** | Meta app: App ID, App secret, Embedded Signup configuration ID, versi Graph API. Saat ini ini ada di Settings tiap instalasi; di model multi-tenant pindah ke sini. Provider AI default dan model. Kredensial Duitku (sandbox/produksi). Pengirim email dan WhatsApp untuk notifikasi. Isi halaman legal | Owner | 2 |
| **P13** | **Sistem dan monitoring** | Status server dan antrian job (scheduler pipeline, rekonsiliasi, pengingat trial). Log pengiriman webhook Meta dan callback Duitku. Error terbaru. Status backup per workspace dan restore. Versi yang sedang berjalan | Owner | 3 |
| **P14** | **Pengumuman** | Banner pengumuman di aplikasi untuk semua workspace atau workspace tertentu (maintenance, fitur baru, perubahan harga Meta). Email changelog | Owner, Support | 3 |
| **P15** | **Tim dan audit** | Kelola akun tim, peran, dan reset 2FA. **Audit log** yang bisa dicari: tindakan, pelaku, workspace, alasan | Owner | 1 |

---

## 3. Batas privasi

- Panel **tidak menampilkan isi chat** pelanggan secara default. Yang terlihat hanya angka (jumlah chat, pesan, pemakaian).
- Isi chat hanya bisa dilihat lewat impersonation (P11): dengan alasan, hanya-baca, waktunya dibatasi, tercatat, dan admin workspace diberi tahu.
- Kredensial pelanggan (token Meta) **tidak pernah ditampilkan** di panel, hanya statusnya (tersambung, error).
- Halaman Kebijakan Privasi perlu menyebut bahwa tim Zenhosta bisa mengakses workspace untuk dukungan teknis dengan pencatatan.

---

## 4. Hubungan dengan keputusan tenancy (M1)

- **Selama satu instalasi per pelanggan:** panel tidak bisa melihat ke dalam setiap instalasi dengan mudah. Yang realistis adalah panel kecil yang mencatat daftar instalasi (CT, domain, pemilik, status trial, saldo yang dicatat manual), dan tindakan teknis masih lewat server. Cocok untuk 10–20 pelanggan pertama.
- **Setelah multi-tenant:** semua modul di atas bekerja penuh karena semua workspace ada di satu database. **Panel ini sebaiknya dibangun bersamaan dengan atau setelah multi-tenant (B0)**, bukan sebelumnya.

---

## 5. Urutan pembangunan

| Fase | Isi | Kapan |
|---|---|---|
| **0. Sekarang** | Tanpa panel: spreadsheet untuk lead, trial, dan saldo. Tindakan lewat Settings tiap instalasi dan SSH | Pelanggan awal |
| **1. Minimal** | P1 (ringkas), P2, P3, P4, P5 manual, P6, P15 | Bersamaan dengan beta billing |
| **2. Keuangan dan onboarding** | P5 dengan Duitku, P7, P8, P9, P12 | Sebelum rilis publik |
| **3. Skala** | P10, P11, P13, P14 | Setelah puluhan pelanggan aktif |

---

## 6. Teknis

- **Rute dan auth:**
  - `/api/ops/*` dengan middleware `requireOperator(role)`, terpisah dari `requireAuth` pelanggan.
  - Token tim memakai *audience* JWT berbeda, sehingga token pelanggan tidak bisa dipakai di panel, dan sebaliknya.
- **Tabel:**
  - `operators` (id, email, nama, peran, rahasia 2FA terenkripsi, aktif);
  - `operator_audit_log` (pelaku, tindakan, workspace, payload ringkas, alasan, waktu, IP);
  - `operator_approvals` (tindakan yang menunggu persetujuan Owner);
  - `workspace_notes`;
  - `feature_flags` (per workspace);
  - `announcements`;
  - `leads`.
  - Tabel keuangan memakai yang dari plan billing: `wallets`, `wallet_ledger`, `topups`, `payment_events`, `prices`.
- **Tampilan:** memakai sistem desain aplikasi (sidebar, tombol, tab, palet A), dengan penanda visual "Ops" supaya jelas sedang berada di panel tim, bukan di CRM pelanggan.
- **Notifikasi tim:** top-up gagal diverifikasi, rekonsiliasi selisih, nomor pelanggan turun kualitas, dan lead baru masuk. Dikirim ke WhatsApp atau email tim.

---

## 7. Keputusan yang perlu diambil

| # | Keputusan | Usulan |
|---|---|---|
| A1 | Alamat panel | `ops.zenhosta.com` (terpisah dari aplikasi pelanggan) |
| A2 | Metode 2FA | Aplikasi authenticator (TOTP) |
| A3 | Batas penyesuaian saldo tanpa persetujuan Owner | Rp100.000 per tindakan |
| A4 | Kebijakan impersonation | Hanya-baca, 30 menit, alasan wajib, admin workspace diberi tahu |
| A5 | Retensi audit log | Minimal 2 tahun |
| A6 | Siapa saja tim awal | Owner dulu; tambah Support/Finance saat pelanggan bertambah |
