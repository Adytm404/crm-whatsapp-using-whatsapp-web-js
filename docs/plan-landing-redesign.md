# Plan redesign landing page (gaya "theatre" ala nalarx.com, palet Hutan & senja)

Status: rencana, belum dikerjakan. Ditulis 18 Desember 2026 setelah mempelajari https://nalarx.com/ section per section (struktur, animasi, tipografi, tekstur, perilaku mobile).

Tujuan: landing page baru yang terasa seperti produk AI serius. Ada adegan yang bergerak saat di-scroll, demo produk yang hidup, dan tipografi editorial. **Warna tetap palet yang sekarang** (Palette A "Hutan & senja"). Yang diambil dari Nalar adalah **teknik, ritme dan gaya**, bukan aset, logo, motif, atau copy-nya. Copy mengikuti [landing-copy-tanpa-paket.md](landing-copy-tanpa-paket.md) dan [landing-copy-mcp.md](landing-copy-mcp.md).

---

## 1. Apa yang dipelajari dari nalarx.com

### 1.1 Gaya umum

| Aspek | Nalar | Catatan untuk kita |
|---|---|---|
| Tema | Gelap penuh. Body `#0d0d0d`, section `#141414`, kartu `#1d1d1d` dengan hairline `#3b3b3b` 0.8px dan radius 14 | Kita pakai gelap juga, tapi diturunkan dari ink hijau-hutan kita (bagian 2) |
| Headline | IBM Plex Serif **weight 300**, 48–50px desktop, line-height 1.05–1.2, tracking −1.2px. Baris kedua sering abu (dua nada: putih lalu `#8a8a8a`) | Serif tipis dua nada adalah ciri paling kuat. Kita pakai serif lain (bagian 2.2) |
| Teks UI | Manrope 14–16px, weight 400/500 | Kita tetap Plus Jakarta Sans |
| Label | Mono kecil (`ui-monospace`), sentence case ("What you gain", "Built for your business"), dan penomoran "01 / 07", "01 WhatsApp" | Mono hanya untuk label meta dan angka urut |
| Tombol | Pill putih tinggi 40px, teks gelap 14/500, padding 20px. Tombol sekunder berupa teks + panah. Nav CTA berupa teks saja | Ikut, dengan aksen hijau untuk CTA utama di section terang |
| Nav | 48px, sticky, `rgba(20,20,20,.88)` + blur, hairline bawah `rgba(255,255,255,.12)`. Link dipisah garis vertikal seperti sel tabel | Ikut |
| Panel warna | Kartu besar berwarna (biru, teal, mustard, merah) dengan **tekstur anyaman**: SVG data-URI berisi noise + pola diagonal, `mix-blend-mode: overlay`, ukuran tile 160–180px | Ikut tekniknya. Warnanya dari palet kita, motifnya kita buat sendiri |
| Gradien | Hanya di hero (aurora: beberapa radial-gradient yang bergerak pelan) dan CTA akhir (oranye). Bagian lain tenang | Ikut. Aurora dari senja + hijau + biru + plum |
| Motif pembeda | Glyph pixel seperti tenun/songket per agent, berwarna, dengan animasi "pixel-on" (opacity 0.15 → 1 bergantian) | **Jangan disalin.** Kita bikin glyph sendiri (bagian 2.3) |
| Scroll | Halaman di-scroll di dalam `div.ih-view` (bukan window) | **Jangan ditiru.** Pakai scroll window biasa supaya anchor, scroll restoration dan aksesibilitas tetap jalan |
| Aksesibilitas | 23 aturan `prefers-reduced-motion` | Wajib, lihat bagian 5.4 |

### 1.2 Section Nalar, urut dari atas

| # | Section (class) | Tinggi kira-kira | Isi | Animasi |
|---|---|---|---|---|
| 0 | Nav `.ih-nav` | 48 | Logo, 5 link bersekat, EN, toggle tema, "Join waitlist" | Link aktif bergaris bawah mengikuti section (scroll-spy) |
| 1 | Hero `.ih-hero` | 690 + marquee | Kiri: headline serif dengan **ikon pixel di tengah kalimat**, sub, 2 tombol, baris trust (3 ikon + badge NVIDIA). Kanan: kartu "Pick an agent" (grid 2×6, satu item terpilih, angka "−32% late deliveries" berlabel *Illustrative figures*), dibingkai oranye dengan anotasi tulisan tangan + panah | Aurora drift (`bb-drift` 2–3% translate, loop lambat). Kartu agent auto-cycle: item terpilih berpindah, angka berganti (`fe-nx-label-swap` 3px fade). Dua baris marquee chip tugas berlawanan arah (`ws-scroll` translateX −100%, linear). Chip aktif menyala bergantian. `ih-rise` 16px untuk konten saat load |
| 2 | "Why Nalar is smarter…" `.pl` | 1772 | Headline dengan logo ChatGPT/Claude/Gemini inline. Tiga kartu **bertumpuk sticky** (Brain, Workers, Vault) dengan tab seperti map folder. Kiri visual panel bertekstur (hub logo integrasi di sekitar pil "Company Brain"), kanan judul serif, sub, checklist "How it's built" | Kartu berikutnya naik menutupi kartu sebelumnya saat scroll (stacking sticky, tab tetap terlihat). Garis hub `pf-draw` (clip-path reveal), logo `pf-arrive` 10px, checklist tercentang berurutan |
| 3 | "AI agents that understand…" `.ih-family` | 1552 | Glyph pixel beterbangan melingkari headline, lalu berkumpul membentuk konstelasi di tengah. Label kiri dan kanan dengan judul mono + chip | **Scroll-driven, sticky**: posisi glyph diinterpolasi dari tersebar ke formasi. `orbit`/`counter-orbit` pelan, `ih-hop` (lompat kecil glyph), `ih-uc-float`. Chip muncul `st-in` 4px |
| 4 | "Ask your company anything." `.ih-s2` | 874 | Kiri: demo chat di bingkai biru bertekstur (sticky). Kanan: headline dengan **kursor mengetik**, 3 manfaat (judul serif + baris "— keterangan"), strip trust 3 kolom | Typewriter dengan caret berkedip (`ws-blink`). Demo chat: pesan masuk `fe-nx-fade-up`, langkah "Reading/Delegate/Check" berganti (`fe-nx-trace-steps-in`), skeleton shimmer |
| 5 | "Pick a team…" `#product` | 886 | 4 tab bernomor (01 WhatsApp, 02 Telegram, 03 Slack, 04 MCP) dengan ikon channel. Panel biru bertekstur berisi kartu cerita + mockup HP berisi chat | Tab **autoplay dengan progress bar** (`gl-fill` width 0→100%), pindah otomatis. Isi panel berganti fade + slide 16px (`fe-nx-slide-in-right`), bubble chat muncul berurutan |
| 6 | "Your company's data is scattered…" `.ih-unify` | 2720 | Grid titik di `<canvas>`. Kartu data melayang (SKU, invoice, PO, chat belum dibalas) dengan logo sumber dan angka. Headline serif besar di tengah | **Scroll-scrubbed**: angka di kartu berubah sambil scroll, kata di headline menyala satu per satu (abu ke putih), di akhir frasa kunci diberi **blok highlight oranye**. Kartu berubah jadi node agent yang terhubung garis putus-putus (`ih-ua-flow` stroke-dashoffset) |
| 7 | Gallery `#platform` | 1119 | Headline dengan **frasa berputar** ("Answers in seconds. / Reports on time. / Follow-ups done."): frasa aktif diberi kurung siku sudut, frasa lain blur. Carousel horizontal kartu besar berwarna (teal, mustard, …) berisi mockup UI, counter "01 / 07" + tombol panah | Blur-swap frasa. Carousel snap, kartu berikutnya mengintip di kanan. Isi mockup animasi kecil: baris log masuk, badge "Done", "Live" berkedip |
| 8 | "See how your company puts AI to work." `#observability` | 1248 | Dashboard di bingkai mustard bertekstur: angka besar "1,240 hours", bar bulanan, bar bertumpuk per tim, tabel adopsi per agent, "What did it do?" | Bar tumbuh (`fe-nx-v1-grow` scaleY), angka menghitung naik, progress shimmer. Dipicu sekali saat masuk viewport |
| 9 | "Built for the enterprise…" `#enterprise` | 1254 | Panel besar radius 20, headline dua nada + ubin ikon perisai di kotak biru bertekstur. Daftar baris: judul kiri (serif 20), penjelasan kanan, hairline | Baris muncul `ih-fade` 6px berurutan. Hover baris: surface naik sedikit |
| 10 | Industri `#industries` | 1261 | Headline dua nada, "See the cases" + panah. Tumpukan kartu foto 3D (deck), di bawahnya kartu kasus bertitik warna (FMCG, Retail, Banking…) dengan judul serif | Deck berputar dengan perspektif, kartu kasus geser horizontal |
| 11 | Journal | ~600 | Daftar artikel 3 baris (kategori/tanggal kiri, judul + ringkasan) | Statis |
| 12 | FAQ | ~700 | Dua kolom: kiri headline serif + "If yours isn't here, ask it in the demo." Kanan accordion dengan ikon + yang jadi × | Judul memakai **text scramble** (huruf acak lalu terkunci kiri ke kanan). Accordion membuka dengan `grid-template-rows: 0fr → 1fr` |
| 13 | CTA "Put an agent in every team." `.ws-cg` | 593 | Bidang oranye gradien penuh dengan tekstur. Kiri headline serif putih besar, sub, 2 tombol. Kanan kartu gelap "In the demo · 30 minutes" berisi 3 langkah dan glyph, plus **toast notifikasi** "Finance agent · Two invoices are past due" | Toast turun `st-note-in` (−10px, scale .98). Glyph pixel-on |
| 14 | Footer | ~300 | Gelap, logo + tagline + tombol, 4 kolom link | Statis |

**Easing dan durasi yang dipakai Nalar:**
- Easing masuk: `cubic-bezier(0.16,1,0.3,1)` dan `(0.23,1,0.32,1)`.
- Easing UI: `(0.2,0.7,0.2,1)`.
- Easing loop: `(0.45,0,0.55,1)`.
- Durasi: feedback cepat, masuk 400–700ms.
- Jarak gerak 3–16px. Tidak ada yang terbang jauh.

**Mobile (375px):**
- Hero jadi satu kolom: headline 30px, tombol tetap berdampingan, baris trust menumpuk, kartu agent di bawah.
- Nav jadi logo + "Menu".
- Marquee tetap jalan.

---

## 2. Arah desain untuk kita

### 2.1 Warna: palet tetap, latar dibalik jadi "malam hutan"

Semua hue berasal dari token yang sudah ada di `client/src/styles/app.css` dan `marketing.css`. Yang berubah hanya cara pakainya: landing jadi gelap seperti Nalar. Latar gelapnya diturunkan dari `--z-ink #1c1f1b` (hitam kehijauan), bukan hitam netral, jadi tetap terasa "hutan".

| Token baru (`--lp-*`) | Nilai | Asal |
|---|---|---|
| `--lp-bg` | `#111411` | ink digelapkan |
| `--lp-bg-raised` | `#171b17` | |
| `--lp-card` | `#1c1f1b` | `--z-ink` |
| `--lp-hair` | `rgba(251,250,247,.10)` | `--mk-bg` sebagai hairline |
| `--lp-text` | `#fbfaf7` | `--mk-bg` |
| `--lp-text-2` | `rgba(251,250,247,.62)` | untuk baris kedua headline dan teks sekunder |
| `--lp-text-3` | `rgba(251,250,247,.42)` | muted / label mono |
| `--lp-green` | `#0e6b47` / deep `#0b5639` | panel bertekstur "hutan" |
| `--lp-green-bright` | `#3ddc84` | satu-satunya aksen terang di chrome: status live, centang |
| `--lp-senja` | `#c2620f` (+ terang `#e07a2b` untuk gradien) | highlight frasa kunci (pengganti blok oranye Nalar), CTA akhir, aurora |
| `--lp-biru` | `#2b67c9` | panel bertekstur kedua |
| `--lp-plum` | `#a63d86` | panel ketiga, glyph |
| `--lp-tick` | `#3aa8de` | centang dua biru (signature) |

Aturan:
- **Chrome tetap tenang.** Nav, teks dan tombol memakai teks putih kertas dan hairline. Warna penuh hanya muncul di "momen": panel bertekstur, glyph, dan highlight senja.
- **Satu panel warna per section.** Rotasinya hijau → biru → senja → plum, sama seperti Nalar memutar biru → teal → mustard → merah.
- **Kontras:** teks di panel warna selalu ditaruh di kartu gelap `--lp-card` di atas panel, tidak langsung di atas warna. CTA senja memakai teks putih kertas; cek dengan `#c2620f`, dan kalau kurang dari 4.5:1 gelapkan bidangnya ke `#a9540c`.

### 2.2 Tipografi

| Peran | Font | Alasan |
|---|---|---|
| Display (H1, H2, judul kartu besar) | **Newsreader** (Google Fonts, variable, optical size), weight 300, tracking −0.025em | Serif tipis dua nada seperti Nalar, tapi bukan IBM Plex Serif supaya tidak jadi tiruan. Newsreader punya optical size, jadi 48px tetap tajam dan 20px tetap terbaca |
| UI dan body | **Plus Jakarta Sans** (sudah dipakai) 400/500 | Brand yang ada, dan font ini dibuat studio Jakarta (Tokotype), cocok untuk produk Indonesia |
| Meta / label / angka urut | **JetBrains Mono** 400, 12px, sentence case | Pengganti `ui-monospace` supaya konsisten di Windows |

Skala:
- H1 52/1.04 (mobile 32/1.1).
- H2 44/1.1 (mobile 30).
- H3 serif 28/1.2.
- Judul baris 20 serif.
- Body 16/1.6, kecil 14/1.5, label mono 12/1.4.

Dua nada: kalimat pertama `--lp-text`, kalimat kedua `--lp-text-2`. Contoh: **"Satu inbox untuk semua chat."** <span style="opacity:.6">AI yang tahu isi tokomu.</span>

### 2.3 Signature: centang dua dan glyph gelembung

Nalar punya glyph tenun pixel. Kita punya dua hal yang hanya cocok untuk CRM WhatsApp:

1. **Glyph gelembung pixel.**
   - Ikon 7×7 pixel berbentuk gelembung chat, satu bentuk per "pekerjaan AI": tanya harga, cek stok, ongkir, invoice, follow-up, lead, broadcast, handoff ke admin.
   - Warnanya hijau, senja, biru, plum dan tick, digambar sebagai SVG `<rect>`, jadi animasinya bisa per pixel.
   - Animasi `pixel-on`: pixel menyala bergelombang (opacity 0.2 → 1), mirip teknik Nalar tapi bentuknya milik kita.
   - Dipakai di headline hero (inline), kartu "Pilih pekerjaan", konstelasi section 3, dan CTA.
2. **Centang dua yang berubah biru.**
   - Status "terkirim → dibaca" (abu → `--lp-tick`) jadi micro-animation untuk menandai sesuatu selesai: checklist kartu, baris log agent, langkah CTA.
   - Hanya untuk itu. Jangan jadi dekorasi.

### 2.4 Tekstur panel

Satu file SVG data-URI di CSS, berisi:
- `feTurbulence` grain (baseFrequency ~0.9, opacity 0.35);
- pola anyaman diagonal tipis bersudut 45° (garis 1px tiap 10px, dua arah, opacity 0.12), yang mengingatkan pada anyaman tikar pandan, bukan motif tenun Nalar.

Dipakai sebagai `background-image` di atas warna panel dengan `mix-blend-mode: overlay`, ukuran tile 160px. Di dalam panel ada sorotan radial lembut (dari pojok bawah kiri, warna panel versi terang) supaya panel tidak datar. Polanya sama dengan Nalar ("radial 47% 58% at 25% 103%").

---

## 3. Struktur section baru

Urutan mengikuti ritme Nalar: hero → kenapa beda → adegan scroll → demo → bukti → kepercayaan → CTA. Isinya fitur kita. Kolom "Sumber copy" merujuk ke dokumen copy yang sudah ada.

| # | Section | Isi kita | Teknik dari Nalar | Sumber copy |
|---|---|---|---|---|
| 0 | **Nav** | Logo Zenhosta CRM, link bersekat: Produk, Channel, Koneksi, Harga, FAQ. Kanan: "Masuk" (teks), "Coba gratis 7 hari" (teks + panah) | Sticky 48px blur, sekat vertikal, scroll-spy garis bawah | — |
| 1 | **Hero** | Headline: "Semua chat pelanggan, dijawab AI yang **[glyph]** tahu isi tokomu." Sub: WhatsApp resmi, Instagram, Messenger dalam satu inbox; tanpa paket, semua fitur terbuka. Tombol: "Coba gratis 7 hari", "Lihat cara kerjanya →". Baris trust: "API resmi WhatsApp" · "Meta Tech Provider" · "Tanpa paket". Kanan: kartu **"Pilih pekerjaan AI"** (grid 2×5: Jawab harga, Cek stok, Hitung ongkir, Kirim invoice, Catat lead, Follow-up, Lacak resi, Balas DM Instagram, Ringkas chat, Serahkan ke admin), satu terpilih bergantian, angka di bawah berganti ("−41% chat belum dibalas", berlabel "Angka ilustrasi"). Anotasi tulisan tangan: "Yang dikerjakan AI-mu". Di bawah hero: 2 baris marquee chip tugas ("Cek stok gamis navy", "Ongkir ke Medan via JNE", "Kirim link bayar Mayar", "Catat lead dari DM IG", …) | Aurora drift, auto-cycle kartu + label swap, marquee dua arah, rise saat load | tanpa-paket P1, mcp hero |
| 2 | **"Kenapa AI di sini lebih nyambung daripada ChatGPT biasa"** | 3 kartu bertumpuk sticky dengan tab map: **Knowledge** (otak produk: upload PDF/Excel, AI mengekstrak, kamu setujui), **Agent** (yang membalas pelanggan di 3 channel, berhenti saat admin ambil alih), **Koneksi** (MCP + RajaOngkir: cek stok, buat invoice, lacak resi; kamu pilih aksi yang boleh). Visual kiri: panel bertekstur berisi hub logo (WhatsApp, Instagram, Messenger, Shopee, Tokopedia, Mayar, Scalev, RajaOngkir, Google Sheets, Excel) yang terhubung ke pil "Otak bisnis". Kanan: checklist "Cara kerjanya" dengan centang dua | Stacking sticky cards, `pf-draw` garis hub, centang berurutan | mcp §2 |
| 3 | **Konstelasi: "AI yang paham cara bisnismu bekerja"** | Glyph gelembung tersebar di sekitar headline lalu berkumpul jadi formasi. Label kiri "Yang kamu dapat" (chip: Lead tidak dingin, Balasan lebih cepat). Label kanan "Dibangun untuk bisnismu" (chip: Tahu produkmu, Ingat pelanggan, Jaga 24 jam, Ikut aturan persetujuan), lalu "Pesan dari agent": "Bu Rina masih menunggu ongkir kemarin. Aku sudah siapkan balasannya untuk kamu setujui." | Scroll-driven sticky (interpolasi posisi), orbit pelan, hop | mcp §3 |
| 4 | **"Tanya apa saja tentang bisnismu \|"** (Tanya AI) | Kiri sticky: demo panel Tanya AI di bingkai hijau bertekstur ("Siapa lead yang belum dibalas sejak kemarin?" → langkah "Membaca chat · Cek pipeline · Menyusun" → jawaban + tabel kecil). Kanan: 3 manfaat serif ("Semua angka di satu tempat — dari chat, pipeline, dan sistemmu", "Masalah ketahuan lebih awal — chat yang menggantung, stok menipis", "Follow-up jadi draf — tinggal kirim"). Strip trust: "Bukan AI umum: Resmi · Privat per workspace · Ikut aturanmu" | Typewriter + caret, langkah trace, skeleton shimmer | mcp T1/T2 |
| 5 | **"Pilih channel. Lihat AI menjawab di sana."** | 4 tab: 01 WhatsApp · 02 Instagram · 03 Messenger · 04 Tim (Tanya AI). Panel biru bertekstur: kartu cerita kiri ("Pelanggan tanya ongkir ke Medan", "Cek stok lewat koneksi tokomu · Balas dengan harga + ongkir") + mockup HP (bubble WhatsApp / DM IG / Messenger sesuai tab) | Tab autoplay dengan progress fill 6 detik, pause saat hover/fokus, slide-in isi, bubble berurutan | channels |
| 6 | **Adegan "Data tokomu tersebar"** | Grid titik di canvas. Kartu melayang: "Shopee · Stok GMS-NV-L · 4 pcs", "Tokopedia · Pesanan #TPD-881", "Mayar · Invoice belum dibayar Rp 350rb", "Scalev · Order baru", "Google Sheets · Daftar harga Q4", "RajaOngkir · JNE REG Rp 18rb", "WhatsApp · 23 chat belum dibalas". Headline: "Data tokomu tersebar di marketplace, spreadsheet, dan chat. Zenhosta menyatukannya jadi **satu jawaban**." Kata menyala satu per satu, frasa terakhir diberi highlight senja. Kartu berubah jadi node agent yang terhubung garis putus-putus | Scroll-scrubbed (progress 0–1 di section sticky 250vh), canvas titik, counter, word reveal, highlight blok, dash flow | mcp §1 |
| 7 | **Galeri fitur** "Balasan dalam detik. \| Lead tercatat. \| Follow-up jalan." | Frasa berputar dengan kurung siku. Carousel 7 kartu besar bertekstur (rotasi warna), masing-masing dengan mockup UI asli: 01 Inbox bersama · 02 AI agent · 03 Knowledge importer (tabel review) · 04 Koneksi MCP (izin aksi) · 05 Broadcast resmi · 06 Pipeline otomatis · 07 Saldo & pemakaian. Counter "01 / 07" + panah | Blur-swap frasa, scroll-snap carousel + peek, animasi kecil di mockup (baris log masuk, badge "Selesai", "Live" berkedip) | tanpa-paket P3, fitur sekarang |
| 8 | **"Lihat apa saja yang dikerjakan AI"** | Dashboard di bingkai senja bertekstur: angka besar "1.240 chat dijawab AI bulan ini" (label "Contoh workspace"), bar per minggu, bar bertumpuk per channel, tabel per agent (Agent toko 83%, Agent klinik 70%), log "Yang dikerjakan": "412 cek stok · 96 ongkir · 31 diserahkan ke admin" | Bar grow, counter naik, shimmer progress, sekali saat masuk viewport | ai-agent plan §9 |
| 9 | **"Resmi dan kamu yang pegang kendali"** | Panel besar: headline dua nada + ubin ikon centang dua di kotak hijau bertekstur. Baris: "API resmi WhatsApp lewat Meta Tech Provider" · "Kamu pilih aksi yang boleh dijalankan AI" · "Aksi penting menunggu persetujuanmu" · "Setiap langkah AI tercatat" · "Koneksi bisa dicabut kapan saja" · "Data tiap workspace terpisah" | Baris fade 6px berurutan, hover surface | mcp §4, admin plan |
| 10 | **"Tanpa paket. Satu deposit, semua fitur terbuka."** (harga) | Pengganti section industri: kartu harga tunggal (Rp3.000/channel/hari, Rp150/balasan AI, Rp500/halaman import), trial 7 hari, kalkulator kecil (slider channel & balasan/hari → estimasi per bulan), catatan "Biaya pesan Meta dibayar langsung ke Meta" | Angka tween saat slider digeser, panel senja tipis | tanpa-paket §7, model bisnis |
| 11 | **Contoh alur per bisnis** (opsional) | Kartu bertitik warna: Toko online · Klinik · Properti · Kursus, judul serif ("Stok ditanya, dijawab dengan angka dari gudang"). Semua diberi label "Contoh alur", **bukan testimoni** | Carousel geser, tanpa deck 3D (terlalu berat untuk manfaatnya) | — |
| 12 | **FAQ** | Dua kolom, kiri "Pertanyaan yang sering muncul" + "Belum terjawab? Tanya kami di WhatsApp." Kanan accordion | Text scramble di judul (sekali, saat masuk viewport), accordion `grid-template-rows` | FAQ sekarang |
| 13 | **CTA akhir** | Bidang senja gradien bertekstur: "Pasang AI di setiap channel-mu." Sub: "Mulai dari satu nomor. Trial 7 hari, tanpa kartu kredit." Tombol: "Coba gratis 7 hari", "Tanya lewat WhatsApp". Kanan: kartu gelap "Di 7 hari pertama" dengan 3 langkah (Hubungkan nomor · Upload katalog · AI mulai menjawab), tiap langkah ditandai centang dua. Toast melayang: "Agent toko · 2 pelanggan tanya ongkir. Balasan sudah siap." | Toast turun, glyph pixel-on, centang biru | tanpa-paket §7 |
| 14 | **Footer** | Gelap, logo + "CRM WhatsApp resmi dengan AI yang paham produkmu", tombol, kolom: Produk · Channel · Perusahaan · Legal | Statis | — |

Yang **tidak** diambil dari Nalar:
- Journal (kita belum punya blog).
- Deck foto 3D.
- Toggle tema dan pilihan bahasa.
- Badge pihak ketiga yang tidak kita punya. Pengganti NVIDIA badge hanya "Meta Tech Provider", karena itu memang benar.

---

## 4. Sistem animasi

### 4.1 Token

```css
--lp-ease-out: cubic-bezier(0.16, 1, 0.3, 1);   /* masuk */
--lp-ease-ui: cubic-bezier(0.23, 1, 0.32, 1);   /* hover, tab, accordion */
--lp-ease-loop: cubic-bezier(0.45, 0, 0.55, 1); /* drift, orbit */
--lp-dur-1: 160ms;  /* hover, press */
--lp-dur-2: 260ms;  /* tab, label swap */
--lp-dur-3: 480ms;  /* masuk elemen */
--lp-dur-4: 720ms;  /* masuk blok besar, highlight */
--lp-stagger: 50ms;
--lp-rise: 12px;    /* jarak naik standar, maksimal 16px */
```

### 4.2 Katalog animasi (nama kita → asal Nalar)

| Animasi | Definisi | Dipakai di |
|---|---|---|
| `lp-rise` | opacity 0 → 1, translateY(12px) → 0, `--lp-dur-3`, ease-out | Semua konten saat masuk viewport, stagger 50ms (← `ih-rise`, `bb-rise`) |
| `lp-fade-up-sm` | 0 → 1, translateY(4px) | Chip, baris log, bubble (← `fe-nx-fade-up`, `st-in`) |
| `lp-slide-in` | translateX(16px) → 0 | Isi tab berganti (← `fe-nx-slide-in-right`) |
| `lp-label-swap` | translateY(3px) + fade, 260ms | Angka/label berganti di kartu hero (← `fe-nx-label-swap`) |
| `lp-drift` | translate3d(0,0) → (−2%, 1.5%) → 0, 18s loop, ease-loop | Aurora hero (← `bb-drift`) |
| `lp-marquee` | translateX(0 → −50%) linear, 60s (baris 2 terbalik, 70s) | Chip tugas hero (← `ws-scroll`) |
| `lp-pixel-on` | opacity 0.2 → 1 (18–42%) → 0.2 (62%), 2.4s, delay per pixel `(x+y)*60ms` | Glyph gelembung (← `fe-nx-pixel-on`, motif kita sendiri) |
| `lp-orbit` | rotate 0 → 360deg, 80s linear, pasangan counter-rotate untuk glyph agar tetap tegak | Konstelasi (← `orbit`/`counter-orbit`) |
| `lp-hop` | lompat kecil −24% + rotate −8° di 75%, loop 3.2s dengan offset acak | Glyph konstelasi (← `ih-hop`) |
| `lp-draw` | clip-path inset(0 100% 0 0) → inset(0) | Garis hub, highlight senja (← `pf-draw`) |
| `lp-dash-flow` | stroke-dashoffset 0 → −16, 1.2s linear loop | Garis node adegan 6 (← `ih-ua-flow`, `st-dash`) |
| `lp-fill` | width 0 → 100%, linear, durasi = interval autoplay | Progress tab (← `gl-fill`) |
| `lp-grow` | scaleY(0 → 1), origin bottom, 720ms, stagger 40ms | Bar dashboard (← `fe-nx-v1-grow`) |
| `lp-shimmer` | background-position −200% → 200%, 1.6s | Skeleton dan progress di demo (← `fe-nx-shimmer`) |
| `lp-toast-in` | translateY(−10px) scale(.98) → 0, 480ms | Toast CTA, notifikasi demo (← `st-note-in`) |
| `lp-caret` | opacity 1 → 0 di 50%, 1s steps | Caret typewriter (← `ws-blink`) |
| `lp-tick` | centang kedua muncul (+80ms), lalu warna abu → `--lp-tick`, 260ms | Signature centang dua |
| `lp-blur-swap` | frasa lama: blur(0 → 6px) + opacity → .35, frasa baru sebaliknya, 480ms | Headline galeri |
| `lp-scramble` | (JS) karakter acak terkunci kiri → kanan, 28ms/char, maksimal 700ms | Judul FAQ, sekali |
| `lp-count` | (JS) tween angka 900ms ease-out, format `id-ID` | Dashboard, harga, kartu adegan 6 |

### 4.3 Adegan scroll

| Adegan | Mekanisme | Detail |
|---|---|---|
| Kartu bertumpuk (section 2) | CSS saja: tiap kartu `position: sticky; top: calc(64px + i*44px)` dengan tab map di atasnya | Kartu belakang mengecil `scale(.96)` dan menggelap lewat `animation-timeline: view()` (progressive enhancement). Tanpa dukungan: cukup sticky |
| Konstelasi (section 3) | Section 200vh, isi sticky 100vh, hook `useScrollProgress(ref)` → p 0..1 | Posisi glyph = lerp(scatter[i], formation[i], easeOutCubic(clamp(p*1.4))). Chip label muncul di p > .55 |
| Adegan data tersebar (section 6) | Section 250vh, sticky; `<canvas>` untuk grid titik dan garis; kartu tetap DOM (supaya teks tajam dan bisa dibaca screen reader) | p 0–.35 kartu melayang + angka berubah; .35–.7 kata headline menyala satu per satu (opacity .25 → 1 per kata); .7–.85 highlight senja `lp-draw`; .85–1 kartu menyusut jadi node, garis `lp-dash-flow` |
| Tab autoplay (section 5) | `setInterval` 6s per tab, progress lewat `lp-fill` CSS | Pause saat hover, fokus, tab tersembunyi (`visibilitychange`) atau section di luar viewport. Klik tab = reset |

Satu `requestAnimationFrame` loop bersama untuk semua scroll scene (listener `scroll` passive menandai dirty, rAF membaca `getBoundingClientRect` sekali per scene). Tidak ada library animasi; GSAP dan Framer Motion tidak perlu.

### 4.4 Aturan main

- Hanya `transform`, `opacity`, `clip-path` dan `filter: blur` kecil (≤ 6px, elemen teks pendek). Tidak ada animasi width/height/top/left, kecuali `lp-fill` di bar 2px.
- Semua loop (marquee, drift, orbit, pixel-on, dash) berhenti lewat IntersectionObserver (`animation-play-state: paused`) saat di luar viewport, dan saat tab browser disembunyikan.
- Animasi masuk hanya sekali per elemen. Elemen yang sudah terlihat tidak dianimasikan ulang saat scroll balik.

---

## 5. Implementasi

### 5.1 Struktur file

```
client/src/pages/landing/
  LandingPage.jsx           (rangkai section, data copy)
  sections/Nav.jsx, Hero.jsx, WhyCards.jsx, Constellation.jsx, AskAi.jsx,
           ChannelTabs.jsx, ScatteredData.jsx, Gallery.jsx, Insights.jsx,
           Trust.jsx, Pricing.jsx, Flows.jsx, Faq.jsx, FinalCta.jsx, Footer.jsx
  parts/BubbleGlyph.jsx (glyph 7×7 + pixel-on), DoubleTick.jsx, Marquee.jsx,
        TexturePanel.jsx, PhoneMock.jsx, Counter.jsx, Typewriter.jsx, Scramble.jsx
  hooks/useInView.js, useScrollProgress.js, useAutoplay.js, useReducedMotion.js
client/src/styles/landing.css   (token --lp-*, tekstur, keyframes, section)
```

- `marketing.css` tetap untuk halaman login/register/legal yang masih memakainya.
- Landing lama disimpan sebagai `LandingPageLegacy.jsx` sampai rilis, supaya bisa dibandingkan.
- Section 3, 6 dan 7 di-lazy-mount saat mendekati viewport (`rootMargin: 600px`), jadi JS dan canvas-nya tidak ikut membebani LCP.
- Font: Newsreader (300, 400; subset latin) dan JetBrains Mono (400) lewat `<link rel=preload>` dengan `font-display: swap`. Plus Jakarta Sans sudah ada.

### 5.2 Konten demo

Semua mockup memakai **data contoh yang masuk akal** dan diberi label kecil "Contoh" atau "Angka ilustrasi" di tempat angka hasil muncul. Contohnya:
- toko gamis "Rumah Gamis Nadia";
- klinik "Klinik Gigi Senyum";
- pelanggan "Bu Rina", "Mas Dimas";
- kota Medan, Bandung, Makassar.

Tidak ada testimoni, logo klien, atau angka pengguna yang belum benar. Logo pihak ketiga (Shopee, Tokopedia, Mayar, Scalev, RajaOngkir, Google Sheets) hanya dipakai untuk menunjukkan **sumber data yang bisa dihubungkan**, dan hanya untuk yang benar-benar bisa dihubungkan saat rilis.

### 5.3 Performa

- Anggaran: LCP < 2.5s di 4G menengah, CLS < 0.05.
- JS landing tambahan < 50 KB gzip di luar React.
- Gambar hero tidak ada (hero = teks + kartu DOM + gradien CSS), jadi LCP-nya headline.
- Section bawah memakai `content-visibility: auto` + `contain-intrinsic-size`.
- Canvas adegan 6: DPR dibatasi 2, berhenti menggambar saat di luar viewport, dan menggambar ulang hanya saat progress berubah.

### 5.4 Reduced motion dan aksesibilitas

Saat `prefers-reduced-motion: reduce`:
- Semua loop mati.
- Marquee jadi dua baris chip statis yang bisa di-scroll horizontal.
- Scroll scene langsung menampilkan state akhir (konstelasi tersusun, headline adegan 6 menyala penuh dengan highlight).
- Typewriter dan scramble langsung menampilkan teks final.
- Tab tidak autoplay.

Selain itu:
- Semua demo punya `aria-hidden` untuk bagian dekoratif, dan teks yang berarti tetap ada di DOM.
- Tab memakai pola `role=tablist` dengan navigasi panah.
- Accordion memakai `<button aria-expanded>`.
- Fokus terlihat (ring 2px `--lp-green-bright`).
- Kontras teks diperiksa di setiap panel.

### 5.5 Mobile

- Hero satu kolom (urutan: headline, sub, tombol, trust, kartu pekerjaan). Kartu pekerjaan 2×5 tetap, font 13.
- Marquee tetap jalan, lebih lambat.
- Kartu bertumpuk jadi tumpukan biasa (tanpa sticky). Visual di atas, teks di bawah.
- Konstelasi dan adegan data dipendekkan: section 140vh, 8 kartu jadi 5, glyph 24 jadi 14.
- Tab channel jadi `.seg` yang bisa di-scroll horizontal, dan mockup HP di bawah kartu cerita.
- Galeri jadi carousel swipe penuh lebar dengan peek 16px.
- Tidak ada teks di bawah 12px. Tap target minimal 44px.

---

## 6. Tahapan kerja

| Tahap | Isi | Selesai jika |
|---|---|---|
| L1 | Token `--lp-*`, tekstur, font, Nav, Hero (kartu pekerjaan, aurora, marquee), Footer, BubbleGlyph + DoubleTick | Hero tampil benar di 1280, 1024 dan 375, Lighthouse performa ≥ 90 di mobile |
| L2 | Section 2 (kartu bertumpuk), 4 (Tanya AI), 5 (tab channel), 9 (trust), 12 (FAQ), 13 (CTA) | Semua copy final dari dokumen copy, autoplay dan aksesibilitas tab lolos uji keyboard |
| L3 | Adegan scroll 3 (konstelasi) dan 6 (data tersebar), hook `useScrollProgress` | 60fps di laptop menengah (cek Performance panel), reduced-motion menampilkan state akhir |
| L4 | Galeri 7, dashboard 8, harga 10 (dengan kalkulator), alur 11 | Angka harga sama dengan tabel `prices` di billing |
| L5 | Polishing: audit unslop (spacing 4px, kontras, sentence case), uji di Safari iOS dan Chrome Android, ganti landing lama | Tidak ada overflow horizontal di 360px, CLS < 0.05 |

## 7. Keputusan

| # | Keputusan | Rekomendasi | Alasan |
|---|---|---|---|
| D1 | Landing gelap penuh atau tetap terang? | **Gelap penuh** dengan ink hutan sebagai latar | Gaya Nalar bekerja karena panel warna dan glyph menyala di atas latar gelap. Palet tidak berubah, hanya latarnya yang dibalik. Halaman login/register tetap terang |
| D2 | Font display | **Newsreader 300** | Memberi nuansa serif tipis tanpa menyalin IBM Plex Serif milik Nalar |
| D3 | Motif pembeda | **Glyph gelembung pixel + centang dua** | Motif tenun pixel adalah identitas Nalar. Gelembung dan centang dua adalah bahasa visual WhatsApp yang memang dunia produk kita |
| D4 | Library animasi | **Tanpa library** (CSS + hook kecil) | Semua efek Nalar bisa dibuat dengan CSS keyframes, IntersectionObserver dan satu rAF loop. Bundle tetap kecil |
| D5 | Scroll container | **Scroll window** | Nalar memakai container dalam. Itu merusak anchor, scroll restoration, dan scroll native di mobile |
| D6 | Section industri dan journal | **Diganti** harga + contoh alur | Belum ada studi kasus dan blog. Harga tanpa paket adalah pesan utama kita |
