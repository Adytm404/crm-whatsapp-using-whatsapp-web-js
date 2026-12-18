# Rencana lengkap: DM Instagram dan Facebook Messenger di Zenhosta CRM

Ditulis 18 Desember 2026, berdasarkan kode di branch `claude/init-9041a7` dan dokumentasi Meta (sumber di akhir).

**Tujuan:** satu inbox untuk **WhatsApp + Instagram DM + Facebook Messenger** (inbox Halaman), dengan AI Assistant, auto-responder, pipeline, assign, tag, dan catatan yang sama untuk ketiganya. Ini menjadi pembeda yang kuat dan tetap sesuai janji "tanpa paket, semua fitur terbuka".

---

## 1. Yang disediakan Meta

| | Facebook Messenger (Halaman) | Instagram DM |
|---|---|---|
| Akun pelanggan | Halaman Facebook bisnis | Akun Instagram **profesional** (bisnis/kreator) |
| Identitas pengirim | PSID (page-scoped ID) | IGSID (Instagram-scoped ID) |
| Cara menyambungkan | Facebook Login for Business, pilih Halaman | **Jalur A:** Facebook Login for Business (akun IG yang terhubung ke Halaman). **Jalur B:** Instagram API with Instagram Login (akun IG tanpa Halaman) |
| Izin (advanced access, lewat App Review) | `pages_messaging`, `pages_manage_metadata`, `pages_show_list`, `pages_read_engagement`, dan `business_management` (dependensi `pages_messaging`) | Jalur A: `instagram_manage_messages` (+ izin Halaman dan `business_management`). Jalur B: `instagram_business_basic`, `instagram_business_manage_messages` |
| Webhook | Objek `page`, field `messages`, `messaging_postbacks`, `message_reads`, `message_reactions`, dan lain-lain | Objek `instagram`, field `messages`, `messaging_seen`, `messaging_reactions`, `messaging_postbacks`, `messaging_referrals` |
| Aturan balas | **Window 24 jam** sejak pesan terakhir pelanggan. Di dalam window boleh pesan apa pun, termasuk promo | Sama: 24 jam |
| Di luar window | Hanya dengan **message tag**. **Human Agent** (fitur terpisah yang perlu diajukan) mengizinkan balasan manual oleh manusia sampai 7 hari, **bukan** untuk pesan otomatis. Tag tidak boleh berisi promo | Sama. Human Agent sampai 7 hari |
| Iklan click-to-Messenger / click-to-Direct | Window bisa sampai 7 hari | Sama |
| Broadcast / promo massal | **Tidak bisa** seperti template WhatsApp | **Tidak bisa** |
| Biaya pesan dari Meta | Tidak ada tarif per pesan seperti WhatsApp | Tidak ada tarif per pesan |
| Token | Lewat Facebook Login for Business dengan token pengguna sistem: bisa **tanpa kedaluwarsa** | Jalur A: sama. Jalur B: token jangka panjang **60 hari** dan perlu diperbarui |

**Syarat Meta di sisi pelanggan Instagram:** akun harus profesional, dan pengaturan **"Izinkan akses ke pesan"** (connected tools) di aplikasi Instagram harus aktif. Kalau belum aktif, DM tidak masuk lewat API. Ini wajib ada di panduan onboarding.

**Rekomendasi jalur:**
- **Mulai dengan Jalur A** (Facebook Login for Business untuk Halaman + Instagram yang terhubung ke Halaman):
  - satu alur login untuk dua kanal;
  - token tanpa kedaluwarsa, sesuai CRM kita yang belum punya logika perbarui token;
  - konfigurasi yang mirip Embedded Signup yang sudah jalan.
- **Jalur B** ditambahkan belakangan untuk akun Instagram tanpa Halaman Facebook, bersama job perbarui token 60 hari.

---

## 2. Kondisi CRM sekarang (semua dirancang khusus WhatsApp)

| Bagian | Asumsi WhatsApp yang harus dibuka |
|---|---|
| Tabel `devices` | Satu baris = satu nomor: `phone_number_id`, `waba_id`, `access_token`, `phone_info_json` |
| Webhook `/api/whatsapp/webhook` | `handleWebhookPayload` langsung keluar kalau `payload.object !== 'whatsapp_business_account'`, lalu memetakan ke device lewat `metadata.phone_number_id` |
| Chat id | `<digits>@c.us` atau `<BSUID>@bsuid`; `recipientForChat` mengembalikan `{ to }`/`{ recipient }` |
| Kirim | `sendTextMessage` / `sendMediaMessage` / `sendTemplateMessage` memanggil Graph API WhatsApp (`whatsappCloud.js`) |
| Window 24 jam | `lastInboundAt` + error `WINDOW_CLOSED`, sudah generik dan bisa dipakai ulang |
| Otomasi | `runAutomations`: opt-out → jeda bot → auto-responder → AI chatbot. Logikanya generik, hanya kirimnya yang khusus WhatsApp |
| Broadcast, WA templates | Khusus WhatsApp, dan **tetap** khusus WhatsApp |
| Dashboard, Customers, Pipeline | Bekerja per device. Cukup ditambah label kanal |
| Settings → Devices | Kartu nomor dengan Embedded Signup / Manual token |

---

## 3. Arsitektur target: device menjadi kanal

### 3.1 Model data

| Perubahan | Isi |
|---|---|
| `devices.channel` | `whatsapp` (default untuk data lama) · `messenger` · `instagram` |
| `devices.page_id` | ID Halaman Facebook (Messenger, dan Instagram jalur A) |
| `devices.ig_user_id` | ID akun Instagram profesional |
| `devices.channel_info_json` | Nama Halaman/akun, username IG, foto profil, status izin |
| `devices.access_token` | Dipakai ulang (Page access token / token IG), **terenkripsi** seperti token lain |
| `devices.token_expires_at` | Untuk Jalur B (60 hari) |
| Chat id baru | `<PSID>@fb` untuk Messenger, `<IGSID>@ig` untuk Instagram. Format lama WhatsApp tidak berubah, jadi data lama aman |
| `chats.channel` | Disalin dari device supaya filter dan statistik murah |
| Pesan | Tabel `messages` dipakai apa adanya. Tambah `meta_json` untuk konteks khusus kanal: balasan story IG, mention, postback tombol, referral iklan |

Penghapusan device tetap memakai `ON DELETE CASCADE` yang sudah ada.

### 3.2 Adapter per kanal

Inti CRM (`whatsapp.js`) dipecah menjadi **inti yang netral kanal** (store chat/pesan, otomasi, window 24 jam, socket event) dan **adapter**:

| Fungsi adapter | WhatsApp (sudah ada) | Messenger (baru) | Instagram (baru) |
|---|---|---|---|
| `connect` / `verify` | Embedded Signup / token manual, `GET /{phone_number_id}` | Facebook Login for Business → pilih Halaman → `POST /{page-id}/subscribed_apps` | Lewat Halaman yang terhubung (jalur A) atau Instagram Login (jalur B), lalu langganan webhook |
| `parseWebhook` → pesan & status yang dinormalkan | Objek `whatsapp_business_account` | Objek `page` (`entry[].messaging[]`) | Objek `instagram` (`entry[].messaging[]`) |
| `sendText` / `sendMedia` | `/{phone_number_id}/messages` | Send API `/{page-id}/messages` dengan PSID | Send API Instagram dengan IGSID |
| `markSeen` / `typing` | mark-read + typing indicator | `sender_action` (`mark_seen`, `typing_on`) | `sender_action` sesuai dukungan Instagram |
| `fetchProfile` | Nama dari kontak webhook | Nama dan foto profil pengguna (PSID) | Username dan foto profil (IGSID) |
| Kemampuan | template ✓, broadcast ✓, opt-out STOP ✓ | template ✗, broadcast ✗, tag Human Agent (opsional) | template ✗, broadcast ✗, Human Agent (opsional) |

Setiap adapter mengumumkan **kemampuannya**, dan UI membacanya. Contoh: tombol "Kirim template" dan halaman Broadcast hanya muncul untuk kanal WhatsApp.

### 3.3 Webhook

- **Satu endpoint** (`/api/whatsapp/webhook`, atau alias baru `/api/meta/webhook`) dengan verifikasi `X-Hub-Signature-256` yang sama (App Secret yang sama). Payload dibagi berdasarkan `payload.object`: `whatsapp_business_account` → adapter WhatsApp, `page` → Messenger, `instagram` → Instagram.
- Device dicari lewat `page_id` (Messenger) atau `ig_user_id` (Instagram) dari `entry.id` atau penerima pesan.
- Dedupe id pesan yang dikirim ulang Meta, sama seperti WhatsApp.
- **Echo:** pesan yang dikirim admin langsung dari aplikasi Instagram atau Facebook datang sebagai echo, dan disimpan sebagai pesan keluar (sama seperti `message_echoes` WhatsApp).

---

## 4. Fitur per kanal

| Fitur CRM | WhatsApp | Messenger | Instagram | Catatan |
|---|---|---|---|---|
| Inbox, balas manual, media | ✓ | ✓ | ✓ | Ikon kanal di setiap chat. Filter "Semua / WhatsApp / Instagram / Facebook" |
| Badge window 24 jam | ✓ | ✓ | ✓ | Sudah ada untuk WhatsApp |
| Assign, tag, catatan, jeda bot | ✓ | ✓ | ✓ | Netral kanal |
| AI Assistant, Tanya AI, knowledge, MCP | ✓ | ✓ | ✓ | Agent yang sama bisa dipasang ke beberapa kanal |
| Auto-responder kata kunci | ✓ | ✓ | ✓ | |
| Pipeline | ✓ | ✓ | ✓ | Lead dari IG dan FB ikut diklasifikasi |
| Quick replies | ✓ | ✓ | ✓ | Teksnya sama untuk semua kanal |
| Template resmi / balas di luar 24 jam | ✓ template | Hanya tag Human Agent (manual, ≤7 hari) | Sama | UI menjelaskan kenapa tidak bisa kirim |
| Broadcast | ✓ | ✗ | ✗ | Halaman Broadcast tetap khusus WhatsApp |
| Opt-out STOP/MULAI | ✓ | — | — | Tidak relevan di Messenger/IG |
| Balasan story dan mention (IG) | — | — | ✓ | Ditampilkan sebagai pesan dengan konteks "Membalas story-mu" |
| Komentar postingan | — | Di luar cakupan | Di luar cakupan | Bisa jadi fase lanjut ("balas komentar lewat DM") |
| Dashboard | ✓ | ✓ | ✓ | "Needs a reply" dan grafik dengan filter kanal |
| Customers | ✓ | ✓ | ✓ | Satu orang di tiga kanal = tiga kontak dulu. Penggabungan identitas di fase lanjut |

---

## 5. Pengalaman pengguna

### 5.1 Menyambungkan (pemilik bisnis)

```
Settings → Kanal → Tambah kanal
  ├─ WhatsApp  → Connect with Facebook (Embedded Signup, sudah jalan)
  ├─ Facebook  → Connect with Facebook → pilih Halaman → selesai
  └─ Instagram → Connect with Facebook → pilih Halaman yang terhubung ke Instagram → selesai
                  (atau "Login dengan Instagram" untuk akun tanpa Halaman, fase lanjut)
```

- Halaman "Devices" berganti nama menjadi **"Kanal"**: kartu WhatsApp, Instagram, dan Facebook dengan ikon dan status masing-masing.
- Setelah tersambung, sistem otomatis berlangganan webhook untuk Halaman atau akun IG itu.
- **Checklist di kartu Instagram:** akun profesional ✓, "Izinkan akses ke pesan" aktif ✓, terhubung ke Halaman ✓. Kalau DM tidak masuk dalam 10 menit setelah tersambung, tampilkan panduan untuk mengaktifkan akses pesan.

### 5.2 Sehari-hari (admin CS)
- Satu inbox. Filter kanal di atas daftar chat, dan ikon kecil kanal di avatar.
- Header chat menampilkan kanal, nama, dan username IG, plus badge window ("Bisa dibalas 18 jam lagi").
- Di luar window untuk IG/FB: composer menampilkan *"Pelanggan belum membalas dalam 24 jam. Kamu bisa membalas manual sampai 7 hari dengan label Human Agent"* (kalau fitur Human Agent sudah disetujui), atau penjelasan bahwa pesan tidak bisa dikirim.
- AI menjawab DM Instagram dengan knowledge yang sama, dan chip tindakan AI tetap tampil.

### 5.3 Landing
- Sebelum rilis: tambahkan ke strip atau section Fitur: *"Segera: DM Instagram dan Messenger di inbox yang sama"* dengan label *Segera*.
- Setelah rilis: pesan utama bisa naik menjadi **"WhatsApp, Instagram, dan Facebook dalam satu inbox. AI yang sama menjawab semuanya."**

---

## 6. Penyiapan di Meta

| # | Langkah | Catatan |
|---|---|---|
| 1 | Tambahkan use case **Messenger** dan **Instagram (kelola pesan)** ke app MultiCRMPlatform | Business Verification sudah disetujui |
| 2 | Atur webhook objek **Page** (`messages`, `messaging_postbacks`, `message_reads`, `message_reactions`) dan objek **Instagram** (`messages`, `messaging_seen`, `messaging_reactions`, `messaging_postbacks`, `messaging_referrals`) ke callback URL CRM dengan verify token yang sama | |
| 3 | Buat konfigurasi Facebook Login for Business baru, **"Zenhosta CRM Pages & Instagram"** (varian Umum): aset Halaman + akun Instagram, izin Messenger + Instagram, token pengguna sistem **tanpa kedaluwarsa** | Terpisah dari konfigurasi Embedded Signup WhatsApp |
| 4 | Bangun dan uji dengan **Halaman dan akun IG milik Zenhosta sendiri** (standard access: cukup peran di app, tanpa review) | Sekalian merekam video untuk App Review |
| 5 | **App Review** untuk advanced access: `pages_messaging`, `pages_manage_metadata`, `pages_show_list`, `pages_read_engagement`, `business_management`, `instagram_basic`, `instagram_manage_messages`. Fitur **Human Agent** diajukan terpisah (opsional) | Cek ulang daftar izin persis di dasbor saat mengajukan. Video: menyambungkan Halaman/IG, menerima DM di inbox CRM, membalas, dan melihat balasan di Instagram/Messenger |
| 6 | Perbarui **Kebijakan Privasi** (data DM Instagram/Messenger) dan pastikan URL penghapusan data tetap berfungsi | Halaman `/privacy` dan `/data-deletion` sudah ada |
| 7 | Jalur B nanti: produk **Instagram API with Instagram Login**, izin `instagram_business_basic`, `instagram_business_manage_messages` (review terpisah) | Butuh job perbarui token 60 hari |

---

## 7. Hubungan dengan billing dan trial

- Meta **tidak menagih per pesan** untuk Messenger dan Instagram, jadi biaya pelanggan hanya biaya Zenhosta.
- Meteran **"kanal aktif per hari"** menggantikan "nomor aktif per hari": WhatsApp, Instagram, dan Facebook masing-masing dihitung satu kanal. Harga per kanal Instagram/Facebook bisa sama atau lebih murah (keputusan O2).
- Meteran **balasan AI** sama untuk semua kanal.
- **Trial 7 hari** mencakup semua kanal. Kuota trial "1 nomor" berubah menjadi "1 kanal per jenis" *(usulan)*.
- Kunci "perlu deposit" berlaku sama: setelah trial tanpa saldo, AI dan otomasi di semua kanal dijeda, sementara inbox manual tetap jalan selama masa tenggang.

---

## 8. Urutan pengerjaan

| Fase | Isi | Selesai bila |
|---|---|---|
| **0. Prasyarat** | Keputusan tenancy (D1/M1). Kanal baru memperbesar data per workspace, jadi isolasi data harus jelas | Diputuskan |
| **1. Abstraksi kanal** | Kolom `channel` dan kawan-kawan, adapter interface, inti CRM netral kanal, WhatsApp berjalan lewat adapter **tanpa perubahan perilaku** | Semua fitur WhatsApp lolos uji regresi |
| **2. Messenger** | Adapter Messenger, webhook `page`, konfigurasi login, kartu kanal Facebook, filter kanal di inbox, AI dan otomasi berjalan | Halaman Zenhosta sendiri: DM masuk, dibalas manual dan oleh AI, echo dari aplikasi Facebook tercatat |
| **3. Instagram** | Adapter Instagram (jalur A), webhook `instagram`, checklist "akses pesan", balasan story/mention | Akun IG Zenhosta sendiri: DM masuk, dibalas, story reply tampil |
| **4. App Review dan rilis** | Video, pengajuan, perbaikan bila ditolak, panduan onboarding, label *Segera* di landing dicabut | Izin advanced access disetujui; pelanggan bisa menyambungkan sendiri |
| **5. Lanjutan** | Human Agent (7 hari), Instagram Login (jalur B) + perbarui token, penggabungan identitas pelanggan lintas kanal, balas komentar lewat DM, statistik per kanal di dashboard | Per fitur |

Fase 1 dan 2 bisa dimulai tanpa menunggu App Review, karena standard access cukup untuk akun milik sendiri.

---

## 9. Risiko

| Risiko | Pengaman |
|---|---|
| Pelanggan Instagram lupa mengaktifkan "Izinkan akses ke pesan" | Checklist di kartu kanal dan deteksi "belum ada DM masuk" |
| App Review ditolak (video kurang jelas, kebijakan privasi) | Ikuti format review WhatsApp yang sudah lolos; rekam alur lengkap |
| Pelanggaran kebijakan: pesan otomatis di luar window atau promo lewat tag | Adapter **menolak** pesan otomatis di luar window; Human Agent hanya untuk balasan manual |
| Token Jalur B kedaluwarsa | Job perbarui token dan peringatan di kartu kanal |
| Satu pelanggan muncul sebagai tiga kontak | Diterima di fase awal; penggabungan identitas di fase 5 |
| Beban webhook bertambah | Proses asinkron seperti sekarang (ack cepat, proses di belakang) dan dedupe |

---

## 10. Keputusan yang perlu diambil

| # | Keputusan | Usulan |
|---|---|---|
| O1 | Jalur Instagram pertama | Jalur A (lewat Halaman Facebook, token tanpa kedaluwarsa) |
| O2 | Harga kanal Instagram/Facebook | Sama dengan kanal WhatsApp di awal, ditinjau setelah ada data |
| O3 | Ajukan Human Agent | Ya, setelah izin utama disetujui |
| O4 | Penggabungan identitas lintas kanal | Fase 5, manual dulu ("gabungkan kontak") |
| O5 | Komentar postingan | Di luar cakupan sampai DM stabil |
| O6 | Urutan rilis | Messenger dulu (paling sederhana untuk diuji), Instagram segera menyusul. Instagram yang paling diminta UMKM, jadi App Review keduanya diajukan bersamaan |

---

## 11. Daftar uji sebelum rilis

- [ ] DM Messenger dan Instagram masuk ke inbox dengan ikon kanal yang benar, tanpa duplikat saat Meta mengirim ulang webhook
- [ ] Balasan manual, media, dan balasan AI terkirim dan terlihat di aplikasi Facebook/Instagram pelanggan
- [ ] Pesan yang dikirim admin langsung dari aplikasi Instagram/Facebook tercatat sebagai pesan keluar (echo)
- [ ] Di luar window 24 jam, pesan otomatis tidak pernah terkirim, dan composer menjelaskan alasannya
- [ ] Broadcast dan template tidak muncul untuk kanal Instagram/Facebook
- [ ] Mencabut kanal menghentikan langganan webhook dan menghapus token
- [ ] Semua fitur WhatsApp lama tetap berjalan (uji regresi setelah fase 1)
- [ ] Trial, meteran kanal, dan kunci "perlu deposit" berlaku untuk kanal baru

---

## Sumber

- [Instagram Platform overview](https://developers.facebook.com/documentation/instagram-platform/overview)
- [Instagram: Send Messages (Messaging API)](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api)
- [Business Login for Instagram](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login)
- [App Review for Instagram API](https://developers.facebook.com/documentation/instagram-platform/app-review)
- [Overview for the Messenger Platform](https://developers.facebook.com/documentation/business-messaging/messenger-platform/overview)
- [Messenger: Send a message](https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages)
- [Messenger Platform and IG Messaging API policy](https://developers.facebook.com/documentation/business-messaging/messenger-platform/policy)
- [Webhooks for Pages](https://developers.facebook.com/documentation/pages-api/webhooks-for-pages.md)
- [Messenger Platform FAQ](https://developers.facebook.com/documentation/business-messaging/messenger-platform/faq)
