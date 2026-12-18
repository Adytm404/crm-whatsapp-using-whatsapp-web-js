# Rencana model bisnis Zenhosta CRM + user journey

Ditulis 18 Desember 2026. Melanjutkan positioning yang sudah live di landing: **tanpa paket, semua fitur terbuka, cukup satu deposit** (`docs/landing-copy-tanpa-paket.md`), dan roadmap produk AI/MCP (`docs/plan-ai-agent-mcp-knowledge.md`).

Angka rupiah di dokumen ini adalah **usulan awal untuk dihitung ulang**, bukan harga final. Semuanya ditandai *(usulan)*. Tarif Meta dan provider AI berubah dari waktu ke waktu, jadi wajib dicek ulang sebelum dipakai.

---

## 1. Ringkasan

| Hal | Keputusan yang diusulkan |
|---|---|
| Model | **Saldo prabayar (deposit) yang terpakai sesuai pemakaian**. Tidak ada paket, tidak ada langganan wajib |
| Yang didapat | Semua fitur untuk semua akun: inbox multi-nomor, multi-admin, AI Assistant, auto-responder, broadcast, pipeline, backup, dan nanti MCP serta Knowledge Importer |
| Yang dibayar | (1) **Biaya nomor aktif per hari**, (2) **biaya AI per balasan**. Hanya dua meteran, mudah dipahami |
| Biaya Meta | **Ditagih Meta langsung ke business portfolio milik pelanggan** (metode pembayaran di Billing Hub/WhatsApp Manager mereka sendiri). Ini aturan Meta untuk Tech Provider, bukan pilihan kita. Tidak lewat deposit |
| **Trial** | **7 hari, semua fitur, tanpa deposit**, dengan kuota wajar. Dimulai saat nomor pertama tersambung. Setelah trial, fitur yang memakan biaya (AI, otomasi, broadcast, nomor tambahan) **terkunci sampai workspace punya saldo** |
| Deposit minimal | Rp100.000 *(usulan)* |
| Saldo hangus? | Tidak hangus selama akun aktif. Akun tanpa aktivitas dan tanpa top-up 12 bulan masuk proses penutupan dengan pemberitahuan *(usulan)* |
| Saat saldo habis | **Inbox tetap jalan** (lihat dan balas manual). Yang berhenti hanya AI, auto-responder, dan broadcast terjadwal. Pelanggan bisnis tidak pernah terputus dari chat pelanggannya |
| Target awal | UMKM dan tim CS Indonesia yang sudah ramai di WhatsApp: toko online, distributor, klinik, properti |

Alasan model ini:
- Sesuai janji landing: fitur tidak dikunci, dan yang dibayar adalah *pemakaian*, bukan *akses*.
- Margin tetap sehat karena dua sumber biaya terbesar kita (server per nomor dan token AI) langsung ditutup oleh dua meteran itu.
- Pelanggan kecil bisa mulai murah, dan pelanggan besar otomatis membayar lebih karena pemakaiannya lebih banyak. Tidak perlu tabel paket.

---

## 2. Struktur pendapatan

### 2.1 Meteran yang memotong saldo

| Meteran | Satuan | Harga *(usulan)* | Kenapa |
|---|---|---|---|
| **Nomor aktif** | per nomor WhatsApp yang tersambung, per hari | Rp3.000/hari (≈ Rp90.000/bulan) | Menutup server, penyimpanan media, backup, dan dukungan. Mudah diprediksi, dan dipotong harian supaya adil (nomor dicabut = berhenti terpotong) |
| **Balasan AI** | per balasan yang dikirim AI ke pelanggan, atau per jawaban Tanya AI | Rp150/balasan | Menutup token LLM plus margin. Satuan "per balasan" jauh lebih mudah dipahami daripada "per token" |
| **Impor knowledge** *(saat fitur rilis)* | per halaman PDF atau per 100 baris spreadsheet yang diproses AI | Rp500/halaman | Ekstraksi memakai banyak token. Dipotong sekali saat impor |

Yang **tidak** dipotong:
- jumlah admin atau pengguna;
- jumlah kontak dan chat;
- pesan yang dibalas manual oleh staf;
- auto-responder kata kunci (tidak memakai AI);
- membuat template, pipeline, quick replies, dan backup.

Ini konsisten dengan janji "semua fitur terbuka": memakai fitur tidak berbayar, yang dibayar hanya sumber daya yang benar-benar memakan biaya.

### 2.2 Biaya dari Meta (di luar deposit)

Dicek ulang 18 Desember 2026 dari dokumentasi resmi Meta ([Pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/), [Non-template messages](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/non-template-messages), [Solution Providers](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/overview)). Tarif dan aturan Meta berubah setiap kuartal, jadi cek lagi sebelum menulis angka di landing.

**Siapa yang membayar Meta**
- Zenhosta terdaftar sebagai **Tech Provider**. Tech Provider **tidak punya credit line**. Setelah onboarding lewat Embedded Signup, pelanggan **wajib memasang metode pembayaran sendiri** di business portfolio mereka (Billing Hub / WhatsApp Manager). Meta menagih pemakaian API langsung ke pelanggan, dan kita menagih layanan kita sendiri.
- Kalau pelanggan tidak punya metode pembayaran, Meta **tidak mengirim pesan yang berbayar**. Ini berlaku juga untuk balasan biasa (lihat di bawah). Jadi pemasangan kartu di Meta adalah langkah onboarding wajib, bukan opsional.
- Alternatif di masa depan:
  - menjadi **Solution Partner**, yang punya credit line dan bisa menagih pemakaian API langsung ke pelanggan (prosesnya panjang menurut Meta); atau
  - **multi-partner solution** bersama Solution Partner lain yang membagikan credit line-nya ke pelanggan kita.
  - Hanya dengan salah satu jalur itu biaya Meta bisa digabung ke deposit Zenhosta.

**Apa yang ditagih Meta (per Desember 2026)**

| Jenis pesan | Ditagih? | Catatan |
|---|---|---|
| Template marketing | Ya, per pesan terkirim | Tarif per negara tujuan |
| Template utility dan authentication | Ya, per pesan terkirim | Ada tier volume per business portfolio. **Sejak 1 Oktober 2026, utility yang dikirim di dalam window 24 jam juga ditagih** (sebelumnya gratis) |
| **Balasan biasa dalam window 24 jam (service message)** | **Ya, sejak 1 Oktober 2026**, per pesan terkirim | **1.000 service message gratis per nomor per bulan**, tidak terakumulasi. Tarif per negara sama dengan tarif utility/authentication. Tidak ada tier volume |
| Pesan di window "free entry point" (dari iklan click-to-WhatsApp) | Gratis | Window bisa sampai 7 hari, hanya untuk pengguna Android/iOS |
| Meta Business Agent | Ya, per token | Produk AI milik Meta sendiri. **Bukan AI yang kita pakai.** AI Assistant Zenhosta memakai provider kita sendiri, dan balasannya dihitung Meta sebagai service message biasa |

**Akibatnya untuk model bisnis**
- **Setiap balasan AI juga memakan kuota service message Meta pelanggan.** Lewat dari 1.000 pesan per nomor per bulan, balasan AI dan balasan manual sama-sama ditagih Meta ke pelanggan. Jadi biaya per balasan AI dari sisi pelanggan = **Rp150 (Zenhosta) + tarif service message Meta** (setelah kuota gratis habis).
- Teks billing di **Settings → Devices** ("Meta charges per template message and, beyond the monthly free tier, for service messages") **sudah sesuai** aturan sekarang, jadi tidak perlu diubah.
- Halaman Harga dan FAQ di landing wajib menyebut: biaya pesan WhatsApp ditagih Meta langsung ke akun bisnis pelanggan, termasuk balasan di atas 1.000 per nomor per bulan.
- Tarif Indonesia (USD dan IDR) berubah lagi per **1 Januari 2027** menurut Meta. Jangan menulis angka rupiah Meta di landing sebelum tarif itu berlaku dan dicek.
- Dashboard bisa membantu pelanggan mengontrol biaya Meta: tampilkan jumlah service message bulan ini per nomor dibanding kuota 1.000, plus jumlah template terkirim per kategori. Ini fitur kecil yang membuat model "transparan" terasa nyata.

### 2.3 Pendapatan tambahan (opsional, tidak melanggar "tanpa paket")

| Sumber | Bentuk | Catatan |
|---|---|---|
| Jasa setup | Sekali bayar: bantu sambungkan nomor, isi knowledge, atur AI | Bukan fitur, tapi tenaga. Cocok untuk pelanggan yang tidak mau repot |
| Jasa buat server MCP | Per proyek | Sesuai keputusan D5 di plan AI |
| Bonus top-up | Top-up Rp1.000.000 dapat bonus 5% saldo *(usulan)* | Mendorong deposit besar tanpa membuat paket |

---

## 3. Unit economics

### 3.1 Komponen biaya kita

| Biaya | Sifat | Cara menghitung |
|---|---|---|
| Server | Per instalasi atau per tenant | Satu instance saat ini memakai sekitar 60 MB RAM saat idle; CT 106 diberi 1 core dan 1 GB. Kalau tetap satu instalasi per bisnis (D1), hitung biaya CT per pelanggan. Kalau multi-tenant, satu server menampung banyak bisnis dan biaya per nomor jauh turun |
| Token AI | Per balasan | (token masuk × harga input) + (token keluar × harga output). **Knowledge yang ditempel utuh ke prompt membuat token masuk besar.** Pencarian knowledge (K2 di plan AI) langsung menurunkan biaya per balasan |
| Penyimpanan media | Per GB | Media masuk diunduh ke server. Butuh batas retensi atau kompresi bila membesar |
| Payment gateway | Per transaksi top-up | QRIS dan Virtual Account biasanya kecil per transaksi. Cek tarif gateway yang dipilih |
| Pajak | Per transaksi | Cek status PKP CV dan kewajiban PPN atas jasa digital dengan konsultan pajak |
| Dukungan | Per pelanggan | Waktu tim untuk onboarding dan pertanyaan. Kurangi lewat importer dan konsol uji agent |

### 3.2 Contoh perhitungan (ganti dengan angka nyata)

Asumsi *(usulan)*:
- **Toko kecil:** 1 nomor, 600 balasan AI per bulan.
- **Tim CS menengah:** 3 nomor, 5.000 balasan AI per bulan.
- Biaya AI rata-rata Rp40 per balasan setelah pencarian knowledge aktif (prompt pendek).
- Biaya server per nomor Rp15.000 per bulan (multi-tenant) atau Rp60.000 per bulan (satu CT per bisnis).

| | Toko kecil | Tim CS menengah |
|---|---|---|
| Pendapatan nomor | 1 × Rp90.000 = Rp90.000 | 3 × Rp90.000 = Rp270.000 |
| Pendapatan AI | 600 × Rp150 = Rp90.000 | 5.000 × Rp150 = Rp750.000 |
| **Total pendapatan/bulan** | **Rp180.000** | **Rp1.020.000** |
| Biaya AI | 600 × Rp40 = Rp24.000 | 5.000 × Rp40 = Rp200.000 |
| Biaya server (multi-tenant) | Rp15.000 | Rp45.000 |
| **Margin kotor (multi-tenant)** | **≈ Rp141.000 (78%)** | **≈ Rp775.000 (76%)** |
| Biaya server (satu CT per bisnis) | Rp60.000 | Rp60.000 |
| **Margin kotor (satu CT per bisnis)** | **≈ Rp96.000 (53%)** | **≈ Rp760.000 (75%)** |

Pelajaran dari tabel:
- **Satu CT per bisnis memakan margin pelanggan kecil.** Kalau target utamanya UMKM kecil, multi-tenant (D1) layak diprioritaskan.
- **Biaya AI per balasan adalah tuas terbesar.** Pencarian knowledge (alih-alih menempel seluruh knowledge) harus masuk sebelum harga AI dikunci.
- Harga balasan AI sebaiknya ditinjau setelah 1–2 bulan data nyata dari `agent_runs` (token per balasan sebenarnya).
- Tabel ini hanya menghitung **biaya dan pendapatan Zenhosta**. Pelanggan juga membayar Meta langsung (template, dan service message di atas 1.000 per nomor per bulan). Saat menjelaskan "berapa biaya total per bulan" ke calon pelanggan, tampilkan dua bagian itu terpisah.

### 3.3 Pengaman biaya

- **Batas pemakaian harian** (H2 di plan AI): pelanggan bisa memasang batas, dan sistem juga punya batas wajar untuk mencegah biaya AI meledak karena loop atau spam.
- **Pembatasan untuk chat spam:** balasan AI ke nomor yang sama dibatasi per menit.
- **Peringatan saldo** dengan estimasi "cukup untuk ±N hari" dari rata-rata pemakaian 7 hari terakhir.

---

## 4. Aturan deposit dan saldo

| Aturan | Usulan | Alasan |
|---|---|---|
| Deposit pertama | Minimal Rp100.000 | Cukup untuk ±1 bulan pemakaian kecil. Sekaligus menyaring akun iseng yang bisa merusak kualitas nomor dengan spam |
| Top-up berikutnya | Minimal Rp50.000, kelipatan bebas | Fleksibel |
| Metode | QRIS, Virtual Account, e-wallet, dan gerai retail lewat **Duitku** (duitku.com). Transfer manual + konfirmasi operator selama integrasi Duitku belum jalan | Kebiasaan pembayaran di Indonesia; Duitku menyediakan semua metode itu dalam satu integrasi |
| Masa berlaku | Tidak hangus selama akun aktif | "Hangus" adalah keberatan pertama calon pelanggan |
| Refund | Sisa saldo bisa dikembalikan saat menutup akun, dikurangi biaya transfer *(putuskan)* | Membangun kepercayaan untuk model deposit |
| Bonus top-up | Opsional (lihat 2.3) | — |
| Saldo rendah | Notifikasi di dashboard + email/WhatsApp saat saldo < 7 hari pemakaian, dan lagi saat < 2 hari | Mencegah AI berhenti tiba-tiba |
| Saldo habis | AI, auto-responder, dan broadcast terjadwal dijeda. **Inbox dan balasan manual tetap jalan.** Nomor tetap tersambung selama masa tenggang 14 hari, lalu meteran nomor menumpuk sebagai saldo minus maksimal 14 hari | Tidak memutus komunikasi bisnis dengan pelanggannya. Masa tenggang adalah keputusan bisnis yang perlu dikonfirmasi |
| Saldo minus | Dibayar otomatis dari top-up berikutnya | — |
| Faktur | Setiap top-up menghasilkan invoice PDF atas nama CV, dan setiap bulan ada ringkasan pemakaian | Kebutuhan pembukuan pelanggan |

---

## 4A. Trial 7 hari dan fitur yang terkunci

Tujuannya: calon pelanggan bisa merasakan semua fitur, termasuk momen AI menjawab pelanggannya, sebelum mengeluarkan uang. Setelah itu, deposit menjadi syarat untuk fitur yang memakan biaya.

### Aturan trial

| Aturan | Usulan | Alasan |
|---|---|---|
| Durasi | 7 hari kalender | Cukup untuk menyambung nomor, mengisi knowledge, dan melihat AI bekerja di chat sungguhan |
| Mulai | **Saat nomor WhatsApp pertama tersambung**, bukan saat daftar. Kalau 7 hari setelah daftar belum ada nomor tersambung, trial tetap dimulai | Waktu menunggu verifikasi atau pembayaran di Meta tidak memakan jatah trial, tapi akun juga tidak menggantung selamanya |
| Syarat mulai | Tanpa deposit, tanpa kartu. Email terverifikasi | Hambatan sekecil mungkin |
| Fitur | **Semua fitur terbuka** | Sesuai janji landing |
| Kuota wajar selama trial *(usulan)* | 1 nomor · 300 balasan AI · impor knowledge 30 halaman · broadcast total 100 penerima | Membatasi biaya AI kita dan mencegah trial dipakai untuk spam yang merusak reputasi nomor. Kuota terlihat di Billing ("AI: 120 dari 300") |
| Biaya Meta selama trial | **Tetap ditagih Meta ke akun pelanggan** (template; service message di atas 1.000 per nomor per bulan) | Trial hanya untuk biaya Zenhosta. Wajib disebut supaya "trial" tidak terbaca "gratis semuanya" |
| Satu trial per bisnis | Dicek dari Meta business ID, WABA ID, nomor telepon, dan email. Nomor atau WABA yang pernah trial tidak dapat trial lagi | Mencegah trial berulang dengan akun baru |
| Deposit di tengah trial | Boleh kapan saja. **Sisa hari trial tetap berjalan, dan saldo baru mulai terpotong setelah trial selesai.** Kuota trial langsung dicabut, karena saldo yang menanggung | Mendorong deposit lebih awal tanpa membuat pelanggan merasa rugi |
| Pengingat | Banner hitung mundur di dashboard ("Trial: 3 hari lagi"), lalu email/WhatsApp ke admin workspace di hari ke-5, ke-6, dan ke-7 | Tidak ada kejutan saat fitur terkunci |
| Setelah trial tanpa deposit | Fitur berbayar terkunci (tabel di bawah). **Inbox tetap jalan 14 hari masa tenggang** (lihat dan balas manual), lalu menjadi hanya-baca. Pesan masuk tetap tersimpan, dan data tidak dihapus | Bisnis tidak terputus mendadak dari pelanggannya, dan data tetap aman untuk saat mereka kembali |

### Fitur per status

✓ = terbuka, 🔒 = terkunci dengan label "Perlu deposit".

| Fitur | Selama trial | Trial selesai, belum ada saldo | Ada saldo |
|---|---|---|---|
| Login, dashboard, settings, halaman Billing | ✓ | ✓ | ✓ |
| Inbox: lihat chat dan balas manual | ✓ | ✓ selama 14 hari masa tenggang, lalu hanya-baca | ✓ |
| Kirim satu template ke satu chat dari inbox (di luar 24 jam) | ✓ | ✓ selama masa tenggang | ✓ |
| Customers, pipeline (lihat dan edit manual), tag, catatan, assign | ✓ | ✓ | ✓ |
| Quick replies, kelola WA templates, edit knowledge manual | ✓ | ✓ | ✓ |
| Undang admin dan agent | ✓ | ✓ | ✓ |
| Ekspor dan backup data | ✓ | ✓ (**tidak pernah dikunci**, karena data milik pelanggan) | ✓ |
| AI Assistant membalas pelanggan | ✓ (kuota 300) | 🔒 | ✓ (meteran AI) |
| Tanya AI dan draf balasan AI | ✓ (dari kuota yang sama) | 🔒 | ✓ (meteran AI) |
| Knowledge Importer (proses AI) | ✓ (30 halaman) | 🔒 | ✓ (meteran impor) |
| Klasifikasi pipeline otomatis oleh AI | ✓ | 🔒 | ✓ |
| Auto-responder kata kunci | ✓ | 🔒 | ✓ |
| Broadcast | ✓ (100 penerima) | 🔒 | ✓ |
| Integrasi MCP (saat rilis) | ✓ | 🔒 | ✓ |
| Nomor kedua dan seterusnya | — (trial 1 nomor) | 🔒 | ✓ (meteran nomor) |

Aturan yang sama berlaku saat **saldo habis setelah pernah deposit** (bagian 4), bedanya meteran nomor menumpuk sebagai saldo minus selama masa tenggang.

### Tampilan fitur yang terkunci

- Fitur terkunci **tetap terlihat**, tidak disembunyikan. Tombolnya memakai ikon gembok dan label "Perlu deposit". Halaman dan data di baliknya tetap bisa dibuka untuk dilihat.
- Klik fitur terkunci membuka dialog singkat: *"AI Assistant aktif lagi setelah kamu punya saldo. Deposit mulai Rp100.000, semua fitur langsung terbuka."* dengan tombol **Isi deposit**.
- Agent (staf) yang menekan fitur terkunci melihat *"Minta admin workspace mengisi deposit"*, tanpa tombol bayar.
- Saklar AI per agent menampilkan status "Dijeda: perlu deposit". Chat masuk tetap masuk ke "Needs a reply" sehingga staf tahu harus membalas manual.
- Begitu deposit masuk (webhook payment gateway atau konfirmasi operator), semua kunci terbuka **otomatis** tanpa perlu reload (event socket).

## 5. Sistem yang perlu dibangun

Saat ini aplikasi **belum punya** saldo, meteran, pembayaran, maupun pendaftaran mandiri. Ini daftar minimal agar model di atas berjalan.

| # | Komponen | Isi | Tergantung |
|---|---|---|---|
| B0 | Keputusan tenancy (D1) | Satu instalasi per bisnis, atau multi-tenant dengan `workspace_id` di semua tabel | — |
| B1 | Workspace dan pendaftaran | Daftar → buat workspace → jadi admin workspace. Membuka `ALLOW_REGISTRATION` hanya setelah B0 aman | B0 |
| B2 | Dompet dan ledger | Tabel `wallets` (saldo per workspace) dan `wallet_ledger` (setiap top-up, potongan, refund, bonus; tidak pernah diubah, hanya ditambah). Saldo dihitung dari ledger | B1 |
| B3 | Meteran | Hook di titik pemakaian: tiap tengah malam memotong biaya nomor aktif; setiap balasan AI terkirim memotong biaya AI (dicatat di `agent_runs`); setiap impor knowledge memotong biaya per halaman | B2, plan AI A6 |
| B4 | Harga | Tabel `prices` (meteran, harga, berlaku sejak) supaya harga bisa berubah tanpa deploy dan riwayat potongan tetap benar | B2 |
| B5 | Top-up | Integrasi **Duitku** (detail di 5.1): buat tagihan → pelanggan bayar di halaman Duitku → callback lunas → entri ledger → saldo bertambah. Sementara integrasi belum jalan: tombol "Konfirmasi transfer manual" khusus operator Zenhosta | B2 |
| B6 | Penegakan saldo dan hak fitur | Satu fungsi `entitlement(workspace, feature)` yang mengembalikan `{ allowed, reason }` dengan reason `trial`, `trial_quota`, `balance`, `grace`, atau `needs_deposit`. Dipanggil **di server** sebelum AI membalas, auto-responder jalan, broadcast mulai, impor diproses, Tanya AI menjawab, dan nomor kedua ditambahkan. Kalau ditolak: jeda dengan alasan yang terlihat di inbox | B2, B3, B11 |
| B7 | Halaman Billing | Saldo, estimasi hari tersisa, grafik pemakaian per meteran, riwayat transaksi, tombol top-up, unduh invoice | B2–B5 |
| B8 | Notifikasi saldo | Socket event `wallet_updated`, banner di dashboard, email/WhatsApp ke admin workspace | B2 |
| B9 | Panel operator (internal) | Untuk tim Zenhosta: daftar workspace, saldo, pemakaian, top-up manual, refund, suspend. Rinciannya di `docs/plan-admin-panel.md` | B2 |
| B11 | Trial | Kolom di workspace: `trial_started_at`, `trial_ends_at`, penghitung kuota trial; daftar "sudah pernah trial" per Meta business ID / WABA / nomor; scheduler harian untuk transisi trial → masa tenggang → hanya-baca, dan pengiriman pengingat hari ke-5/6/7 | B1 |
| B12 | Kunci di UI | Endpoint `GET /api/billing/status` (saldo, status trial, sisa kuota, peta hak fitur) + event socket `entitlements_updated`; komponen gembok "Perlu deposit", dialog isi deposit, dan banner hitung mundur trial | B6, B11 |
| B10 | Dokumen legal | Syarat layanan, kebijakan refund, rincian harga meteran di halaman Harga; Privasi diperbarui (data pembayaran) | — |

Urutan yang disarankan: B0 → B1 → B11 → B2 → B4 → B3 → B6 → B12 → B5 (manual dulu) → B7 → B8 → B9 → B5 (Duitku) → B10 sebelum pendaftaran dibuka untuk umum.

Panel operator (B9) dirinci di `docs/plan-admin-panel.md`.

### 5.1 Integrasi Duitku (B5)

**Persiapan akun (sekali, oleh pemilik)**
- Daftar merchant di duitku.com atas nama CV Pengembang Ekosistem Pintar (dokumen NIB, rekening perusahaan), lalu aktifkan metode yang dipakai: QRIS, Virtual Account bank utama, e-wallet, dan gerai retail bila perlu.
- Ambil **Merchant Code** dan **API Key** untuk sandbox dan produksi. Keduanya disimpan **terenkripsi** di database (seperti token Meta dan API key AI) dan diatur di panel operator. **Jangan ditaruh di kode atau di chat.**
- Daftarkan **Callback URL** `https://crm.zenhosta.com/api/billing/duitku/callback` dan **Return URL** `https://crm.zenhosta.com/billing` di dashboard Duitku.
- Mulai di **sandbox** Duitku. Produksi baru diaktifkan setelah alur top-up, callback, dan pengecekan status lolos uji.

**Alur top-up**

```
Admin workspace → Billing → pilih nominal → "Bayar"
  → server membuat entri topup (status: pending, merchantOrderId unik, nominal)
  → server meminta tagihan ke Duitku (nominal, merchantOrderId, email, callback & return URL, signature)
  → pelanggan diarahkan ke halaman pembayaran Duitku / popup, pilih QRIS, VA, atau e-wallet, lalu bayar
  → Duitku memanggil callback server
       1. verifikasi signature callback dengan API Key (format persis mengikuti docs.duitku.com untuk produk yang dipakai)
       2. cocokkan merchantOrderId, nominal, dan merchantCode dengan entri topup
       3. konfirmasi ulang ke API cek status transaksi Duitku (jangan percaya callback saja)
       4. idempotent: kalau topup sudah "paid", abaikan callback kedua
       5. tulis entri ledger "topup", topup → paid, saldo bertambah, kirim event `wallet_updated`
  → pelanggan kembali ke halaman Billing: saldo sudah bertambah dan invoice tersedia
```

**Aturan penting**
- **Saldo hanya bertambah dari callback yang lolos verifikasi + cek status**, tidak pernah dari halaman return (return URL bisa dibuka siapa saja).
- **Tagihan kedaluwarsa** (misalnya 24 jam): entri topup ditandai expired, dan pelanggan bisa membuat tagihan baru.
- **Rekonsiliasi harian:** job yang mengecek status semua topup "pending" ke Duitku, untuk menangkap callback yang terlewat.
- **Biaya transaksi Duitku** berbeda per metode. Putuskan apakah ditanggung Zenhosta atau ditambahkan ke tagihan (M8b). Tampilkan biayanya sebelum pelanggan membayar.
- **Refund** sisa saldo saat tutup akun dilakukan lewat transfer manual oleh operator dan dicatat sebagai entri ledger "refund".
- **Invoice:** dibuat oleh Zenhosta (PDF atas nama CV) dari entri topup yang lunas, bukan dari bukti bayar Duitku.
- Semua callback dan respons Duitku disimpan di tabel `payment_events` untuk audit dan penyelesaian sengketa.

**Tabel tambahan:** `topups` (id, workspace, nominal, biaya, merchantOrderId, reference Duitku, metode, status pending/paid/expired/failed, dibuat, dibayar) dan `payment_events` (payload callback mentah, hasil verifikasi, waktu).

---

## 6. User journey

### 6.1 Persona

| Persona | Siapa | Yang dia mau | Yang dia takutkan |
|---|---|---|---|
| **Pemilik bisnis** (Rina, toko gamis online) | Mengurus sendiri atau dengan 1–2 admin; chat WhatsApp 50–300 per hari | Pelanggan dibalas cepat walau dia sibuk; tidak salah info stok/harga | Biaya tak terduga, nomor diblokir, ribet setup |
| **Admin CS** (Dimas, role agent) | Membalas chat harian | Inbox rapi, tahu chat mana yang harus dibalas, AI membantu bukan menggantikan | AI menjawab salah lalu dia yang disalahkan |
| **Operator Zenhosta** (tim kita) | Onboarding, dukungan, keuangan | Pelanggan cepat aktif, top-up lancar, sedikit tiket | Pelanggan spam yang merusak reputasi, saldo minus menumpuk |

### 6.2 Journey utama pemilik bisnis

| Tahap | Yang dilakukan pengguna | Yang dilihat/dialami | Yang terjadi di sistem | Risiko & cara mengatasinya | Metrik |
|---|---|---|---|---|---|
| **1. Tahu** | Melihat konten atau iklan, atau direkomendasikan teman | Pesan "Tanpa paket, semua fitur terbuka" | — | Mengira gratis → copy selalu menyebut "deposit" | Kunjungan landing |
| **2. Menilai** | Membaca landing, FAQ, section Harga | Satu kartu harga, dua meteran, contoh biaya per bulan, catatan biaya Meta | — | Bingung biaya Meta → kotak "Yang perlu kamu tahu" | Klik "Daftar" / "Minta akses" |
| **3. Daftar** | Isi nama, email, password, nama bisnis; verifikasi email | Akun dan workspace jadi dalam 1 menit, banner "Sambungkan nomor untuk memulai trial 7 hari" | B1 membuat workspace, user jadi admin | Akun iseng → trial dibatasi kuota dan satu trial per bisnis | Daftar → nomor tersambung (%) |
| **4. Sambungkan nomor, trial mulai** | Settings → Add device → Connect with Facebook (Embedded Signup) | Nomor tersambung. Banner: "Trial 7 hari dimulai · semua fitur terbuka". Langkah berikutnya: pasang metode pembayaran di Meta | `connectEmbeddedSignup`; B11 mengisi `trial_ends_at`; cek apakah nomor/WABA pernah trial | Nomor masih dipakai di WhatsApp Business App → jelaskan opsi coexistence. **Belum pasang metode bayar di Meta → langkah wajib** (tanpa itu, pesan berbayar termasuk balasan di atas 1.000/bulan tidak terkirim); tampilkan status "Metode pembayaran Meta: belum ada" | Nomor tersambung + metode bayar Meta dalam 24 jam (%) |
| **5. Ajari AI** | Unggah katalog/PDF di Knowledge Importer, cek tabel, jawab pertanyaan kelengkapan, setujui | Tabel entri + "Perlu dijawab"; sisa kuota impor trial terlihat ("12 dari 30 halaman") | Importer → staging → knowledge; potong kuota trial | Takut AI salah → konsol uji sebelum aktif | Knowledge disetujui dalam trial (%) |
| **6. Uji dan nyalakan** | Coba chat di konsol uji, lalu aktifkan agent | Simulasi jawaban dengan chip sumber | Agent aktif untuk nomor itu | AI terlalu bebas → aturan handoff default aktif | Agent aktif dalam trial (%) = **aktivasi** |
| **7. Momen "aha"** | Pelanggan bertanya malam hari, AI menjawab benar, pesanan masuk | Dashboard: "Ditangani AI: 34 chat" | `agent_runs`, pipeline bergeser; potong kuota AI trial | Kuota AI trial habis sebelum hari ke-7 → tawarkan deposit lebih awal, tanpa kehilangan sisa hari trial | Balasan AI pertama dalam 3 hari trial |
| **8. Trial hampir selesai** | Mendapat pengingat hari ke-5, 6, 7 | Banner "Trial: 2 hari lagi" + ringkasan hasil trial ("AI menjawab 186 chat, 12 lead masuk Siap bayar") + tombol **Isi deposit** | B11 pengingat; ringkasan dari `agent_runs` dan pipeline | Lupa → pengingat lewat WhatsApp, bukan hanya email | Buka halaman deposit dari pengingat (%) |
| **9. Deposit pertama** | Pilih nominal (Rp100.000 / 250.000 / 500.000 / bebas), bayar QRIS/VA | "Saldo Rp100.000 · mulai terpakai setelah trial selesai · cukup untuk ±1 bulan pemakaian kecil" | B5 webhook lunas → ledger → saldo → `entitlements_updated` | Gagal bayar → tagihan bisa dibayar ulang, ada bantuan WhatsApp | **Trial → deposit (%)** |
| **9b. Trial selesai tanpa deposit** | Fitur berbayar terkunci; inbox tetap jalan 14 hari | Gembok "Perlu deposit" di AI, broadcast, otomasi; banner "AI dijeda · isi deposit untuk menyalakan lagi" | B11 transisi; B6 menolak fitur berbayar | Merasa dijebak → copy sejak awal menyebut "setelah 7 hari cukup satu deposit"; data tidak dihapus | Deposit dalam masa tenggang (%) |
| **10. Pakai harian** | Pantau "Needs a reply", ambil alih chat, broadcast promo | Inbox, dashboard, chip tindakan AI | Meteran AI dan nomor berjalan | Biaya terasa naik → grafik pemakaian per meteran di Billing | Chat aktif/minggu |
| **11. Saldo menipis** | Mendapat notifikasi | "Saldo cukup ±5 hari" + tombol top-up | B8 | Mengabaikan → notifikasi kedua di < 2 hari | Top-up sebelum habis (%) |
| **12. Top-up** | Bayar QRIS | Saldo bertambah langsung, invoice tersedia | B5 | — | Frekuensi top-up, nilai rata-rata |
| **13. Berkembang** | Tambah nomor kedua, undang admin, sambungkan MCP | Tidak ada pertanyaan "upgrade paket"; cukup tambah | Meteran nomor bertambah | — | Nomor per workspace |
| **14. Merekomendasikan** | Membagikan link referral *(opsional)* | Bonus saldo untuk dua pihak | Entri ledger bonus | Penyalahgunaan referral → bonus cair setelah deposit pertama si teman | Workspace dari referral |

### 6.3 Journey admin CS (role agent)

| Tahap | Pengalaman | Sistem |
|---|---|---|
| Diundang | Email undangan → set password → masuk ke Inbox | Settings → Users (sudah ada) |
| Mulai kerja | Dashboard menampilkan "Needs a reply" yang terlama di atas | Sudah ada |
| Membalas | Ambil chat (otomatis jadi miliknya), bot berhenti 12 jam | Sudah ada |
| Dibantu AI | Draf balasan AI dan Tanya AI ("stok gamis navy berapa?") | Plan AI T1–T2 |
| Handoff dari AI | Banner "AI menyerahkan chat ini: pelanggan minta admin" | Plan AI A4 |
| Batasan | Tidak melihat Billing, tidak bisa top-up, dan tidak bisa mengubah koneksi | Role agent (sudah ada) + B7 khusus admin |
| Fitur terkunci | Melihat gembok "Perlu deposit" dan pesan "Minta admin workspace mengisi deposit"; tetap bisa membalas manual | B12 |

### 6.4 Journey operator Zenhosta

| Tahap | Pengalaman | Sistem |
|---|---|---|
| Lead masuk | Dari "Minta akses" WhatsApp atau pendaftaran baru | Notifikasi ke tim |
| Onboarding | Panggilan 15 menit atau chat: bantu sambungkan nomor dan impor knowledge | Jasa setup (opsional berbayar) |
| Trial manual | Selama pendaftaran tertutup: operator membuat workspace dan mencatat tanggal mulai trial saat nomor tersambung | B9 (sementara: catatan manual) |
| Top-up manual | Selama gateway belum ada: cek transfer → konfirmasi di panel | B9 |
| Pemantauan | Workspace dengan saldo menipis, kualitas nomor turun, biaya AI tidak wajar | B9 + metrik |
| Penindakan | Suspend workspace yang spam atau melanggar kebijakan Meta | B9 |
| Refund | Proses refund sisa saldo saat penutupan | B9 + kebijakan refund |

### 6.5 Journey kasus sulit

| Situasi | Yang dialami pelanggan | Respons sistem |
|---|---|---|
| Saldo habis di tengah broadcast | Broadcast berhenti, sisa nomor ditandai "Dijeda: saldo habis" | Lanjutkan otomatis setelah top-up, tanpa mengirim dua kali (status per nomor sudah tersimpan di `broadcasts`) |
| Saldo habis di malam hari | AI berhenti, chat masuk ke "Needs a reply" | Notifikasi sebelumnya sudah dua kali. Admin bisa top-up dari HP |
| Kartu di Meta ditolak / belum ada | Template gagal terkirim, dan setelah kuota 1.000 habis **balasan biasa juga gagal** (error dari Meta) | Pesan error yang jelas di inbox: "Pembayaran di akun Meta-mu bermasalah, pesan tidak terkirim", dengan link panduan Billing Hub. Notifikasi ke admin workspace |
| Kualitas nomor turun (Meta) | Batas kirim berkurang | Dashboard menampilkan kualitas (sudah ada di tabel nomor) + saran berhenti broadcast sementara |
| AI menjawab salah | Pelanggan komplain | Log tindakan AI menunjukkan sumbernya, lalu perbaiki entri knowledge. Pertanyaan masuk "Perlu dijawab" |
| Trial selesai, belum deposit | AI dan otomasi berhenti, gembok di fitur berbayar | Inbox tetap jalan 14 hari; pengingat di hari ke-1, 7, dan 13 masa tenggang; setelah itu hanya-baca, data tetap disimpan |
| Kuota trial habis di hari ke-3 | AI berhenti membalas walau trial belum selesai | Banner "Kuota AI trial habis · deposit untuk lanjut, sisa hari trial tetap berlaku". Chat masuk ke "Needs a reply" |
| Mencoba trial lagi dengan akun baru | Daftar ulang dengan email lain, sambungkan nomor yang sama | Nomor/WABA sudah pernah trial → tidak ada trial; langsung diminta deposit, dengan pesan yang sopan |
| Deposit di hari ke-2 trial | Takut kehilangan sisa trial | Pesan jelas: "Trial tetap berjalan sampai [tanggal]. Saldo mulai terpakai setelah itu" |
| Ingin berhenti | Tutup akun | Ekspor data → cabut nomor → refund sisa saldo sesuai kebijakan |
| Tidak aktif lama | Tidak ada login dan top-up | Pengingat di bulan ke-3, 6, dan 11 sebelum proses penutupan di bulan ke-12 |

---

## 7. Go-to-market

| Kanal | Kenapa cocok | Langkah awal |
|---|---|---|
| Konten edukasi (TikTok/Reels/Shorts) | Audiens UMKM ada di sana. Topik: "admin balas chat jam 2 pagi", "beda WhatsApp Web vs API resmi" | 3 konten per minggu, CTA ke landing |
| WhatsApp-first sales | Calon pelanggan lebih nyaman bertanya di WhatsApp | Link "Minta akses" sudah ada; balas dengan demo singkat |
| Mitra agensi / reseller | Agensi digital punya banyak klien UMKM | Bonus saldo per klien yang deposit, atau komisi dari top-up |
| Referral | Pemilik toko saling merekomendasikan | Bonus saldo dua arah setelah deposit pertama |
| Demo langsung | Melihat AI menjawab cek stok meyakinkan | Nomor demo publik yang dijawab AI dengan katalog contoh |

---

## 7A. Integrasi siap pakai: Scalev dan Mayar

Dua platform yang banyak dipakai penjual online Indonesia sudah punya **MCP server resmi**. Artinya AI Assistant Zenhosta (lewat fitur Koneksi MCP di `docs/plan-ai-agent-mcp-knowledge.md`) bisa langsung membaca data mereka **tanpa kita membuat integrasi khusus**. Dicek 18 Desember 2026. Detail teknis wajib dicek ulang saat implementasi.

| | **Scalev** | **Mayar** |
|---|---|---|
| Apa itu | Platform commerce/order management (toko, landing page, pesanan, produk, pelanggan); API v3 "headless commerce" | Platform pembayaran dan penjualan (invoice, link bayar, produk digital, membership, QRIS) |
| MCP server | `https://mcp.scalev.com/mcp` (remote, dikelola Scalev) | `https://mcp.mayar.id/mcp` (Streamable HTTP, remote, dikelola Mayar; ada juga `/sse` versi lama) |
| Cara login | **OAuth 2.1**: konektor menemukan penerbit OAuth Scalev lalu membuka halaman persetujuan di app.scalev.com. Dokumen lama Scalev juga menyebut opsi API key; mana yang berlaku sekarang perlu dikonfirmasi | **API key** di header `Authorization` (diambil dari Mayar Dashboard → Integration → Api Keys) + header `Environment`: `sandbox` atau `production`. Tanpa header Environment, default-nya **production** |
| Tools | 25 tools: pesanan, produk, bundle, pelanggan, toko, landing page | 15 tools ringkas (satu per domain dengan argumen `action`): invoice/link bayar, payment, transaksi, produk, pelanggan, kupon, QRIS dinamis, saldo akun, membership, webhook, dan lain-lain |
| Stok / ongkir | Belum terkonfirmasi dari dokumentasi | Tidak ada (Mayar bukan sistem stok/pengiriman) |

**Contoh nilai untuk pelanggan**
- **Toko yang memakai Scalev:** pelanggan WhatsApp bertanya "pesanan saya sudah dikirim?", lalu AI mengecek status pesanan di Scalev dan menjawab. "Ada paket hemat?" → AI membaca daftar bundle dan harga.
- **Penjual yang memakai Mayar:** pelanggan mau bayar, lalu AI membuat **invoice atau QRIS dengan nominal pas** (tindakan tulis → perlu persetujuan admin, sesuai aturan izin MCP), lalu mengecek apakah sudah dibayar. Ini sekaligus menjawab "sudah transfer ya kak" tanpa admin membuka dashboard. Kupon juga bisa divalidasi di chat.
- **Pakai keduanya:** cek pesanan dari Scalev, tagih dari Mayar, lalu pipeline Zenhosta bergeser ke "Sudah bayar".

**Dampak ke model bisnis**
- **Tidak ada biaya tambahan per integrasi.** Sesuai janji "semua fitur terbuka", koneksi Scalev dan Mayar sama dengan koneksi MCP lain. Panggilan tool ikut di meteran balasan AI yang sudah ada.
- **Kanal akuisisi baru:** pengguna Scalev dan Mayar adalah target pasar kita. Usulan:
  - halaman landing khusus ("AI WhatsApp untuk penjual Scalev" / "... pengguna Mayar") dengan contoh percakapan nyata;
  - konten edukasi bersama;
  - mengajukan listing di direktori integrasi atau partner mereka bila ada.
  - **Nama dan logo mereka hanya dipakai setelah integrasi diuji dan, bila perlu, setelah izin dari mereka.**
- **Onboarding lebih cepat:** di halaman Koneksi MCP, sediakan **preset** "Sambungkan Scalev" (tombol OAuth) dan "Sambungkan Mayar" (tempel API key, pilih sandbox/production). Pelanggan tidak perlu tahu apa itu MCP.
- **Trial:** koneksi boleh dicoba selama trial 7 hari, dan ikut terkunci tanpa saldo setelah trial (tabel di 4A).
- **Keamanan:**
  - Kunci API Mayar disimpan terenkripsi.
  - Untuk Mayar, sarankan pelanggan memulai dengan **sandbox**.
  - Tool tulis Mayar (buat invoice/payment, ubah status, buat kupon/produk) default-nya "Perlu persetujuan".
  - Tool baca (cek transaksi, cek invoice, cek saldo) boleh otomatis.
  - Saldo akun Mayar **tidak pernah** dibacakan ke pelanggan akhir: tool `account` dimatikan untuk agent yang menghadap pelanggan.

### Ongkir dan pengiriman: RajaOngkir, Mengantar, Biteship

Pertanyaan "ongkir ke Malang berapa?" dan "resi saya sudah jalan?" adalah salah satu yang paling sering di chat penjual online. Hasil pengecekan 18 Desember 2026:

| | MCP resmi? | API resmi? | Catatan |
|---|---|---|---|
| **RajaOngkir (Komerce)** | **Tidak ada** | **Ada**: hitung ongkir domestik dan internasional, lacak resi (AWB). API key dari akun Komerce, dikirim di header | Ada dua MCP buatan komunitas (paket Python dan npm). Keduanya dijalankan lokal (stdio), dan Zenhosta **tidak** menjalankan proses pihak ketiga di server, jadi tidak dipakai |
| **Mengantar** | **Tidak ditemukan** | **Tidak ditemukan dokumentasi publik** | Perlu menghubungi Mengantar langsung untuk menanyakan API atau kerja sama |
| **Biteship** (pembanding) | Tidak resmi: MCP komunitas "Indonesia Logistics" (cek ongkir, buat order, lacak resi, dengan key Biteship sendiri), status terakhir *Unhealthy* | **Ada** (API key) | Alternatif kalau pelanggan memakai Biteship |

**Usulan:** karena belum ada MCP resmi untuk ongkir, **Zenhosta menyediakan konektor ongkir sendiri**:
- Bentuknya **server MCP kecil yang kita host** (atau tool bawaan agent) yang membungkus **API resmi RajaOngkir**, dengan tool `hitung_ongkir` (asal, tujuan, berat, kurir) dan `lacak_resi` (nomor resi, kurir).
- Pelanggan cukup menempelkan **API key Komerce miliknya sendiri** di halaman Koneksi (preset "Sambungkan RajaOngkir"). Biaya API RajaOngkir ditanggung pelanggan langsung ke Komerce, sama seperti biaya Meta.
- Tidak ada biaya tambahan dari Zenhosta (sesuai "semua fitur terbuka"). Panggilan ongkir ikut di meteran balasan AI.
- Pola yang sama bisa dipakai untuk Biteship, dan untuk Mengantar kalau mereka membuka API.
- **Nilai jual:** "AI langsung jawab ongkir dan status resi dari WhatsApp" adalah fitur yang mudah dipahami UMKM, dan menjadi contoh kuat di landing dan konten.

**Yang perlu dibangun agar ini jalan**
- Fitur Koneksi MCP (fase 2 di plan AI).
- Konektor ongkir Zenhosta (RajaOngkir dulu): hitung ongkir dan lacak resi, memakai key pelanggan.
- **OAuth 2.1 untuk MCP dimajukan** (di plan AI tercatat H4, fase 4), karena konektor resmi Scalev memakai OAuth. Mayar cukup dengan header API key di fase 2.
- Preset koneksi dan ikon di halaman Koneksi, plus contoh instruksi agent ("Kalau pelanggan menanyakan status pesanan, cek di Scalev").

## 8. Metrik yang dipantau

| Tahap | Metrik | Target awal *(usulan)* |
|---|---|---|
| Akuisisi | Pengunjung → daftar | 3–5% |
| Aktivasi | Daftar → nomor tersambung (trial mulai) | ≥ 60% |
| Aktivasi | Trial → AI aktif dalam 3 hari | ≥ 50% |
| Konversi | **Trial → deposit pertama** (termasuk dalam masa tenggang) | ≥ 30% |
| Konversi | Trial dengan AI aktif → deposit | ≥ 50% (bukti bahwa momen "aha" menjual) |
| Biaya | Biaya AI per trial (token) | Di bawah batas yang ditetapkan; kuota diturunkan kalau terlalu mahal |
| Retensi | Workspace yang top-up lagi dalam 45 hari | ≥ 60% |
| Pendapatan | ARPA (rata-rata pendapatan per workspace per bulan) | Pantau; tujuan naik lewat nomor kedua dan AI |
| Margin | Margin kotor (pendapatan − AI − server − gateway) | ≥ 65% |
| Kualitas | Tingkat handoff AI, pertanyaan tak terjawab, komplain | Turun dari bulan ke bulan |
| Risiko | Nomor dengan kualitas Meta turun, workspace di-suspend | Sedikit mungkin |

---

## 9. Urutan peluncuran

| Fase | Isi | Siapa yang bisa memakai |
|---|---|---|
| **Sekarang (manual)** | Pendaftaran tertutup. Calon pelanggan "Minta akses" → operator membuat akun dengan **trial 7 hari** (dicatat manual) → setelah trial, deposit via transfer dan operator mengisi saldo (dicatat di spreadsheet sampai B2 ada). Kunci fitur dilakukan manual (mematikan agent/broadcast) | Pelanggan awal pilihan (10–20 bisnis) |
| **Beta billing** | B0–B4, B6, B7, **B11–B12 (trial dan kunci fitur otomatis)**, top-up manual lewat panel (B9) | Pelanggan awal |
| **Rilis publik** | Top-up lewat Duitku (B5, setelah lolos uji sandbox), notifikasi (B8), dokumen legal (B10), pendaftaran dibuka, section Harga berangka di landing | Umum |
| **Pertumbuhan** | Referral, mitra agensi, bonus top-up, Knowledge Importer dan MCP dengan meteran masing-masing | Umum |

Landing: section Harga berangka dan FAQ saldo/biaya Meta dipasang di fase **Rilis publik**, setelah keputusan di bagian 10 final.

---

## 10. Keputusan yang perlu diambil

| # | Keputusan | Usulan default |
|---|---|---|
| M1 | Tenancy (sama dengan D1) | Multi-tenant, demi margin pelanggan kecil |
| M2 | Harga meteran nomor | Rp3.000/nomor/hari, ditinjau setelah 2 bulan |
| M3 | Harga balasan AI | Rp150/balasan, ditinjau setelah ada data token nyata |
| M4 | Deposit minimal | Rp100.000 pertama, Rp50.000 berikutnya |
| M5 | Saldo habis | Inbox tetap jalan, AI/broadcast dijeda, masa tenggang nomor 14 hari |
| M6 | Refund | Sisa saldo dikembalikan saat tutup akun, dikurangi biaya transfer |
| M7 | Biaya Meta | Wajib dibayar pelanggan langsung ke Meta (aturan Tech Provider). Jalur credit line lewat Solution Partner / multi-partner dipertimbangkan nanti |
| M8 | Payment gateway | **Diputuskan: Duitku** (duitku.com). Metode yang diaktifkan: QRIS, VA bank utama, e-wallet |
| M8b | Biaya transaksi Duitku | Ditanggung Zenhosta untuk QRIS dan VA, ditambahkan ke tagihan untuk metode yang lebih mahal *(usulan)* |
| M9 | Pajak | Konsultasi status PKP dan PPN sebelum rilis publik |
| M10 | Jasa setup berbayar | Ya, sebagai layanan terpisah dan opsional |
| M11 | Durasi dan awal trial | 7 hari, mulai saat nomor pertama tersambung (paling lambat 7 hari setelah daftar) |
| M12 | Kuota trial | 1 nomor · 300 balasan AI · 30 halaman impor · 100 penerima broadcast |
| M13 | Masa tenggang setelah trial tanpa deposit | 14 hari inbox jalan, lalu hanya-baca; data tidak dihapus |
| M15 | Integrasi preset pertama | **Mayar dulu** (header API key, jalan di fase 2 MCP), lalu **Scalev** (butuh OAuth 2.1) |
| M17 | Ongkir dan resi | Zenhosta membuat konektor sendiri di atas **API resmi RajaOngkir** (key milik pelanggan), lalu Biteship. Mengantar: hubungi mereka soal API/kerja sama |
| M16 | Memakai nama/logo Scalev dan Mayar di landing | Hanya setelah integrasi diuji, dan setelah konfirmasi/izin bila diperlukan |
| M14 | Fitur yang dikunci tanpa saldo | Sesuai tabel di bagian 4A: AI (semua bentuk), Knowledge Importer, klasifikasi pipeline AI, auto-responder, broadcast, MCP, nomor tambahan |

Setelah M1–M10 diputuskan, jawaban P1–P6 di `docs/landing-copy-tanpa-paket.md` otomatis terisi:
- P1 dari M4;
- P2 dari bagian 2.1;
- P3 dari bagian 4;
- P4 dari M7;
- P5 (tidak ada batas jumlah nomor/admin, karena nomor dibayar per hari);
- P6 dari M8 dan fase "Sekarang".
