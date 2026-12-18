# Rencana copy landing: CRM WhatsApp yang paham produkmu

Arah branding baru Zenhosta CRM: **AI di WhatsApp bisnis yang menjawab dari data bisnismu sendiri**. Data itu datang dari sistem yang dihubungkan lewat MCP (stok, katalog, pesanan, jadwal), dan timmu juga bisa memakai AI yang sama di dalam CRM.

Status fitur saat dokumen ini ditulis (18 Desember 2026):

| Fitur | Status |
|---|---|
| Inbox multi-nomor, WhatsApp Cloud API resmi, broadcast template, pipeline | Sudah ada |
| AI Assistant (auto-reply) dengan knowledge base teks | Sudah ada |
| Koneksi MCP (AI membaca stok, katalog, pesanan dari sistem pelanggan) | Belum ada |
| AI chat untuk tim di dalam CRM | Belum ada |

---

## 1. Positioning

**Satu kalimat**
Zenhosta CRM menghubungkan WhatsApp Business-mu ke sistem bisnismu, supaya AI bisa menjawab pelanggan dengan stok, harga, dan status pesanan yang benar.

**Bedanya dengan CRM WhatsApp lain**
Chatbot biasa hanya tahu isi FAQ yang diketik admin. Zenhosta mengecek langsung ke sistemmu, jadi jawaban "stoknya masih ada" itu benar saat itu juga.

**Untuk siapa**
Bisnis yang sudah punya data di suatu sistem: toko online, distributor, klinik dengan sistem jadwal, dan agensi properti dengan daftar unit. Pertanyaan pelanggan mereka di WhatsApp sebenarnya cuma "cek ke sistem lalu jawab".

**Karakter suara**
Teliti, praktis, tenang. Bicara seperti admin senior yang hafal gudang, bukan seperti pitch startup AI.

---

## 2. Aturan sebelum menulis

1. **Jangan klaim fitur yang belum ada sebagai sudah ada.**
   - App Review Meta sedang berjalan, dan reviewer bisa membuka situs ini.
   - Pelanggan yang mendaftar karena fitur MCP lalu tidak menemukannya akan kecewa.
   - Fitur yang belum ada diberi label **Segera** dan CTA-nya *Gabung daftar tunggu*. Lihat bagian 5 untuk urutan rilisnya.
2. **"MCP" bukan kata pertama yang dibaca pemilik toko.**
   - Hero dan judul bicara manfaat: *terhubung ke sistem stok dan pesananmu*.
   - Kata MCP muncul di bagian teknis, FAQ, dan halaman developer, sebagai alasan kenapa ini mudah disambungkan.
3. **AI-nya AI bisnis, bukan asisten serba bisa.**
   - Kebijakan WhatsApp Business Solution (berlaku sejak Januari 2026) melarang chatbot AI serba guna sebagai fungsi utama.
   - Yang diizinkan adalah AI yang melayani pelanggan tentang bisnis itu sendiri.
   - Jadi copy selalu mengikat AI ke *produk, stok, pesanan, layananmu*. Jangan pernah tulis "ChatGPT di WhatsApp" atau "tanya apa saja".
   - Cek ulang kebijakan Meta sebelum rilis.
4. **Selalu tunjukkan manusia tetap memegang kendali.** Tim bisa mengambil alih, AI bisa diatur boleh menjawab apa saja, dan setiap jawaban yang memakai data sistem terlihat sumbernya.
5. **Gaya:**
   - Kalimat pendek, sentence case, tanpa tanda seru.
   - Hindari *revolusioner, canggih, ajaib, supercharge, AI-powered*.
   - Angka hanya yang bisa dibuktikan.

---

## 3. Pesan inti

**Headline yang direkomendasikan**
> Pelanggan tanya stok, AI menjawab dari sistemmu

Alternatif:
- *AI di WhatsApp bisnismu yang tahu stok, harga, dan pesanan*: lebih deskriptif, cocok untuk meta title.
- *CRM WhatsApp yang paham produkmu*: pendek, cocok jadi tagline atau judul tab, terlalu umum untuk hero.

**Tagline (footer, OG, bio sosial)**
> CRM WhatsApp yang paham produkmu

**Meta title / description**
- Title: `Zenhosta CRM · AI WhatsApp yang terhubung ke stok dan pesananmu`
- Description: `Inbox WhatsApp Business resmi dengan AI yang menjawab pelanggan dari data sistemmu sendiri: stok, harga, status pesanan. Tim tetap bisa mengambil alih kapan saja.`

---

## 4. Copy per section

Urutan mengikuti landing sekarang, supaya perubahannya cukup di copy dan visual tanpa membongkar struktur.

### Navbar
`Fitur` · `Integrasi` *(baru, menggantikan "Untuk siapa" yang pindah ke bawah)* · `Cara kerja` · `Privasi` · `Masuk` · **Minta akses**

### Hero

- **H1:** Pelanggan tanya stok, AI menjawab dari sistemmu
- **Sub:** Zenhosta CRM menghubungkan WhatsApp Business-mu ke sistem stok, katalog, dan pesanan. AI membalas pelanggan dengan data yang benar, dan timmu mengambil alih saat perlu.
- **Primary:** Minta akses
- **Secondary:** Lihat cara kerjanya

**Mockup HP:** inilah momen yang membedakan. Ganti percakapan gamis dengan satu percakapan yang memperlihatkan AI mengecek sistem:

> **Pelanggan:** Kak, gamis navy ukuran L masih ada?
> *(chip kecil di atas balasan)* `Cek stok · Gudang utama ✓`
> **AI:** Masih ada 3 kak, harganya Rp189.000. Mau saya buatkan pesanan?
> **Pelanggan:** Boleh, kirim ke Malang ya
> *(chip)* `Hitung ongkir · JNE REG ✓`
> **AI:** Ongkir ke Malang Rp18.000, total Rp207.000. Saya kirim link pembayarannya ya kak

**Signature detail:** chip **"Cek stok · Gudang utama ✓"**, yaitu bukti kecil bahwa AI mengambil data dari sistem, bukan mengarang.
- Pakai chip yang sama di mockup inbox, di fitur, dan di AI chat tim.
- Ini menggantikan float card "Dibalas AI dalam 4 detik".

**Float card (maksimal dua):**
- `Data dari sistemmu, bukan tebakan`
- `Lead masuk tahap "Siap bayar"`

### Untuk siapa
- **H2:** Untuk bisnis yang jawabannya ada di sistem
- Tiles, masing-masing dengan pertanyaan nyata yang dijawab dari sistem:

| Tile | Copy |
|---|---|
| Toko online dan distributor | "Ready kak?" dijawab dari stok gudang, bukan dari ingatan admin |
| Klinik dan layanan | Slot jadwal kosong diambil dari sistem booking, lalu dikonfirmasi otomatis |
| Properti dan otomotif | Unit, harga, dan ketersediaan langsung dari daftar listing-mu |
| Tim CS dan penjualan | Beberapa nomor, banyak admin, satu AI yang tahu konteks pelanggan |

### Dua mode → ganti jadi "AI untuk pelanggan, AI untuk tim"

Ini menjawab dua sisi visi: AI yang membalas di WhatsApp, dan AI yang dipakai tim di dalam CRM.

- **H2:** Satu AI, dua sisi
- **Kartu 1: Untuk pelanggan**
  - *Membalas di WhatsApp 24 jam dengan data dari sistemmu.*
  - ✓✓ Cek stok, harga, dan varian
  - ✓✓ Status pesanan dan nomor resi
  - ✓✓ Serahkan ke admin saat pelanggan minta manusia
- **Kartu 2: Untuk timmu** · label **Segera**
  - *Tanya apa saja tentang bisnismu, langsung dari dalam CRM.*
  - Contoh prompt yang ditampilkan sebagai chat:
    - "Siapa saja lead yang belum dibalas sejak kemarin?"
    - "Stok gamis navy tinggal berapa di semua gudang?"
    - "Buatkan balasan untuk Bu Rina, pesanannya telat 2 hari"

### Strip kepercayaan
Empat item, tanpa angka yang belum terbukti:
- WhatsApp Cloud API resmi Meta
- Terhubung lewat MCP, standar terbuka untuk AI
- Kamu yang atur data apa yang boleh dibaca AI
- Tim bisa ambil alih chat kapan saja

### Statement
> Chatbot biasa menjawab dari FAQ. **Zenhosta menjawab dari sistemmu, jadi "stoknya ada" benar-benar ada.**

### Fitur (4 kartu, urutan baru)

1. **Terhubung ke sistem bisnismu** · *Segera*
   - Hubungkan server MCP untuk stok, katalog, pesanan, atau jadwal.
   - AI memanggilnya saat pelanggan bertanya, dan setiap jawaban mencatat sumber datanya.
   - *Visual:* daftar koneksi (`Stok gudang · terhubung`, `Katalog Shopify · terhubung`, `Jadwal klinik · menunggu izin`).
2. **Jawab pertanyaan otomatis** *(sudah ada, copy diperbarui)*
   - AI membalas dengan gaya bahasa tokomu, dari knowledge base dan data sistem.
   - Pertanyaan di luar batas diserahkan ke admin.
3. **Satu inbox untuk semua nomor** *(sudah ada)*
   - Semua nomor WhatsApp Business dan semua admin dalam satu layar.
   - Riwayat dan konteks pelanggan selalu ikut.
4. **Pipeline yang mengisi sendiri** *(sudah ada)*
   - AI membaca percakapan dan memindahkan lead ke tahap yang tepat, dari tanya-tanya sampai closing.

Broadcast template tetap ada, tapi turun jadi satu baris di bawah grid fitur: *"Juga: broadcast template resmi, quick replies, auto-responder, backup harian."*

### Integrasi (section baru, id `integrasi`)

- **H2:** Kalau sistemmu bisa bicara MCP, AI bisa memakainya
- **Body:** MCP (Model Context Protocol) adalah standar terbuka untuk menghubungkan AI ke aplikasi lain. Banyak sistem kasir, toko online, dan database sudah punya server MCP. Kalau belum, timmu bisa membuatnya sekali, lalu Zenhosta memakainya untuk semua nomor WhatsApp-mu.
- Tiga poin:
  - **Kamu yang pilih aksinya**: misalnya AI boleh *cek stok* tapi tidak boleh *ubah harga*.
  - **Setiap pemanggilan tercatat**: lihat kapan AI mengecek data dan apa hasilnya.
  - **Bisa dicabut kapan saja**: putuskan koneksi dari Settings, AI langsung berhenti memakainya.
- Logo atau nama sistem hanya ditampilkan untuk integrasi yang benar-benar sudah diuji. Sebelum itu, pakai kategori: *Stok dan gudang · Toko online · Kasir · Booking · Database internal*.
- **CTA kecil:** Punya sistem sendiri? Tanya tim kami → WhatsApp

### Cara kerja (3 langkah)
1. **Hubungkan nomor WhatsApp**: login dengan Facebook dan pilih nomor bisnismu lewat Embedded Signup resmi Meta.
2. **Hubungkan sistemmu**: tambahkan server MCP untuk stok, katalog, atau pesanan, lalu pilih aksi yang boleh dipakai AI.
3. **AI mulai menjawab**: pelanggan chat seperti biasa, AI mengecek sistem lalu membalas, timmu memantau dan mengambil alih kapan saja.

### FAQ (section baru, sebelum CTA)
- **Apa itu MCP?** Standar terbuka yang membuat AI bisa memakai aplikasi lain dengan aman, seperti colokan universal antara AI dan sistemmu.
- **Sistem saya tidak punya MCP, bisa?** Bisa mulai dengan knowledge base teks dulu. Untuk data yang berubah, seperti stok, tim kami bisa membantu membuatkan server MCP.
- **Bagaimana kalau AI salah jawab?**
  - Kamu menentukan topik yang boleh dijawab AI.
  - Setiap jawaban yang memakai data mencatat sumbernya.
  - Admin bisa mengambil alih percakapan kapan saja.
- **Apakah data saya dipakai untuk melatih AI?** *(Jawab hanya setelah dicek ke penyedia model yang dipakai.)*
- **Apakah ini resmi dari WhatsApp?** Ya, Zenhosta memakai WhatsApp Business Platform (Cloud API) resmi dari Meta, bukan WhatsApp Web.

### CTA
- **H2:** Siapkan AI yang paham produkmu
- **Body:** Ceritakan sistem apa yang kamu pakai, kami bantu menghubungkannya.
- **Primary:** Minta akses · **Secondary:** Kirim email
- Selama fitur MCP belum rilis: **Gabung daftar tunggu integrasi**, dengan teks *"Kami kabari saat koneksi MCP siap dicoba."*

### Footer
Tagline: *CRM WhatsApp yang paham produkmu.* Kolom tetap: Produk (Fitur, Integrasi, Cara kerja), Kontak, Legal.

---

## 5. Urutan rilis copy

| Tahap | Kapan | Yang berubah |
|---|---|---|
| **1. Sekarang** | Fitur MCP belum ada | Hero tetap tentang inbox + AI (fitur yang ada). Tambahkan section **Integrasi** dengan label *Segera* dan CTA daftar tunggu. Chip "Cek stok" belum dipakai di hero. |
| **2. Beta** | MCP sudah jalan untuk beberapa pelanggan | Hero diganti ke headline baru. Mockup memakai percakapan stok dengan chip. Kartu "Untuk timmu" masih *Segera* kalau AI chat internal belum ada. |
| **3. Rilis penuh** | MCP + AI chat tim sudah ada | Semua label *Segera* dihapus. Tambahkan contoh integrasi nyata dan studi kasus (dengan izin pelanggan). |

Tahap 1 aman diterapkan sekarang, termasuk selama App Review Meta berjalan, karena tidak ada klaim fitur yang belum ada.

---

## 6. Kata yang dipakai dan dihindari

| Pakai | Hindari |
|---|---|
| terhubung ke sistemmu, cek stok, data dari sistemmu | AI-powered, canggih, revolusioner, ajaib |
| AI bisnis, AI Assistant | ChatGPT di WhatsApp, tanya apa saja |
| tim mengambil alih | menggantikan admin, tanpa CS lagi |
| Segera, daftar tunggu | "Sudah tersedia" untuk fitur yang belum ada |
| MCP (di section teknis) | MCP di hero |

---

## 7. Yang perlu diputuskan

1. Apakah layanan "kami bantu buatkan server MCP" memang akan ditawarkan? Kalau tidak, hapus dari FAQ dan CTA.
2. Penyedia model AI yang dipakai, untuk menjawab FAQ soal data dan pelatihan model.
3. Integrasi pertama yang akan diuji (misalnya stok dari spreadsheet, WooCommerce, atau sistem kasir tertentu), supaya section Integrasi bisa menyebut nama nyata.
4. Apakah daftar tunggu cukup lewat WhatsApp, atau perlu form email di halaman.
