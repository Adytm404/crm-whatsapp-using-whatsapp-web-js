#!/usr/bin/env node
// Messenger + Instagram channel smoke test. Boots the whole server in-process
// against a fresh temp data dir (CRM_DATA_DIR) and a throwaway PostgreSQL
// database (scripts/lib/testPg.js) with the Graph API and Meta's
// CDN stubbed, connects a Facebook Page and a Page-linked Instagram account,
// posts signed "page" / "instagram" webhooks and checks chats, messages,
// automations, the 24-hour window, Human Agent tagging, channel limits and
// workspace isolation. Finally re-runs scripts/smoke-tenancy.js (WhatsApp).
// Prints PASS/FAIL per assertion; exits 1 on any failure.
//
//   node scripts/smoke-channels.js
//
// Needs socket.io-client (from server/node_modules or client/node_modules).
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { startTestPg } = require('./lib/testPg');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-channels-'));
const APP_SECRET = 'smoke-app-secret';
Object.assign(process.env, {
  CRM_DATA_DIR: DATA_DIR,
  JWT_SECRET: 'smoke-jwt-secret',
  PORT: '0',
  ALLOW_REGISTRATION: 'true',
  SEED_ADMIN_EMAIL: 'owner-a@example.test',
  SEED_ADMIN_PASSWORD: 'owner-a-password',
  DEFAULT_WORKSPACE_NAME: 'Workspace A',
  ECHO_DELAY_MS: '300'
});

function loadSocketClient() {
  for (const base of [path.join(__dirname, '..', 'node_modules'), path.join(__dirname, '..', '..', 'client', 'node_modules')]) {
    try { return require(require.resolve('socket.io-client', { paths: [base] })); } catch { /* try next */ }
  }
  throw new Error('socket.io-client not found (run npm install in client/)');
}
const { io: ioClient } = loadSocketClient();

// ---------- Graph API + CDN stub ----------
const PAGE_FB = '100000000000001';
const PAGE_FB2 = '100000000000002';
const PAGE_IG = '100000000000003';
const IG_USER = '17840000000000001';
const PSID1 = '7000000000000001';
const PSID2 = '7000000000000002';
const PSID3 = '7000000000000003';
const IGSID1 = '8000000000000001';
const TOKENS = { 'page-token-fb': PAGE_FB, 'page-token-fb2': PAGE_FB2, 'page-token-ig': PAGE_IG };
const PAGES = {
  [PAGE_FB]: { id: PAGE_FB, name: 'Toko FB', picture: { data: { url: 'https://cdn.test/page-fb.jpg' } } },
  [PAGE_FB2]: { id: PAGE_FB2, name: 'Toko FB Dua', picture: { data: { url: 'https://cdn.test/page-fb2.jpg' } } },
  [PAGE_IG]: {
    id: PAGE_IG,
    name: 'Toko IG Page',
    picture: { data: { url: 'https://cdn.test/page-ig.jpg' } },
    instagram_business_account: { id: IG_USER, username: 'toko.ig', name: 'Toko IG', profile_picture_url: 'https://cdn.test/ig.jpg' }
  }
};
const PROFILES = {
  [PSID1]: { first_name: 'Budi', last_name: 'Santoso', profile_pic: 'https://cdn.test/budi.jpg' },
  [PSID2]: { first_name: 'Citra', last_name: 'Lama', profile_pic: null },
  [PSID3]: { first_name: 'Dodi', last_name: 'Lama', profile_pic: null },
  [IGSID1]: { name: 'Sari', username: 'sari.ig', profile_pic: 'https://cdn.test/sari.jpg' }
};

const graphCalls = [];
const realFetch = global.fetch;
function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
global.fetch = async (url, opts = {}) => {
  const href = String(url);
  if (href.startsWith('https://cdn.test/')) {
    return new Response(Buffer.from('fake-image-bytes'), { status: 200, headers: { 'content-type': 'image/jpeg' } });
  }
  if (!href.startsWith('https://graph.facebook.com')) return realFetch(url, opts);
  const u = new URL(href);
  const parts = u.pathname.split('/').filter(Boolean); // [version, id, edge?]
  const method = String(opts.method || 'GET').toUpperCase();
  const token = String(opts.headers?.Authorization || '').replace(/^Bearer /, '');
  let body = null;
  try { body = typeof opts.body === 'string' ? JSON.parse(opts.body) : null; } catch { body = null; }
  graphCalls.push({ method, path: parts.slice(1).join('/'), query: Object.fromEntries(u.searchParams), body, token });

  const [, id, edge] = parts;
  if (id === 'oauth' && edge === 'access_token') return json({ access_token: 'business-token' });
  if (method === 'GET' && id === 'me' && edge === 'accounts') {
    return json({ data: [{ ...PAGES[PAGE_FB], access_token: 'page-token-fb' }, { ...PAGES[PAGE_FB2], access_token: 'page-token-fb2' }] });
  }
  if (method === 'GET' && id === 'me' && !edge) {
    const pageId = TOKENS[token];
    return pageId ? json({ id: pageId, name: PAGES[pageId].name }) : json({ error: { message: 'Invalid OAuth access token', code: 190 } }, 400);
  }
  if (edge === 'subscribed_apps') return json({ success: true });
  if (method === 'POST' && edge === 'messages') {
    if (body?.sender_action) return json({ recipient_id: body.recipient?.id });
    return json({ recipient_id: body?.recipient?.id, message_id: `m_out_${crypto.randomUUID()}` });
  }
  if (method === 'GET' && PAGES[id]) return json(PAGES[id]);
  if (method === 'GET' && id === IG_USER) return json(PAGES[PAGE_IG].instagram_business_account);
  if (method === 'GET' && PROFILES[id]) return json(PROFILES[id]);
  return json({ success: true });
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

async function postWebhook(payload, secret = APP_SECRET) {
  const raw = JSON.stringify(payload);
  const signature = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
  return api('POST', '/api/whatsapp/webhook', { raw, headers: { 'X-Hub-Signature-256': signature } });
}

function pageEvent(object, entryId, events) {
  return { object, entry: [{ id: entryId, time: Date.now(), messaging: events }] };
}

function inbound(sender, recipient, message, timestamp = Date.now()) {
  return { sender: { id: sender }, recipient: { id: recipient }, timestamp, message: { mid: `m_in_${crypto.randomUUID()}`, ...message } };
}

const sendsTo = (recipientId) => graphCalls.filter((c) => c.method === 'POST' && /\/messages$/.test(c.path) && c.body?.recipient?.id === recipientId && c.body?.message);
const enc = encodeURIComponent;

let testPg = null;

async function main() {
  testPg = await startTestPg('channels');
  const { ready } = require('../index.js');
  const port = await ready;
  BASE = `http://127.0.0.1:${port}`;
  console.log(`\n--- smoke-channels against ${BASE} (data dir ${DATA_DIR}) ---\n`);

  const loginA = await api('POST', '/api/auth/login', { body: { email: 'owner-a@example.test', password: 'owner-a-password' } });
  const tokenA = loginA.data?.token;
  check('seed admin can log in', loginA.status === 200 && tokenA, loginA);

  const settings = await api('PUT', '/api/whatsapp-settings', { token: tokenA, body: { appId: '1234567890', appSecret: APP_SECRET, pagesLoginConfigId: '777' } });
  check('platform owner saves the Pages login config id', settings.status === 200 && settings.data?.pagesLoginConfigId === '777' && settings.data?.humanAgentEnabled === false, settings.data);
  const pub = await api('GET', '/api/wa-settings/public', { token: tokenA });
  check('public settings expose pagesLoginConfigId (no secrets)', pub.data?.pagesLoginConfigId === '777' && pub.data?.pagesLoginReady === true && pub.data?.humanAgentEnabled === false && !('appSecret' in pub.data), pub.data);

  const sockA = await connectSocket(tokenA);

  // ----- Devices (channels) -----
  const badChannel = await api('POST', '/api/device/create', { token: tokenA, body: { name: 'X', channel: 'tiktok' } });
  check('unknown channel is rejected (400)', badChannel.status === 400, badChannel);
  const fbRes = await api('POST', '/api/device/create', { token: tokenA, body: { name: 'Facebook Toko', channel: 'messenger' } });
  const igRes = await api('POST', '/api/device/create', { token: tokenA, body: { name: 'Instagram Toko', channel: 'instagram' } });
  const fbId = fbRes.data?.device?.id;
  const igId = igRes.data?.device?.id;
  check('admin creates a Messenger and an Instagram channel', fbRes.data?.device?.channel === 'messenger' && igRes.data?.device?.channel === 'instagram', { fbRes, igRes });
  check('device ids keep the device_<ms><3 digits> shape', /^device_\d{16}$/.test(fbId || '') && /^device_\d{16}$/.test(igId || ''), { fbId, igId });

  const waOnMessenger = await api('POST', `/api/device/${fbId}/connect`, { token: tokenA, body: { phoneNumberId: '1111', accessToken: 'x' } });
  check('WhatsApp connect on a Messenger channel -> 400 CHANNEL_MISMATCH', waOnMessenger.status === 400 && waOnMessenger.data?.code === 'CHANNEL_MISMATCH', waOnMessenger);
  const noToken = await api('POST', `/api/device/${fbId}/connect-meta-page`, { token: tokenA, body: { channel: 'messenger' } });
  check('connect-meta-page without token or code -> 400', noToken.status === 400, noToken);
  const badToken = await api('POST', `/api/device/${fbId}/connect-meta-page`, { token: tokenA, body: { channel: 'messenger', pageAccessToken: 'nope' } });
  check('connect-meta-page with a token Meta rejects -> 400 INVALID_CREDENTIALS', badToken.status === 400 && badToken.data?.code === 'INVALID_CREDENTIALS', badToken);

  const fbCon = await api('POST', `/api/device/${fbId}/connect-meta-page`, { token: tokenA, body: { channel: 'messenger', pageAccessToken: 'page-token-fb' } });
  check('Messenger channel connects with a Page access token', fbCon.status === 200 && fbCon.data?.state?.status === 'connected' && fbCon.data?.state?.info?.pageName === 'Toko FB' && fbCon.data?.state?.info?.pageId === PAGE_FB, fbCon);
  const fbSub = graphCalls.find((c) => c.method === 'POST' && c.path === `${PAGE_FB}/subscribed_apps`);
  check('connecting subscribes the app to the Page webhooks', fbSub && /messages/.test(fbSub.query.subscribed_fields) && /message_echoes/.test(fbSub.query.subscribed_fields), fbSub);

  const igCon = await api('POST', `/api/device/${igId}/connect-meta-page`, { token: tokenA, body: { channel: 'instagram', pageAccessToken: 'page-token-ig', pageId: PAGE_IG } });
  check('Instagram channel connects through its linked Page', igCon.status === 200 && igCon.data?.state?.status === 'connected' && igCon.data?.state?.info?.igUsername === 'toko.ig' && igCon.data?.state?.info?.igUserId === IG_USER, igCon);
  const fbAsIg = await api('POST', `/api/device/${igId}/connect-meta-page`, { token: tokenA, body: { channel: 'messenger', pageAccessToken: 'page-token-fb' } });
  check('channel type cannot be switched on connect (400 CHANNEL_MISMATCH)', fbAsIg.status === 400 && fbAsIg.data?.code === 'CHANNEL_MISMATCH', fbAsIg);

  const list = await api('GET', '/api/device/list', { token: tokenA });
  const fbState = list.data?.find((d) => d.id === fbId);
  check('device list carries channel + capabilities', fbState?.channel === 'messenger' && fbState?.capabilities?.templates === false && fbState?.capabilities?.broadcast === false, fbState);

  // ----- Auto-responder on the Messenger channel -----
  const ar = await api('POST', '/api/auto-responders', { token: tokenA, body: { name: 'Harga', deviceId: fbId, triggerType: 'keyword', keywords: JSON.stringify(['harga']), replyText: 'Harga mulai 10rb', enabled: 'true', enableTyping: 'false' } });
  check('auto-responder created on the Messenger channel', ar.status === 200 && ar.data?.id, ar);

  // ----- Messenger webhooks -----
  const badSig = await postWebhook(pageEvent('page', PAGE_FB, [inbound(PSID1, PAGE_FB, { text: 'x' })]), 'wrong');
  check('page webhook with a bad signature is rejected (401)', badSig.status === 401, badSig);

  const firstEvent = inbound(PSID1, PAGE_FB, { text: 'Halo, berapa harga?' });
  const wh1 = await postWebhook(pageEvent('page', PAGE_FB, [firstEvent]));
  check('signed page webhook accepted (200)', wh1.status === 200, wh1);
  await sleep(600);
  const chatFb = `${PSID1}@fb`;
  const chatsFb = await api('GET', `/api/chats?deviceId=${fbId}`, { token: tokenA });
  const fbChat = chatsFb.data?.find?.((c) => c.id === chatFb);
  check('Messenger inbound creates chat <PSID>@fb with channel messenger', fbChat?.channel === 'messenger' && fbChat?.userId === PSID1, chatsFb.data);
  check('Messenger chat name comes from the profile lookup', fbChat?.name === 'Budi Santoso' && fbChat?.profilePic === 'https://cdn.test/budi.jpg', fbChat);
  const autoReply = sendsTo(PSID1).find((c) => c.body?.message?.text === 'Harga mulai 10rb');
  check('auto-responder replied through the Send API to recipient.id = PSID', autoReply && autoReply.path === `${PAGE_FB}/messages` && autoReply.body.messaging_type === 'RESPONSE' && autoReply.token === 'page-token-fb', sendsTo(PSID1));

  await postWebhook(pageEvent('page', PAGE_FB, [firstEvent]));
  await sleep(300);
  let msgsFb = (await api('GET', `/api/chats/${enc(chatFb)}/messages?deviceId=${fbId}`, { token: tokenA })).data || [];
  check('retried webhook is deduped by mid', msgsFb.filter((m) => m.id === firstEvent.message.mid).length === 1, msgsFb.map((m) => m.id));

  const imgEvent = inbound(PSID1, PAGE_FB, { attachments: [{ type: 'image', payload: { url: 'https://cdn.test/photo.jpg' } }] });
  await postWebhook(pageEvent('page', PAGE_FB, [imgEvent]));
  await sleep(400);
  msgsFb = (await api('GET', `/api/chats/${enc(chatFb)}/messages?deviceId=${fbId}`, { token: tokenA })).data || [];
  const imgMsg = msgsFb.find((m) => m.id === imgEvent.message.mid);
  check('Messenger image attachment is downloaded to /media', imgMsg?.type === 'image' && imgMsg?.hasMedia && /^\/media\//.test(imgMsg?.media?.url || ''), imgMsg);

  const ourReply = msgsFb.find((m) => m.fromMe && m.body === 'Harga mulai 10rb');
  check('our automated reply is stored as fromMe with ack 1', ourReply && ourReply.ack === 1, ourReply);
  const nativeEcho = { sender: { id: PAGE_FB }, recipient: { id: PSID1 }, timestamp: Date.now(), message: { mid: `m_echo_${crypto.randomUUID()}`, is_echo: true, app_id: 999, text: 'Dibalas dari aplikasi Facebook' } };
  const ourEcho = { sender: { id: PAGE_FB }, recipient: { id: PSID1 }, timestamp: Date.now(), message: { mid: ourReply?.id, is_echo: true, app_id: 1234567890, text: 'Harga mulai 10rb' } };
  await postWebhook(pageEvent('page', PAGE_FB, [nativeEcho, ourEcho]));
  await sleep(900);
  msgsFb = (await api('GET', `/api/chats/${enc(chatFb)}/messages?deviceId=${fbId}`, { token: tokenA })).data || [];
  const echoed = msgsFb.find((m) => m.id === nativeEcho.message.mid);
  check('echo of a message sent from the Facebook app is stored as fromMe', echoed?.fromMe === true && echoed?.body === 'Dibalas dari aplikasi Facebook', echoed);
  check('echo of our own message is not duplicated', msgsFb.filter((m) => m.id === ourReply?.id).length === 1, msgsFb.map((m) => m.id));
  const autoRepliesAfterEcho = sendsTo(PSID1).filter((c) => c.body?.message?.text === 'Harga mulai 10rb').length;
  check('echoes do not trigger automations', autoRepliesAfterEcho === 1, autoRepliesAfterEcho);

  await postWebhook(pageEvent('page', PAGE_FB, [{ sender: { id: PSID1 }, recipient: { id: PAGE_FB }, timestamp: Date.now(), delivery: { mids: [ourReply?.id], watermark: Date.now() } }]));
  await sleep(200);
  msgsFb = (await api('GET', `/api/chats/${enc(chatFb)}/messages?deviceId=${fbId}`, { token: tokenA })).data || [];
  check('delivery event -> ack 2', msgsFb.find((m) => m.id === ourReply?.id)?.ack === 2, msgsFb.find((m) => m.id === ourReply?.id));
  await postWebhook(pageEvent('page', PAGE_FB, [{ sender: { id: PSID1 }, recipient: { id: PAGE_FB }, timestamp: Date.now(), read: { watermark: Date.now() + 1000 } }]));
  await sleep(200);
  msgsFb = (await api('GET', `/api/chats/${enc(chatFb)}/messages?deviceId=${fbId}`, { token: tokenA })).data || [];
  check('read event (watermark) -> ack 3 on our messages', msgsFb.filter((m) => m.fromMe).every((m) => m.ack === 3), msgsFb.filter((m) => m.fromMe).map((m) => m.ack));
  await postWebhook(pageEvent('page', PAGE_FB, [{ sender: { id: PSID1 }, recipient: { id: PAGE_FB }, timestamp: Date.now(), reaction: { mid: ourReply?.id, action: 'react', reaction: 'love', emoji: '\u2764' } }]));
  await sleep(200);
  msgsFb = (await api('GET', `/api/chats/${enc(chatFb)}/messages?deviceId=${fbId}`, { token: tokenA })).data || [];
  check('reaction is stored on the reacted message', msgsFb.find((m) => m.id === ourReply?.id)?.meta?.reaction?.emoji === '\u2764', msgsFb.find((m) => m.id === ourReply?.id));

  const manualFb = await api('POST', `/api/chats/${enc(chatFb)}/send?deviceId=${fbId}`, { token: tokenA, body: { message: 'Halo kak Budi' } });
  check('manual reply inside the window is sent', manualFb.status === 200 && manualFb.data?.message?.ack === 1, manualFb);
  const manualCall = sendsTo(PSID1).find((c) => c.body?.message?.text === 'Halo kak Budi');
  check('manual reply goes out as messaging_type RESPONSE (no tag)', manualCall?.body?.messaging_type === 'RESPONSE' && !manualCall?.body?.tag, manualCall?.body);

  // ----- WhatsApp-only features refused -----
  const tpl = await api('POST', `/api/chats/${enc(chatFb)}/send-template?deviceId=${fbId}`, { token: tokenA, body: { name: 'promo', language: 'id' } });
  check('template send on Messenger -> 400 CHANNEL_UNSUPPORTED', tpl.status === 400 && tpl.data?.code === 'CHANNEL_UNSUPPORTED', tpl);
  const { sendTemplateMessage } = require('../whatsapp');
  const tplDirect = await sendTemplateMessage(fbId, chatFb, { name: 'promo', language: 'id' }).then(() => null, (e) => e);
  check('sendTemplateMessage() itself refuses non-WhatsApp channels', tplDirect?.code === 'CHANNEL_UNSUPPORTED', tplDirect?.message);
  const bc = await api('POST', `/api/broadcast/send?deviceId=${fbId}`, { token: tokenA, body: {} });
  check('broadcast on Messenger -> 400 CHANNEL_UNSUPPORTED', bc.status === 400 && bc.data?.code === 'CHANNEL_UNSUPPORTED', bc);
  const waTpl = await api('GET', `/api/wa-templates?deviceId=${fbId}`, { token: tokenA });
  check('Meta template list on Messenger -> 400 CHANNEL_UNSUPPORTED', waTpl.status === 400 && waTpl.data?.code === 'CHANNEL_UNSUPPORTED', waTpl);
  const start = await api('POST', `/api/chats/start?deviceId=${fbId}`, { token: tokenA, body: { number: '628123456789' } });
  check('starting a chat by number on Messenger -> 400 CHANNEL_UNSUPPORTED', start.status === 400 && start.data?.code === 'CHANNEL_UNSUPPORTED', start);

  // ----- 24-hour window + Human Agent -----
  const twoDaysAgo = Date.now() - 2 * 24 * 3600 * 1000;
  const eightDaysAgo = Date.now() - 8 * 24 * 3600 * 1000;
  await postWebhook(pageEvent('page', PAGE_FB, [inbound(PSID2, PAGE_FB, { text: 'harga dong' }, twoDaysAgo), inbound(PSID3, PAGE_FB, { text: 'halo' }, eightDaysAgo)]));
  await sleep(600);
  check('automation never answers a message older than 24 h', sendsTo(PSID2).length === 0, sendsTo(PSID2).map((c) => c.body));
  const closed = await api('POST', `/api/chats/${enc(`${PSID2}@fb`)}/send?deviceId=${fbId}`, { token: tokenA, body: { message: 'Maaf telat' } });
  check('manual send outside 24 h -> 400 WINDOW_CLOSED (Human Agent off)', closed.status === 400 && closed.data?.code === 'WINDOW_CLOSED', closed);
  await api('PUT', '/api/whatsapp-settings', { token: tokenA, body: { humanAgentEnabled: true } });
  const tagged = await api('POST', `/api/chats/${enc(`${PSID2}@fb`)}/send?deviceId=${fbId}`, { token: tokenA, body: { message: 'Maaf telat' } });
  const taggedCall = sendsTo(PSID2).find((c) => c.body?.message?.text === 'Maaf telat');
  check('Human Agent on: manual send within 7 days goes out', tagged.status === 200 && tagged.data?.message?.meta?.tag === 'HUMAN_AGENT', tagged);
  check('...tagged messaging_type MESSAGE_TAG + tag HUMAN_AGENT', taggedCall?.body?.messaging_type === 'MESSAGE_TAG' && taggedCall?.body?.tag === 'HUMAN_AGENT', taggedCall?.body);
  const tooOld = await api('POST', `/api/chats/${enc(`${PSID3}@fb`)}/send?deviceId=${fbId}`, { token: tokenA, body: { message: 'Halo lagi' } });
  check('Human Agent on: older than 7 days -> still WINDOW_CLOSED', tooOld.status === 400 && tooOld.data?.code === 'WINDOW_CLOSED', tooOld);
  const { sendTextMessage } = require('../whatsapp');
  const autoOutside = await sendTextMessage(fbId, `${PSID2}@fb`, 'otomatis').then(() => null, (e) => e);
  check('Human Agent on: automated sends outside 24 h are still refused', autoOutside?.code === 'WINDOW_CLOSED', autoOutside?.message);
  await api('PUT', '/api/whatsapp-settings', { token: tokenA, body: { humanAgentEnabled: false } });

  // ----- Instagram webhooks -----
  const igText = inbound(IGSID1, IG_USER, { text: 'Hai kak' });
  const igStoryReply = inbound(IGSID1, IG_USER, { text: 'Lucu banget', reply_to: { story: { id: 'story-1', url: 'https://cdn.test/story.jpg' } } });
  const igMention = inbound(IGSID1, IG_USER, { attachments: [{ type: 'story_mention', payload: { url: 'https://cdn.test/mention.jpg' } }] });
  const whIg = await postWebhook(pageEvent('instagram', IG_USER, [igText, igStoryReply, igMention]));
  check('signed instagram webhook accepted (200)', whIg.status === 200, whIg);
  await sleep(600);
  const chatIg = `${IGSID1}@ig`;
  const igChats = (await api('GET', `/api/chats?deviceId=${igId}`, { token: tokenA })).data || [];
  const igChat = igChats.find((c) => c.id === chatIg);
  check('Instagram inbound creates chat <IGSID>@ig with channel instagram', igChat?.channel === 'instagram' && igChat?.userId === IGSID1, igChats);
  check('Instagram chat name comes from the profile lookup', igChat?.name === 'Sari', igChat);
  let msgsIg = (await api('GET', `/api/chats/${enc(chatIg)}/messages?deviceId=${igId}`, { token: tokenA })).data || [];
  check('Instagram text message stored', msgsIg.some((m) => m.id === igText.message.mid && m.body === 'Hai kak' && !m.fromMe), msgsIg);
  check('story reply keeps the story in meta', msgsIg.find((m) => m.id === igStoryReply.message.mid)?.meta?.storyReply?.id === 'story-1', msgsIg.find((m) => m.id === igStoryReply.message.mid));
  const mention = msgsIg.find((m) => m.id === igMention.message.mid);
  check('story mention stored as media with meta.storyMention', mention?.meta?.storyMention === true && mention?.hasMedia && /^\/media\//.test(mention?.media?.url || ''), mention);
  check('Instagram messages did not land on the Messenger channel', !((await api('GET', `/api/chats?deviceId=${fbId}`, { token: tokenA })).data || []).some((c) => c.id === chatIg));

  const igSend = await api('POST', `/api/chats/${enc(chatIg)}/send?deviceId=${igId}`, { token: tokenA, body: { message: 'Hai juga Sari' } });
  const igCall = sendsTo(IGSID1).find((c) => c.body?.message?.text === 'Hai juga Sari');
  check('Instagram manual reply is sent', igSend.status === 200 && igSend.data?.success, igSend);
  check('...via POST /{page-id}/messages with the Page token and recipient.id = IGSID', igCall?.path === `${PAGE_IG}/messages` && igCall?.token === 'page-token-ig', igCall);
  await postWebhook(pageEvent('instagram', IG_USER, [{ sender: { id: IGSID1 }, recipient: { id: IG_USER }, timestamp: Date.now(), read: { mid: igSend.data?.messageId } }]));
  await sleep(200);
  msgsIg = (await api('GET', `/api/chats/${enc(chatIg)}/messages?deviceId=${igId}`, { token: tokenA })).data || [];
  check('Instagram seen event (read.mid) -> ack 3', msgsIg.find((m) => m.id === igSend.data?.messageId)?.ack === 3, msgsIg.find((m) => m.id === igSend.data?.messageId));
  await postWebhook(pageEvent('instagram', IG_USER, [{ sender: { id: IGSID1 }, recipient: { id: IG_USER }, timestamp: Date.now(), message: { mid: igText.message.mid, is_deleted: true } }]));
  await sleep(200);
  msgsIg = (await api('GET', `/api/chats/${enc(chatIg)}/messages?deviceId=${igId}`, { token: tokenA })).data || [];
  check('Instagram unsend marks the message deleted', msgsIg.find((m) => m.id === igText.message.mid)?.meta?.deleted === true, msgsIg.find((m) => m.id === igText.message.mid));

  // ----- Customers + dashboard -----
  const cust = await api('GET', `/api/customers?deviceId=${fbId}`, { token: tokenA });
  const budi = cust.data?.data?.find((c) => c.chatId === chatFb);
  check('customers: Messenger contact has channel and no fake phone number', budi?.channel === 'messenger' && budi?.phoneNumber === null, budi);
  const dash = await api('GET', '/api/dashboard/stats', { token: tokenA });
  check('dashboard lists channels with their channel type', dash.status === 200 && dash.data?.deviceLogs?.some((d) => d.id === igId && d.channel === 'instagram'), dash.data?.deviceLogs);
  const waiting = dash.data?.waiting?.chats || [];
  check('dashboard waiting queue carries the channel', waiting.length > 0 && waiting.every((c) => ['whatsapp', 'messenger', 'instagram'].includes(c.channel)) && waiting.some((c) => c.channel === 'messenger'), dash.data?.waiting);

  // ----- Facebook Login for Business (code) path with a Page picker -----
  // Billing: the trial covers one channel of each type, so a second Facebook
  // Page needs a balance (smoke-billing.js covers the lock itself).
  await api('POST', '/api/billing/topups/manual', { token: tokenA, body: { workspaceId: loginA.data?.workspace?.id, amount: 100000, note: 'smoke-channels: second Page' } });
  const fb2Res = await api('POST', '/api/device/create', { token: tokenA, body: { name: 'Facebook Dua', channel: 'messenger' } });
  const fb2Id = fb2Res.data?.device?.id;
  const pick = await api('POST', `/api/device/${fb2Id}/connect-meta-page`, { token: tokenA, body: { channel: 'messenger', code: 'login-code' } });
  check('login code with several Pages asks to pick one', pick.status === 200 && pick.data?.needsPageSelection === true && pick.data?.pages?.length === 2, pick);
  check('...and never sends Page tokens to the browser', !JSON.stringify(pick.data).includes('page-token'), pick.data);
  const pagesList = await api('GET', `/api/device/${fb2Id}/meta-pages`, { token: tokenA });
  check('GET meta-pages lists the Pages from that login', pagesList.status === 200 && pagesList.data?.length === 2 && !JSON.stringify(pagesList.data).includes('page-token'), pagesList);
  const dup = await api('POST', `/api/device/${fb2Id}/connect-meta-page`, { token: tokenA, body: { channel: 'messenger', pageId: PAGE_FB } });
  check('picking a Page already connected -> 409 PAGE_IN_USE', dup.status === 409 && dup.data?.code === 'PAGE_IN_USE', dup);
  const picked = await api('POST', `/api/device/${fb2Id}/connect-meta-page`, { token: tokenA, body: { channel: 'messenger', pageId: PAGE_FB2 } });
  check('picking a free Page connects it (facebook_login)', picked.status === 200 && picked.data?.state?.status === 'connected' && picked.data?.state?.connectionType === 'facebook_login' && picked.data?.state?.info?.pageId === PAGE_FB2, picked);
  const disc = await api('POST', `/api/device/${fb2Id}/disconnect`, { token: tokenA });
  await sleep(100);
  check('disconnect unsubscribes the Page', disc.status === 200 && graphCalls.some((c) => c.method === 'DELETE' && c.path === `${PAGE_FB2}/subscribed_apps`), graphCalls.filter((c) => c.method === 'DELETE'));

  // ----- Workspace isolation -----
  const regB = await api('POST', '/api/auth/register', { body: { name: 'Admin B', email: 'admin-b@example.test', password: 'admin-b-password', businessName: 'Toko B' } });
  const tokenB = regB.data?.token;
  check('second workspace registered', regB.status === 201 && tokenB, regB);
  const sockB = await connectSocket(tokenB);
  check('B cannot list A\'s Messenger chats (404)', (await api('GET', `/api/chats?deviceId=${fbId}`, { token: tokenB })).status === 404);
  check('B cannot read A\'s Instagram messages (404)', (await api('GET', `/api/chats/${enc(chatIg)}/messages?deviceId=${igId}`, { token: tokenB })).status === 404);
  check('B cannot send on A\'s Instagram channel (404)', (await api('POST', `/api/chats/${enc(chatIg)}/send?deviceId=${igId}`, { token: tokenB, body: { message: 'x' } })).status === 404);
  check('B cannot connect A\'s channel (404)', (await api('POST', `/api/device/${fbId}/connect-meta-page`, { token: tokenB, body: { channel: 'messenger', pageAccessToken: 'page-token-fb' } })).status === 404);
  check('B cannot list Pages of A\'s login (404)', (await api('GET', `/api/device/${fb2Id}/meta-pages`, { token: tokenB })).status === 404);
  const listB = await api('GET', '/api/device/list', { token: tokenB });
  check('B device list has none of A\'s channels', listB.status === 200 && listB.data.length === 0, listB.data);
  const fbB = await api('POST', '/api/device/create', { token: tokenB, body: { name: 'FB B', channel: 'messenger' } });
  const stolen = await api('POST', `/api/device/${fbB.data?.device?.id}/connect-meta-page`, { token: tokenB, body: { channel: 'messenger', pageAccessToken: 'page-token-fb' } });
  check('B cannot connect a Page that A already connected (409)', stolen.status === 409 && stolen.data?.code === 'PAGE_IN_USE', stolen);
  await postWebhook(pageEvent('page', PAGE_FB, [inbound(PSID1, PAGE_FB, { text: 'pesan baru' })]));
  await sleep(500);
  check('A socket got new_message for the Messenger chat', sockA.events.some((e) => e.event === 'new_message' && e.payload?.deviceId === fbId));
  check('A socket got message_updated for the reaction', sockA.events.some((e) => e.event === 'message_updated' && e.payload?.deviceId === fbId));
  check('B socket got nothing about A\'s channels', sockB.events.every((e) => ![fbId, igId, fb2Id].includes(e.payload?.deviceId)), sockB.events.map((e) => e.event));

  // ----- Persistence: rows written with the channel columns -----
  await sleep(500);
  const db = require('../db');
  const fbRow = await db.one('SELECT channel, page_id, ig_user_id, channel_info_json FROM devices WHERE id = ?', [igId]);
  check('devices row stores channel, page_id, ig_user_id, channel_info_json', fbRow?.channel === 'instagram' && fbRow?.page_id === PAGE_IG && fbRow?.ig_user_id === IG_USER && JSON.parse(fbRow.channel_info_json || '{}').igUsername === 'toko.ig', fbRow);
  const chatRow = await db.one('SELECT channel FROM chats WHERE device_id = ? AND chat_id = ?', [fbId, chatFb]);
  check('chats row stores channel = messenger', chatRow?.channel === 'messenger', chatRow);
  const metaRow = await db.one('SELECT meta_json FROM messages WHERE device_id = ? AND id = ?', [igId, igStoryReply.message.mid]);
  check('messages row stores meta_json', JSON.parse(metaRow?.meta_json || '{}').storyReply?.id === 'story-1', metaRow);

  sockA.socket.close();
  sockB.socket.close();
  console.log(`\n${passes} passed, ${failures} failed (smoke-channels)`);
  return failures;
}

function runTenancySmoke() {
  console.log('\n--- re-running scripts/smoke-tenancy.js (WhatsApp regression) ---');
  // smoke-tenancy makes its own temp data dir; with DATABASE_URL pointing at
  // this run's PostgreSQL it creates (and drops) its own database there.
  const env = { ...process.env };
  delete env.CRM_DATA_DIR;
  delete env.ECHO_DELAY_MS;
  const result = spawnSync(process.execPath, [path.join(__dirname, 'smoke-tenancy.js')], { encoding: 'utf8', env, timeout: 180000 });
  const out = `${result.stdout || ''}${result.stderr || ''}`;
  const summary = out.split('\n').filter((line) => /^(PASS|FAIL)\s|passed, \d+ failed/.test(line));
  const failedLines = summary.filter((line) => line.startsWith('FAIL'));
  for (const line of failedLines) console.log(`  ${line}`);
  console.log(`  ${summary[summary.length - 1] || '(no summary)'}`);
  check('smoke-tenancy.js still passes', result.status === 0, result.status === null ? 'timed out' : `exit ${result.status}`);
}

main()
  .then(async () => {
    runTenancySmoke();
    console.log(`\nTOTAL: ${passes} passed, ${failures} failed`);
    console.log(failures ? 'FAIL' : 'PASS');
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* Windows may still hold files */ }
    if (testPg) await testPg.exit(failures ? 1 : 0);
    else process.exit(failures ? 1 : 0);
  })
  .catch(async (error) => {
    console.error('smoke-channels crashed:', error);
    if (testPg) await testPg.exit(1);
    else process.exit(1);
  });
