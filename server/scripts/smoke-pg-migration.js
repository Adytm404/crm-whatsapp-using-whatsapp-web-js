#!/usr/bin/env node
// SQLite -> PostgreSQL import smoke test.
//   1. builds a legacy app.db with the pre-PostgreSQL schema
//      (scripts/lib/legacySqliteSchema.js) and sample rows in every table;
//   2. runs scripts/sqlite-to-pg.js --dry-run against an empty PostgreSQL
//      (scripts/lib/testPg.js) and checks nothing was written;
//   3. boots the whole server in-process on that data dir: it must import
//      app.db, rename it, and serve the imported data (login, chats, message
//      order, knowledge search, sealed secrets, webhook signature);
//   4. checks row counts and field values, that identity sequences continue
//      (insert after import gets max+1), and that later boots never import
//      again (also when an app.db shows up next to a non-empty database).
// Prints PASS/FAIL per assertion; exits 1 on any failure.
//
//   node scripts/smoke-pg-migration.js
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const bcrypt = require('bcryptjs');
const Database = require('better-sqlite3');
const { startTestPg } = require('./lib/testPg');
const { createLegacySchema } = require('./lib/legacySqliteSchema');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-pgmig-'));
const SQLITE_FILE = path.join(DATA_DIR, 'app.db');
const APP_SECRET = 'smoke-app-secret';
const JWT_SECRET = 'smoke-jwt-secret';
Object.assign(process.env, {
  CRM_DATA_DIR: DATA_DIR,
  JWT_SECRET,
  PORT: '0',
  // The seed admin must NOT be created: the imported users table is not empty.
  SEED_ADMIN_EMAIL: 'seed-should-not-exist@example.test',
  SEED_ADMIN_PASSWORD: 'seed-password'
});

// ---------- Graph API stub (devices are verified at boot) ----------
const realFetch = global.fetch;
global.fetch = async (url, opts = {}) => {
  const href = String(url);
  if (!href.startsWith('https://graph.facebook.com')) return realFetch(url, opts);
  const parts = new URL(href).pathname.split('/').filter(Boolean);
  const method = String(opts.method || 'GET').toUpperCase();
  let body = { success: true };
  if (method === 'GET' && parts.length === 2) body = { id: parts[1], display_phone_number: '+62 811-1111-1111', verified_name: 'Toko Lama', quality_rating: 'GREEN' };
  else if (method === 'POST' && parts[2] === 'messages') body = { messaging_product: 'whatsapp', messages: [{ id: `wamid.out.${crypto.randomUUID()}` }] };
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
};

// ---------- assertion kit ----------
let failures = 0;
let passes = 0;
function check(name, ok, detail) {
  if (ok) {
    passes++;
    console.log(`PASS  ${name}`);
  } else {
    failures++;
    console.log(`FAIL  ${name}${detail !== undefined ? `  -> ${typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 1500)}` : ''}`);
  }
}

let BASE = '';
async function api(method, url, { token, body, headers = {}, raw } = {}) {
  const init = { method, headers: { ...headers } };
  if (token) init.headers.Authorization = `Bearer ${token}`;
  if (raw !== undefined) {
    init.body = raw;
    init.headers['Content-Type'] = 'application/json';
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers['Content-Type'] = 'application/json';
  }
  const res = await realFetch(`${BASE}${url}`, init);
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- The legacy SQLite file ----------
const NOW = 1765000000000; // fixed epoch ms
const WS_A = 'ws_legacy_a';
const WS_B = 'ws_legacy_b';
const DEV_WA = 'device_1765000000000001';
const DEV_FB = 'device_1765000000000002';
const sealSecret = (value) => {
  // Same format as secretBox.seal, with the JWT_SECRET used by this run.
  const key = crypto.createHash('sha256').update(JWT_SECRET).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  return `enc:v1:${Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64')}`;
};

function buildLegacyDatabase() {
  const db = new Database(SQLITE_FILE);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  createLegacySchema(db);
  const ins = (table, row) => {
    const cols = Object.keys(row);
    db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...Object.values(row));
  };
  const hash = bcrypt.hashSync('legacy-owner-password', 4);
  db.transaction(() => {
    ins('workspaces', { id: WS_A, name: 'Toko Lama', status: 'active', created_at: NOW, updated_at: NOW });
    ins('workspaces', { id: WS_B, name: 'Toko Kedua', status: 'suspended', created_at: NOW + 1, updated_at: NOW + 1 });
    ins('users', { id: 'user_owner', email: 'owner@legacy.test', name: 'Owner', password_hash: hash, created_at: NOW, updated_at: NOW, role: 'admin', workspace_id: WS_A, platform_role: 'owner' });
    ins('users', { id: 'user_agent', email: 'agent@legacy.test', name: 'Agent', password_hash: hash, created_at: NOW + 1, updated_at: NOW + 1, role: 'agent', workspace_id: WS_A, platform_role: null });
    ins('users', { id: 'user_b', email: 'admin-b@legacy.test', name: 'Admin B', password_hash: hash, created_at: NOW + 2, updated_at: NOW + 2, role: 'admin', workspace_id: WS_B, platform_role: null });
    // A WhatsApp number with a sealed token and a Messenger page with a plaintext (pre-H1) token.
    ins('devices', { id: DEV_WA, name: 'Nomor Lama', created_at: NOW, phone_number_id: '1111', waba_id: '9001', access_token: sealSecret('legacy-wa-token'), connection_type: 'manual', phone_info_json: JSON.stringify({ display_phone_number: '+62 811-1111-1111' }), connected_at: NOW, workspace_id: WS_A, channel: 'whatsapp' });
    ins('devices', { id: DEV_FB, name: 'Page Lama', created_at: NOW + 5, access_token: 'legacy-plain-page-token', connection_type: 'manual', connected_at: NOW, workspace_id: WS_A, channel: 'messenger', page_id: '100000000000009', channel_info_json: JSON.stringify({ name: 'Page Lama' }) });
    // App Secret stored in plaintext by the old version: sealed by the import.
    ins('wa_platform_settings', { id: 1, app_id: '1234567890', app_secret: APP_SECRET, webhook_verify_token: 'verify-me', embedded_signup_config_id: '555', graph_api_version: 'v27.0', pages_login_config_id: '777', human_agent_enabled: 1 });
    ins('ai_settings', { id: 1, base_url: 'http://127.0.0.1:9/v1', api_key: sealSecret('sk-legacy-key'), model: 'legacy-model', timezone: 'Asia/Jakarta' });
    ins('backup_settings', { id: 1, local_enabled: 0, schedule_time: '03:30', retention_count: 5, last_local_backup_at: NOW, last_run_day_stamp: '2025-12-06' });
    ins('ai_knowledge_bases', { id: 'kb_legacy', name: 'KB Lama', items_json: JSON.stringify([{ id: 'k1', title: 'Ongkir', content: 'Gratis ongkir Jabodetabek' }]), created_at: NOW, updated_at: NOW, workspace_id: WS_A });
    ins('ai_chatbots', { id: 'aibot_legacy', device_id: DEV_WA, name: 'Bot Lama', enabled: 0, enable_typing: 1, trigger_type: 'all', keywords_json: '[]', history_count: 5, system_prompt: 'Kamu CS', fallback_message: '', knowledge_base_id: 'kb_legacy', knowledge_items_json: '[]', schedule_type: 'always', days_json: '[]', created_at: NOW, updated_at: NOW, tools_json: null, mode: null });
    ins('chat_templates', { id: 'tpl_legacy', name: 'Salam', shortcut: '/halo', content: 'Halo kak', device_ids_json: JSON.stringify([DEV_WA]), created_at: NOW, updated_at: NOW, workspace_id: WS_A });
    ins('auto_responders', { id: 'ar_legacy', device_id: DEV_WA, name: 'AR Lama', enabled: 0, enable_typing: 1, once_per_day_per_user: 1, trigger_type: 'keyword', keywords_json: '["promo"]', reply_text: 'Ada promo', message_mode: 'caption', media_json: null, schedule_type: 'always', days_json: '[]', created_at: NOW, updated_at: NOW });
    for (let i = 1; i <= 5; i += 1) ins('auto_responder_logs', { id: i * 10, rule_id: 'ar_legacy', device_id: DEV_WA, user_chat_id: `62813000000${i}@c.us`, day_key: '2025-12-06', timestamp: NOW + i });
    ins('pipelines', { id: 'pipeline_legacy', device_id: DEV_WA, name: 'Sales', stages_json: JSON.stringify([{ id: 'new', name: 'New Lead', color: '#2563eb' }]), created_at: NOW, updated_at: NOW, max_chats: 150 });
    ins('chats', { device_id: DEV_WA, chat_id: '6281300000001@c.us', name: 'Rina', is_group: 0, phone_number: '6281300000001', formatted_phone_number: '+62 813-0000-0001', pipeline_json: JSON.stringify({ pipelineId: 'pipeline_legacy', stageId: 'new' }), unread_count: 2, last_message_json: JSON.stringify({ body: 'pesan 3' }), timestamp: 1765000300, profile_pic: null, user_id: null, assigned_user_id: 'user_agent', bot_paused_until: 0, opted_out: 1, opted_out_at: NOW, custom_name: 1, tags_json: '["vip","cod"]', notes: 'Pelanggan lama', channel: 'whatsapp', needs_human: 1, handoff_reason: 'Asked for a person', handoff_at: NOW, ai_no_answer_streak: 1 });
    ins('chats', { device_id: DEV_WA, chat_id: '6281300000002@c.us', name: 'Budi', is_group: 0, phone_number: '6281300000002', unread_count: 0, timestamp: 1765000100, channel: 'whatsapp' });
    ins('chats', { device_id: DEV_FB, chat_id: '7000000000000001@fb', name: 'Citra', is_group: 0, unread_count: 0, timestamp: 1765000200, user_id: '7000000000000001', channel: 'messenger' });
    // Three messages in the same second: their order must survive (rowid order).
    for (const [i, id] of ['wamid.c', 'wamid.a', 'wamid.b'].entries()) {
      ins('messages', { id, device_id: DEV_WA, chat_id: '6281300000001@c.us', msg_from: '6281300000001', msg_to: '628111111111', from_me: 0, body: `pesan ${i + 1}`, timestamp: 1765000300, type: 'chat', has_media: 0, media_json: null, ack: 0, contact_name: 'Rina', quoted_message_json: null, error_json: null, meta_json: i === 2 ? JSON.stringify({ reaction: { emoji: 'x' } }) : null });
    }
    ins('messages', { id: 'wamid.out1', device_id: DEV_WA, chat_id: '6281300000002@c.us', msg_from: '628111111111', msg_to: '6281300000002', from_me: 1, body: 'Halo Budi', timestamp: 1765000100, type: 'chat', has_media: 0, ack: -1, contact_name: 'Toko', error_json: JSON.stringify({ code: 131026 }) });
    ins('messages', { id: 'm_fb_1', device_id: DEV_FB, chat_id: '7000000000000001@fb', msg_from: '7000000000000001', msg_to: '100000000000009', from_me: 0, body: 'Halo dari FB', timestamp: 1765000200, type: 'chat', has_media: 0, ack: 0 });
    ins('broadcasts', { id: '1765000000000123', device_id: DEV_WA, template_name: 'promo', language: 'id', created_by: 'user_owner', total: 2, sent: 1, failed: 1, skipped: 0, status: 'completed', results_json: '[]', numbers_json: '["6281300000001","6281300000002"]', payload_json: '{}', delay_min: 1.5, delay_max: 3.25, scheduled_at: null, created_at: NOW, finished_at: NOW + 10 });
    ins('knowledge_collections', { id: 'kc_katalog', workspace_id: WS_A, name: 'Katalog', description: 'Produk', legacy_kb_id: null, created_at: NOW, updated_at: NOW });
    ins('knowledge_collections', { id: 'kc_kb_legacy', workspace_id: WS_A, name: 'KB Lama', description: 'Imported from the old knowledge base', legacy_kb_id: 'kb_legacy', created_at: NOW, updated_at: NOW });
    ins('knowledge_entries', { id: 'ke_gamis', workspace_id: WS_A, collection_id: 'kc_katalog', type: 'product', title: 'Gamis Aira', fields_json: JSON.stringify({ name: 'Gamis Aira', price: 189000, sku: 'GA-NAVY-L', variant: 'navy, sage' }), body: '', source: 'manual', status: 'active', version: 2, created_at: NOW, updated_at: NOW });
    ins('knowledge_entries', { id: 'ke_kb_legacy_0', workspace_id: WS_A, collection_id: 'kc_kb_legacy', type: 'note', title: 'Ongkir', fields_json: JSON.stringify({ content: 'Gratis ongkir Jabodetabek' }), body: 'Gratis ongkir Jabodetabek', source: 'legacy_kb', source_id: 'kb_legacy', status: 'active', version: 1, created_at: NOW, updated_at: NOW });
    ins('knowledge_fts', { entry_id: 'ke_gamis', workspace_id: WS_A, collection_id: 'kc_katalog', title: 'Gamis Aira', body: '', fields_text: 'gamis aira navy sage' });
    ins('knowledge_entry_versions', { entry_id: 'ke_gamis', version: 1, snapshot_json: JSON.stringify({ title: 'Gamis' }), changed_by: 'user_owner', created_at: NOW });
    ins('knowledge_sources', { id: 'ks_legacy', workspace_id: WS_A, collection_id: 'kc_katalog', filename: 'katalog.xlsx', mime: 'application/vnd.ms-excel', size: 12345, path: '/nowhere/katalog.xlsx', uploaded_by: 'user_owner', uploaded_at: NOW });
    ins('import_jobs', { id: 'job_legacy', workspace_id: WS_A, source_id: 'ks_legacy', collection_id: 'kc_katalog', kind: 'spreadsheet', status: 'review', progress: 100, stage: 'Review', stats_json: '{}', mapping_json: null, created_by: 'user_owner', created_at: NOW, updated_at: NOW });
    ins('import_items', { id: 'ii_legacy', job_id: 'job_legacy', workspace_id: WS_A, type: 'product', title: 'Tunik', fields_json: '{}', body: '', source_ref: 'row 2', source_excerpt: '', confidence: 0.87, status: 'incomplete', ambiguities_json: '[]', accept_as_is: 0, decision: 'pending', seq: 0, updated_at: NOW });
    ins('knowledge_questions', { id: 'kq_legacy', workspace_id: WS_A, collection_id: 'kc_katalog', origin: 'chat', question: 'Bisa bordir?', question_key: 'bordir', answer_type: 'text', occurrences: 3, status: 'open', created_at: NOW, updated_at: NOW });
    ins('mcp_servers', { id: 'mcp_legacy', workspace_id: WS_A, name: 'Gudang', kind: 'mcp', preset: 'custom', url: 'https://mcp.example.test/mcp', transport: 'auto', auth_type: 'bearer', secret: sealSecret(JSON.stringify({ bearer: 'mcp-legacy' })), enabled: 1, device_ids_json: '[]', status: 'ok', tools_cache_json: JSON.stringify([{ name: 'check_stock' }]), created_at: NOW, updated_at: NOW });
    ins('mcp_tool_policies', { server_id: 'mcp_legacy', tool: 'check_stock', mode: 'auto', agent_ids_json: null, updated_at: NOW });
    ins('agent_runs', { id: 'run_legacy', workspace_id: WS_A, agent_id: 'aibot_legacy', device_id: DEV_WA, chat_id: '6281300000001@c.us', user_id: null, trigger: 'inbound', status: 'replied', input_text: 'ready?', model: 'legacy-model', tokens_in: 120, tokens_out: 30, started_at: NOW, finished_at: NOW + 900 });
    for (const [i, id] of [3, 7].entries()) ins('agent_steps', { id, run_id: 'run_legacy', seq: i + 1, kind: 'model', name: 'legacy-model', label: 'Model reply', status: 'ok', duration_ms: 400, created_at: NOW });
    ins('tool_approvals', { id: 'apr_legacy', workspace_id: WS_A, run_id: 'run_legacy', agent_id: 'aibot_legacy', device_id: DEV_WA, chat_id: '6281300000001@c.us', server_id: 'mcp_legacy', tool: 'create_order', tool_label: 'Create order', args_json: '{"qty":1}', summary: 'order', status: 'pending', requested_at: NOW });
    ins('ai_usage_daily', { workspace_id: WS_A, day: '2025-12-06', runs: 4, tokens_in: 480, tokens_out: 120 });
  })();
  // An orphan (possible only when foreign keys were off): a chat of a device that no longer exists.
  db.pragma('foreign_keys = OFF');
  ins('chats', { device_id: 'device_deleted', chat_id: '6281399999999@c.us', name: 'Yatim', is_group: 0, timestamp: 1, channel: 'whatsapp' });
  db.pragma('foreign_keys = ON');
  const counts = {};
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'knowledge_fts%'").all()) {
    counts[name] = db.prepare(`SELECT COUNT(*) AS c FROM ${name}`).get().c;
  }
  db.close();
  return counts;
}

function runNode(args, extraEnv = {}) {
  const result = spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env, ...extraEnv }, timeout: 180000 });
  return { status: result.status, out: `${result.stdout || ''}${result.stderr || ''}` };
}

// A second, separate boot of the server on the same data dir and database.
// Prints the row counts it sees, then exits.
const BOOT_AGAIN = `
const db = require(${JSON.stringify(path.join(__dirname, '..', 'db.js'))});
global.fetch = async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
const { ready } = require(${JSON.stringify(path.join(__dirname, '..', 'index.js'))});
ready.then(async () => {
  const counts = {};
  for (const t of ['users', 'devices', 'chats', 'messages', 'knowledge_entries', 'workspaces']) counts[t] = (await db.one('SELECT COUNT(*) AS c FROM ' + t)).c;
  console.log('COUNTS ' + JSON.stringify(counts));
  process.exit(0);
}).catch((e) => { console.error(e); process.exit(1); });
`;

let testPg = null;

async function main() {
  const sqliteCounts = buildLegacyDatabase();
  check('legacy SQLite file built with rows in every table', Object.entries(sqliteCounts).every(([, c]) => c > 0), sqliteCounts);

  testPg = await startTestPg('pgmig');

  // ----- Dry run (manual script) -----
  const dry = runNode([path.join(__dirname, 'sqlite-to-pg.js'), '--dry-run']);
  check('sqlite-to-pg.js --dry-run succeeds', dry.status === 0 && /dry run OK/.test(dry.out), dry.out.slice(-1500));
  check('dry run reports the orphan chat as skipped', /chats\s+4 ->\s+3\s+\(1 orphan row\(s\) skipped\)/.test(dry.out), dry.out.split('\n').find((l) => /\schats\s/.test(l)));
  const db = require('../db');
  check('dry run wrote nothing to PostgreSQL', Number((await db.one('SELECT COUNT(*) AS c FROM users')).c) === 0 && Number((await db.one('SELECT COUNT(*) AS c FROM messages')).c) === 0);
  check('dry run left app.db in place', fs.existsSync(SQLITE_FILE) && !fs.existsSync(`${SQLITE_FILE}.migrated-to-pg`));

  // ----- First boot: automatic import -----
  const { ready } = require('../index.js');
  const port = await ready;
  BASE = `http://127.0.0.1:${port}`;
  console.log(`\n--- smoke-pg-migration against ${BASE} (data dir ${DATA_DIR}) ---\n`);

  check('app.db renamed to app.db.migrated-to-pg after the import', !fs.existsSync(SQLITE_FILE) && fs.existsSync(`${SQLITE_FILE}.migrated-to-pg`), fs.readdirSync(DATA_DIR));
  check('no -wal / -shm left under the old name', !fs.existsSync(`${SQLITE_FILE}-wal`) && !fs.existsSync(`${SQLITE_FILE}-shm`), fs.readdirSync(DATA_DIR));

  const pgCounts = {};
  for (const table of Object.keys(sqliteCounts)) pgCounts[table] = Number((await db.one(`SELECT COUNT(*) AS c FROM ${table}`)).c);
  const expected = { ...sqliteCounts, chats: sqliteCounts.chats - 1 };
  const mismatched = Object.keys(expected).filter((t) => expected[t] !== pgCounts[t]);
  check('row counts match per table (orphan chat skipped)', mismatched.length === 0, { mismatched, expected, pgCounts });
  check('no seed admin was created over the imported users', !(await db.one("SELECT 1 AS x FROM users WHERE email = 'seed-should-not-exist@example.test'")));
  check('no extra workspace was created', Number((await db.one('SELECT COUNT(*) AS c FROM workspaces')).c) === 2);

  // ----- Field-level spot checks -----
  const owner = await db.one("SELECT * FROM users WHERE id = 'user_owner'");
  check('user fields carried over (email, role, platform role, workspace, created_at)', owner?.email === 'owner@legacy.test' && owner.role === 'admin' && owner.platform_role === 'owner' && owner.workspace_id === WS_A && owner.created_at === NOW, owner);
  const fb = await db.one('SELECT * FROM devices WHERE id = ?', [DEV_FB]);
  // (channel_info_json is rewritten by the boot-time verification against the Graph stub.)
  check('device channel columns carried over', fb?.channel === 'messenger' && fb.page_id === '100000000000009' && fb.connection_type === 'manual' && fb.created_at === NOW + 5 && fb.workspace_id === WS_A, fb);
  check('plaintext legacy token sealed at rest after import', String(fb?.access_token || '').startsWith('enc:v1:') && !String(fb.access_token).includes('legacy-plain'), String(fb?.access_token).slice(0, 12));
  const { open } = require('../secretBox');
  check('sealed token still opens to the original value', open(fb.access_token) === 'legacy-plain-page-token' && open((await db.one('SELECT access_token FROM devices WHERE id = ?', [DEV_WA])).access_token) === 'legacy-wa-token');
  const wa = await db.one('SELECT * FROM wa_platform_settings WHERE id = 1');
  check('App Secret sealed at rest after import (was plaintext)', String(wa?.app_secret || '').startsWith('enc:v1:') && !String(wa.app_secret).includes(APP_SECRET), String(wa?.app_secret).slice(0, 12));
  check('wa settings flags carried over', wa.human_agent_enabled === 1 && wa.pages_login_config_id === '777' && wa.webhook_verify_token === 'verify-me', wa);
  const chat = await db.one("SELECT * FROM chats WHERE device_id = ? AND chat_id = '6281300000001@c.us'", [DEV_WA]);
  check('chat flags and JSON columns carried over', chat?.opted_out === 1 && chat.custom_name === 1 && chat.needs_human === 1 && JSON.parse(chat.tags_json).join() === 'vip,cod' && chat.assigned_user_id === 'user_agent' && chat.ai_no_answer_streak === 1, chat);
  const bc = await db.one("SELECT delay_min, delay_max, finished_at FROM broadcasts WHERE id = '1765000000000123'");
  check('REAL and BIGINT values keep their value (delay 1.5 / 3.25)', bc?.delay_min === 1.5 && bc.delay_max === 3.25 && bc.finished_at === NOW + 10, bc);
  const item = await db.one("SELECT confidence FROM import_items WHERE id = 'ii_legacy'");
  check('import item confidence 0.87', item?.confidence === 0.87, item);
  const failedMsg = await db.one("SELECT ack, error_json FROM messages WHERE id = 'wamid.out1'");
  check('negative ack and error_json carried over', failedMsg?.ack === -1 && JSON.parse(failedMsg.error_json).code === 131026, failedMsg);
  const fields = await db.one("SELECT fields_text FROM knowledge_entries WHERE id = 'ke_gamis'");
  check('imported knowledge entries were indexed for search', /navy/.test(fields?.fields_text || ''), fields);

  // ----- Through the API -----
  const login = await api('POST', '/api/auth/login', { body: { email: 'owner@legacy.test', password: 'legacy-owner-password' } });
  const token = login.data?.token;
  check('imported user logs in with the imported password hash', login.status === 200 && token && login.data?.workspace?.id === WS_A && login.data?.platformRole === 'owner', login);
  const loginB = await api('POST', '/api/auth/login', { body: { email: 'admin-b@legacy.test', password: 'legacy-owner-password' } });
  check('imported suspended workspace keeps its status', loginB.status === 200 && loginB.data?.workspace?.status === 'suspended', loginB.data?.workspace);
  const devices = await api('GET', '/api/device/list', { token });
  check('both imported channels are loaded', devices.status === 200 && devices.data?.length === 2 && devices.data.some((d) => d.id === DEV_WA && d.status === 'connected'), devices.data);
  const msgs = await api('GET', `/api/chats/${encodeURIComponent('6281300000001@c.us')}/messages?deviceId=${DEV_WA}`, { token });
  check('messages of the same second keep their SQLite order', msgs.status === 200 && (msgs.data || []).map((m) => m.id).join(',') === 'wamid.c,wamid.a,wamid.b', (msgs.data || []).map((m) => m.id));
  const chats = await api('GET', `/api/chats?deviceId=${DEV_WA}`, { token });
  const rina = (chats.data || []).find((c) => c.id === '6281300000001@c.us');
  check('chat served with its imported state', rina?.optedOut === true && rina.needsHuman === true && rina.tags?.includes('vip') && rina.pipeline?.pipelineId === 'pipeline_legacy', rina);
  const search = await api('GET', `/api/knowledge/search?q=${encodeURIComponent('gamis navy ready?')}`, { token });
  check('knowledge search finds the imported entry', search.status === 200 && search.data?.[0]?.id === 'ke_gamis', search.data);
  const aiSettings = await api('GET', '/api/ai-settings', { token });
  check('AI key decrypts after the import', aiSettings.data?.apiKey === 'sk-legacy-key' && aiSettings.data?.model === 'legacy-model', aiSettings.data && { model: aiSettings.data.model });
  const waPublic = await api('GET', '/api/whatsapp-settings', { token });
  check('WhatsApp settings report the App Secret as set (never returned)', waPublic.data?.hasAppSecret === true && !JSON.stringify(waPublic.data).includes(APP_SECRET), waPublic.data);

  // Webhook signature uses the decrypted App Secret.
  const payload = {
    object: 'whatsapp_business_account',
    entry: [{ id: '9001', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: '1111' }, contacts: [{ profile: { name: 'Rina' }, wa_id: '6281300000001' }], messages: [{ from: '6281300000001', id: 'wamid.after.import', timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'halo lagi' } }] } }] }]
  };
  const raw = JSON.stringify(payload);
  const sign = (secret) => `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
  const bad = await api('POST', '/api/whatsapp/webhook', { raw, headers: { 'X-Hub-Signature-256': sign('wrong-secret') } });
  check('webhook with a wrong signature is rejected (401)', bad.status === 401, bad.status);
  const good = await api('POST', '/api/whatsapp/webhook', { raw, headers: { 'X-Hub-Signature-256': sign(APP_SECRET) } });
  check('webhook signed with the imported App Secret is accepted (200)', good.status === 200, good.status);
  await sleep(900);

  // ----- Sequences continue after the imported maximum -----
  const newMsg = await db.one("SELECT row_seq FROM messages WHERE id = 'wamid.after.import'");
  const maxImportedSeq = Number((await db.one("SELECT MAX(row_seq) AS m FROM messages WHERE id <> 'wamid.after.import'")).m);
  check('new message row_seq follows the imported ones', newMsg && Number(newMsg.row_seq) === maxImportedSeq + 1, { newMsg, maxImportedSeq });
  const step = await db.one("INSERT INTO agent_steps (run_id, seq, kind) VALUES ('run_legacy', 3, 'model') RETURNING id");
  check('agent_steps id continues at max+1 (8)', Number(step?.id) === 8, step);
  const log = await db.one("INSERT INTO auto_responder_logs (rule_id, device_id, user_chat_id, day_key, timestamp) VALUES ('ar_legacy', ?, 'x@c.us', 'd', 1) RETURNING id", [DEV_WA]);
  check('auto_responder_logs id continues at max+1 (51)', Number(log?.id) === 51, log);

  // ----- Backup round trip on PostgreSQL -----
  const { createBackupSql, restoreBackupSql } = require('../backupManager');
  const dump = await createBackupSql();
  check('backup dump has no plaintext secrets and no search vector', !dump.includes(APP_SECRET) && !dump.includes('sk-legacy-key') && !dump.includes('search_tsv'));
  await db.run("UPDATE chats SET notes = 'changed after backup' WHERE chat_id = '6281300000001@c.us'");
  await restoreBackupSql(dump);
  const restored = await db.one("SELECT notes FROM chats WHERE chat_id = '6281300000001@c.us'");
  const restoredCounts = Number((await db.one('SELECT COUNT(*) AS c FROM messages')).c);
  check('restore brings back the dumped rows', restored?.notes === 'Pelanggan lama' && restoredCounts === expected.messages + 1, { restored, restoredCounts });
  const stepAfterRestore = await db.one("INSERT INTO agent_steps (run_id, seq, kind) VALUES ('run_legacy', 4, 'model') RETURNING id");
  check('sequences continue after a restore', Number(stepAfterRestore?.id) === 9, stepAfterRestore);
  const waAfterRestore = await db.one('SELECT app_secret FROM wa_platform_settings WHERE id = 1');
  check('App Secret sealed at rest after a restore', String(waAfterRestore?.app_secret).startsWith('enc:v1:') && open(waAfterRestore.app_secret) === APP_SECRET);
  const legacyDump = `-- CRM WA Backup v1\nPRAGMA foreign_keys = OFF;\nBEGIN TRANSACTION;\nDELETE FROM "users";\nINSERT INTO "users" ("id", "email", "name", "password_hash", "created_at", "updated_at") VALUES ('u1', 'x@y.z', 'X', 'h', 1, 2);\nCOMMIT;\n`;
  check('a backup carrying other SQL is refused', await restoreBackupSql(`${legacyDump}DROP TABLE users;\n`).then(() => false, (e) => /unsupported statement/i.test(e.message)));

  // ----- Later boots never import again -----
  const before = {};
  for (const t of ['users', 'devices', 'chats', 'messages', 'knowledge_entries', 'workspaces']) before[t] = Number((await db.one(`SELECT COUNT(*) AS c FROM ${t}`)).c);
  const second = runNode(['-e', BOOT_AGAIN]);
  const secondCounts = JSON.parse((second.out.match(/COUNTS (.*)/) || [])[1] || 'null');
  check('second boot starts and does not import again', second.status === 0 && !/importing .*app\.db/.test(second.out) && JSON.stringify(secondCounts) === JSON.stringify(before), { status: second.status, before, secondCounts, out: second.out.slice(-600) });
  fs.copyFileSync(`${SQLITE_FILE}.migrated-to-pg`, SQLITE_FILE);
  const third = runNode(['-e', BOOT_AGAIN]);
  const thirdCounts = JSON.parse((third.out.match(/COUNTS (.*)/) || [])[1] || 'null');
  check('an app.db next to a non-empty database is left alone (warned, not imported)', third.status === 0 && /already has data: not importing/.test(third.out) && fs.existsSync(SQLITE_FILE) && JSON.stringify(thirdCounts) === JSON.stringify(before), { status: third.status, thirdCounts, out: third.out.slice(-600) });

  console.log(`\n${passes} passed, ${failures} failed`);
  return failures;
}

main()
  .then(async (failed) => {
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* Windows may still hold files */ }
    if (testPg) await testPg.exit(failed ? 1 : 0);
    else process.exit(failed ? 1 : 0);
  })
  .catch(async (error) => {
    console.error('smoke-pg-migration crashed:', error);
    if (testPg) await testPg.exit(1);
    else process.exit(1);
  });
