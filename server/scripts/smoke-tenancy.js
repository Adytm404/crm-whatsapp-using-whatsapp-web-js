#!/usr/bin/env node
// Workspace isolation smoke test. Boots the whole server in-process against a
// fresh temp data dir (CRM_DATA_DIR) and a throwaway PostgreSQL database
// (scripts/lib/testPg.js: DATABASE_URL server, else embedded), with the Graph
// API stubbed, then checks
// that workspace B can neither see nor touch workspace A's data, over HTTP and
// Socket.IO. Prints PASS/FAIL per assertion; exits 1 on any failure.
//
//   node scripts/smoke-tenancy.js
//
// Needs socket.io-client (from server/node_modules or client/node_modules).
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { startTestPg } = require('./lib/testPg');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-tenancy-'));
const APP_SECRET = 'smoke-app-secret';
Object.assign(process.env, {
  CRM_DATA_DIR: DATA_DIR,
  JWT_SECRET: 'smoke-jwt-secret',
  PORT: '0',
  ALLOW_REGISTRATION: 'true',
  SEED_ADMIN_EMAIL: 'owner-a@example.test',
  SEED_ADMIN_PASSWORD: 'owner-a-password',
  DEFAULT_WORKSPACE_NAME: 'Workspace A'
});

function loadSocketClient() {
  for (const base of [path.join(__dirname, '..', 'node_modules'), path.join(__dirname, '..', '..', 'client', 'node_modules')]) {
    try { return require(require.resolve('socket.io-client', { paths: [base] })); } catch { /* try next */ }
  }
  throw new Error('socket.io-client not found (run npm install in client/)');
}
const { io: ioClient } = loadSocketClient();

// ---------- Graph API stub ----------
const realFetch = global.fetch;
const PHONES = { 1111: '+62 811-1111-1111', 2222: '+62 822-2222-2222' };
global.fetch = async (url, opts = {}) => {
  const href = String(url);
  if (!href.startsWith('https://graph.facebook.com')) return realFetch(url, opts);
  const parts = new URL(href).pathname.split('/').filter(Boolean); // [version, id, edge?]
  const method = String(opts.method || 'GET').toUpperCase();
  let body = { success: true };
  if (method === 'GET' && parts.length === 2) {
    body = { id: parts[1], display_phone_number: PHONES[parts[1]] || '+62 800-0000-0000', verified_name: `Biz ${parts[1]}`, quality_rating: 'GREEN' };
  } else if (method === 'POST' && parts[2] === 'messages') {
    const payload = JSON.parse(opts.body || '{}');
    body = payload.status === 'read'
      ? { success: true }
      : { messaging_product: 'whatsapp', contacts: [{ wa_id: payload.to }], messages: [{ id: `wamid.out.${crypto.randomUUID()}` }] };
  } else if (method === 'GET' && parts[2] === 'message_templates') {
    body = { data: [] };
  }
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
};

// ---------- tiny assertion kit ----------
let failures = 0;
let passes = 0;
function check(name, ok, detail) {
  if (ok) {
    passes++;
    console.log(`PASS  ${name}`);
  } else {
    failures++;
    console.log(`FAIL  ${name}${detail !== undefined ? `  -> ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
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

function connectSocket(token) {
  const events = [];
  const socket = ioClient(BASE, { auth: { token }, transports: ['websocket'], reconnection: false, forceNew: true });
  socket.onAny((event, payload) => events.push({ event, payload }));
  return new Promise((resolve, reject) => {
    socket.on('connect', () => resolve({ socket, events }));
    socket.on('connect_error', reject);
  });
}

function webhookFor({ wabaId, phoneNumberId, from, name, text }) {
  return {
    object: 'whatsapp_business_account',
    entry: [{
      id: wabaId,
      changes: [{
        field: 'messages',
        value: {
          messaging_product: 'whatsapp',
          metadata: { display_phone_number: PHONES[phoneNumberId], phone_number_id: phoneNumberId },
          contacts: [{ profile: { name }, wa_id: from }],
          messages: [{ from, id: `wamid.in.${crypto.randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } }]
        }
      }]
    }]
  };
}

async function postWebhook(payload, secret = APP_SECRET) {
  const raw = JSON.stringify(payload);
  const signature = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
  return api('POST', '/api/whatsapp/webhook', { raw, headers: { 'X-Hub-Signature-256': signature } });
}

let testPg = null;

async function main() {
  testPg = await startTestPg('tenancy');
  const { ready } = require('../index.js');
  const port = await ready;
  BASE = `http://127.0.0.1:${port}`;
  console.log(`\n--- smoke-tenancy against ${BASE} (data dir ${DATA_DIR}) ---\n`);

  // ----- Workspace A: the seed admin of an empty DB -----
  const loginA = await api('POST', '/api/auth/login', { body: { email: 'owner-a@example.test', password: 'owner-a-password' } });
  check('seed admin can log in', loginA.status === 200, loginA);
  const tokenA = loginA.data?.token;
  check('seed admin is platform owner', loginA.data?.platformRole === 'owner' && loginA.data?.user?.platformRole === 'owner', loginA.data);
  check('seed admin has default workspace "Workspace A"', loginA.data?.workspace?.name === 'Workspace A' && loginA.data?.workspace?.status === 'active', loginA.data?.workspace);
  const wsA = loginA.data?.workspace?.id;

  const waSettings = await api('PUT', '/api/whatsapp-settings', { token: tokenA, body: { appId: '1234567890', appSecret: APP_SECRET, embeddedSignupConfigId: '555' } });
  check('platform owner can save WhatsApp API settings', waSettings.status === 200, waSettings);

  // ----- Workspace B: self sign-up -----
  const noBiz = await api('POST', '/api/auth/register', { body: { name: 'B', email: 'admin-b@example.test', password: 'admin-b-password' } });
  check('register without businessName is rejected (400)', noBiz.status === 400, noBiz);
  const regB = await api('POST', '/api/auth/register', { body: { name: 'Admin B', email: 'admin-b@example.test', password: 'admin-b-password', businessName: 'Toko B' } });
  check('register creates a user (201)', regB.status === 201, regB);
  const tokenB = regB.data?.token;
  const wsB = regB.data?.workspace?.id;
  check('registered user is admin of a NEW workspace', regB.data?.user?.role === 'admin' && wsB && wsB !== wsA && regB.data?.workspace?.name === 'Toko B', regB.data);
  check('registered user has no platform role', regB.data?.platformRole === null, regB.data);
  const meB = await api('GET', '/api/auth/me', { token: tokenB });
  check('/me returns workspace + platformRole', meB.status === 200 && meB.data?.workspace?.id === wsB && meB.data?.platformRole === null, meB.data);

  // ----- An agent in workspace A -----
  const agentRes = await api('POST', '/api/users', { token: tokenA, body: { email: 'agent-a@example.test', name: 'Agent A', password: 'agent-a-password', role: 'agent' } });
  check('admin A can create an agent', agentRes.status === 201 && agentRes.data?.workspaceId === wsA, agentRes);
  const agentA = agentRes.data;
  const tokenAgentA = (await api('POST', '/api/auth/login', { body: { email: 'agent-a@example.test', password: 'agent-a-password' } })).data?.token;

  // ----- Sockets (connected before devices exist so we catch device_list_updated) -----
  const sockA = await connectSocket(tokenA);
  const sockB = await connectSocket(tokenB);
  await sleep(200);

  // ----- Devices -----
  const devA = await api('POST', '/api/device/create', { token: tokenA, body: { name: 'Nomor A' } });
  const devB = await api('POST', '/api/device/create', { token: tokenB, body: { name: 'Nomor B' } });
  const idA = devA.data?.device?.id;
  const idB = devB.data?.device?.id;
  check('each admin can create a device', devA.status === 200 && devB.status === 200 && idA && idB, { devA, devB });
  const conA = await api('POST', `/api/device/${idA}/connect`, { token: tokenA, body: { phoneNumberId: '1111', wabaId: '9001', accessToken: 'token-a' } });
  const conB = await api('POST', `/api/device/${idB}/connect`, { token: tokenB, body: { phoneNumberId: '2222', wabaId: '9002', accessToken: 'token-b' } });
  check('each admin can connect its device (manual token)', conA.data?.state?.status === 'connected' && conB.data?.state?.status === 'connected', { conA, conB });

  // ----- Inbound webhooks -----
  const badSig = await postWebhook(webhookFor({ wabaId: '9001', phoneNumberId: '1111', from: '6281300000001', name: 'X', text: 'x' }), 'wrong-secret');
  check('webhook with a bad signature is rejected (401)', badSig.status === 401, badSig);
  const whA = await postWebhook(webhookFor({ wabaId: '9001', phoneNumberId: '1111', from: '6281300000001', name: 'Pelanggan A', text: 'Halo A' }));
  const whB = await postWebhook(webhookFor({ wabaId: '9002', phoneNumberId: '2222', from: '6281300000002', name: 'Pelanggan B', text: 'Halo B' }));
  check('signed webhooks accepted (200)', whA.status === 200 && whB.status === 200, { whA, whB });
  await sleep(800);
  const chatA = '6281300000001@c.us';

  // ----- Devices -----
  const listA = await api('GET', '/api/device/list', { token: tokenA });
  const listB = await api('GET', '/api/device/list', { token: tokenB });
  check('A device list = only A\'s number', listA.data?.length === 1 && listA.data[0].id === idA, listA.data);
  check('B device list = only B\'s number', listB.data?.length === 1 && listB.data[0].id === idB, listB.data);
  check('B cannot read A\'s device info (404)', (await api('GET', `/api/device/${idA}/info`, { token: tokenB })).status === 404);
  check('B cannot connect A\'s device (404)', (await api('POST', `/api/device/${idA}/connect`, { token: tokenB, body: { phoneNumberId: '3333', accessToken: 'x' } })).status === 404);
  check('B cannot refresh A\'s device (404)', (await api('POST', `/api/device/${idA}/refresh`, { token: tokenB })).status === 404);
  check('B cannot disconnect A\'s device (404)', (await api('POST', `/api/device/${idA}/disconnect`, { token: tokenB })).status === 404);
  check('B cannot delete A\'s device (404)', (await api('DELETE', `/api/device/${idA}`, { token: tokenB })).status === 404);

  // ----- Chats / messages -----
  const chatsA = await api('GET', `/api/chats?deviceId=${idA}`, { token: tokenA });
  check('A sees its inbound chat', chatsA.status === 200 && chatsA.data?.some((c) => c.id === chatA), chatsA.data);
  check('B cannot list A\'s chats (404)', (await api('GET', `/api/chats?deviceId=${idA}`, { token: tokenB })).status === 404);
  check('B cannot search A\'s chats (404)', (await api('GET', `/api/chats/search?deviceId=${idA}&q=halo`, { token: tokenB })).status === 404);
  check('B cannot read A\'s messages (404)', (await api('GET', `/api/chats/${encodeURIComponent(chatA)}/messages?deviceId=${idA}`, { token: tokenB })).status === 404);
  check('B cannot send on A\'s number (404)', (await api('POST', `/api/chats/${encodeURIComponent(chatA)}/send?deviceId=${idA}`, { token: tokenB, body: { message: 'hijack' } })).status === 404);
  check('B cannot start a chat on A\'s number (404)', (await api('POST', `/api/chats/start?deviceId=${idA}`, { token: tokenB, body: { number: '6281300000009' } })).status === 404);
  check('B cannot edit A\'s chat profile (404)', (await api('PATCH', `/api/chats/${encodeURIComponent(chatA)}/profile?deviceId=${idA}`, { token: tokenB, body: { notes: 'x' } })).status === 404);
  check('B cannot pause A\'s bot (404)', (await api('PATCH', `/api/chats/${encodeURIComponent(chatA)}/bot?deviceId=${idA}`, { token: tokenB, body: { paused: true } })).status === 404);
  const sendA = await api('POST', `/api/chats/${encodeURIComponent(chatA)}/send?deviceId=${idA}`, { token: tokenA, body: { message: 'Halo juga' } });
  check('A can reply on its own number', sendA.status === 200 && sendA.data?.success, sendA);
  const msgsA = await api('GET', `/api/chats/${encodeURIComponent(chatA)}/messages?deviceId=${idA}`, { token: tokenA });
  check('A reads its own messages (inbound + reply)', msgsA.status === 200 && msgsA.data?.length === 2, msgsA.data);
  check('A cannot assign its chat to B\'s user (400)', (await api('PATCH', `/api/chats/${encodeURIComponent(chatA)}/assign?deviceId=${idA}`, { token: tokenA, body: { userId: regB.data?.user?.id } })).status === 400);
  check('A can assign its chat to its own agent', (await api('PATCH', `/api/chats/${encodeURIComponent(chatA)}/assign?deviceId=${idA}`, { token: tokenA, body: { userId: agentA?.id } })).status === 200);

  // ----- Customers -----
  const custA = await api('GET', `/api/customers?deviceId=${idA}`, { token: tokenA });
  check('A sees its customer', custA.status === 200 && custA.data?.pagination?.total === 1, custA.data);
  check('B cannot list A\'s customers (404)', (await api('GET', `/api/customers?deviceId=${idA}`, { token: tokenB })).status === 404);
  check('B cannot export A\'s customers (404)', (await api('GET', `/api/customers/export?deviceId=${idA}`, { token: tokenB })).status === 404);

  // ----- Dashboard -----
  const dashB = await api('GET', '/api/dashboard/stats', { token: tokenB });
  check('B dashboard counts only B\'s number', dashB.status === 200 && dashB.data?.totalDevices === 1 && dashB.data?.deviceLogs?.every((d) => d.id === idB) && dashB.data?.totalChats === 1, dashB.data && { totalDevices: dashB.data.totalDevices, totalChats: dashB.data.totalChats });
  check('B dashboard waiting queue has no A chats', (dashB.data?.waiting?.chats || []).every((c) => c.deviceId === idB));
  check('B cannot get dashboard of A\'s number (404)', (await api('GET', `/api/dashboard/stats?deviceId=${idA}`, { token: tokenB })).status === 404);
  const dashA = await api('GET', '/api/dashboard/stats', { token: tokenA });
  check('A dashboard counts only A\'s number', dashA.data?.totalDevices === 1 && dashA.data?.deviceLogs?.[0]?.id === idA, dashA.data && dashA.data.deviceLogs);

  // ----- Knowledge bases + AI chatbots -----
  const kbA = await api('POST', '/api/ai-knowledge-bases', { token: tokenA, body: { name: 'KB A', items: [{ title: 'Jam buka', content: '08-17' }] } });
  check('A creates a knowledge base', kbA.status === 200 && kbA.data?.id, kbA);
  const kbListB = await api('GET', '/api/ai-knowledge-bases', { token: tokenB });
  check('B does not see A\'s knowledge base', kbListB.status === 200 && Array.isArray(kbListB.data) && !kbListB.data.some((k) => k.id === kbA.data?.id), kbListB.data);
  check('B cannot update A\'s knowledge base (404)', (await api('PUT', `/api/ai-knowledge-bases/${kbA.data?.id}`, { token: tokenB, body: { name: 'pwn', items: [{ title: 'x', content: 'y' }] } })).status === 404);
  check('B cannot delete A\'s knowledge base (404)', (await api('DELETE', `/api/ai-knowledge-bases/${kbA.data?.id}`, { token: tokenB })).status === 404);
  const botCross = await api('POST', '/api/ai-chatbots', { token: tokenB, body: { name: 'Bot B', deviceId: idB, knowledgeBaseId: kbA.data?.id, systemPrompt: 'x' } });
  check('B cannot attach A\'s knowledge base to its chatbot (400)', botCross.status === 400, botCross);
  const botOnA = await api('POST', '/api/ai-chatbots', { token: tokenB, body: { name: 'Bot B', deviceId: idA, knowledgeItems: [{ title: 'x', content: 'y' }] } });
  check('B cannot create a chatbot on A\'s number (400)', botOnA.status === 400, botOnA);
  const botA = await api('POST', '/api/ai-chatbots', { token: tokenA, body: { name: 'Bot A', deviceId: idA, knowledgeBaseId: kbA.data?.id, enabled: false } });
  check('A can create a chatbot with its own knowledge base', botA.status === 200 && botA.data?.id, botA);
  const botsB = await api('GET', '/api/ai-chatbots', { token: tokenB });
  check('B does not see A\'s chatbot', botsB.status === 200 && !botsB.data.some((b) => b.id === botA.data?.id), botsB.data);
  check('B cannot delete A\'s chatbot (404)', (await api('DELETE', `/api/ai-chatbots/${botA.data?.id}`, { token: tokenB })).status === 404);

  // ----- Auto responders -----
  const arA = await api('POST', '/api/auto-responders', { token: tokenA, body: { name: 'AR A', deviceId: idA, triggerType: 'keyword', keywords: JSON.stringify(['promo']), replyText: 'Ada promo', enabled: 'false' } });
  check('A can create an auto responder', arA.status === 200 && arA.data?.id, arA);
  const arListB = await api('GET', '/api/auto-responders', { token: tokenB });
  check('B does not see A\'s auto responder', arListB.status === 200 && !arListB.data.some((r) => r.id === arA.data?.id), arListB.data);
  check('B cannot update A\'s auto responder (404)', (await api('PUT', `/api/auto-responders/${arA.data?.id}`, { token: tokenB, body: { deviceId: idB, replyText: 'pwn' } })).status === 404);
  check('B cannot delete A\'s auto responder (404)', (await api('DELETE', `/api/auto-responders/${arA.data?.id}`, { token: tokenB })).status === 404);

  // ----- Quick replies (chat templates) -----
  const tplA = await api('POST', '/api/chat-templates', { token: tokenA, body: { shortcut: 'halo', content: 'Halo kak', deviceIds: [idA] } });
  check('A can create a quick reply', tplA.status === 200 && tplA.data?.id, tplA);
  const tplListB = await api('GET', '/api/chat-templates', { token: tokenB });
  check('B does not see A\'s quick replies', tplListB.status === 200 && tplListB.data.length === 0, tplListB.data);
  check('B cannot assign a quick reply to A\'s number (400)', (await api('POST', '/api/chat-templates', { token: tokenB, body: { shortcut: 'x1', content: 'x', deviceIds: [idA] } })).status === 400);
  const tplB = await api('POST', '/api/chat-templates', { token: tokenB, body: { shortcut: 'halo', content: 'Halo dari B', deviceIds: [idB] } });
  check('B can use the same shortcut as A in its own workspace', tplB.status === 200, tplB);
  check('B cannot update A\'s quick reply (404)', (await api('PUT', `/api/chat-templates/${tplA.data?.id}`, { token: tokenB, body: { content: 'pwn', deviceIds: [idB] } })).status === 404);
  check('B cannot delete A\'s quick reply (404)', (await api('DELETE', `/api/chat-templates/${tplA.data?.id}`, { token: tokenB })).status === 404);

  // ----- Broadcasts (row inserted directly: the template path needs real Meta templates) -----
  const db = require('../db');
  const bcId = `${Date.now()}999`;
  await db.run(`INSERT INTO broadcasts (id, device_id, template_name, language, created_by, total, sent, failed, skipped, status, results_json, numbers_json, payload_json, delay_min, delay_max, scheduled_at, created_at, finished_at)
    VALUES (?, ?, 'promo', 'id', ?, 1, 0, 0, 0, 'scheduled', '[]', '[]', '{}', 1, 1, ?, ?, NULL)`, [bcId, idA, loginA.data?.user?.id, Date.now() + 3600e3, Date.now()]);
  const histA = await api('GET', '/api/broadcast/history', { token: tokenA });
  check('A sees its broadcast in history', histA.data?.some((b) => b.id === bcId), histA.data);
  const histB = await api('GET', '/api/broadcast/history', { token: tokenB });
  check('B broadcast history is empty', histB.status === 200 && histB.data.length === 0, histB.data);
  check('B cannot read A\'s broadcast status (404)', (await api('GET', `/api/broadcast/status/${bcId}`, { token: tokenB })).status === 404);
  check('B cannot cancel A\'s broadcast (404)', (await api('POST', `/api/broadcast/${bcId}/cancel`, { token: tokenB })).status === 404);
  check('B cannot start a broadcast on A\'s number (404)', (await api('POST', `/api/broadcast/send?deviceId=${idA}`, { token: tokenB, body: {} })).status === 404);
  check('B cannot import A\'s contacts (404)', (await api('GET', `/api/broadcast/import-session?deviceId=${idA}`, { token: tokenB })).status === 404);

  // ----- Pipelines, scheduler, Meta templates -----
  check('B cannot list A\'s pipelines (404)', (await api('GET', `/api/pipelines?deviceId=${idA}`, { token: tokenB })).status === 404);
  check('B cannot create a pipeline on A\'s number (404)', (await api('POST', '/api/pipelines', { token: tokenB, body: { deviceId: idA, name: 'x' } })).status === 404);
  check('B cannot trigger classification of A\'s number (404)', (await api('POST', '/api/pipeline-scheduler/trigger', { token: tokenB, body: { deviceId: idA } })).status === 404);
  check('B cannot list A\'s Meta templates (404)', (await api('GET', `/api/wa-templates?deviceId=${idA}`, { token: tokenB })).status === 404);
  check('A can list its own pipelines', (await api('GET', `/api/pipelines?deviceId=${idA}`, { token: tokenA })).status === 200);

  // ----- Users -----
  const usersB = await api('GET', '/api/users', { token: tokenB });
  check('B user list = only B', usersB.status === 200 && usersB.data.length === 1 && usersB.data[0].email === 'admin-b@example.test', usersB.data);
  const dirB = await api('GET', '/api/users/directory', { token: tokenB });
  check('B user directory = only B', dirB.status === 200 && dirB.data.length === 1, dirB.data);
  const usersA = await api('GET', '/api/users', { token: tokenA });
  check('A user list = A admin + A agent', usersA.data?.length === 2 && usersA.data.every((u) => u.workspaceId === wsA), usersA.data);
  check('B cannot edit A\'s agent (404)', (await api('PATCH', `/api/users/${agentA?.id}`, { token: tokenB, body: { name: 'pwn' } })).status === 404);
  check('B cannot delete A\'s agent (404)', (await api('DELETE', `/api/users/${agentA?.id}`, { token: tokenB })).status === 404);

  // ----- Platform-only settings -----
  for (const [label, url] of [['WhatsApp API settings', '/api/whatsapp-settings'], ['AI settings', '/api/ai-settings'], ['backups', '/api/backups']]) {
    check(`agent cannot read ${label} (403)`, (await api('GET', url, { token: tokenAgentA })).status === 403);
    check(`workspace admin B cannot read ${label} (403)`, (await api('GET', url, { token: tokenB })).status === 403);
  }
  check('platform owner can read WhatsApp API settings', (await api('GET', '/api/whatsapp-settings', { token: tokenA })).status === 200);
  check('platform owner can read AI settings', (await api('GET', '/api/ai-settings', { token: tokenA })).status === 200);
  const pub = await api('GET', '/api/wa-settings/public', { token: tokenAgentA });
  check('public WA settings readable by an agent, no secrets', pub.status === 200 && pub.data?.appId === '1234567890' && pub.data?.embeddedSignupConfigId === '555'
    && pub.data?.embeddedSignupReady === true && !('appSecret' in pub.data) && !('webhookVerifyToken' in pub.data) && !('hasAppSecret' in pub.data), pub.data);
  const aiPub = await api('GET', '/api/ai-settings/public', { token: tokenAgentA });
  check('public AI settings (timezone) readable by an agent, no key', aiPub.status === 200 && typeof aiPub.data?.timezone === 'string' && !('apiKey' in aiPub.data), aiPub.data);
  check('public WA settings need a token (401)', (await api('GET', '/api/wa-settings/public')).status === 401);

  // ----- Socket isolation -----
  await sleep(300);
  const of = (events, name) => events.filter((e) => e.event === name).map((e) => e.payload);
  const deviceIdsIn = (payloads) => payloads.map((p) => p?.deviceId);
  check('A socket got new_message for its number', deviceIdsIn(of(sockA.events, 'new_message')).includes(idA), of(sockA.events, 'new_message').length);
  check('B socket got new_message for its number', deviceIdsIn(of(sockB.events, 'new_message')).includes(idB));
  check('A socket got NO new_message from B', !deviceIdsIn(of(sockA.events, 'new_message')).includes(idB));
  check('B socket got NO new_message from A', !deviceIdsIn(of(sockB.events, 'new_message')).includes(idA));
  check('B socket got NO chat_updated from A', of(sockB.events, 'chat_updated').every((p) => p.deviceId === idB) && of(sockB.events, 'chat_updated').length > 0);
  check('A socket got NO chat_updated from B', of(sockA.events, 'chat_updated').every((p) => p.deviceId === idA) && of(sockA.events, 'chat_updated').length > 0);
  check('B socket got NO device_status from A', of(sockB.events, 'device_status').every((p) => p.deviceId === idB));
  const listsB = of(sockB.events, 'device_list_updated');
  const listsA = of(sockA.events, 'device_list_updated');
  check('B device_list_updated never lists A\'s number', listsB.length > 0 && listsB.every((list) => list.every((d) => d.id !== idA)), listsB);
  check('A device_list_updated never lists B\'s number', listsA.length > 0 && listsA.every((list) => list.every((d) => d.id !== idB)), listsA);
  check('B socket got NO message_ack/pipeline/broadcast events from A', sockB.events
    .filter((e) => ['message_ack', 'pipeline_updated', 'broadcast_progress', 'broadcast_complete', 'chats_loaded'].includes(e.event))
    .every((e) => e.payload?.deviceId !== idA));

  // ----- Suspended / closed workspace -----
  const database = require('../db');
  await database.run("UPDATE workspaces SET status = 'suspended' WHERE id = ?", [wsB]);
  const chatB = '6281300000002@c.us';
  const suspendedSend = await api('POST', `/api/chats/${encodeURIComponent(chatB)}/send?deviceId=${idB}`, { token: tokenB, body: { message: 'x' } });
  check('suspended workspace: send -> 423 WORKSPACE_SUSPENDED', suspendedSend.status === 423 && suspendedSend.data?.code === 'WORKSPACE_SUSPENDED', suspendedSend);
  check('suspended workspace: broadcast -> 423', (await api('POST', `/api/broadcast/send?deviceId=${idB}`, { token: tokenB, body: {} })).status === 423);
  check('suspended workspace: device connect -> 423', (await api('POST', `/api/device/${idB}/connect`, { token: tokenB, body: {} })).status === 423);
  check('suspended workspace: can still read chats', (await api('GET', `/api/chats?deviceId=${idB}`, { token: tokenB })).status === 200);
  await database.run("UPDATE workspaces SET status = 'closed' WHERE id = ?", [wsB]);
  check('closed workspace: API -> 401', (await api('GET', '/api/device/list', { token: tokenB })).status === 401);
  check('closed workspace: login refused (403)', (await api('POST', '/api/auth/login', { body: { email: 'admin-b@example.test', password: 'admin-b-password' } })).status === 403);
  check('workspace A unaffected', (await api('GET', '/api/device/list', { token: tokenA })).status === 200);

  sockA.socket.close();
  sockB.socket.close();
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
    console.error('smoke-tenancy crashed:', error);
    if (testPg) await testPg.exit(1);
    else process.exit(1);
  });
