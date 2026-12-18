# Daftar jadi Meta Tech Provider (WhatsApp Business Platform)

Panduan ini untuk menjadikan CRM ini **Tech Provider**: pelanggan menyambungkan nomor WhatsApp mereka sendiri lewat tombol **Connect with Facebook** (Embedded Signup), lalu Meta menagih pelanggan langsung. Kondisi per 18 Desember 2026. Sumber resmi tercantum di akhir.

## Status Zenhosta CRM (18 Desember 2026)

| Langkah | Status |
|---|---|
| Business Verification | Disetujui |
| App Review: `whatsapp_business_messaging`, `whatsapp_business_management`, `public_profile`, `email` | Disetujui (pengajuan 18 Des 2026) |
| Status Tech Provider | Aktif (Meta: "Anda sekarang adalah Penyedia Layanan Teknologi") |
| Facebook Login for Business → Client OAuth | Client/Web OAuth, Enforce HTTPS, Embedded browser OAuth, Strict mode, Login with JavaScript SDK: aktif. Redirect URI dan Allowed domain: `https://crm.zenhosta.com/` |
| Konfigurasi Embedded Signup | "Zenhosta CRM Embedded Signup", ID `4675863519226135`: varian WhatsApp Embedded Signup, produk WhatsApp Cloud API saja, token pengguna sistem **tanpa kedaluwarsa**, aset Akun WhatsApp, izin `whatsapp_business_management` + `whatsapp_business_messaging` |
| CRM Settings → WhatsApp API | Configuration ID tersimpan, status Embedded Signup "Ready" |
| Uji coba Connect with Facebook dengan nomor sungguhan | Belum, dilakukan pemilik akun |

## Ringkasan jalur

| Tahap | Yang dikerjakan | Siapa | Lama |
|---|---|---|---|
| 0 | Deploy CRM ke domain HTTPS publik | Kamu (atau aku bantu konfigurasi) | — |
| 1 | Business Portfolio + Meta developer account | Kamu (login Facebook) | menit |
| 2 | Buat app "Business" dengan use case WhatsApp | Kamu, dipandu | menit |
| 3 | Business Verification | Kamu (unggah dokumen perusahaan) | 1–14 hari |
| 4 | App settings: ikon, Privacy Policy, Data Deletion, kategori | Kamu + konten dari repo | menit |
| 5 | Webhook + nomor uji, lalu tes CRM | Kamu + aku | 1 jam |
| 6 | App Review: advanced access 2 permission + 2 video | Kamu (rekam layar) | ±24 jam (rata-rata) |
| 7 | Upgrade app ke Tech Provider, buat konfigurasi Embedded Signup | Kamu | menit |
| 8 | Isi Settings → WhatsApp API di CRM, onboard pelanggan pertama | Kamu | menit |

Catatan perubahan 2026:
- **Access Verification sudah dihapus** (Meta, 9 Oktober 2026). Yang masih wajib: Business Verification, App Review, Data Use Checkup, dan Data Protection Assessment (kalau diminta).
- App baru default berstatus **Direct Integrator**. Kamu harus **meng-upgrade app ke Tech Provider** secara eksplisit (tahap 7).
- Tech Provider **tidak punya credit line**. Tiap pelanggan menambahkan kartu/metode bayar sendiri di WhatsApp Manager.

## Tahap 0 — Prasyarat teknis (sebelum App Review)

App Review butuh video CRM yang benar-benar mengirim pesan, jadi CRM harus sudah live:

1. Deploy (Docker/Portainer di repo ini) di domain HTTPS dengan sertifikat valid. Sertifikat self-signed ditolak Meta. Contoh: `https://crm.domainkamu.id`.
2. Pastikan `https://crm.domainkamu.id/api/whatsapp/webhook` bisa diakses dari internet.
3. Set `JWT_SECRET` yang acak dan ganti password admin default.

## Tahap 1 — Business Portfolio

1. Buka business.facebook.com, lalu buat **Business Portfolio** (dulu "Business Manager") atas nama badan usaha.
2. Nama legal, alamat, dan website harus **persis sama** dengan dokumen yang akan diunggah di tahap 3.
3. Buka developers.facebook.com dan daftar sebagai developer dengan akun Facebook yang sama.

## Tahap 2 — Buat Meta App

1. developers.facebook.com → **My Apps → Create App**.
2. Pilih use case **"Connect with customers through WhatsApp"** (WhatsApp use case) dan hubungkan ke Business Portfolio di tahap 1.
3. Setelah jadi, catat:
   - **App ID** dan **App Secret** (App settings → Basic). Keduanya nanti diisi di CRM: Settings → WhatsApp API.
4. Di **WhatsApp → API Setup**, Meta memberi nomor uji dan WABA uji. Ini dipakai untuk tahap 5 dan rekaman App Review.

## Tahap 3 — Business Verification

App Dashboard → Use cases → WhatsApp → Customize → **Tech Provider onboarding**, lalu ikuti langkah Business Verification. Siapkan dokumen perusahaan Indonesia:
- **NIB** (paling umum diterima), atau akta pendirian / SK Kemenkumham, NPWP badan, SIUP/TDP lama.
- Bukti alamat atau nomor telepon: tagihan listrik/telepon atas nama perusahaan, atau rekening koran.
- Domain website yang nama perusahaannya cocok (verifikasi bisa lewat DNS TXT atau email di domain itu).

Nama di dokumen harus sama persis dengan nama legal di portfolio. Penolakan paling sering terjadi karena nama berbeda (misalnya "PT" vs tanpa "PT") atau dokumen buram.

> Daftar dokumen untuk Indonesia di atas berasal dari panduan BSP pihak ketiga (WATI, 360dialog). Meta tidak menerbitkan daftar resmi per negara.

## Tahap 4 — App settings wajib

App settings → Basic:
- **App icon** 512–1024 px, < 5 MB.
- **Privacy Policy URL**: halaman publik yang menjelaskan data apa yang dikumpulkan CRM. Untuk CRM ini datanya isi pesan WhatsApp, nomor dan nama profil kontak, media, dan log AI. Jelaskan juga tujuan, lama penyimpanan, pihak ketiga (Meta, penyedia LLM yang kamu pakai), dan kontak.
- **Data Deletion Instructions URL** (atau callback): halaman yang menjelaskan cara pelanggan meminta datanya dihapus (email/formulir). Di CRM, menghapus device akan menghapus semua chat device itu.
- **Category**: Business and Pages / Productivity.
- Terms of Service URL: opsional, tapi disarankan.

Isi kebijakan privasi harus sesuai praktik bisnismu. Kalau perlu, aku bisa buatkan draf halaman `/privacy` dan `/data-deletion` di CRM, tapi isinya tetap perlu kamu tinjau.

## Tahap 5 — Sambungkan nomor uji ke CRM

1. CRM → **Settings → WhatsApp API**: isi App ID, App Secret, lalu simpan. Verify token terisi otomatis.
2. App Dashboard → WhatsApp → **Configuration → Webhook**:
   - Callback URL: `https://crm.domainkamu.id/api/whatsapp/webhook`
   - Verify token: salin dari CRM.
   - Subscribe field: `messages`, `account_update`, `message_template_status_update`.
3. Buat **System User** permanen: Business Settings → Users → System users → Add (Admin). Assign app + WABA, lalu Generate token dengan permission `whatsapp_business_messaging` dan `whatsapp_business_management`. Token sementara dari halaman API Setup kedaluwarsa dalam 24 jam, jadi jangan dipakai.
4. CRM → **Settings → Devices → Add Device → Manual token**: isi Phone Number ID, WABA ID (keduanya ada di API Setup), dan token system user.
5. Dari HP-mu, kirim pesan ke nomor uji. Pesan harus muncul di Inbox CRM, lalu balas dari CRM.
6. CRM → **WA Templates → New template**: buat satu template UTILITY, tunggu sampai APPROVED, lalu kirim lewat Inbox atau Broadcast.

## Tahap 6 — App Review

App Dashboard → **App Review → Permissions and features**. Minta **Advanced access** untuk:

| Permission | Deskripsi yang ditulis | Video yang direkam |
|---|---|---|
| `whatsapp_business_messaging` | "Our CRM lets businesses reply to customer WhatsApp messages from a shared inbox, send approved template notifications, and run auto-replies." | Kirim pesan dari Inbox CRM, lalu tunjukkan pesan itu **sampai di aplikasi WhatsApp** di HP penerima. |
| `whatsapp_business_management` | "Our CRM lets businesses create and manage WhatsApp message templates and connect their WhatsApp Business Accounts via Embedded Signup." | Buat template di halaman **WA Templates** CRM (atau di WhatsApp Manager) sampai terlihat di daftar template. |

Tips supaya tidak ditolak:
- Satu video per permission, berbentuk **rekaman layar** (bukan screenshot), dengan bahasa UI Inggris atau diberi keterangan.
- Jangan minta permission yang tidak dipakai. `business_management` tidak perlu untuk CRM ini.
- Pastikan submission benar-benar di-**Submit**, jangan tertinggal sebagai draft.
- Tanpa Advanced access, panggilan API ke WABA milik pelanggan gagal dengan error 200.

## Tahap 7 — Upgrade ke Tech Provider dan Embedded Signup

1. Use cases → WhatsApp → Customize → **Tech Provider onboarding**: selesaikan langkah upgrade (app beralih dari Direct Integrator ke Tech Provider).
2. **Facebook Login for Business → Settings → Client OAuth settings**: aktifkan Client OAuth login, Web OAuth login, Enforce HTTPS, Embedded Browser OAuth Login, Use Strict Mode for redirect URIs, dan Login with the JavaScript SDK.
3. Isi **Allowed domains for the JavaScript SDK** dan **Valid OAuth Redirect URIs** dengan domain CRM (`https://crm.domainkamu.id/`).
4. **Facebook Login for Business → Configurations → Create from template → "WhatsApp Embedded Signup"**. Pilih masa berlaku token (disarankan tanpa kedaluwarsa), lalu simpan dan catat **Configuration ID**.

## Tahap 8 — Aktifkan di CRM

1. Settings → WhatsApp API: isi **Embedded Signup configuration ID**, lalu simpan. Statusnya berubah jadi "Ready".
2. Settings → Devices → Add Device → **Embedded Signup → Connect with Facebook**.
   - Nomor baru: isi PIN 6 digit (two-step verification) sebelum klik, supaya CRM bisa mendaftarkan nomor ke Cloud API.
   - Nomor yang masih dipakai di aplikasi WhatsApp Business: centang **coexistence**.
3. Minta pelanggan menambahkan metode pembayaran di WhatsApp Manager (Overview → Add payment method). Tanpa itu, template dan pesan berbayar akan gagal.

## Batas dan biaya yang perlu diketahui

- **Onboarding**: default 10 WABA pelanggan baru per 7 hari. Dengan Business Verification + App Review naik ke 200 per 7 hari. Di atas itu perlu jadi Meta Business Partner.
- **Messaging limit** berlaku per Business Portfolio pelanggan (250 → 2K → 10K → 100K → unlimited penerima unik per 24 jam di luar service window).
- **Harga (per pesan)**:
  - Template dikenakan biaya per pesan.
  - Sejak 1 Oktober 2026, pesan service di atas **1.000 gratis per nomor per bulan** juga ditagih.
  - Template utility di dalam window 24 jam ditagih lagi sejak 1 Oktober 2026.
  - Pesan dari pelanggan ke bisnis gratis.
- **Throughput**: 80 pesan/detik per nomor (coexistence 20).

## Sumber

- Get started for Tech Providers — developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers
- App Review — developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/app-review
- Retiring Access Verification (9 Okt 2026) — developers.facebook.com/blog/post/2026/10/09/retiring-access-verification-for-tech-provider-apps/
- Embedded Signup (implementation, versions, overview) — developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/
- Onboarding customers as a Tech Provider — developers.facebook.com/docs/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider
- Pricing — developers.facebook.com/documentation/business-messaging/whatsapp/pricing
- Messaging limits / throughput — developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits, …/throughput
