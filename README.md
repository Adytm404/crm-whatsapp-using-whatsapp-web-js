# CRM WhatsApp

Multi-number WhatsApp CRM di atas **WhatsApp Business Platform (Cloud API) resmi dari Meta**. Setiap "device" adalah satu nomor WhatsApp Business (`phone_number_id` di dalam sebuah WABA) dengan inbox, auto-responder, AI chatbot, pipeline, dan broadcast masing-masing. Pesan masuk lewat webhook Meta; tidak ada browser/Puppeteer di server. Frontend React 19 + Vite, backend Express + Socket.IO, database PostgreSQL (`pg`).

## Quick start

```bash
# Pertama kali
npm run install:all

# Server butuh PostgreSQL (database kosong; skema dibuat otomatis saat boot)
export DATABASE_URL=postgres://crm:password@localhost:5432/crm

# Jalanin dev (server :3001 + client :3000)
npm run dev
```

Tanpa `DATABASE_URL` server berhenti saat boot dengan pesan yang jelas. Smoke test (`server/scripts/smoke-*.js`) tidak butuh PostgreSQL terpasang: tanpa `DATABASE_URL` mereka menjalankan PostgreSQL embedded (devDependency `embedded-postgres`), lihat [CLAUDE.md](CLAUDE.md).

Buka `http://localhost:3000` → akan redirect ke `/login`.

## Menyambungkan nomor WhatsApp

1. **Settings → WhatsApp API**: isi App ID, App Secret (wajib, dipakai untuk verifikasi signature webhook), dan kalau sudah jadi Tech Provider, Embedded Signup configuration ID.
2. Di Meta App Dashboard → WhatsApp → Configuration → Webhook, isi Callback URL `https://<domain>/api/whatsapp/webhook` dan verify token dari halaman tadi. Subscribe field `messages`, `account_update`, `message_template_status_update`. Webhook butuh HTTPS publik — untuk dev lokal pakai Cloudflare Tunnel / ngrok ke port 3001.
3. **Settings → Devices → Add Device**, lalu pilih:
   - **Embedded Signup** — pelanggan login Facebook, pilih/buat WABA, verifikasi nomor. Butuh status Tech Provider (lihat [docs/meta-tech-provider.md](docs/meta-tech-provider.md)).
   - **Manual token** — Phone Number ID + WABA ID + system user token permanen (permission `whatsapp_business_messaging` + `whatsapp_business_management`).

Aturan Cloud API yang terasa di UI:
- Balasan bebas (teks/media) hanya boleh dalam **24 jam** sejak pesan terakhir pelanggan. Di luar itu Inbox menampilkan tombol **Send template**.
- **Broadcast** selalu pakai template yang sudah di-approve Meta (halaman **WA Templates**).
- Meta menagih per pesan template, dan pesan service di atas kuota gratis bulanan. Tambahkan metode pembayaran di WhatsApp Manager untuk tiap WABA.
- Riwayat chat lama dari koneksi QR (whatsapp-web.js) tetap bisa dibaca. Chat grup / `@lid` dari era itu tidak bisa dibalas lewat Cloud API.

## Default credentials

Saat boot pertama, server seed satu user admin ke tabel `users` di PostgreSQL.

| Field    | Default              | Override env var      |
| -------- | -------------------- | --------------------- |
| Email    | `admin@nyandrive.id` | `SEED_ADMIN_EMAIL`    |
| Password | `admin123`           | `SEED_ADMIN_PASSWORD` |
| Name     | `Admin`              | `SEED_ADMIN_NAME`     |

Seed log muncul sekali di console saat boot pertama:

```
[migrate] seeded admin user: admin@nyandrive.id / password: admin123
[migrate] change the password or set SEED_ADMIN_PASSWORD env before first boot.
```

Seed bersifat **idempotent** — kalau tabel `users` sudah ada isinya, seed di-skip. Untuk reset: hapus baris user dari tabel `users` (atau kosongkan database kalau OK reset seluruh state) dan boot ulang.

### Ganti password admin

User bisa ganti password sendiri di Settings → Account. Kalau lupa, lewat database langsung (dengan `DATABASE_URL` yang sama dengan server):

```bash
cd server
node -e "const bcrypt=require('bcryptjs');const db=require('./db');db.run('UPDATE users SET password_hash=?, updated_at=? WHERE email=?',[bcrypt.hashSync('PASSWORD_BARU',10),Date.now(),'admin@nyandrive.id']).then(()=>{console.log('ok');return db.close();});"
```

Atau override saat boot pertama dengan env var:

```bash
SEED_ADMIN_EMAIL=you@example.com SEED_ADMIN_PASSWORD='ganti-ini' npm run dev
```

## Environment variables

`DATABASE_URL` wajib; sisanya opsional dengan fallback dev.

| Variable              | Default                    | Kegunaan                                         |
| --------------------- | -------------------------- | ------------------------------------------------ |
| `DATABASE_URL`        | — (wajib)                  | Koneksi PostgreSQL, `postgres://user:pass@host:5432/db` |
| `PG_POOL_MAX`         | `10`                       | Jumlah koneksi maksimal ke PostgreSQL            |
| `PORT`                | `3001`                     | Port HTTP server                                 |
| `JWT_SECRET`          | dev fallback (warn di log) | Signing secret JWT. **WAJIB set di production.** |
| `SEED_ADMIN_EMAIL`    | `admin@nyandrive.id`       | Override email admin saat first boot             |
| `SEED_ADMIN_PASSWORD` | `admin123`                 | Override password admin saat first boot          |
| `SEED_ADMIN_NAME`     | `Admin`                    | Display name user admin                          |

Runtime config AI provider (base URL, API key, model) **tidak** lewat env — disimpan di PostgreSQL via Settings UI.

Di Docker (`docker-compose.yml`), `DATABASE_URL` dirakit dari `POSTGRES_DB` / `POSTGRES_USER` / `POSTGRES_PASSWORD` (wajib) di `.env`; lihat `.env.example`.

## Auth flow

- `POST /api/auth/login` — body `{ email, password }` → `{ token, user }`
- `GET /api/auth/me` — butuh `Authorization: Bearer <token>`
- `POST /api/auth/logout` — no-op di server, client cukup buang token

Semua endpoint lain di bawah `/api/*` protected oleh middleware JWT. Socket.IO handshake juga divalidasi — client passing token via `auth.token` di handshake.

Token JWT:

- Algoritma: HS256
- Expiry: 7 hari
- Disimpan di client di `localStorage.auth_token`, dikirim via axios interceptor sebagai `Authorization: Bearer <token>`
- Otomatis di-clear + redirect ke `/login` kalau server balas 401

## Commands

Dari repo root (pakai `concurrently`, cross-platform):

- `npm run install:all` — install root + server + client
- `npm run dev` — boot server + client bareng
- `npm run build` — production build client

Per-package:

**Server** (`server/`):

- `npm run dev` — `node --watch index.js`
- `npm start` — `node index.js`

**Client** (`client/`):

- `npm run dev` — Vite dev server (proxy `/api`, `/socket.io`, `/media`, `/uploads` → `localhost:3001`)
- `npm run build` — production build
- `npm run lint` — ESLint
- `npm run preview` — serve build output

Gotcha: Vite proxy nunjuk ke `localhost:3001`, jadi server harus udah up duluan sebelum client start — kalau nggak, `/api/*` 404 sampai server nyala.

## Arsitektur singkat

- **Persistence:** PostgreSQL. Skema = file migrasi berversi di `server/migrations/` (dijalankan otomatis saat boot). Kredensial Cloud API per nomor (phone number id, WABA id, token) disimpan di tabel `devices`; pengaturan app Meta di `wa_platform_settings` (token dan App Secret terenkripsi).
- **Install lama (SQLite):** kalau `server/data/app.db` ada dan PostgreSQL masih kosong, isinya diimpor otomatis saat boot pertama lalu file di-rename `app.db.migrated-to-pg`. Impor manual / uji coba: `node scripts/sqlite-to-pg.js --dry-run`.
- **Keying:** Hampir semua fitur per-device. API pakai `?deviceId=...` atau body `deviceId`. Socket event selalu carry `deviceId` — client filter di sisinya.
- **Socket events yang di-emit:** `device_list_updated`, `device_status`, `qr_code`, `new_message`, `message_ack`, `chat_updated`, `chats_loaded`, `broadcast_complete`, `pipeline_updated`, `pipeline_scheduler_update`.
- **AI provider:** pakai OpenAI SDK tapi base URL bisa di-override lewat `ai-settings` — cocok untuk OpenRouter / local LLM / endpoint OpenAI-compatible lain.

Detail lebih lengkap ada di [CLAUDE.md](CLAUDE.md).

## Troubleshooting

**Lupa password admin** — ubah langsung di database (lihat "Ganti password admin" di atas) atau kosongkan database untuk reset lengkap.

**`DATABASE_URL is not set`** — server butuh PostgreSQL; isi `DATABASE_URL` (atau `POSTGRES_PASSWORD` di `.env` kalau pakai Docker).

**`[auth] JWT_SECRET env var is not set — using dev fallback`** — normal di dev, tapi **jangan deploy ke production seperti ini**. Set `JWT_SECRET` ke string acak (contoh: `openssl rand -hex 32`).

**Socket nggak connect setelah login** — biasanya token belum ke-pickup. Refresh page setelah login.

**Pesan masuk tidak muncul** — cek log server: `[webhook] rejected` berarti App Secret belum diisi / salah; `no connected device for phone_number_id` berarti nomor itu belum disambungkan di Settings. Pastikan app sudah subscribe ke WABA (otomatis saat connect kalau WABA ID diisi).

**Status device `auth_failure`** — token ditolak Meta (expired / dicabut). Disconnect lalu connect ulang dengan token baru.

**Folder `server/.wwebjs_auth/` lama** — sisa koneksi QR versi sebelumnya, sudah tidak dipakai dan aman dihapus.
