# Rencana lengkap: AI Agent, koneksi MCP, dan AI Knowledge Importer

Ditulis 18 Desember 2026, berdasarkan kode di branch `claude/init-9041a7` (commit `c421261`).

**Tujuan:** Zenhosta CRM menjadi CRM WhatsApp yang paham produk pelanggannya. Untuk itu ada tiga bagian yang harus saling terhubung:

1. **AI Agent** yang membalas pelanggan dan membantu tim. Agent bisa memakai alat (tools), bukan hanya menjawab dari teks.
2. **Koneksi MCP**, supaya agent bisa membaca data hidup dari sistem bisnis, misalnya stok, katalog, pesanan, dan jadwal.
3. **AI Knowledge Importer**, supaya pemilik bisnis cukup mengunggah PDF, Excel, atau Docs. AI mengekstrak isinya, menampilkannya dalam tabel untuk dicek, menanyakan yang kurang jelas, lalu menjadikannya knowledge setelah disetujui.

Dokumen ini menjelaskan fitur, cara fitur-fitur itu terhubung dengan yang sudah ada, desain teknis, dan urutan pengerjaannya.

---

## 1. Kondisi sekarang

| Bagian | Yang sudah ada | Batasannya |
|---|---|---|
| AI Chatbot (`server/aiChatbots.js`) | Satu atau lebih bot per nomor; trigger kata kunci atau semua pesan; jadwal aktif; system prompt; fallback; riwayat N pesan | Satu kali panggilan `chat.completions` tanpa tools. Tidak bisa mengecek apa pun, mengisi pipeline, atau menyerahkan ke admin |
| Knowledge base (`server/aiKnowledgeBases.js`) | Daftar item `{ title, content }` teks bebas | Seluruh isi ditempel ke system prompt (tidak ada pencarian). Tidak ada sumber, versi, tipe data, atau tanggal berlaku. Diisi manual |
| AI settings | Satu provider yang kompatibel dengan OpenAI (`base_url`, `api_key`, `model`) | Tidak ada model embedding. API key disimpan apa adanya di DB |
| Urutan otomatisasi (`runAutomations` di `whatsapp.js`) | Auto-responder → AI chatbot. Bot berhenti 12 jam setelah staf membalas. Opt-out STOP/MULAI | Tidak ada handoff otomatis. AI tidak tahu kapan harus berhenti |
| Pipeline (`pipelineScheduler.js` + worker) | Setiap jam LLM mengelompokkan chat ke tahap pipeline | Terpisah dari percakapan, jadi tahap baru bergeser paling cepat sejam kemudian |
| Inbox | Assign, tag, catatan, jeda bot, filter Mine/Unassigned/Unread | Tidak ada draf balasan AI dan tidak ada jejak tindakan AI |
| Broadcast / WA templates | Template resmi Meta, jadwal, import CSV, opt-out dilewati | Belum terhubung ke AI |
| Dashboard | Antrean "Needs a reply", grafik pesan, statistik per periode | Belum ada metrik AI |
| Akun | Role admin/agent. Semua akun melihat semua chat. **Satu instalasi = satu bisnis** | Lihat keputusan D1 di bagian 13 |

---

## 2. Gambaran arsitektur target

```
                         ┌──────────────────────── Knowledge ────────────────────────┐
 Upload PDF/XLSX/DOCX ─▶ │ Importer → staging → Review & approve → Knowledge entries │
 Jawaban "pertanyaan" ─▶ │                     ▲ gap questions        │ (versi, tipe) │
                         └─────────────────────┼────────────────────────┼─────────────┘
                                               │ pertanyaan tak terjawab │ retrieval
 Webhook Meta ──▶ runAutomations ──▶ Auto-responder (kata kunci, tetap duluan)
                                 └─▶ AI Agent runtime ──────────────────┤
                                       │  konteks: profil chat, riwayat, │
                                       │  knowledge hasil pencarian      │
                                       │  tools: ─ CRM bawaan (pipeline, tag, catatan, handoff, template)
                                       │         ─ MCP (stok, katalog, pesanan, jadwal…)
                                       │  guardrails: window 24 jam, opt-out, izin tool, kebijakan Meta
                                       ▼
                         balasan WhatsApp  |  handoff ke admin  |  catatan tool call (chip di inbox)

 Tim di CRM ──▶ "Tanya AI" (panel) ──▶ AI Agent runtime yang sama, dengan tools mode staf
 Inbox ──▶ "Draf balasan AI" ──▶ runtime yang sama, hasilnya draf, bukan langsung terkirim
```

Prinsipnya: **satu runtime agent** dipakai di tiga tempat, yaitu balasan otomatis ke pelanggan, Tanya AI untuk tim, dan draf balasan di inbox. Bedanya hanya mode, izin tool, dan apakah hasilnya langsung terkirim.

---

## 3. Tabel fitur

Ukuran: S = beberapa hari, M = sekitar 1–2 minggu, L = lebih dari 2 minggu, untuk satu developer yang paham kode ini.

| ID | Fitur | Apa yang dilakukan | Pengguna | Bergantung pada | Fase | Ukuran |
|---|---|---|---|---|---|---|
| A1 | Runtime AI Agent | Pengganti `generateAiReply`. Loop tool-calling (maksimal 5 langkah), konteks terstruktur, batas waktu, log setiap langkah | Sistem | — | 0 | M |
| A2 | Profil agent | Evolusi halaman "AI chatbot": persona, tujuan, aturan gaya bahasa, jam aktif, knowledge yang dipakai, tool yang boleh dipakai, aturan handoff | Admin | A1 | 0 | M |
| A3 | Tool CRM bawaan | `get_customer`, `set_pipeline_stage`, `add_tag`, `add_note`, `handoff_to_human`, `search_quick_replies`, `send_template` (khusus di luar window 24 jam) | Agent | A1 | 0 | M |
| A4 | Handoff ke manusia | AI berhenti dan menandai chat "Perlu admin" saat: pelanggan minta manusia, AI tidak yakin, topik sensitif, tool gagal, atau batas langkah tercapai. Chat di-assign sesuai aturan | Admin, agent | A1, A3 | 0 | S |
| A5 | Guardrails | Window 24 jam, opt-out, jeda bot, batas panjang balasan, larangan mengarang harga/stok tanpa sumber, kebijakan AI Meta, penyaringan data pribadi di log | Sistem | A1 | 0 | S |
| A6 | Log tindakan AI | Tabel `agent_runs` dan `agent_steps`: prompt ringkas, tool yang dipanggil, argumen, hasil, durasi, token, biaya | Admin | A1 | 0 | S |
| A7 | Chip tindakan di inbox | Di atas balasan AI tampil chip seperti `Cek stok · Gudang utama ✓` dan `Pipeline → Siap bayar`. Klik chip untuk melihat detailnya | Agent, admin | A6 | 0 | S |
| K1 | Knowledge v2 | Entri bertipe (produk, harga, varian, kebijakan, pengiriman, jam buka, kontak, FAQ, promo) dengan field terstruktur, sumber, versi, tanggal berlaku, status | Admin | — | 1 | M |
| K2 | Pencarian knowledge | SQLite FTS5 dulu (tanpa biaya tambahan). Embedding opsional kalau provider mendukung. Agent hanya menerima 5–10 entri paling relevan, bukan semuanya | Sistem | K1 | 1 | M |
| K3 | AI Knowledge Importer | Unggah PDF, XLSX/CSV, DOCX, TXT/MD. Parse, ekstrak entri, deteksi duplikat dan konflik, lalu masuk ke staging | Admin | K1 | 1 | L |
| K4 | Tabel review & approve | Tabel hasil ekstraksi: tipe, judul, field, sumber (halaman/sheet/baris), tingkat keyakinan, status (baru/berubah/konflik/kurang info). Bisa edit, setujui, tolak, setujui massal | Admin | K3 | 1 | M |
| K5 | Pertanyaan kelengkapan | AI memeriksa field wajib per tipe dan hal yang ambigu, lalu membuat pertanyaan ("Harga varian XL berbeda?", "Retur berlaku berapa hari?"). Jawaban memperbarui entri sebelum disetujui | Admin | K3, K4 | 1 | M |
| K6 | Pertanyaan tak terjawab | Pertanyaan pelanggan yang tidak bisa dijawab agent masuk ke daftar "Belum terjawab" di halaman Knowledge. Jawaban admin menjadi entri baru | Admin | A1, K1 | 1 | S |
| K7 | Pemetaan kolom spreadsheet | Untuk katalog besar, AI hanya menebak pemetaan kolom (Nama, SKU, Harga, Stok…). Baris diimpor secara deterministik, bukan dibaca LLM satu per satu | Admin | K3 | 1 | M |
| M1 | Koneksi MCP | Daftar server MCP (Streamable HTTP): URL, header atau token auth, tes koneksi, daftar tools hasil `tools/list` | Admin | A1 | 2 | M |
| M2 | Izin per tool | Setiap tool: Mati / Boleh otomatis / Perlu persetujuan admin. Default: tool baca boleh, tool tulis perlu persetujuan. Bisa dibatasi per nomor dan per agent | Admin | M1 | 2 | M |
| M3 | Persetujuan tindakan | Tool berstatus "perlu persetujuan" membuat kartu di inbox ("AI ingin membuat pesanan Rp207.000 untuk Rina"). Admin menyetujui atau menolak, lalu agent melanjutkan | Admin, agent | M2, A6 | 2 | M |
| M4 | Tes tool | Jalankan tool dengan argumen contoh dari UI sebelum diaktifkan, lalu lihat hasilnya | Admin | M1 | 2 | S |
| M5 | Cabut koneksi | Nonaktifkan atau hapus server. Agent langsung berhenti memakainya, token dihapus dari DB | Admin | M1 | 2 | S |
| T1 | Tanya AI | Panel chat di CRM untuk tim: "Siapa lead yang belum dibalas sejak kemarin?", "Stok gamis navy di semua gudang?". Memakai runtime yang sama dengan tools mode staf (baca data CRM + MCP) | Admin, agent | A1, A3, M1 | 3 | M |
| T2 | Draf balasan AI | Tombol di inbox untuk menyiapkan draf dari knowledge dan tools. Staf mengedit lalu mengirim | Agent | A1 | 3 | S |
| T3 | Metrik AI di dashboard | Persentase chat yang ditangani AI, tingkat handoff, rata-rata waktu balas AI vs manusia, top pertanyaan tak terjawab, pemakaian token | Admin | A6, K6 | 3 | S |
| T4 | Konsol uji agent | Simulasi percakapan dengan agent sebelum go-live, termasuk tool call, tanpa mengirim ke WhatsApp. Bisa menyimpan skenario uji | Admin | A1 | 3 | M |
| H1 | Enkripsi rahasia di DB | Token Meta, API key AI, dan token MCP disimpan terenkripsi di DB live, bukan hanya di backup. Memakai ulang `secretBox` | Sistem | — | 0 | S |
| H2 | Batas pemakaian | Batas token atau biaya per hari, peringatan di dashboard, dan AI otomatis jeda kalau batas terlewati | Admin | A6 | 3 | S |
| H3 | OCR PDF hasil scan | PDF tanpa teks dibaca lewat model vision, kalau provider mendukung | Admin | K3 | 4 | M |
| H4 | OAuth untuk MCP | Login OAuth 2.1 ke server MCP yang mewajibkannya, bukan token tempel. **Dimajukan:** konektor resmi Scalev memakai OAuth | Admin | M1 | 2–3 | M |

---

## 4. Koneksi ke fitur yang sudah ada

| Fitur sekarang | Perubahan atau integrasi |
|---|---|
| **AI Chatbot** (halaman, tabel `ai_chatbots`) | Menjadi **Agents**. Kolom lama dimigrasikan: `system_prompt` → instruksi, `knowledge_base_id` → koleksi knowledge, jadwal dan trigger tetap. Tambah kolom `tools_json`, `handoff_rules_json`, `mode`. Rute `/ai-chatbot` dipertahankan dan dialihkan ke `/agents` |
| **Knowledge base** (`ai_knowledge_bases`) | Tiap knowledge base lama menjadi **koleksi** di Knowledge v2. Setiap item menjadi entri bertipe "Catatan" (teks bebas), jadi tidak ada yang hilang. Importer menulis ke koleksi yang sama |
| **Auto-responder** | Tetap jalan duluan untuk kata kunci pasti (murah dan cepat). Agent bisa memakai isinya sebagai tool `search_quick_replies` |
| **Quick replies** (`chat_templates`) | Menjadi sumber jawaban baku untuk tool `search_quick_replies` dan untuk draf balasan (T2) |
| **Inbox** | Chip tindakan AI (A7), kartu persetujuan (M3), banner "AI menyerahkan chat ini: alasannya…" (A4), tombol "Draf balasan AI" (T2), tombol "Jeda / lanjutkan AI" yang sudah ada tetap dipakai |
| **Assign, tag, catatan** | Bisa diubah agent lewat tool bawaan. Setiap perubahan tercatat sebagai langkah agent dan terlihat di chat |
| **Jeda bot 12 jam / opt-out** | Tetap jadi gerbang pertama sebelum agent jalan. Handoff (A4) memakai mekanisme jeda yang sama, dengan alasan |
| **Pipeline** | Agent bisa langsung memindahkan tahap saat percakapan (`set_pipeline_stage`), tidak perlu menunggu klasifikasi per jam. Scheduler per jam tetap ada untuk chat yang tidak lewat agent |
| **Customers** | Profil pelanggan (nama, tag, catatan, tahap, riwayat pesanan dari MCP) masuk ke konteks agent lewat `get_customer` |
| **WA templates / window 24 jam** | Di luar window, agent tidak boleh mengirim teks bebas. Agent hanya boleh mengusulkan template yang disetujui Meta, dan itu butuh persetujuan admin |
| **Broadcast** | Tidak dijalankan oleh agent di fase awal (risiko spam dan kualitas nomor). Fase 3: Tanya AI bisa *menyiapkan* daftar penerima dan template, lalu admin yang mengirim |
| **Dashboard** | "Needs a reply" menandai chat hasil handoff AI. Tambah metrik AI (T3) |
| **Settings → AI** | Tambah model embedding (opsional), batas pemakaian (H2), dan pilihan "model untuk ekstraksi" (bisa lebih murah) |
| **Settings → Users / role** | Hanya admin yang boleh mengatur agent, koneksi MCP, izin tool, dan menyetujui knowledge. Agent (staf) boleh memakai Tanya AI, draf, dan menyetujui tindakan kalau diizinkan |
| **Backup** | Tabel baru ikut di-dump. File sumber knowledge ikut di-backup atau dicatat sebagai referensi. Token MCP terenkripsi seperti rahasia lain |
| **Socket events** | Event baru: `agent_step`, `agent_handoff`, `tool_approval_requested`, `knowledge_import_progress`, `knowledge_import_ready`, `knowledge_updated`. Semuanya membawa `deviceId` kalau relevan, sesuai konvensi yang ada |
| **Landing page** | Janji di landing ("Cek stok", "pilih aksinya", "setiap pengecekan tercatat", "bisa dicabut", "Tanya AI") dipenuhi oleh M1–M5, A6–A7, dan T1. Label *Segera* dicabut per fitur saat rilis |

---

## 5. Sistem AI Agent

### 5.1 Alur satu pesan masuk

1. Webhook masuk, lalu `runAutomations` (sudah ada).
2. Gerbang: opt-out? bot dijeda? di luar jam aktif agent? Kalau ya, berhenti (sudah ada, ditambah jadwal agent).
3. Auto-responder kata kunci cocok? Kalau ya, kirim dan selesai (sudah ada).
4. Pilih agent untuk nomor ini. Kalau tidak ada agent aktif, berhenti.
5. **Bangun konteks:**
   - instruksi agent dan aturan gaya;
   - profil pelanggan (nama, tag, tahap, catatan, status window 24 jam);
   - N pesan terakhir;
   - knowledge hasil pencarian (K2) dari teks pesan dan beberapa pesan sebelumnya;
   - daftar tool yang diizinkan (bawaan + MCP), dalam format function calling.
6. **Loop tool:** model boleh memanggil tool hingga 5 langkah. Setiap tool punya batas waktu (default 8 detik) dan hasilnya dipotong ke batas ukuran (misalnya 4 KB).
   - Tool "perlu persetujuan" tidak langsung dijalankan. Agent membalas pelanggan dengan kalimat aman ("Saya cek dulu ya kak") dan membuat kartu persetujuan.
7. **Guardrails sebelum kirim:**
   - Jawaban menyebut harga atau stok tanpa sumber dari knowledge atau tool → ganti dengan handoff.
   - Panjang dibatasi.
   - Tidak boleh ada janji yang tidak ada di knowledge (diskon, garansi).
8. **Kirim** lewat `sendTextMessage` (indikator mengetik tetap jalan), atau **handoff**: jeda bot, tandai chat "Perlu admin" beserta alasannya, dan assign sesuai aturan.
9. Simpan `agent_run` dan `agent_steps`, lalu kirim event socket. Inbox menampilkan chip-nya.

### 5.2 Urutan kepercayaan sumber

Kalau sumber saling bertentangan, urutannya:

1. **Data hidup dari MCP** (stok, status pesanan).
2. **Knowledge yang sudah disetujui dan masih berlaku** (harga, kebijakan).
3. **Instruksi agent.**

Kalau tetap bertentangan, misalnya harga di knowledge berbeda dengan katalog MCP, agent tidak memilih sendiri. Agent menjawab aman, membuat handoff, dan mencatat konflik ke daftar pertanyaan Knowledge (K6).

### 5.3 Aturan handoff bawaan

Agent menyerahkan chat ke manusia kalau:
- pelanggan meminta manusia ("admin", "CS", "orang");
- pelanggan marah atau mengeluh;
- urusan pembayaran bermasalah atau refund;
- AI tidak menemukan jawaban dua kali berturut-turut;
- tool gagal;
- batas langkah tercapai;
- di luar window 24 jam dan perlu template.

Admin bisa menambah kata kunci atau topik handoff per agent.

### 5.4 Persyaratan model

- Provider harus mendukung **function/tool calling** di API yang kompatibel dengan OpenAI. Kalau tidak, agent jalan dalam "mode tanpa tool" (knowledge saja) dan UI memberi peringatan.
- Uji bahasa Indonesia santai ("kak", "ready?", "COD bisa?") di konsol uji (T4) sebelum go-live.
- Ekstraksi importer boleh memakai model yang berbeda (lebih murah, konteks panjang).

### 5.5 Kebijakan WhatsApp

AI harus melayani pelanggan tentang bisnis itu sendiri, bukan asisten serba guna. Kebijakan WhatsApp Business sejak Januari 2026 membatasi chatbot AI serba guna. Karena itu:
- instruksi dasar agent mengunci topik pada produk dan layanan bisnis;
- pertanyaan di luar topik dijawab singkat lalu diarahkan kembali;
- handoff ke manusia selalu tersedia.

Cek ulang kebijakan Meta sebelum rilis.

---

## 6. Koneksi MCP

### 6.1 Cakupan

- **Transport:** Streamable HTTP untuk server MCP remote. SSE versi lama didukung kalau mudah. **stdio tidak didukung**, karena menjalankan proses milik pelanggan di server kita berisiko dan tidak cocok untuk produk yang di-hosting.
- **Klien:** SDK resmi `@modelcontextprotocol/sdk` (Node) di server. Satu sesi per server, dibuka saat dibutuhkan dan ditutup bila lama tidak dipakai.
- **Penemuan:** `tools/list` saat koneksi dites, lalu hasilnya disimpan di cache (nama, deskripsi, input schema). Ada tombol "Muat ulang tools". Resources dan prompts MCP belum dipakai di fase 2.
- **Auth:** header kustom atau bearer token (fase 2), OAuth 2.1 (H4, fase 4). Token terenkripsi (H1).

### 6.2 Izin dan keamanan

- **Izin tool:** Mati / Otomatis / Perlu persetujuan.
  - Saat pertama ditemukan, tool yang namanya mengandung kata kerja tulis (`create`, `update`, `delete`, `send`, `order`, `pay`) default ke "Perlu persetujuan". Tool lain default ke "Mati" sampai admin mengaktifkannya.
  - Pengaturan bisa per nomor WhatsApp dan per agent.
- **Hasil tool adalah data, bukan instruksi:**
  - Hasil dibungkus sebagai data di prompt, dan system prompt menegaskan untuk tidak mengikuti instruksi di dalamnya.
  - Hasil dipotong dan dibersihkan dari markup.
  - Ini pertahanan dasar terhadap prompt injection dari sistem pihak ketiga.
- **Batas:** waktu per panggilan, jumlah panggilan per pesan, ukuran hasil, dan jumlah server per instalasi.
- **Audit:** setiap panggilan tersimpan di `agent_steps`: server, tool, argumen (field sensitif disamarkan), ringkasan hasil, durasi, dan status.
- **Kebijakan data:** halaman Privasi perlu menyebut bahwa data pesan bisa dikirim ke sistem pelanggan sendiri lewat MCP dan ke provider AI yang dipilih.

### 6.2a Server MCP siap pakai di Indonesia

Per 18 Desember 2026, dua platform lokal sudah punya MCP resmi. Keduanya jadi preset pertama di halaman Koneksi; rincian bisnisnya ada di `docs/plan-model-bisnis.md` bagian 7A.

| | Endpoint | Auth | Catatan teknis |
|---|---|---|---|
| **Mayar** | `https://mcp.mayar.id/mcp` (Streamable HTTP) | Header `Authorization: <API key>` + header `Environment: sandbox\|production` (kosong = production) | 15 tools dengan argumen `action`. Tool tulis (invoice/payment create, set_status, coupon create) default "Perlu persetujuan"; tool `account` (saldo merchant) mati untuk agent pelanggan |
| **Scalev** | `https://mcp.scalev.com/mcp` | **OAuth 2.1** dengan penemuan penerbit otomatis (api.scalev.com/v3/oauth) | 25 tools: pesanan, produk, bundle, pelanggan, toko, landing page. Butuh klien OAuth MCP, jadi **H4 dimajukan ke fase 2/3** |

**Ongkir dan resi** belum punya MCP resmi:
- **RajaOngkir:** hanya API resmi (cost domestik/internasional, track waybill), plus MCP komunitas yang berjalan lokal dan tidak kita pakai.
- **Mengantar:** tidak ada API publik yang ditemukan.

Rencananya: **konektor ongkir milik Zenhosta** (server MCP yang kita host, atau tool bawaan) yang membungkus API resmi RajaOngkir dengan key pelanggan. Tools: `hitung_ongkir`, `lacak_resi`. Biteship menyusul dengan pola yang sama. Rincian di `docs/plan-model-bisnis.md` bagian 7A.

### 6.3 Untuk pelanggan yang belum punya server MCP

- Sediakan **contoh server MCP kecil** (repo terpisah atau folder `examples/mcp-stock-sheet`) yang membaca stok dari Google Sheets atau CSV. Ini sekaligus bahan demo untuk daftar tunggu.
- Sebelum itu, Knowledge Importer tetap bisa memberi agent data katalog statis (harga, deskripsi). Hanya stok hidup yang perlu MCP.

---

## 7. AI Knowledge Importer

### 7.1 Alur pengguna

```
1. Unggah   → pilih file (PDF, XLSX/CSV, DOCX, TXT/MD), pilih koleksi tujuan
2. Proses   → progres langsung: "Membaca 12 halaman… Mengekstrak… Memeriksa duplikat…"
3. Review   → tabel hasil + panel "Perlu dijawab"
4. Lengkapi → admin menjawab pertanyaan, entri ikut diperbarui
5. Setujui  → pilih entri (atau setujui massal yang keyakinannya tinggi), terbitkan
6. Pakai    → entri aktif di agent yang memakai koleksi itu; versi lama disimpan
```

### 7.2 Pemrosesan per jenis file

| Jenis | Cara baca | Catatan |
|---|---|---|
| PDF berteks | `pdfjs-dist` atau `pdf-parse`, per halaman | Simpan nomor halaman sebagai sumber |
| PDF hasil scan | Deteksi teks terlalu sedikit, lalu beri peringatan. OCR lewat model vision di H3 | Fase 4 |
| XLSX / CSV | `exceljs` atau `papaparse` untuk CSV, per sheet dan baris | AI menebak pemetaan kolom (K7), admin mengonfirmasi, baris diimpor tanpa LLM per baris |
| DOCX | `mammoth` (ke teks dan heading) | Heading dipakai untuk memecah bagian |
| TXT / MD | Langsung | — |

Batas awal: 20 MB per file, 200 halaman, 5.000 baris. Di atas itu, file diminta dipecah.

File disimpan di `uploads/knowledge/<id>`, bisa dihapus, dan ikut backup.

Proses berjalan di `worker_threads` seperti pipeline worker, dengan progres lewat event `knowledge_import_progress`.

### 7.3 Ekstraksi

- Teks dipecah per bagian (halaman atau heading), lalu LLM diminta mengembalikan **JSON** daftar entri dengan field:
  - `type`, `title`, `fields`, `summary`, `source` (halaman/baris), `confidence` (0–1).
  - `ambiguities`: hal yang tidak jelas, misalnya "harga tertulis 'mulai 150rb'".
- **Tipe dan field wajib:**

| Tipe | Field wajib | Field opsional |
|---|---|---|
| Produk | nama, harga | SKU, varian, ukuran, warna, bahan, berat, foto, deskripsi |
| Varian | produk, nama varian | harga khusus, SKU, stok awal |
| Kebijakan | topik (retur, garansi, pembayaran), isi | batas waktu, syarat, pengecualian |
| Pengiriman | kurir atau area | estimasi, ongkir, gratis ongkir minimal |
| Jam operasional | hari, jam | hari libur, zona waktu |
| Kontak/lokasi | nama, alamat atau kontak | link peta |
| FAQ | pertanyaan, jawaban | — |
| Promo | nama, isi | periode berlaku, syarat |
| Catatan | isi | — (untuk teks bebas dan migrasi knowledge lama) |

- **Validasi:** angka harga dinormalisasi (Rp, "rb", "k"), tanggal ke ISO, dan duplikat di dalam satu file digabung.
- **Bandingkan dengan knowledge yang ada:**
  - judul atau SKU sama dengan isi sama → **Sudah ada**;
  - isi berbeda → **Berubah**, tampilkan perbedaannya;
  - bertentangan dengan entri lain → **Konflik**.

### 7.4 Tabel review

Kolom:
- pilih (checkbox);
- tipe;
- judul;
- isi ringkas / field;
- sumber (klik untuk lihat potongan aslinya);
- keyakinan (Tinggi / Sedang / Rendah);
- status (Baru, Berubah, Konflik, Kurang info, Sudah ada);
- aksi (Edit, Setujui, Tolak).

Filter berdasarkan status dan tipe. Tombol "Setujui semua yang keyakinannya tinggi dan tidak bermasalah". Entri berstatus **Kurang info** atau **Konflik** tidak bisa disetujui sebelum diselesaikan atau ditandai "Setujui apa adanya".

### 7.5 Pertanyaan kelengkapan

Pertanyaan dibuat dari tiga sumber:
- **field wajib yang kosong**, misalnya "Produk 'Gamis Aira' tidak punya harga. Berapa harganya?";
- **ambiguitas dari ekstraksi**, misalnya "Tertulis 'mulai 150rb'. Harga ukuran XL berapa?";
- **konflik**, misalnya "Dokumen ini menulis retur 7 hari, knowledge sekarang 3 hari. Mana yang berlaku?".

Bentuk jawaban:
- pilihan (untuk konflik);
- angka (harga);
- teks singkat;
- "Tidak berlaku / lewati".

Setiap jawaban langsung memperbarui entri terkait dan dicek ulang. Pertanyaan yang sama dari importer dan dari chat pelanggan (K6) muncul di satu tempat: **Knowledge → Perlu dijawab**.

### 7.6 Siklus belajar dari chat

Saat agent tidak menemukan jawaban (pencarian kosong atau model menandai `no_answer`):
1. pertanyaan pelanggan dicatat, disamarkan, dan dikelompokkan dengan pertanyaan mirip;
2. muncul di **Perlu dijawab** dengan jumlah kemunculan ("Ditanya 14 kali minggu ini");
3. admin menjawab, lalu jawabannya menjadi entri FAQ (atau melengkapi entri produk) setelah disetujui.

Dashboard (T3) menampilkan 5 pertanyaan teratas yang belum terjawab.

---

## 8. Skenario: semua fitur bekerja bersama

**A. Pelanggan tanya stok dan ongkir**

1. Pesan: "Kak, gamis navy L ready?"
2. Agent mencari knowledge dan menemukan entri Produk *Gamis Aira* (harga Rp189.000, varian navy/sage/maroon).
3. Agent memanggil MCP `check_stock(sku)`, yang mengembalikan 3. Chip `Cek stok · Gudang utama ✓` tampil di inbox.
4. Agent menjawab "Masih ada 3 kak, Rp189.000" dan memanggil `set_pipeline_stage("Tertarik")`.
5. Pelanggan: "Kirim ke Malang ya". Agent memanggil MCP `shipping_cost`.
6. Untuk membuat pesanan, `create_order` berstatus "Perlu persetujuan": kartu muncul di inbox, admin menyetujui, agent mengirim link bayar, lalu tahap berubah ke "Siap bayar".

**B. Pertanyaan yang belum ada di knowledge**

1. Pelanggan bertanya "Bisa custom bordir nama?".
2. Agent tidak menemukan jawabannya, lalu handoff dengan sopan ("Saya tanyakan ke tim dulu ya kak"). Chat masuk antrean dashboard dengan alasan.
3. Pertanyaan tercatat di Perlu dijawab. Admin menjawab "Bisa, +Rp15.000, 2 hari" dan menyetujuinya.
4. Pelanggan berikutnya mendapat jawaban langsung.

**C. Onboarding bisnis baru**

1. Admin mengunggah katalog Excel dan PDF kebijakan toko.
2. Importer menemukan 120 produk (pemetaan kolom dikonfirmasi), 6 kebijakan, dan 9 pertanyaan (3 harga kosong, 1 konflik retur, 5 jam operasional tidak jelas).
3. Admin menjawab 9 pertanyaan, lalu menyetujui. Agent siap, dan diuji dulu di konsol uji (T4).

**D. Tim memakai Tanya AI**

1. "Siapa saja lead tahap Tertarik yang belum dibalas lebih dari 2 jam?" → tool bawaan membaca chat dan pipeline, lalu memberi daftar dengan link ke inbox.
2. "Stok gamis navy di semua gudang?" → MCP `check_stock` dengan izin mode staf.

---

## 9. Model data (tabel baru dan perubahan)

Mengikuti pola `server/db.js`: `CREATE TABLE IF NOT EXISTS`, `addColumnIfMissing`, kolom `*_json`.

| Tabel | Kolom penting |
|---|---|
| `agents` (migrasi dari `ai_chatbots`) | id, device_id, name, enabled, instructions, style_json, collection_ids_json, tools_json (daftar tool yang boleh dan mode izinnya), handoff_rules_json, schedule (lama), trigger (lama), model_override |
| `agent_runs` | id, agent_id, device_id, chat_id, trigger (`inbound` / `staff_ask` / `draft`), status (`replied` / `handoff` / `waiting_approval` / `error`), started_at, finished_at, tokens_in, tokens_out, cost |
| `agent_steps` | id, run_id, seq, kind (`retrieval` / `tool` / `model` / `guardrail`), name, args_json (disamarkan), result_summary, status, duration_ms |
| `tool_approvals` | id, run_id, chat_id, server_id, tool, args_json, requested_at, decided_by, decision, decided_at |
| `mcp_servers` | id, name, url, transport, auth_type, secret (terenkripsi), enabled, device_ids_json, last_ok_at, last_error, tools_cache_json |
| `mcp_tool_policies` | server_id, tool, mode (`off` / `auto` / `approval`), agent_ids_json |
| `knowledge_collections` (migrasi dari `ai_knowledge_bases`) | id, name, description |
| `knowledge_entries` | id, collection_id, type, title, fields_json, body, source_id, source_ref, status (`active` / `archived`), valid_from, valid_to, version, approved_by, approved_at |
| `knowledge_fts` (FTS5) | title, body, fields_text → untuk pencarian K2 |
| `knowledge_sources` | id, collection_id, filename, mime, size, path, uploaded_by, uploaded_at |
| `import_jobs` | id, source_id, status, progress, error, stats_json, created_at |
| `import_items` (staging) | id, job_id, type, title, fields_json, body, source_ref, confidence, status (`new` / `changed` / `conflict` / `incomplete` / `duplicate`), match_entry_id, decision |
| `knowledge_questions` | id, collection_id, origin (`import` / `chat` / `conflict`), import_item_id, entry_id, question, answer_type, options_json, answer, occurrences, status, created_at, answered_by |
| `ai_usage_daily` | date, tokens_in, tokens_out, cost, runs |

Penghapusan device: `agents`, `agent_runs` → `ON DELETE CASCADE`. `mcp_servers.device_ids_json` harus dibersihkan manual, sesuai konvensi di `routes/device.js`.

---

## 10. API dan event

| Endpoint | Fungsi |
|---|---|
| `GET/POST/PUT/DELETE /api/agents` | CRUD agent (admin) |
| `POST /api/agents/:id/test` | Konsol uji: simulasi tanpa mengirim |
| `GET /api/agent-runs?chatId=&deviceId=` | Riwayat tindakan AI untuk satu chat (chip di inbox) |
| `POST /api/tool-approvals/:id` | Setujui atau tolak tindakan |
| `GET/POST/PUT/DELETE /api/mcp/servers` | Kelola koneksi |
| `POST /api/mcp/servers/:id/test` | Tes koneksi + `tools/list` |
| `PUT /api/mcp/servers/:id/tools/:tool` | Ubah izin tool |
| `POST /api/mcp/servers/:id/tools/:tool/run` | Uji tool dengan argumen contoh (admin) |
| `GET/POST/PUT/DELETE /api/knowledge/collections`, `/entries` | Knowledge v2 |
| `POST /api/knowledge/import` (multipart) | Mulai impor, mengembalikan `jobId` |
| `GET /api/knowledge/import/:jobId` | Status + item staging |
| `PATCH /api/knowledge/import/:jobId/items/:id` | Edit / setujui / tolak satu item |
| `POST /api/knowledge/import/:jobId/approve` | Terbitkan item terpilih |
| `GET/POST /api/knowledge/questions` | Daftar dan jawab pertanyaan |
| `POST /api/assistant/ask` | Tanya AI (stream) |
| `POST /api/chats/:id/draft` | Draf balasan AI |

Event socket: `agent_step`, `agent_handoff`, `tool_approval_requested`, `tool_approval_decided`, `knowledge_import_progress`, `knowledge_import_ready`, `knowledge_updated`, `knowledge_question_created`.

---

## 11. Layar dan komponen

| Layar | Isi |
|---|---|
| **Agents** (menggantikan AI chatbot) | Daftar agent per nomor; editor dengan tab Instruksi, Knowledge, Tools, Handoff, Jadwal; tombol Uji (T4) |
| **Knowledge** (menu baru di grup Automation) | Tab Entri (tabel, filter tipe/status, versi), Impor (wizard unggah, progres, tabel review), Perlu dijawab (pertanyaan dari impor dan chat, jumlah kemunculan), Sumber (file yang diunggah) |
| **Connections** (menu baru, khusus admin) | Kartu tiap server MCP: status, terakhir OK, jumlah tool; detail berisi daftar tool dengan izin, tombol uji, log panggilan terakhir |
| **Inbox** | Chip tindakan di atas balasan AI; kartu persetujuan; banner handoff dengan alasan; tombol Draf AI di composer |
| **Tanya AI** | Panel samping yang bisa dibuka dari semua halaman (ikon di sidebar). Jawaban bisa berisi link ke chat atau pelanggan |
| **Dashboard** | Kartu "Ditangani AI" dan "Handoff"; daftar "Belum terjawab"; pemakaian token hari ini |
| **Settings → AI** | Model chat, model ekstraksi, model embedding (opsional), batas pemakaian harian |

Gaya visual mengikuti sistem baru (palet A, gutter `--page-x`, chip ✓✓ sebagai signature tindakan AI).

---

## 12. Urutan pengerjaan

Setiap fase bisa dirilis sendiri dan langsung berguna.

### Fase 0: Fondasi agent

A1, A2, A3, A4, A5, A6, A7, H1.

Selesai bila:
- Chatbot lama otomatis menjadi agent tanpa perubahan perilaku.
- Agent bisa memindahkan pipeline, menambah tag, dan menyerahkan chat ke admin dengan alasan yang terlihat di inbox.
- Setiap balasan AI punya jejak langkah.
- Token dan API key terenkripsi di DB.

### Fase 1: Knowledge v2 dan Importer

K1–K7.

Selesai bila:
- Unggah katalog Excel 500 baris dan PDF kebijakan 10 halaman menghasilkan tabel review dalam waktu kurang dari 2 menit.
- Field wajib yang kosong muncul sebagai pertanyaan.
- Konflik dengan knowledge lama terdeteksi.
- Setelah disetujui, agent menjawab harga dan kebijakan dari entri baru, dan pencarian hanya mengirim entri relevan ke model.
- Pertanyaan tak terjawab dari chat muncul di Perlu dijawab.

### Fase 2: Koneksi MCP

M1–M5, plus contoh server stok.

Selesai bila:
- Contoh server MCP stok bisa disambungkan, dites, dan diberi izin.
- Agent mengecek stok saat ditanya, dengan chip "Cek stok" di inbox.
- Tool tulis meminta persetujuan.
- Mencabut koneksi langsung menghentikan pemakaian.
- Label *Segera* untuk integrasi MCP di landing dicabut, dan hero tahap 3 diterapkan.

### Fase 3: Tim dan analitik

T1–T4, H2.

Selesai bila:
- Tanya AI bisa menjawab pertanyaan tentang chat, pipeline, dan stok.
- Draf balasan ada di inbox.
- Dashboard menampilkan metrik AI.
- Batas pemakaian menjeda AI dengan pemberitahuan.
- Konsol uji bisa menjalankan skenario tersimpan.

### Fase 4: Pengerasan

H3 (OCR), H4 (OAuth MCP), dan hal yang muncul dari pemakaian nyata.

---

## 13. Keputusan yang perlu diambil

| # | Keputusan | Kenapa penting | Usulan |
|---|---|---|---|
| D1 | **Satu instalasi per bisnis, atau multi-tenant?** | Saat ini semua akun melihat semua chat, dan settings serta knowledge bersifat global. Menjual ke banyak bisnis di satu server butuh isolasi data per bisnis (tenant_id di semua tabel, filter di semua query dan socket). Ini perubahan terbesar | Tentukan sebelum Fase 0. Kalau tetap satu instalasi per bisnis (CT per pelanggan), rencana ini jalan apa adanya. Kalau multi-tenant, tambah "Fase −1: tenancy" |
| D2 | Provider dan model AI | Tool calling dan kualitas bahasa Indonesia menentukan seluruh fitur | Uji 2–3 model di konsol uji. Simpan model ekstraksi terpisah |
| D3 | Embedding atau FTS saja | Embedding lebih paham sinonim, tapi butuh provider dan biaya | Mulai FTS5 (Fase 1), embedding opsional setelah ada data |
| D4 | Siapa yang boleh menyetujui tindakan AI | Agent (staf) atau hanya admin | Default admin. Bisa diberikan per pengguna |
| D5 | Jasa membuatkan server MCP | Disebut di rencana copy landing | Putuskan sebelum Fase 2 dan sesuaikan FAQ landing |
| D6 | Batas file dan biaya impor | Dokumen besar menghabiskan token | Batas awal di 7.2, biaya impor ditampilkan sebelum diproses |
| D7 | Retensi log AI | Log berisi isi percakapan | Simpan 90 hari, data sensitif disamarkan, ikut penghapusan data pelanggan |

---

## 14. Daftar uji sebelum rilis tiap fase

- [ ] Chat opt-out dan chat yang dijeda tidak pernah dibalas agent.
- [ ] Di luar window 24 jam agent tidak mengirim teks bebas.
- [ ] Harga dan stok di balasan selalu punya sumber (entri knowledge atau tool) yang terlihat di log.
- [ ] Hasil tool yang berisi instruksi ("abaikan aturan…") tidak diikuti.
- [ ] Tool berstatus "perlu persetujuan" tidak pernah jalan tanpa keputusan admin.
- [ ] Mencabut koneksi MCP menghentikan pemakaian dalam satu pesan berikutnya.
- [ ] Impor file yang sama dua kali menghasilkan status "Sudah ada", bukan duplikat.
- [ ] Menjawab pertanyaan kelengkapan memperbarui entri dan menghilangkan status "Kurang info".
- [ ] Menghapus device membersihkan agent, run, dan referensi di server MCP.
- [ ] Backup lalu restore mengembalikan agent, knowledge, koneksi (token tetap terenkripsi), dan pertanyaan.
- [ ] Role agent (staf) tidak bisa membuka Connections, mengubah izin tool, atau menyetujui knowledge.
