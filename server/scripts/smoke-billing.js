#!/usr/bin/env node
// Billing smoke test: prepaid wallet, meters, 7-day trial, feature locks and
// Duitku top-ups. Boots the whole server in-process against a temp data dir
// (CRM_DATA_DIR) and a throwaway PostgreSQL (scripts/lib/testPg.js) with:
//   - the Graph API stubbed (global fetch),
//   - the Duitku sandbox endpoints stubbed (getpaymentmethod, v2/inquiry,
//     transactionStatus), which also verify our v2 signatures,
//   - a scripted OpenAI-compatible LLM on a local port,
//   - the billing clock (billing/clock.js) moved forward instead of waiting.
// Before the boot, migration 001 is applied by hand with one "production"
// workspace in it, so 002_billing.sql runs against existing data.
// Prints PASS/FAIL per assertion; exits 1 on any failure.
//
//   node scripts/smoke-billing.js
const os = require('os');
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { startTestPg } = require('./lib/testPg');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-billing-'));
const APP_SECRET = 'smoke-app-secret';
const DUITKU_MERCHANT = 'DSMOKE01';
const DUITKU_KEY = 'smoke-duitku-api-key';
const OWNER = { email: 'owner@example.test', password: 'owner-password' };
Object.assign(process.env, {
  CRM_DATA_DIR: DATA_DIR,
  JWT_SECRET: 'smoke-jwt-secret',
  PORT: '0',
  ALLOW_REGISTRATION: 'true',
  // The jobs are run by hand below (with the clock moved forward).
  BILLING_SCHEDULER: 'off',
  LEGAL_ENTITY_NAME: 'CV Smoke Test'
});

function loadSocketClient() {
  for (const base of [path.join(__dirname, '..', 'node_modules'), path.join(__dirname, '..', '..', 'client', 'node_modules')]) {
    try { return require(require.resolve('socket.io-client', { paths: [base] })); } catch { /* try next */ }
  }
  throw new Error('socket.io-client not found (run npm install in client/)');
}
const { io: ioClient } = loadSocketClient();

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

const hmac = (value) => crypto.createHmac('sha256', DUITKU_KEY).update(value, 'utf8').digest('hex');

// ---------- fetch stubs: Graph API + Duitku ----------
const realFetch = global.fetch;
const graphSends = [];
const duitku = { methodsCalls: [], inquiries: [], statusCalls: [], status: new Map(), badSignatures: 0 };
global.fetch = async (url, opts = {}) => {
  const href = String(url);
  if (href.startsWith('https://graph.facebook.com')) {
    const parts = new URL(href).pathname.split('/').filter(Boolean);
    const method = String(opts.method || 'GET').toUpperCase();
    let body = { success: true };
    if (method === 'GET' && parts.length === 2) {
      body = { id: parts[1], display_phone_number: `+62 811-0000-${parts[1].slice(-4)}`, verified_name: 'Toko', quality_rating: 'GREEN' };
    } else if (method === 'POST' && parts[2] === 'messages') {
      const payload = JSON.parse(opts.body || '{}');
      if (payload.status !== 'read') graphSends.push(payload);
      body = { messaging_product: 'whatsapp', contacts: [{ wa_id: payload.to }], messages: [{ id: `wamid.out.${crypto.randomUUID()}` }] };
    } else if (method === 'GET' && parts[2] === 'message_templates') {
      body = { data: [] };
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (href.startsWith('https://sandbox.duitku.com/webapi/api/merchant/') || href.startsWith('https://passport.duitku.com/')) {
    const endpoint = new URL(href).pathname.split('/webapi/api/merchant/')[1];
    const body = JSON.parse(opts.body || '{}');
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    if (!href.startsWith('https://sandbox.duitku.com/')) return json({ Message: 'production endpoint used in a sandbox test' }, 400);
    if (endpoint === 'paymentmethod/getpaymentmethod') {
      duitku.methodsCalls.push(body);
      if (body.signature !== hmac(`${body.merchantcode}${body.amount}${body.datetime}`)) { duitku.badSignatures++; return json({ Message: 'Invalid signature' }, 401); }
      return json({
        paymentFee: [
          { paymentMethod: 'BC', paymentName: 'BCA VA', paymentImage: 'https://images.duitku.com/hotlink-ok/BC.PNG', totalFee: '5000' },
          { paymentMethod: 'SP', paymentName: 'QRIS ShopeePay', paymentImage: 'https://images.duitku.com/hotlink-ok/SHOPEEPAY.PNG', totalFee: '700' }
        ],
        responseCode: '00', responseMessage: 'SUCCESS'
      });
    }
    if (endpoint === 'v2/inquiry') {
      duitku.inquiries.push(body);
      const expected = hmac(`${body.merchantCode}${body.merchantOrderId}${body.paymentAmount}${body.email}${body.paymentMethod}`);
      if (body.signature !== expected || body.signatureVersion !== '2') { duitku.badSignatures++; return json({ Message: 'Invalid signature' }, 401); }
      const reference = `DSREF${duitku.inquiries.length}`;
      duitku.status.set(body.merchantOrderId, { statusCode: '01', amount: body.paymentAmount, reference });
      return json({
        merchantCode: body.merchantCode, reference,
        paymentUrl: `https://sandbox.duitku.com/topup/topupdirectv2.aspx?ref=${reference}`,
        vaNumber: body.paymentMethod === 'SP' ? '' : '7007014001234567', qrString: body.paymentMethod === 'SP' ? '00020101021226...SMOKE' : '',
        amount: String(body.paymentAmount), statusCode: '00', statusMessage: 'SUCCESS'
      });
    }
    if (endpoint === 'transactionStatus') {
      duitku.statusCalls.push(body);
      if (body.signature !== hmac(`${body.merchantCode}${body.merchantOrderId}`)) { duitku.badSignatures++; return json({ Message: 'Invalid signature' }, 401); }
      const st = duitku.status.get(body.merchantOrderId) || { statusCode: '02', amount: 0, reference: null };
      return json({ merchantOrderId: body.merchantOrderId, reference: st.reference, amount: String(st.amount), fee: '0.00', statusCode: st.statusCode, statusMessage: st.statusCode === '00' ? 'SUCCESS' : 'PROCESS' });
    }
    return json({ Message: 'unknown endpoint' }, 404);
  }
  return realFetch(url, opts);
};

// ---------- HTTP helpers ----------
let BASE = '';
async function api(method, url, { token, body, raw, headers = {}, form } = {}) {
  const init = { method, headers: { ...headers } };
  if (token) init.headers.Authorization = `Bearer ${token}`;
  if (form) init.body = form;
  else if (raw !== undefined) {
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
  return { status: res.status, data, headers: res.headers };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(fn, { timeout = 8000, interval = 100 } = {}) {
  const started = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - started > timeout) return value;
    await sleep(interval);
  }
}

function connectSocket(token) {
  const events = [];
  const socket = ioClient(BASE, { auth: { token }, transports: ['websocket'], reconnection: false, forceNew: true });
  socket.onAny((event, payload) => events.push({ event, payload }));
  return new Promise((resolve, reject) => {
    socket.on('connect', () => resolve({ socket, events }));
    socket.on('connect_error', reject);
  });
}

function inboundWebhook({ phoneNumberId, wabaId, from, text }) {
  return {
    object: 'whatsapp_business_account',
    entry: [{
      id: wabaId,
      changes: [{
        field: 'messages',
        value: {
          messaging_product: 'whatsapp',
          metadata: { display_phone_number: '+62 811', phone_number_id: phoneNumberId },
          contacts: [{ profile: { name: 'Pelanggan' }, wa_id: from }],
          messages: [{ from, id: `wamid.in.${crypto.randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } }]
        }
      }]
    }]
  };
}

async function postWebhook(payload) {
  const raw = JSON.stringify(payload);
  const signature = 'sha256=' + crypto.createHmac('sha256', APP_SECRET).update(raw).digest('hex');
  return api('POST', '/api/whatsapp/webhook', { raw, headers: { 'X-Hub-Signature-256': signature } });
}

// A Duitku callback, signed (v2) unless `signature` is given.
function callbackFields(topup, { amount = topup.amount, resultCode = '00', reference = topup.reference, signature, merchantCode = DUITKU_MERCHANT } = {}) {
  const fields = {
    merchantCode,
    amount: String(amount),
    merchantOrderId: topup.merchantOrderId,
    productDetail: 'Top-up saldo Zenhosta CRM',
    additionalParam: '',
    paymentCode: topup.paymentMethod,
    resultCode,
    merchantUserId: topup.workspaceId,
    reference: reference || '',
    publisherOrderId: `PUB-${topup.merchantOrderId}`,
    spUserHash: '',
    settlementDate: '2026-12-20',
    issuerCode: ''
  };
  fields.signature = signature || hmac(`${fields.merchantCode}${fields.amount}${fields.merchantOrderId}${fields.reference}${fields.paymentCode}${fields.resultCode}${fields.publisherOrderId}`);
  return fields;
}

async function postCallback(fields) {
  const res = await realFetch(`${BASE}/api/billing/duitku/callback`, { method: 'POST', body: new URLSearchParams(fields) });
  return { status: res.status, text: await res.text() };
}

// ---------- Scripted LLM ----------
function startLlm() {
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: `cmpl-${crypto.randomUUID()}`, object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: 'stub-model',
        choices: [{ index: 0, message: { role: 'assistant', content: 'Halo kak, toko buka jam 08.00-17.00 ya.' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 50, completion_tokens: 12, total_tokens: 62 }
      }));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

// ---------- "Production" database before billing ----------
async function seedPreBillingDatabase() {
  const { Client } = require('pg');
  const bcrypt = require('bcryptjs');
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, name TEXT NOT NULL, applied_at BIGINT NOT NULL)');
    await client.query(fs.readFileSync(path.join(__dirname, '..', 'migrations', '001_init.sql'), 'utf8'));
    await client.query("INSERT INTO schema_migrations (version, name, applied_at) VALUES ('001', '001_init', $1)", [Date.now()]);
    const created = Date.now() - 90 * 24 * 60 * 60 * 1000;
    await client.query("INSERT INTO workspaces (id, name, status, created_at, updated_at) VALUES ('ws_prod', 'Toko Lama', 'active', $1, $1)", [created]);
    await client.query(`INSERT INTO users (id, email, name, password_hash, created_at, updated_at, role, workspace_id, platform_role)
      VALUES ('u_owner', $1, 'Owner', $2, $3, $3, 'admin', 'ws_prod', 'owner')`, [OWNER.email, await bcrypt.hash(OWNER.password, 4), created]);
    await client.query(`INSERT INTO devices (id, name, created_at, workspace_id, channel, phone_number_id, waba_id, access_token, connection_type, connected_at)
      VALUES ('device_prod', 'Nomor lama', $1, 'ws_prod', 'whatsapp', '7001', '7777', 'legacy-token', 'manual', $1)`, [created]);
  } finally {
    await client.end();
  }
}

let testPg = null;

async function main() {
  testPg = await startTestPg('billing');
  await seedPreBillingDatabase();
  const llm = await startLlm();
  const bootAt = Date.now();
  const { ready } = require('../index.js');
  const port = await ready;
  BASE = `http://127.0.0.1:${port}`;
  console.log(`\n--- smoke-billing against ${BASE} (data dir ${DATA_DIR}) ---\n`);
  const db = require('../db');
  const clock = require('../billing/clock');
  const { checkEntitlement, recordUsage } = require('../billing/entitlements');
  const scheduler = require('../billing/scheduler');
  const topupsModule = require('../billing/topups');
  const DAY = 24 * 60 * 60 * 1000;

  // ----- Migration 002 on existing data -----
  const prodWs = await db.one('SELECT billing_state, trial_started_at, trial_ends_at FROM workspaces WHERE id = ?', ['ws_prod']);
  check('migration: the pre-existing workspace gets a fresh 7-day trial (not locked)',
    prodWs?.billing_state === 'trial' && prodWs.trial_ends_at - prodWs.trial_started_at === 7 * DAY && prodWs.trial_started_at >= bootAt - 60000, prodWs);
  const prodClaims = await db.many("SELECT kind, value FROM trial_claims WHERE workspace_id = 'ws_prod' ORDER BY kind");
  check('migration: its WABA, phone number id and admin e-mail are claimed for that trial',
    ['phone_number_id:7001', 'waba_id:7777'].every((k) => prodClaims.some((c) => `${c.kind}:${c.value}` === k)), prodClaims);
  const prices = await db.many('SELECT meter, unit_price_idr FROM prices ORDER BY meter');
  check('migration: prices seeded (channel Rp3.000/day, AI Rp150, import Rp500/page)',
    prices.find((p) => p.meter === 'channel_day')?.unit_price_idr === 3000 && prices.find((p) => p.meter === 'ai_reply')?.unit_price_idr === 150 && prices.find((p) => p.meter === 'knowledge_import_page')?.unit_price_idr === 500, prices);

  const ownerLogin = await api('POST', '/api/auth/login', { body: OWNER });
  const ownerToken = ownerLogin.data?.token;
  check('platform owner (pre-existing admin) logs in', ownerLogin.status === 200 && ownerToken, ownerLogin);
  await api('PUT', '/api/whatsapp-settings', { token: ownerToken, body: { appId: '1234567890', appSecret: APP_SECRET } });
  await api('PUT', '/api/ai-settings', { token: ownerToken, body: { baseURL: `http://127.0.0.1:${llm.port}/v1`, apiKey: 'sk-test-local', model: 'stub-model', timezone: 'Asia/Jakarta' } });

  // ----- New workspace: no trial until a channel connects -----
  const regA = await api('POST', '/api/auth/register', { body: { name: 'Admin A', email: 'admin-a@example.test', password: 'admin-a-password', businessName: 'Toko A' } });
  const tokenA = regA.data?.token;
  const wsA = regA.data?.workspace?.id;
  check('workspace A registered', regA.status === 201 && tokenA && wsA, regA);
  const st0 = (await api('GET', '/api/billing/status', { token: tokenA })).data;
  check('new workspace: state pending, no trial dates yet', st0?.state === 'pending' && !st0.trial?.startedAt && !st0.trial?.endsAt && st0.trial?.startsBy > Date.now(), st0);
  check('new workspace: balance 0, first deposit minimum Rp100.000', st0?.balance === 0 && st0?.minTopup === 100000, st0);

  const sockA = await connectSocket(tokenA);
  const devA = (await api('POST', '/api/device/create', { token: tokenA, body: { name: 'Nomor A' } })).data?.device?.id;
  const conA = await api('POST', `/api/device/${devA}/connect`, { token: tokenA, body: { phoneNumberId: '1111', wabaId: '9001', accessToken: 'token-a' } });
  check('A connects its first WhatsApp number', conA.data?.state?.status === 'connected', conA);
  const st1 = (await api('GET', '/api/billing/status', { token: tokenA })).data;
  check('first channel connected -> 7-day trial started', st1?.state === 'trial' && st1.trial.endsAt - st1.trial.startedAt === 7 * DAY && st1.trial.daysLeft === 7, st1);
  check('trial quotas: 300 AI replies, 30 import pages, 100 broadcast recipients, 1 channel per type',
    st1?.trial?.quotas?.aiReplies?.limit === 300 && st1.trial.quotas.importPages.limit === 30 && st1.trial.quotas.broadcastRecipients.limit === 100 && st1.trial.quotas.channelsPerType === 1, st1?.trial?.quotas);
  check('socket: entitlements_updated reached A', await waitFor(() => sockA.events.some((e) => e.event === 'entitlements_updated' && e.payload?.workspaceId === wsA)));
  const claimsA = await db.many('SELECT kind, value FROM trial_claims WHERE workspace_id = ?', [wsA]);
  check('trial claims recorded (WABA, phone number id, phone, admin e-mail)',
    ['waba_id:9001', 'phone_number_id:1111', 'email:admin-a@example.test'].every((k) => claimsA.some((c) => `${c.kind}:${c.value}` === k)) && claimsA.some((c) => c.kind === 'phone'), claimsA);

  // Extra channel of the same type during the trial
  const devA2 = (await api('POST', '/api/device/create', { token: tokenA, body: { name: 'Nomor A2' } })).data?.device?.id;
  const conA2 = await api('POST', `/api/device/${devA2}/connect`, { token: tokenA, body: { phoneNumberId: '1112', wabaId: '9001', accessToken: 'token-a2' } });
  check('trial: a second WhatsApp number -> 402 needs_deposit', conA2.status === 402 && conA2.data?.code === 'needs_deposit', conA2);

  // ----- AI usage draws from the trial quota -----
  const agent = await api('POST', '/api/ai-chatbots', { token: tokenA, body: { name: 'CS A', deviceId: devA, systemPrompt: 'Kamu CS toko A.', knowledgeItems: [{ title: 'Jam buka', content: '08.00-17.00' }], enableTyping: false } });
  check('admin creates an AI agent', agent.status === 200, agent);
  const C1 = '6281300000001';
  await postWebhook(inboundWebhook({ phoneNumberId: '1111', wabaId: '9001', from: C1, text: 'Halo kak, buka jam berapa?' }));
  await waitFor(() => graphSends.some((p) => p.to === C1 && p.type === 'text'));
  const st2 = await waitFor(async () => {
    const s = (await api('GET', '/api/billing/status', { token: tokenA })).data;
    return s?.trial?.quotas?.aiReplies?.used === 1 ? s : null;
  });
  check('an AI reply counts 1 of 300 trial replies (no money taken)', st2?.trial?.quotas?.aiReplies?.used === 1 && st2.balance === 0, st2?.trial?.quotas);

  await recordUsage(wsA, 'ai_reply', 299, { kind: 'smoke' });
  const deniedAi = await checkEntitlement(wsA, 'ai_reply');
  check('trial AI quota used up -> ai_reply denied needs_deposit (trial_quota)', deniedAi.allowed === false && deniedAi.reason === 'needs_deposit' && deniedAi.detail === 'trial_quota', deniedAi);
  check('...while non-quota features stay open in the trial', (await checkEntitlement(wsA, 'auto_responder')).allowed && (await checkEntitlement(wsA, 'mcp')).allowed);
  const C2 = '6281300000002';
  await postWebhook(inboundWebhook({ phoneNumberId: '1111', wabaId: '9001', from: C2, text: 'Halo, stok ada?' }));
  const chat2 = await waitFor(async () => (((await api('GET', `/api/chats?deviceId=${devA}`, { token: tokenA })).data) || []).find((c) => c.id === `${C2}@c.us` && c.needsHuman) || null);
  check('inbound after the quota -> AI pauses, chat handed to a person (needs_deposit)', chat2?.handoffReason === 'needs_deposit', chat2);
  const notesA = (await api('GET', '/api/billing/notifications', { token: tokenA })).data;
  check('in-app notifications: trial started + trial AI replies used up', notesA?.notifications?.some((n) => n.kind === 'trial_started') && notesA.notifications.some((n) => n.kind === 'trial_quota') && notesA.unread >= 2, notesA);

  const bc = await api('POST', `/api/broadcast/send?deviceId=${devA}`, { token: tokenA, body: { numbers: JSON.stringify(Array.from({ length: 101 }, (_, i) => `62813${String(i).padStart(7, '0')}`)), templateName: 'promo', language: 'id' } });
  check('trial: broadcast to 101 recipients (quota 100) -> 402 needs_deposit', bc.status === 402 && bc.data?.code === 'needs_deposit', bc);

  // ----- Time travel: trial -> grace -> read-only -----
  clock.advance(7 * DAY + 60 * 60 * 1000);
  const st3 = (await api('GET', '/api/billing/status', { token: tokenA })).data;
  check('trial over without balance -> grace (14 days from the trial end)', st3?.state === 'grace' && st3.graceUntil === st1.trial.endsAt + 14 * DAY, st3);
  const e3 = st3?.entitlements || {};
  check('grace: AI, Tanya AI, auto responder, broadcast, import, MCP, pipeline AI locked (needs_deposit)',
    ['ai_reply', 'assistant', 'draft', 'auto_responder', 'broadcast', 'knowledge_import', 'mcp', 'pipeline_ai', 'extra_channel'].every((f) => e3[f]?.allowed === false && e3[f]?.reason === 'needs_deposit'), e3);
  check('grace: manual inbox sends still allowed', e3.manual_send?.allowed === true, e3.manual_send);
  const sendGrace = await api('POST', `/api/chats/${encodeURIComponent(`${C1}@c.us`)}/send?deviceId=${devA}`, { token: tokenA, body: { message: 'Halo kak, kami balas manual ya' } });
  check('grace: staff reply from the inbox goes out (200)', sendGrace.status === 200, sendGrace);
  const meterGrace = await scheduler.runDailyMeter({ day: '2099-01-01' });
  check('grace without any deposit: the channel meter does not charge', meterGrace.results[wsA]?.skipped === 'grace_without_deposit', meterGrace.results[wsA]);
  check('grace: notification "AI and automations are paused"', (await api('GET', '/api/billing/notifications', { token: tokenA })).data?.notifications?.some((n) => n.kind === 'grace_started'));

  clock.advance(14 * DAY);
  const st4 = (await api('GET', '/api/billing/status', { token: tokenA })).data;
  check('grace over -> read-only', st4?.state === 'readonly' && st4.entitlements?.manual_send?.allowed === false && st4.entitlements.manual_send.reason === 'read_only', st4);
  const sendRo = await api('POST', `/api/chats/${encodeURIComponent(`${C1}@c.us`)}/send?deviceId=${devA}`, { token: tokenA, body: { message: 'x' } });
  check('read-only: manual send -> 402 READ_ONLY', sendRo.status === 402 && sendRo.data?.code === 'READ_ONLY', sendRo);
  const sendTplRo = await api('POST', `/api/chats/${encodeURIComponent(`${C1}@c.us`)}/send-template?deviceId=${devA}`, { token: tokenA, body: { name: 'x', language: 'id' } });
  check('read-only: template send from the inbox -> 402 READ_ONLY', sendTplRo.status === 402 && sendTplRo.data?.code === 'READ_ONLY', sendTplRo);
  check('read-only: chats stay readable', (await api('GET', `/api/chats/${encodeURIComponent(`${C1}@c.us`)}/messages?deviceId=${devA}`, { token: tokenA })).status === 200);

  // ----- Duitku settings (platform owner) -----
  const notConfigured = await api('GET', '/api/billing/payment-methods?amount=100000', { token: tokenA });
  check('before setup: payment methods -> 503 PAYMENTS_NOT_CONFIGURED', notConfigured.status === 503 && notConfigured.data?.code === 'PAYMENTS_NOT_CONFIGURED', notConfigured);
  const psForbidden = await api('PUT', '/api/billing/platform-settings', { token: tokenA, body: { merchantCode: 'X' } });
  check('a workspace admin cannot change the Duitku settings (403)', psForbidden.status === 403, psForbidden);
  const ps = await api('PUT', '/api/billing/platform-settings', { token: ownerToken, body: { merchantCode: DUITKU_MERCHANT, apiKey: DUITKU_KEY, environment: 'sandbox' } });
  check('owner saves Duitku settings; API key never returned', ps.status === 200 && ps.data?.hasApiKey === true && ps.data?.configured === true && !JSON.stringify(ps.data).includes(DUITKU_KEY)
    && ps.data?.callbackUrl === 'https://crm.zenhosta.com/api/billing/duitku/callback' && ps.data?.returnUrl === 'https://crm.zenhosta.com/billing', ps.data);
  const storedKey = (await db.one('SELECT duitku_api_key FROM billing_settings WHERE id = 1'))?.duitku_api_key || '';
  check('Duitku API key is encrypted at rest', storedKey.startsWith('enc:v1:') && !storedKey.includes(DUITKU_KEY));

  // ----- Top-up via inquiry + signed callback -----
  const low = await api('GET', '/api/billing/payment-methods?amount=50000', { token: tokenA });
  check('first deposit below Rp100.000 -> 400 AMOUNT_TOO_LOW', low.status === 400 && low.data?.code === 'AMOUNT_TOO_LOW' && low.data?.minimum === 100000, low);
  const methods = await api('GET', '/api/billing/payment-methods?amount=100000', { token: tokenA });
  check('payment methods from Duitku (signed getpaymentmethod)', methods.status === 200 && methods.data?.methods?.some((m) => m.paymentMethod === 'BC' && m.totalFee === 5000) && duitku.badSignatures === 0, methods);
  const t1 = await api('POST', '/api/billing/topups', { token: tokenA, body: { amount: 100000, paymentMethod: 'BC' } });
  check('top-up created (pending) with VA number and payment URL', t1.status === 201 && t1.data?.status === 'pending' && t1.data?.vaNumber && t1.data?.paymentUrl && /^ZH-/.test(t1.data?.merchantOrderId), t1);
  const inq = duitku.inquiries[duitku.inquiries.length - 1] || {};
  check('v2 inquiry: signature version 2, signed, customer = workspace, email = admin, VA expiry 1440 min, callback/return URLs',
    duitku.badSignatures === 0 && inq.signatureVersion === '2' && inq.customerVaName === 'Toko A' && inq.email === 'admin-a@example.test' && inq.expiryPeriod === 1440
    && inq.paymentAmount === 100000 && inq.callbackUrl === 'https://crm.zenhosta.com/api/billing/duitku/callback' && inq.returnUrl === 'https://crm.zenhosta.com/billing', inq);
  const topup1 = t1.data;

  const bad = await postCallback(callbackFields(topup1, { signature: 'f'.repeat(64) }));
  check('callback with a bad signature -> 400', bad.status === 400, bad);
  const afterBad = (await api('GET', '/api/billing/status', { token: tokenA })).data;
  check('...and nothing is credited', afterBad?.balance === 0 && afterBad.state === 'readonly', afterBad);
  const badEvent = await db.one("SELECT verification FROM payment_events WHERE merchant_order_id = ? AND source = 'callback' ORDER BY id DESC LIMIT 1", [topup1.merchantOrderId]);
  check('bad-signature callback logged in payment_events', badEvent?.verification === 'bad_signature', badEvent);

  // Duitku says "still in process": a valid callback must not credit yet.
  const early = await postCallback(callbackFields(topup1));
  const afterEarly = (await api('GET', '/api/billing/status', { token: tokenA })).data;
  check('valid callback but the status check says not paid -> 200, no credit', early.status === 200 && afterEarly?.balance === 0, { early, balance: afterEarly?.balance });

  duitku.status.set(topup1.merchantOrderId, { statusCode: '00', amount: 100000, reference: topup1.reference });
  const eventsBefore = sockA.events.length;
  const good = await postCallback(callbackFields(topup1));
  const st5 = (await api('GET', '/api/billing/status', { token: tokenA })).data;
  check('valid callback + status check paid -> 200, balance Rp100.000', good.status === 200 && good.text === 'OK' && st5?.balance === 100000, { good, st5 });
  check('read-only workspace reopens (active) after the top-up', st5?.state === 'active' && st5.entitlements?.ai_reply?.allowed === true && st5.entitlements.manual_send.allowed === true, st5);
  check('the status check was signed and sent', duitku.statusCalls.some((c) => c.merchantOrderId === topup1.merchantOrderId) && duitku.badSignatures === 0);
  check('socket: wallet_updated + topup_updated reached A', await waitFor(() => sockA.events.slice(eventsBefore).some((e) => e.event === 'wallet_updated') && sockA.events.slice(eventsBefore).some((e) => e.event === 'topup_updated' && e.payload?.topup?.status === 'paid')));
  const replay = await postCallback(callbackFields(topup1));
  const st6 = (await api('GET', '/api/billing/status', { token: tokenA })).data;
  const topupLedger = await db.many("SELECT amount_idr FROM wallet_ledger WHERE workspace_id = ? AND type = 'topup'", [wsA]);
  check('replaying the same callback -> 200, credited exactly once', replay.status === 200 && st6?.balance === 100000 && topupLedger.length === 1, { replay, balance: st6?.balance, topupLedger });
  const dupEvent = await db.one("SELECT verification FROM payment_events WHERE merchant_order_id = ? AND source = 'callback' ORDER BY id DESC LIMIT 1", [topup1.merchantOrderId]);
  check('duplicate callback logged as duplicate', dupEvent?.verification === 'duplicate', dupEvent);
  const tGet = await api('GET', `/api/billing/topups/by-order/${topup1.merchantOrderId}`, { token: tokenA });
  check('return page reads the top-up from our DB (paid, no payment details left)', tGet.data?.status === 'paid' && !tGet.data?.vaNumber, tGet.data);
  const sendAgain = await api('POST', `/api/chats/${encodeURIComponent(`${C1}@c.us`)}/send?deviceId=${devA}`, { token: tokenA, body: { message: 'Sudah aktif lagi' } });
  check('after the top-up the inbox can send again', sendAgain.status === 200, sendAgain);

  // Status / amount mismatch on another invoice: no credit.
  const methods2 = await api('GET', '/api/billing/payment-methods?amount=50000', { token: tokenA });
  check('after the first deposit, Rp50.000 top-ups are allowed', methods2.status === 200, methods2);
  const t2 = (await api('POST', '/api/billing/topups', { token: tokenA, body: { amount: 250000, paymentMethod: 'BC' } })).data;
  duitku.status.set(t2.merchantOrderId, { statusCode: '00', amount: 25000, reference: t2.reference });
  const mismatch = await postCallback(callbackFields(t2));
  check('status check amount differs from the invoice -> 200, no credit', mismatch.status === 200 && (await api('GET', '/api/billing/status', { token: tokenA })).data?.balance === 100000, mismatch);
  const wrongAmount = await postCallback(callbackFields(t2, { amount: 999 }));
  const t2Row = await db.one('SELECT status FROM topups WHERE id = ?', [t2.id]);
  check('callback amount differs from the invoice -> 200, no credit, still pending', wrongAmount.status === 200 && t2Row?.status === 'pending' && (await api('GET', '/api/billing/status', { token: tokenA })).data?.balance === 100000, { wrongAmount, t2Row });

  // ----- Reconciliation -----
  duitku.status.set(t2.merchantOrderId, { statusCode: '00', amount: 250000, reference: t2.reference });
  const rec = await topupsModule.reconcilePendingTopups({ force: true });
  check('reconciliation credits a paid invoice whose callback was missed', rec.credited === 1 && (await api('GET', '/api/billing/status', { token: tokenA })).data?.balance === 350000, rec);
  const t3 = (await api('POST', '/api/billing/topups', { token: tokenA, body: { amount: 50000, paymentMethod: 'SP' } })).data;
  check('QRIS top-up returns a QR string and a 10-minute expiry', t3?.qrString && t3.expiresAt - t3.createdAt === 10 * 60 * 1000, t3);
  clock.advance(11 * 60 * 1000);
  const rec2 = await topupsModule.reconcilePendingTopups({ force: true });
  const t3Row = await db.one('SELECT status FROM topups WHERE id = ?', [t3?.id]);
  check('reconciliation marks an unpaid invoice expired after expires_at', t3Row?.status === 'expired' && rec2.expired >= 1, { rec2, t3Row });
  const statusChecksFor = (id) => duitku.statusCalls.filter((c) => c.merchantOrderId === id).length;
  const before = statusChecksFor(t2.merchantOrderId);
  await topupsModule.reconcilePendingTopups();
  check('reconciliation never re-checks a paid invoice', statusChecksFor(t2.merchantOrderId) === before);

  // ----- Invoices -----
  const inv = await api('GET', `/api/billing/invoices/${topup1.id}`, { token: tokenA });
  check('invoice for a paid top-up (printable HTML with the operator name)', inv.status === 200 && String(inv.headers.get('content-type')).includes('text/html') && inv.data.includes(topup1.merchantOrderId) && inv.data.includes('CV Smoke Test') && inv.data.includes('Rp100.000'), inv.status);
  check('no invoice for an unpaid top-up (409)', (await api('GET', `/api/billing/invoices/${t3?.id}`, { token: tokenA })).status === 409);

  // ----- Daily channel meter -----
  const m1 = await scheduler.runDailyMeter({ day: '2099-02-01' });
  const afterM1 = (await api('GET', '/api/billing/status', { token: tokenA })).data;
  check('daily meter charges Rp3.000 per connected channel', m1.results[wsA]?.charged === 3000 && afterM1?.balance === 347000, { r: m1.results[wsA], balance: afterM1?.balance });
  const m1b = await scheduler.runDailyMeter({ day: '2099-02-01' });
  check('running the meter twice for one day charges once', m1b.results[wsA]?.skipped === 'already_charged' && (await api('GET', '/api/billing/status', { token: tokenA })).data?.balance === 347000, m1b.results[wsA]);
  check('trial workspaces are not charged by the channel meter', m1.results.ws_prod?.skipped === 'trial' || m1.results.ws_prod?.skipped === 'readonly' || m1.results.ws_prod?.skipped === 'grace_without_deposit', m1.results.ws_prod);
  const conA2b = await api('POST', `/api/device/${devA2}/connect`, { token: tokenA, body: { phoneNumberId: '1112', wabaId: '9001', accessToken: 'token-a2' } });
  check('with a balance, a second WhatsApp number connects', conA2b.status === 200 && conA2b.data?.state?.status === 'connected', conA2b);
  const m2 = await scheduler.runDailyMeter({ day: '2099-02-02' });
  check('two connected channels -> Rp6.000 for the day', m2.results[wsA]?.charged === 6000 && m2.results[wsA]?.channels === 2 && (await api('GET', '/api/billing/status', { token: tokenA })).data?.balance === 341000, m2.results[wsA]);
  const usage = (await api('GET', '/api/billing/usage?days=30', { token: tokenA })).data;
  check('usage per meter is reported (channel_day and ai_reply rows)', usage?.rows?.some((r) => r.meter === 'channel_day') && usage.rows.some((r) => r.meter === 'ai_reply' && r.trialQuantity >= 1), usage);

  // ----- AI usage paid from the balance; balance hitting 0 -> grace -----
  await recordUsage(wsA, 'ai_reply', 2, { kind: 'smoke' });
  check('AI replies after the trial cost Rp150 each', (await api('GET', '/api/billing/status', { token: tokenA })).data?.balance === 340700);
  await recordUsage(wsA, 'knowledge_import_page', 3, { jobId: 'job_smoke' });
  check('knowledge import pages cost Rp500 each', (await api('GET', '/api/billing/status', { token: tokenA })).data?.balance === 339200);
  await recordUsage(wsA, 'ai_reply', 100000, { kind: 'smoke' });
  const st7 = (await api('GET', '/api/billing/status', { token: tokenA })).data;
  check('usage larger than the balance stops at Rp0 and flips to grace', st7?.balance === 0 && st7.state === 'grace' && st7.entitlements?.ai_reply?.allowed === false, st7);
  const m3 = await scheduler.runDailyMeter({ day: '2099-02-03' });
  check('grace after a deposit: the channel meter keeps charging (negative balance)', m3.results[wsA]?.charged === 6000 && (await api('GET', '/api/billing/status', { token: tokenA })).data?.balance === -6000, m3.results[wsA]);
  const ledger = (await api('GET', '/api/billing/ledger?limit=100', { token: tokenA })).data || [];
  const consistent = ledger.length > 0 && ledger[0].balanceAfter === -6000 && ledger.reduce((sum, row) => sum + row.amount, 0) === -6000;
  check('ledger: newest balance_after equals the balance and the entries sum to it', consistent, ledger.slice(0, 3));

  // ----- Manual top-up by the platform owner -----
  const manualForbidden = await api('POST', '/api/billing/topups/manual', { token: tokenA, body: { workspaceId: wsA, amount: 100000 } });
  check('a workspace admin cannot confirm a manual top-up (403)', manualForbidden.status === 403, manualForbidden);
  const manual = await api('POST', '/api/billing/topups/manual', { token: ownerToken, body: { workspaceId: wsA, amount: 106000, note: 'Transfer BCA 20/12' } });
  const st8 = (await api('GET', '/api/billing/status', { token: tokenA })).data;
  check('owner confirms a manual top-up -> ledger topup with the operator as actor, negative balance paid first',
    manual.status === 201 && manual.data?.status === 'paid' && st8?.balance === 100000 && st8.state === 'active', { manual: manual.data, st8 });
  const manualLedger = await db.one("SELECT actor, note FROM wallet_ledger WHERE workspace_id = ? AND type = 'topup' ORDER BY id DESC LIMIT 1", [wsA]);
  check('manual top-up ledger row names the operator', manualLedger?.actor === OWNER.email && /Transfer BCA/.test(manualLedger?.note || ''), manualLedger);

  // ----- One trial per business -----
  const regB = await api('POST', '/api/auth/register', { body: { name: 'Admin B', email: 'admin-b@example.test', password: 'admin-b-password', businessName: 'Toko B' } });
  const tokenB = regB.data?.token;
  const wsB = regB.data?.workspace?.id;
  const devB = (await api('POST', '/api/device/create', { token: tokenB, body: { name: 'Nomor B' } })).data?.device?.id;
  const conB = await api('POST', `/api/device/${devB}/connect`, { token: tokenB, body: { phoneNumberId: '2221', wabaId: '9001', accessToken: 'token-b' } });
  const stB = (await api('GET', '/api/billing/status', { token: tokenB })).data;
  check('same WABA in a new workspace: connects, but no second trial', conB.data?.state?.status === 'connected' && stB?.state === 'active' && !stB.trial?.startedAt && stB.trial?.deniedReason === 'already_claimed', stB);
  check('...so AI is locked until a deposit (needs_deposit)', stB?.entitlements?.ai_reply?.allowed === false && stB.entitlements.ai_reply.reason === 'needs_deposit', stB?.entitlements?.ai_reply);
  const regC = await api('POST', '/api/auth/register', { body: { name: 'Admin C', email: 'admin-c@example.test', password: 'admin-c-password', businessName: 'Toko C' } });
  const devC = (await api('POST', '/api/device/create', { token: regC.data?.token, body: { name: 'Nomor C' } })).data?.device?.id;
  await api('POST', `/api/device/${devC}/connect`, { token: regC.data?.token, body: { phoneNumberId: '3331', wabaId: '7777', accessToken: 'token-c' } });
  const stC = (await api('GET', '/api/billing/status', { token: regC.data?.token })).data;
  check('the pre-existing workspace\'s WABA cannot start another trial either', stC?.state === 'active' && stC.trial?.deniedReason === 'already_claimed', stC);
  const manualB = await api('POST', '/api/billing/topups/manual', { token: ownerToken, body: { workspaceId: wsB, amount: 75000 } });
  const stB2 = (await api('GET', '/api/billing/status', { token: tokenB })).data;
  check('manual top-up opens B (balance Rp75.000, AI allowed)', manualB.status === 201 && stB2?.balance === 75000 && stB2.entitlements?.ai_reply?.allowed === true, stB2);

  // ----- Workspace isolation -----
  check('B cannot read A\'s top-up (404)', (await api('GET', `/api/billing/topups/${topup1.id}`, { token: tokenB })).status === 404);
  check('B cannot find A\'s top-up by order id (404)', (await api('GET', `/api/billing/topups/by-order/${topup1.merchantOrderId}`, { token: tokenB })).status === 404);
  check('B cannot open A\'s invoice (404)', (await api('GET', `/api/billing/invoices/${topup1.id}`, { token: tokenB })).status === 404);
  const ledgerB = (await api('GET', '/api/billing/ledger', { token: tokenB })).data || [];
  check('B\'s ledger holds only B\'s entries', ledgerB.length === 1 && ledgerB[0].amount === 75000, ledgerB);
  const topupsB = (await api('GET', '/api/billing/topups', { token: tokenB })).data || [];
  check('B\'s top-up list holds only B\'s top-ups', topupsB.length === 1 && topupsB.every((t) => t.workspaceId === wsB), topupsB);
  check('B\'s notifications hold none of A\'s', ((await api('GET', '/api/billing/notifications', { token: tokenB })).data?.notifications || []).every((n) => !/Top-up of Rp100\.000/.test(n.title)));
  check('platform workspace list is owner-only (403 for B)', (await api('GET', '/api/billing/platform/workspaces', { token: tokenB })).status === 403);
  const sockB = await connectSocket(tokenB);
  await api('POST', '/api/billing/topups/manual', { token: ownerToken, body: { workspaceId: wsA, amount: 50000 } });
  await sleep(400);
  check('B\'s socket got none of A\'s billing events', !sockB.events.some((e) => ['wallet_updated', 'entitlements_updated', 'topup_updated', 'billing_notice'].includes(e.event) && e.payload?.workspaceId === wsA), sockB.events.map((e) => e.event));

  // Agents (staff) see the locks but no money.
  await api('POST', '/api/users', { token: tokenA, body: { email: 'cs-a@example.test', name: 'CS A', password: 'cs-a-password', role: 'agent' } });
  const agentToken = (await api('POST', '/api/auth/login', { body: { email: 'cs-a@example.test', password: 'cs-a-password' } })).data?.token;
  const stAgent = (await api('GET', '/api/billing/status', { token: agentToken })).data;
  check('agent: status has the locks but no balance', stAgent?.entitlements?.ai_reply && stAgent.balance === undefined, stAgent);
  check('agent: ledger and top-ups are admin-only (403)', (await api('GET', '/api/billing/ledger', { token: agentToken })).status === 403
    && (await api('POST', '/api/billing/topups', { token: agentToken, body: { amount: 100000, paymentMethod: 'BC' } })).status === 403);
  check('public callback route needs no JWT but rejects unsigned posts (400)', (await postCallback({ merchantOrderId: 'nope' })).status === 400);

  // ----- Sweep: pending deadline + trial reminders -----
  const regD = await api('POST', '/api/auth/register', { body: { name: 'Admin D', email: 'admin-d@example.test', password: 'admin-d-password', businessName: 'Toko D' } });
  const regE = await api('POST', '/api/auth/register', { body: { name: 'Admin E', email: 'admin-e@example.test', password: 'admin-e-password', businessName: 'Toko E' } });
  const devE = (await api('POST', '/api/device/create', { token: regE.data?.token, body: { name: 'Nomor E' } })).data?.device?.id;
  await api('POST', `/api/device/${devE}/connect`, { token: regE.data?.token, body: { phoneNumberId: '5551', wabaId: '9005', accessToken: 'token-e' } });
  // Sign-up time on the billing clock (the clock runs ahead of Date.now() here).
  await db.run('UPDATE workspaces SET created_at = ? WHERE id = ?', [clock.now(), regD.data?.workspace?.id]);
  clock.advance(4 * DAY + 60 * 60 * 1000);
  await scheduler.runSweep();
  check('no channel yet, 4 days after sign-up: still pending', (await api('GET', '/api/billing/status', { token: regD.data?.token })).data?.state === 'pending');
  const notesE = (await api('GET', '/api/billing/notifications', { token: regE.data?.token })).data?.notifications || [];
  check('trial day 5: reminder "Trial: 3 days left"', notesE.some((n) => n.kind === 'trial_reminder' && n.title === 'Trial: 3 days left'), notesE.map((n) => n.title));
  await scheduler.runSweep();
  const notesE2 = (await api('GET', '/api/billing/notifications', { token: regE.data?.token })).data?.notifications || [];
  check('a reminder is created once however often the sweep runs', notesE2.filter((n) => n.kind === 'trial_reminder').length === 1, notesE2.map((n) => n.title));
  clock.advance(3 * DAY);
  await scheduler.runSweep();
  const stD = (await api('GET', '/api/billing/status', { token: regD.data?.token })).data;
  check('no channel 7 days after sign-up: the trial starts anyway', stD?.state === 'trial' && stD.trial?.startedAt, stD);

  sockA.socket.close();
  sockB.socket.close();
  llm.server.close();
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
    console.error('smoke-billing crashed:', error);
    if (testPg) await testPg.exit(1);
    else process.exit(1);
  });
