# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

A root `package.json` uses `concurrently` to run both halves together (cross-platform — works on PowerShell, cmd, bash).

**From repo root:**
- `npm run install:all` — first-time install for root + server + client
- `npm run dev` — launch server (3001) + client (3000) with colored, labeled output
- `npm run build` — production client build
- `npm run lint` — ESLint (client only; the server has no linter)

**Per-package (from `server/` or `client/`):**
- Server (Node.js + Express + Socket.IO): `npm run dev` (`node --watch index.js`), `npm start`
- Client (React 19 + Vite): `npm run dev` (port 3000, `strictPort`), `npm run lint`, `npm run build`, `npm run preview`

**Docker:** `docker compose up -d --build` builds the client and runs the server (no browser in the image). The server serves `client/dist` itself, so the SPA, API and sockets share port 3001. Copy `.env.example` → `.env` first. `portainer-stack.yml` is the Portainer variant.

There is no test runner in either package. `server/scripts/test-broadcast-import.js [deviceId]` is a manual smoke script against a running server. It sends no `Authorization` header, so it gets a 401 now that `/api/*` is auth-protected.

### Environment variables
All are optional and have dev fallbacks: `PORT` (3001), `JWT_SECRET` (insecure hardcoded fallback; must be set in production), `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` / `SEED_ADMIN_NAME` (used only when the `users` table is empty; default `admin@nyandrive.id` / `admin123`), `PIPELINE_MAX_CHATS` (200), and `CORS_ORIGINS` (comma-separated, added to the built-in `localhost:3000`/`5173`). The AI provider settings and every WhatsApp credential (Meta App ID/secret, Embedded Signup config id, Graph API version, per-number tokens) are stored in SQLite and edited in the Settings UI. They are not env vars.

## Architecture

### High-level
This is a multi-number WhatsApp CRM built on Meta's official **WhatsApp Business Platform (Cloud API)**. Each "device" is one WhatsApp Business phone number (`phone_number_id` inside a WABA) with its own access token, chats and configuration. Inbound messages and delivery statuses arrive through one Meta webhook; outbound goes over HTTPS to the Graph API. The React SPA talks to the Express API over HTTP and listens on one shared Socket.IO channel for live events. Both channels require a JWT; the webhook does not (it is verified by signature).

The app was migrated from `whatsapp-web.js` (QR / unofficial). Old chats from that era stay in the DB; group (`@g.us`) and `@lid` chats from it are read-only because the Cloud API cannot address them.

### Persistence: SQLite (`server/data/app.db`)
- [server/db.js](server/db.js) opens `better-sqlite3` (WAL, `foreign_keys = ON`) and holds the whole schema as one `CREATE TABLE IF NOT EXISTS` string. There is no migration framework. To change an existing table, add an `addColumnIfMissing('ALTER TABLE ...')` line in `initSchema()`. Structured fields are stored as `*_json` TEXT columns (read with `jsonParse`/`jsonStringify`) and booleans as INTEGER (read with `toInt`/`fromInt`).
- [server/migrate.js](server/migrate.js) runs on every boot. For each legacy JSON store (`data/*.json`, `data/chat-cache/<deviceId>.json`) whose target table is still empty, it imports the data and renames the file to `*.json.migrated`. It also seeds the admin user. The JSON files in older docs are therefore legacy input only. `data/ai-settings.json`, `ai-knowledge-bases.json` and `pipelines.json` are still committed as seed files.
- Chats and messages live in memory as per-device `Map`s (`chatsStore`, `messagesStore`) in [server/whatsapp.js](server/whatsapp.js). They load from the `chats`/`messages` tables when a device instance is created and are written back by a debounced (300 ms) upsert of only the rows marked dirty (`markDirty`). Code outside `whatsapp.js` that mutates chats in place (pipelines, scheduler) calls `persistDeviceStores(deviceId)`, which rewrites every row of that device.
- Per-number Cloud API credentials live on the `devices` row (`phone_number_id` — unique, `waba_id`, `access_token`, `connection_type` `manual`|`embedded_signup`, `phone_info_json`). App-level settings are the single row of `wa_platform_settings` ([server/waSettings.js](server/waSettings.js)). Backups dump these tables too, tokens included.
- Data outside the DB: `uploads/` (outbound media via multer) and `media/` (inbound media downloaded from the Graph API). Both are served as static dirs. A leftover `server/.wwebjs_auth/` from the unofficial era is unused.

### Server
- [server/index.js](server/index.js) runs, in order: `initSchema()` → `runMigrations()` → mount routers → `initWhatsApp(io)` → `startScheduler(io)` (pipeline) → `startBackupScheduler()`. `/api/auth` is public. Every other `/api/*` router is wrapped in `requireAuth`, and `io.use(socketAuth)` guards sockets. `io` is reachable from routes via `req.app.get('io')`. `express.json` keeps `req.rawBody` because the webhook signature is computed over the raw bytes. `/api/whatsapp/webhook` is mounted **without** `requireAuth`. SIGINT/SIGTERM call `shutdownAll()`, which flushes pending SQLite writes; Docker uses `CMD ["node", "index.js"]` (not npm) so SIGTERM reaches node.
- [server/whatsappCloud.js](server/whatsappCloud.js) is a stateless Graph API client (send text/media/template, mark read + typing indicator, media upload/download, templates CRUD, Embedded Signup code exchange, `subscribed_apps`, `register`, webhook signature check). Every call takes the phone number id / WABA id and token it should use. Errors are `GraphApiError` with Meta's `code`.
- [server/whatsapp.js](server/whatsapp.js) is the core. It owns `devices: Map<id, Device>` (`{ status, info, credentials, messagesStore, chatsStore }`, status `disconnected`|`connecting`|`connected`|`auth_failure`). On boot every device with credentials is re-verified against `GET /{phone_number_id}`. `connectClient` stores manual credentials; `connectEmbeddedSignup` exchanges the signup code for the customer's business token, subscribes the app to their WABA and registers the number (skipped for coexistence). `handleWebhookPayload` routes each change to a device by `metadata.phone_number_id`, dedupes retried message ids, maps statuses to `ack` (1 sent, 2 delivered, 3 read, 4 played, -1 failed, never downgraded) and runs automations: `findMatchingAutoResponder` first, else `findMatchingAiChatbot` (typing indicator = mark-read with `typing_indicator`). Outbound sends go through `sendTextMessage`/`sendMediaMessage`/`sendTemplateMessage`, which also record the message locally, because the Cloud API sends no echo of our own messages.
- **Chat ids:** `<digits>@c.us` (same format as the whatsapp-web.js era so old history merges), or `<BSUID>@bsuid` for users who hide their number behind a WhatsApp username. `recipientForChat` returns `{ to }` or `{ recipient }` accordingly. Chats also keep `userId` (BSUID) and `lastInboundAt`.
- **24-hour customer service window:** free-form text/media is refused with `WINDOW_CLOSED` when `lastInboundAt` is older than 24 h (Meta would fail it with 131047). Templates can always be sent. [server/waTemplates.js](server/waTemplates.js) lists (60 s cache), validates and renders templates; `prepareTemplate` is shared by `/api/chats/:id/send-template` and broadcasts. Broadcasts are template-only.
- Feature modules ([autoResponder.js](server/autoResponder.js), [aiChatbots.js](server/aiChatbots.js), [aiKnowledgeBases.js](server/aiKnowledgeBases.js), [aiSettings.js](server/aiSettings.js), [chatTemplates.js](server/chatTemplates.js), [pipelines.js](server/pipelines.js)) do CRUD and validation over their tables. The routers in [server/routes/](server/routes/) are thin wrappers around them.
- [server/pipelineScheduler.js](server/pipelineScheduler.js) runs every hour and on demand via `/api/pipeline-scheduler`. It collects each device's chats and messages and hands them to [pipelineWorker.js](server/pipelineWorker.js) in a `worker_threads` Worker. The worker calls the LLM to classify each chat into a pipeline stage (it tolerates `<think>` tags and loose output). Progress is broadcast as `pipeline_scheduler_update`.
- [server/backupManager.js](server/backupManager.js) dumps every table as a SQL script (with a marker header) to `data/backups/`. It runs on a daily schedule in the AI-settings timezone with retention pruning, or manually via `/api/backups`. Restore `exec`s the SQL and then calls `refreshDevicesFromDatabase()`.
- [server/auth.js](server/auth.js) + [middleware/auth.js](server/middleware/auth.js): bcrypt password hashes, HS256 JWT with a 7-day expiry, and a `users` table. Routes include login, `me`, logout (a no-op on the server) and change password.
- [server/phoneNumbers.js](server/phoneNumbers.js): phone normalization is **Indonesia-specific**. `normalizePhoneNumberCandidate` rewrites leading `0`/`8`/`00`/`620` to `62` and validates against `^62\d{8,13}$`. Webhooks deliver numbers already in international form, so this matters mostly for numbers typed by staff.

### Client
- [client/src/App.jsx](client/src/App.jsx): `/login` is public. Everything else sits behind `ProtectedRoute`. `App` holds `devices` and `activeDeviceId` and passes them to the pages as props (there is no global store). It connects the socket after login. Pages live in [client/src/pages/](client/src/pages/): Dashboard, Inbox, Broadcast, WaTemplates (Meta templates), Customers, Pipeline, ChatTemplates (internal quick replies, labelled "Quick Replies"), AutoResponder, AiChatbot, Settings (Devices, WhatsApp API, AI, Backup and Account tabs) and Login.
- [client/src/services/embeddedSignup.js](client/src/services/embeddedSignup.js) loads the Facebook JS SDK on demand and runs Embedded Signup (`FB.login` with `config_id`, `response_type: 'code'`, listens for `WA_EMBEDDED_SIGNUP` postMessages). [components/TemplatePicker.jsx](client/src/components/TemplatePicker.jsx) is the shared approved-template + variables form used by the inbox modal and Broadcast.
- [client/src/services/api.js](client/src/services/api.js): axios with `baseURL: '/api'`. It attaches `localStorage.auth_token` as a Bearer token. On a 401 it clears `auth_token`/`auth_user` and redirects to `/login`.
- [client/src/services/socket.js](client/src/services/socket.js): a singleton socket that sends the token in the `auth` callback. It uses `autoConnect` only when a token exists and reconnects forever. Pages subscribe with `socket.on(...)` and must `socket.off` on unmount.
- In dev, Vite proxies `/api`, `/media`, `/uploads` and `/socket.io` to `localhost:3001`. The server has to be running, or `/api/*` fails.

### Cross-cutting conventions
- **Everything is keyed by `deviceId`.** API calls pass it as the `?deviceId=` query param or in the body, and every socket event carries it. There are no rooms or namespaces: every client receives every event and filters by `deviceId`. Keep this pattern in new features.
- The socket events currently emitted are `device_list_updated`, `device_status`, `new_message`, `message_ack` (with `error` when failed), `chat_updated`, `chats_loaded`, `wa_template_updated`, `broadcast_progress`, `broadcast_complete`, `pipeline_updated` and `pipeline_scheduler_update`.
- Deleting a device: the per-device tables (`auto_responders`, `ai_chatbots`, `pipelines`, `chats`, `messages`) use `ON DELETE CASCADE` on `devices`. However, `chat_templates` keeps device ids in a JSON column, so [routes/device.js](server/routes/device.js) still calls `deleteAutoRespondersByDevice`, `removeDeviceFromChatTemplates` and `deleteAiChatbotsByDevice` explicitly. Any per-device data that is not covered by an FK needs the same explicit cleanup.
- **Testing without Meta:** there is no sandbox in the repo. To exercise the flows locally, stub `global.fetch` for `graph.facebook.com` before requiring `index.js`, and post webhook payloads signed with HMAC-SHA256 of the raw body using the App Secret saved in settings. The webhook needs public HTTPS in real use (Cloudflare Tunnel / ngrok in dev).
- Meta facts the code depends on (re-check when bumping the Graph API version): webhook retries for up to 7 days (hence the dedupe), media URLs expire after 5 minutes (inbound media is downloaded immediately), the messaging-limit field is `whatsapp_business_manager_messaging_limit`, and BSUIDs may replace `wa_id`/`from` for users with usernames. [docs/meta-tech-provider.md](docs/meta-tech-provider.md) has the onboarding steps and sources.
- The AI features (chatbot replies, pipeline classification) use the OpenAI SDK with the configurable `baseURL` from `ai_settings`, so any OpenAI-compatible endpoint works. Knowledge-base items are inlined into the system prompt; there is no embedding/RAG step.
- The README and the comments in `.env.example`/compose are written in Indonesian.
