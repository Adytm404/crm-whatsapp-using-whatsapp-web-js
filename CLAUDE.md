# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

A root `package.json` uses `concurrently` to run both halves together (cross-platform — works on PowerShell, cmd, bash).

**From repo root:**
- `npm run install:all` — first-time install for root + server + client
- `npm run dev` — launch server (3001) + client (3000) with colored, labeled output
- `npm run build` — production client build

**Per-package (from `server/` or `client/`):**
- Server (`node_modules/` locally, Node.js + Express + Socket.IO):
  - `npm run dev` — `node --watch index.js`
  - `npm start` — plain `node index.js`
  - One-off: `node scripts/test-broadcast-import.js`
- Client (React 19 + Vite):
  - `npm run dev` — Vite dev server (proxies `/api`, `/media`, `/uploads`, `/socket.io` → `http://localhost:3001`)
  - `npm run lint` — ESLint
  - `npm run preview` — serve built output

There is no test runner configured in either package. There is no `.env` file — the server reads `process.env.PORT` (fallback `3001`) and nothing else. Runtime configuration (AI provider API key / base URL / model) is stored in SQLite via the Settings UI, not env vars.

## Architecture

### High-level
A multi-device WhatsApp CRM: each "device" is an independent WhatsApp Web session (via `whatsapp-web.js` + Puppeteer) with its own LocalAuth store, chat cache, and configuration. The React SPA talks to the Express API over HTTP and subscribes to a shared Socket.IO channel for live events.

### Persistence model (JSON files, not a database)
All state lives on the filesystem under `server/data/` and `server/.wwebjs_auth/`. Nothing is in a database.
- `data/devices.json` — the canonical list of configured devices (id, name). Loaded on boot; `createDevice`/`deleteDevice` mutate it.
- `data/chat-cache/<deviceId>.json` — per-device serialized `chatsStore` + `messagesStore`, persisted via a debounced (300 ms) `schedulePersistDeviceStores`. Rehydrated into `Map`s on `createDeviceInstance`.
- `data/auto-responders.json`, `auto-responder-logs.json`, `chat-templates.json`, `pipelines.json`, `ai-chatbots.json`, `ai-knowledge-bases.json`, `ai-settings.json` — feature-specific stores. Each feature module owns its own read/write/validate helpers.
- `.wwebjs_auth/session-<deviceId>/` — WhatsApp's own LocalAuth session data, keyed by the device id passed as `clientId` (this is what keeps sessions isolated across devices). Presence of this directory at startup triggers auto-reconnect.
- `uploads/` (outbound media via multer) and `media/` (inbound media downloaded from WhatsApp) are served as Express static dirs.

Most of `data/` and `.wwebjs_auth/` is gitignored — only seed files like `ai-settings.json` and `pipelines.json` are committed.

### Server module layout
- [server/index.js](server/index.js) — Express bootstrap, CORS + Socket.IO config, mounts routers under `/api/*`, attaches `io` via `app.set('io', io)` so routes can emit events, calls `initWhatsApp(io)`. Global `unhandledRejection`/`uncaughtException` handlers are intentional: `whatsapp-web.js` frequently throws from inside Puppeteer and must not crash the process.
- [server/whatsapp.js](server/whatsapp.js) — **the core**. Owns the `devices: Map<id, Device>` and the lifecycle of each `Client`. A `Device` holds `{ client, status, info, qr, messagesStore, chatsStore }`. Key flows:
  - `initWhatsApp` → loads devices.json → for each, `createDeviceInstance` → if `.wwebjs_auth/session-<id>` exists, `connectClient` auto-starts Puppeteer.
  - Client event wiring (`qr`, `ready`, `authenticated`, `auth_failure`, `disconnected`, `message`, `message_create`, `message_ack`) emits Socket.IO events namespaced with `deviceId` and pushes into `messagesStore`/`chatsStore`.
  - `handleIncomingMessage` also runs the auto-responder / AI-chatbot pipeline for non-`fromMe` messages: `findMatchingAutoResponder` takes priority; falls back to `findMatchingAiChatbot`. Both may send a typing indicator before replying.
- Feature modules (thin, file-backed): [autoResponder.js](server/autoResponder.js), [aiChatbots.js](server/aiChatbots.js), [aiKnowledgeBases.js](server/aiKnowledgeBases.js), [aiSettings.js](server/aiSettings.js), [chatTemplates.js](server/chatTemplates.js), [pipelines.js](server/pipelines.js), [phoneNumbers.js](server/phoneNumbers.js). Each exposes CRUD + validation; routes under [server/routes/](server/routes/) are thin wrappers over these.
- [server/phoneNumbers.js](server/phoneNumbers.js) — phone normalization is **Indonesia-specific**: `normalizePhoneNumberCandidate` rewrites leading `0`/`8`/`00`/`620` to `62` and validates `^62\d{8,13}$`. `resolveWhatsAppContactNumber` tries text-extracted numbers first, then contact/formatted/chatId fields. Broadcast import filters to numbers matching this pattern.

### Client module layout
- [client/src/App.jsx](client/src/App.jsx) — top-level routes and device-list socket listeners. The `devices` array and `activeDeviceId` are held in `App` and passed down to pages; there is no Redux/Zustand.
- [client/src/services/api.js](client/src/services/api.js) — a bare `axios` instance with `baseURL: '/api'` (relies on the Vite proxy in dev; deployment must serve client and server together or set up a reverse proxy).
- [client/src/services/socket.js](client/src/services/socket.js) — singleton `socket.io-client` connected to `/`, auto-reconnect forever. Pages subscribe directly (`socket.on(...)`) and are responsible for cleanup.
- [client/src/pages/](client/src/pages/) — one page per feature (Dashboard, Inbox, Broadcast, Pipeline, ChatTemplates, AutoResponder, AiChatbot, Settings). Each typically fetches via `api` on mount and updates from socket events.

### Cross-cutting conventions
- **Everything is keyed by `deviceId`.** API requests pass it as `?deviceId=...` query param or in the body; socket events always include a `deviceId` field. When adding features, preserve this.
- Socket.IO events currently emitted: `device_list_updated`, `device_status`, `qr_code`, `new_message`, `message_ack`, `chat_updated`, `chats_loaded`, `broadcast_complete` (plus broadcast progress events). There is no room/namespace model — all connected clients receive all events and filter by `deviceId`.
- When deleting a device, cascade: `deleteAutoRespondersByDevice`, `removeDeviceFromChatTemplates`, `deleteAiChatbotsByDevice` must all be called (see [routes/device.js](server/routes/device.js)). Add the same cascade for any new per-device feature.
- `whatsapp-web.js` is pinned to `github:pedroslopez/whatsapp-web.js#main` (not the npm release) because the library moves with WhatsApp Web updates. Expect Puppeteer/WA-Web breakage to require a dep bump, and note the deliberate `fetchMessages({})` call without a limit in [routes/messages.js](server/routes/messages.js) — a workaround for an unhandled-rejection crash triggered by a WA Web update.
- The AI chatbot uses the OpenAI SDK but respects a custom `baseURL` from `ai-settings.json`, so any OpenAI-compatible endpoint (OpenRouter, local LLM, etc.) works. Knowledge-base items are inlined into the system prompt — there is no embedding/RAG step.

### Dev setup gotcha
The Vite proxy targets `localhost:3001`, so the server must already be running when you start the client; otherwise `/api/*` requests 404 until the server is up.
