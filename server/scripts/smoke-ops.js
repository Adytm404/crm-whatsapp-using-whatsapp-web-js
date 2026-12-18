#!/usr/bin/env node
// Ops (platform admin panel) smoke test. Boots the whole server in-process
// against a temp data dir (CRM_DATA_DIR) and a throwaway PostgreSQL
// (scripts/lib/testPg.js), with the Graph API, Duitku and the team notifier
// stubbed (global fetch). Covers: role gates, forced TOTP enrolment and the
// ops step-up token, read-only viewers, the second-owner approval for large
// balance changes, suspension scoped to one workspace, read-only expiring
// impersonation, audit rows, the public leads endpoint, the workspace export,
// feature flags, pricing, announcements and password links.
// Prints PASS/FAIL per assertion; exits 1 on any failure.
//
//   node scripts/smoke-ops.js
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { startTestPg } = require('./lib/testPg');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-ops-'));
const APP_SECRET = 'smoke-ops-app-secret';
const DUITKU_MERCHANT = 'DSMOKEOPS';
const DUITKU_KEY = 'smoke-ops-duitku-key';
const NOTIFIER_URL = 'https://notify.example.test/hook';
const OWNER = { email: 'owner@example.test', password: 'owner-password-1' };
Object.assign(process.env, {
  CRM_DATA_DIR: DATA_DIR,
  JWT_SECRET: 'smoke-ops-jwt-secret',
  PORT: '0',
  ALLOW_REGISTRATION: 'true',
  BILLING_SCHEDULER: 'off',
  SEED_ADMIN_EMAIL: OWNER.email,
  SEED_ADMIN_PASSWORD: OWNER.password,
  PUBLIC_BASE_URL: 'https://crm.example.test'
});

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

const duitkuHmac = (value) => crypto.createHmac('sha256', DUITKU_KEY).update(value, 'utf8').digest('hex');

// ---------- fetch stubs ----------
const realFetch = global.fetch;
const graphSends = [];
const notifierCalls = [];
const duitkuStatusCalls = [];
global.fetch = async (url, opts = {}) => {
  const href = String(url);
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  if (href.startsWith('https://graph.facebook.com')) {
    const parts = new URL(href).pathname.split('/').filter(Boolean);
    const method = String(opts.method || 'GET').toUpperCase();
    if (method === 'GET' && parts.length === 2) {
      return json({ id: parts[1], display_phone_number: `+62 811-0000-${parts[1].slice(-4)}`, verified_name: 'Toko', quality_rating: 'GREEN', whatsapp_business_manager_messaging_limit: 'TIER_1K' });
    }
    if (method === 'POST' && parts[2] === 'messages') {
      const payload = JSON.parse(opts.body || '{}');
      if (payload.status !== 'read') graphSends.push(payload);
      return json({ messaging_product: 'whatsapp', contacts: [{ wa_id: payload.to }], messages: [{ id: `wamid.out.${crypto.randomUUID()}` }] });
    }
    return json({ success: true, data: [] });
  }
  if (href.startsWith('https://sandbox.duitku.com/webapi/api/merchant/')) {
    const endpoint = new URL(href).pathname.split('/webapi/api/merchant/')[1];
    const body = JSON.parse(opts.body || '{}');
    if (endpoint === 'paymentmethod/getpaymentmethod') {
      return json({ paymentFee: [{ paymentMethod: 'BC', paymentName: 'BCA VA', paymentImage: '', totalFee: '5000' }], responseCode: '00', responseMessage: 'SUCCESS' });
    }
    if (endpoint === 'v2/inquiry') {
      return json({ merchantCode: body.merchantCode, reference: 'DSOPS1', paymentUrl: 'https://sandbox.duitku.com/pay/DSOPS1', vaNumber: '7007000000001', qrString: '', amount: String(body.paymentAmount), statusCode: '00', statusMessage: 'SUCCESS' });
    }
    if (endpoint === 'transactionStatus') {
      duitkuStatusCalls.push(body);
      const ok = body.signature === duitkuHmac(`${body.merchantCode}${body.merchantOrderId}`);
      return json({ merchantOrderId: body.merchantOrderId, reference: 'DSOPS1', amount: '100000', fee: '0.00', statusCode: ok ? '01' : '99', statusMessage: 'PROCESS' });
    }
    return json({ Message: 'unknown endpoint' }, 404);
  }
  if (href === NOTIFIER_URL) {
    notifierCalls.push(JSON.parse(opts.body || '{}'));
    return json({ ok: true });
  }
  return realFetch(url, opts);
};

// ---------- HTTP helpers ----------
let BASE = '';
async function api(method, url, { token, ops, body, raw, headers = {}, binary = false } = {}) {
  const init = { method, headers: { ...headers } };
  if (token) init.headers.Authorization = `Bearer ${token}`;
  if (ops) init.headers['X-Ops-Token'] = ops;
  if (raw !== undefined) {
    init.body = raw;
    init.headers['Content-Type'] = 'application/json';
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers['Content-Type'] = 'application/json';
  }
  const res = await realFetch(`${BASE}${url}`, init);
  if (binary) return { status: res.status, buffer: Buffer.from(await res.arrayBuffer()), headers: res.headers };
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(fn, { timeout = 6000, interval = 100 } = {}) {
  const started = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - started > timeout) return value;
    await sleep(interval);
  }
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

let testPg = null;

async function main() {
  testPg = await startTestPg('ops');
  const { ready } = require('../index.js');
  const port = await ready;
  BASE = `http://127.0.0.1:${port}`;
  console.log(`\n--- smoke-ops against ${BASE} (data dir ${DATA_DIR}) ---\n`);
  const db = require('../db');
  const totp = require('../ops/totp');
  const { checkEntitlement } = require('../billing/entitlements');
  const JSZip = require('jszip');

  // ----- TOTP implementation (RFC 6238 / RFC 4226 test vectors) -----
  const rfcKey = Buffer.from('12345678901234567890');
  check('TOTP: RFC 6238 SHA-1 vectors (59 s, 1111111109 s, 20000000000 s)',
    totp.totp(rfcKey, { at: 59000, digits: 8 }) === '94287082' && totp.totp(rfcKey, { at: 1111111109000, digits: 8 }) === '07081804' && totp.totp(rfcKey, { at: 20000000000000, digits: 8 }) === '65353130');
  check('HOTP: RFC 4226 vectors (counter 0 and 9)', totp.hotp(rfcKey, 0) === '755224' && totp.hotp(rfcKey, 9) === '520489');
  const sample = totp.generateSecret();
  check('TOTP: base32 round trip, ±1 step window, wrong code refused',
    totp.base32Encode(totp.base32Decode(sample)) === sample && totp.verify(sample, totp.totp(sample, { at: Date.now() - 30000 })) !== null
    && totp.verify(sample, totp.totp(sample, { at: Date.now() - 120000 })) === null && totp.verify(sample, 'abcdef') === null);

  // ----- Accounts -----
  const ownerLogin = await api('POST', '/api/auth/login', { body: OWNER });
  const ownerToken = ownerLogin.data?.token;
  check('seed owner logs in (platform role owner)', ownerLogin.status === 200 && ownerLogin.data?.platformRole === 'owner', ownerLogin.data);
  async function register(prefix, businessName) {
    const res = await api('POST', '/api/auth/register', { body: { name: prefix, email: `${prefix}@example.test`, password: `${prefix}-password`, businessName } });
    return { token: res.data?.token, workspaceId: res.data?.workspace?.id, userId: res.data?.user?.id, email: `${prefix}@example.test` };
  }
  const A = await register('admin-a', 'Toko A');
  const B = await register('admin-b', 'Toko B');
  const owner2 = await register('owner-two', 'Ops Two');
  const support = await register('support', 'Ops Support');
  const financeUser = await register('finance', 'Ops Finance');
  const viewer = await register('viewer', 'Ops Viewer');
  check('workspaces A and B registered', A.token && B.token && A.workspaceId !== B.workspaceId);

  // ----- Gate 1: normal admins never reach /api/ops -----
  const adminOps = await api('GET', '/api/ops/dashboard', { token: A.token });
  check('a normal workspace admin gets 403 on /api/ops/dashboard', adminOps.status === 403 && adminOps.data?.code === 'PLATFORM_ONLY', adminOps);
  check('...and on /api/ops/mfa/status', (await api('GET', '/api/ops/mfa/status', { token: A.token })).status === 403);
  check('/api/ops without a token -> 401', (await api('GET', '/api/ops/dashboard')).status === 401);

  // ----- Gate 2: an owner without MFA is forced to enrol -----
  const noMfa = await api('GET', '/api/ops/dashboard', { token: ownerToken });
  check('owner without TOTP: /api/ops/dashboard -> 401 OPS_MFA_ENROLL_REQUIRED', noMfa.status === 401 && noMfa.data?.code === 'OPS_MFA_ENROLL_REQUIRED' && noMfa.data?.enrolled === false, noMfa);
  const mfaStatus0 = await api('GET', '/api/ops/mfa/status', { token: ownerToken });
  check('MFA status: not enrolled, no session', mfaStatus0.status === 200 && mfaStatus0.data?.enrolled === false && mfaStatus0.data?.session?.valid === false && mfaStatus0.data?.platformRole === 'owner', mfaStatus0.data);
  check('owner without TOTP still uses the customer app (billing status 200)', (await api('GET', '/api/billing/status', { token: ownerToken })).status === 200);
  check('...and the legacy owner endpoint (/api/whatsapp-settings) until enrolled', (await api('GET', '/api/whatsapp-settings', { token: ownerToken })).status === 200);
  check('verify before enrolling -> 409 OPS_MFA_ENROLL_REQUIRED', (await api('POST', '/api/ops/mfa/verify', { token: ownerToken, body: { code: '123456' } })).data?.code === 'OPS_MFA_ENROLL_REQUIRED');

  const enroll = await api('POST', '/api/ops/mfa/enroll', { token: ownerToken });
  const ownerSecret = enroll.data?.secret;
  check('enrolment returns a base32 secret and an otpauth:// URI', enroll.status === 200 && /^[A-Z2-7]{32}$/.test(ownerSecret || '')
    && enroll.data.otpauthUri.startsWith('otpauth://totp/') && enroll.data.otpauthUri.includes(`secret=${ownerSecret}`) && enroll.data.otpauthUri.includes('issuer='), enroll.data);
  const pendingRow = await db.one('SELECT totp_pending_secret, totp_enabled FROM users WHERE email = ?', [OWNER.email]);
  check('pending secret stored encrypted (secretBox), not enabled yet', pendingRow?.totp_pending_secret?.startsWith('enc:v1:') && !pendingRow.totp_pending_secret.includes(ownerSecret) && pendingRow.totp_enabled === 0);
  const wrong = await api('POST', '/api/ops/mfa/verify', { token: ownerToken, body: { code: '000000' } });
  check('a wrong code -> 401 MFA_INVALID_CODE', wrong.status === 401 && wrong.data?.code === 'MFA_INVALID_CODE', wrong);
  const ownerCode = totp.totp(ownerSecret);
  const verified = await api('POST', '/api/ops/mfa/verify', { token: ownerToken, body: { code: ownerCode } });
  const ownerOps = verified.data?.opsToken;
  check('correct code -> ops token (8 h), enrolment finished', verified.status === 200 && ownerOps && verified.data.enrolledNow === true
    && Math.abs(verified.data.expiresAt - Date.now() - 8 * 3600 * 1000) < 60000, verified.data);
  const enabledRow = await db.one('SELECT totp_secret, totp_pending_secret, totp_enabled FROM users WHERE email = ?', [OWNER.email]);
  check('TOTP secret stored encrypted and enabled', enabledRow.totp_enabled === 1 && enabledRow.totp_secret.startsWith('enc:v1:') && !enabledRow.totp_pending_secret);
  check('the same code cannot be used twice (replay)', (await api('POST', '/api/ops/mfa/verify', { token: ownerToken, body: { code: ownerCode } })).data?.code === 'MFA_INVALID_CODE');
  check('enrolling again once enrolled -> 409', (await api('POST', '/api/ops/mfa/enroll', { token: ownerToken })).status === 409);

  // ----- Gate 3: the ops token works, and only together with the sign-in -----
  const dash = await api('GET', '/api/ops/dashboard', { token: ownerToken, ops: ownerOps });
  check('after TOTP verify the ops token opens /api/ops/dashboard', dash.status === 200 && typeof dash.data?.workspaces?.total === 'number' && dash.data.liability && dash.data.ai && Array.isArray(dash.data.alerts), dash.data);
  const noOps = await api('GET', '/api/ops/dashboard', { token: ownerToken });
  check('enrolled owner without the ops token -> 401 OPS_MFA_REQUIRED', noOps.status === 401 && noOps.data?.code === 'OPS_MFA_REQUIRED' && noOps.data?.enrolled === true, noOps);
  check('the ops token is not a sign-in token (Bearer -> 401)', (await api('GET', '/api/auth/me', { token: ownerOps })).status === 401);
  check('another user\'s ops token does not work for admin A', (await api('GET', '/api/ops/dashboard', { token: A.token, ops: ownerOps })).status === 403);
  check('a forged ops token -> 401', (await api('GET', '/api/ops/dashboard', { token: ownerToken, ops: `${ownerOps.slice(0, -4)}AAAA` })).status === 401);
  const legacyLocked = await api('GET', '/api/whatsapp-settings', { token: ownerToken });
  check('once enrolled, legacy owner endpoints need the step-up (403 OPS_MFA_REQUIRED)', legacyLocked.status === 403 && legacyLocked.data?.code === 'OPS_MFA_REQUIRED', legacyLocked);
  check('...and accept X-Ops-Token', (await api('GET', '/api/whatsapp-settings', { token: ownerToken, ops: ownerOps })).status === 200);
  const O = (method, url, body) => api(method, url, { token: ownerToken, ops: ownerOps, body });

  // ----- Platform settings (moved into Ops) -----
  const wa = await O('PUT', '/api/ops/settings/whatsapp', { appId: '1234567890', appSecret: APP_SECRET, embeddedSignupConfigId: '555', pagesLoginConfigId: '777', humanAgentEnabled: true });
  check('Ops platform settings: Meta app saved (secret never returned)', wa.status === 200 && wa.data?.hasAppSecret === true && wa.data?.pagesLoginConfigId === '777' && wa.data?.humanAgentEnabled === true && !JSON.stringify(wa.data).includes(APP_SECRET), wa.data);
  const pay = await O('PUT', '/api/ops/settings/payments', { merchantCode: DUITKU_MERCHANT, apiKey: DUITKU_KEY, environment: 'sandbox' });
  check('Ops platform settings: Duitku saved (key never returned)', pay.status === 200 && pay.data?.configured === true && !JSON.stringify(pay.data).includes(DUITKU_KEY), pay.data);
  check('Ops platform settings: AI provider readable', (await O('GET', '/api/ops/settings/ai')).status === 200);
  const rulesSaved = await O('PUT', '/api/ops/pricing/rules', { notifierWebhookUrl: NOTIFIER_URL, aiCostPer1kTokens: 2.5, reason: 'Set up the team notifier' });
  check('pricing rules saved (notifier, AI cost)', rulesSaved.status === 200 && rulesSaved.data?.notifierWebhookUrl === NOTIFIER_URL && rulesSaved.data.aiCostPer1kTokens === 2.5 && rulesSaved.data.approvalThreshold === 100000, rulesSaved.data);

  // ----- Team: second owner, support, finance, viewer (each enrols TOTP) -----
  async function promote(user, role) {
    return O('PUT', '/api/ops/team/role', { email: user.email, platformRole: role, reason: 'New team member' });
  }
  check('owner adds a second owner, support, finance and viewer',
    (await promote(owner2, 'owner')).status === 200 && (await promote(support, 'support')).status === 200
    && (await promote(financeUser, 'finance')).status === 200 && (await promote(viewer, 'viewer')).status === 200);
  async function enrolOps(user) {
    const e = await api('POST', '/api/ops/mfa/enroll', { token: user.token });
    const v = await api('POST', '/api/ops/mfa/verify', { token: user.token, body: { code: totp.totp(e.data?.secret) } });
    user.secret = e.data?.secret;
    user.ops = v.data?.opsToken;
    return Boolean(user.ops);
  }
  check('each new operator enrols TOTP and gets an ops token', await enrolOps(owner2) && await enrolOps(support) && await enrolOps(financeUser) && await enrolOps(viewer));
  const as = (user) => (method, url, body) => api(method, url, { token: user.token, ops: user.ops, body });
  const O2 = as(owner2);
  const S = as(support);
  const F = as(financeUser);
  const V = as(viewer);
  const team = await O('GET', '/api/ops/team');
  check('team list shows 5 operators, all with MFA', team.data?.length === 5 && team.data.every((m) => m.mfaEnrolled), team.data);

  // ----- Channels + automations for A and B -----
  const devA = (await api('POST', '/api/device/create', { token: A.token, body: { name: 'Nomor A' } })).data?.device?.id;
  const devB = (await api('POST', '/api/device/create', { token: B.token, body: { name: 'Nomor B' } })).data?.device?.id;
  const conA = await api('POST', `/api/device/${devA}/connect`, { token: A.token, body: { phoneNumberId: '4001', wabaId: '9401', accessToken: 'token-ws-a' } });
  const conB = await api('POST', `/api/device/${devB}/connect`, { token: B.token, body: { phoneNumberId: '4002', wabaId: '9402', accessToken: 'token-ws-b' } });
  check('A and B connect a WhatsApp number each', conA.data?.state?.status === 'connected' && conB.data?.state?.status === 'connected', { conA: conA.data, conB: conB.data });
  for (const [ws, dev] of [[A, devA], [B, devB]]) {
    ws.ar = await api('POST', '/api/auto-responders', { token: ws.token, body: { name: 'Promo', deviceId: dev, triggerType: 'keyword', keywords: JSON.stringify(['promo']), replyText: 'Ada promo hari ini', enabled: 'true', enableTyping: 'false' } });
  }
  const CA = '6281300000101';
  const CB = '6281300000202';
  const hookA = await postWebhook(inboundWebhook({ phoneNumberId: '4001', wabaId: '9401', from: CA, text: 'halo' }));
  check('signed webhook accepted', hookA.status === 200, hookA);
  await postWebhook(inboundWebhook({ phoneNumberId: '4002', wabaId: '9402', from: CB, text: 'halo' }));
  // Chats are written to PostgreSQL by a debounced flush.
  await waitFor(async () => Number((await db.one('SELECT COUNT(*) AS n FROM chats c JOIN devices d ON d.id = c.device_id WHERE d.workspace_id = ?', [A.workspaceId])).n) > 0);

  // ----- Viewer: read only -----
  check('viewer reads the dashboard and the workspace list', (await V('GET', '/api/ops/dashboard')).status === 200 && (await V('GET', '/api/ops/workspaces')).status === 200);
  const viewerMutations = [
    await V('POST', `/api/ops/workspaces/${A.workspaceId}/suspend`, { reason: 'viewer tries' }),
    await V('POST', '/api/ops/finance/adjustments', { workspaceId: A.workspaceId, amount: 1000, reason: 'viewer tries' }),
    await V('PUT', '/api/ops/pricing/rules', { trialDays: 9, reason: 'viewer tries' }),
    await V('POST', `/api/ops/workspaces/${A.workspaceId}/notes`, { body: 'x' }),
    await V('POST', '/api/ops/announcements', { title: 'x' }),
    await V('PUT', `/api/ops/workspaces/${A.workspaceId}/flags/mcp`, { enabled: false, reason: 'viewer tries' })
  ];
  check('viewer cannot mutate (suspend, adjust, pricing, notes, announcements, flags -> 403)', viewerMutations.every((r) => r.status === 403), viewerMutations.map((r) => r.status));
  check('viewer cannot open System or Team (owner only)', (await V('GET', '/api/ops/system')).status === 403 && (await V('GET', '/api/ops/team')).status === 403);
  check('support cannot adjust balances or change prices', (await S('POST', '/api/ops/finance/adjustments', { workspaceId: A.workspaceId, amount: 1000, reason: 'support tries' })).status === 403
    && (await S('POST', '/api/ops/pricing/prices', { meter: 'ai_reply', unitPrice: 1, reason: 'support tries' })).status === 403);
  check('finance cannot suspend a workspace', (await F('POST', `/api/ops/workspaces/${A.workspaceId}/suspend`, { reason: 'finance tries' })).status === 403);

  // ----- Workspace list / detail -----
  const list = await S('GET', '/api/ops/workspaces?q=admin-a@example');
  check('workspace search by admin e-mail finds A only', list.data?.workspaces?.length === 1 && list.data.workspaces[0].id === A.workspaceId && list.data.workspaces[0].channels === 1, list.data);
  check('workspace search by phone number id finds B', (await S('GET', '/api/ops/workspaces?q=4002')).data?.workspaces?.[0]?.id === B.workspaceId);
  check('filter by billing state (trial) lists A and B', ((await S('GET', '/api/ops/workspaces?state=trial')).data?.workspaces || []).filter((w) => [A.workspaceId, B.workspaceId].includes(w.id)).length === 2);
  const detailA = await S('GET', `/api/ops/workspaces/${A.workspaceId}`);
  const chA = detailA.data?.channels?.[0];
  check('detail: channel with WABA, quality, messaging limit, Meta payment method unknown, no token',
    detailA.status === 200 && chA?.wabaId === '9401' && chA.qualityRating === 'GREEN' && chA.messagingLimit === 'TIER_1K' && chA.metaPaymentMethod === 'unknown' && !JSON.stringify(detailA.data).includes('token-ws-a'), chA);
  check('detail: trial quotas, onboarding checklist (channel done, deposit not), counts without chat text',
    detailA.data?.billing?.trial?.quota?.aiReplies === 300 && detailA.data.onboarding.items.find((i) => i.key === 'channelConnected')?.done === true
    && detailA.data.onboarding.items.find((i) => i.key === 'firstDeposit')?.done === false && detailA.data.counts.chats >= 1 && !JSON.stringify(detailA.data).includes('"halo"'), { counts: detailA.data?.counts, trial: detailA.data?.billing?.trial });
  const note = await S('POST', `/api/ops/workspaces/${A.workspaceId}/notes`, { body: 'Called the owner, onboarding tomorrow' });
  check('support adds an internal note', note.status === 201 && (await S('GET', `/api/ops/workspaces/${A.workspaceId}`)).data?.notes?.[0]?.body === 'Called the owner, onboarding tomorrow');
  check('onboarding: Meta payment method ticked by hand', (await S('PUT', `/api/ops/workspaces/${A.workspaceId}/onboarding`, { key: 'metaPaymentMethod', done: true })).status === 200
    && (await S('GET', `/api/ops/workspaces/${A.workspaceId}`)).data?.channels?.[0]?.metaPaymentMethod !== 'unknown');

  // ----- Trial actions -----
  const trialBefore = (await db.one('SELECT trial_ends_at FROM workspaces WHERE id = ?', [A.workspaceId])).trial_ends_at;
  check('extend trial needs a reason (400)', (await S('POST', `/api/ops/workspaces/${A.workspaceId}/trial/extend`, { days: 3 })).status === 400);
  const ext = await S('POST', `/api/ops/workspaces/${A.workspaceId}/trial/extend`, { days: 3, reason: 'Waiting for Meta verification' });
  const trialAfter = (await db.one('SELECT trial_ends_at FROM workspaces WHERE id = ?', [A.workspaceId])).trial_ends_at;
  check('extend trial by 3 days', ext.status === 200 && trialAfter - trialBefore === 3 * 86400000, { ext: ext.data, trialBefore, trialAfter });
  const quota = await S('PUT', `/api/ops/workspaces/${A.workspaceId}/trial/quota`, { quota: { aiReplies: 500 }, reason: 'Pilot customer' });
  check('trial quota changed (AI replies 500)', quota.status === 200 && (await api('GET', '/api/billing/status', { token: A.token })).data?.trial?.quotas?.aiReplies?.limit === 500, quota.data);

  // ----- Suspend blocks sends and automations for that workspace only -----
  const susp = await S('POST', `/api/ops/workspaces/${A.workspaceId}/suspend`, { reason: 'Spam complaints' });
  check('support suspends A', susp.status === 200 && susp.data?.after === 'suspended', susp.data);
  check('suspending again -> 409', (await S('POST', `/api/ops/workspaces/${A.workspaceId}/suspend`, { reason: 'Spam complaints' })).status === 409);
  const sendA = await api('POST', `/api/chats/${encodeURIComponent(`${CA}@c.us`)}/send?deviceId=${devA}`, { token: A.token, body: { message: 'x' } });
  check('suspended A: manual send -> 423 WORKSPACE_SUSPENDED', sendA.status === 423 && sendA.data?.code === 'WORKSPACE_SUSPENDED', sendA);
  const sendB = await api('POST', `/api/chats/${encodeURIComponent(`${CB}@c.us`)}/send?deviceId=${devB}`, { token: B.token, body: { message: 'Halo dari B' } });
  check('B is not affected: manual send -> 200', sendB.status === 200, sendB);
  check('suspended A: auto responder and AI entitlements denied; B allowed',
    !(await checkEntitlement(A.workspaceId, 'auto_responder')).allowed && !(await checkEntitlement(A.workspaceId, 'ai_reply')).allowed && (await checkEntitlement(B.workspaceId, 'auto_responder')).allowed);
  // New customers (a staff reply pauses the bots in that chat for 12 hours).
  const CA2 = '6281300000102';
  const CB2 = '6281300000203';
  const sentBefore = graphSends.length;
  await postWebhook(inboundWebhook({ phoneNumberId: '4001', wabaId: '9401', from: CA2, text: 'promo' }));
  await postWebhook(inboundWebhook({ phoneNumberId: '4002', wabaId: '9402', from: CB2, text: 'promo' }));
  await waitFor(() => graphSends.slice(sentBefore).some((p) => p.to === CB2));
  await sleep(400);
  const autoSends = graphSends.slice(sentBefore);
  check('inbound "promo": B gets its auto reply, suspended A does not', autoSends.some((p) => p.to === CB2 && p.text?.body === 'Ada promo hari ini') && !autoSends.some((p) => p.to === CA2), { autoSends, ar: B.ar?.status });
  check('suspended A can still read its chats', (await api('GET', `/api/chats?deviceId=${devA}`, { token: A.token })).status === 200);
  const unsusp = await S('POST', `/api/ops/workspaces/${A.workspaceId}/unsuspend`, { reason: 'Customer fixed the list' });
  check('unsuspend A -> sends work again', unsusp.status === 200 && (await api('POST', `/api/chats/${encodeURIComponent(`${CA}@c.us`)}/send?deviceId=${devA}`, { token: A.token, body: { message: 'Kembali aktif' } })).status === 200);

  // ----- Feature flags -----
  check('flag instagram off for A (reason required)', (await S('PUT', `/api/ops/workspaces/${A.workspaceId}/flags/instagram`, { enabled: false })).status === 400
    && (await S('PUT', `/api/ops/workspaces/${A.workspaceId}/flags/instagram`, { enabled: false, reason: 'Not in the pilot' })).status === 200);
  const igA = await api('POST', '/api/device/create', { token: A.token, body: { name: 'IG A', channel: 'instagram' } });
  check('A cannot add an Instagram channel (403 FEATURE_DISABLED)', igA.status === 403 && igA.data?.code === 'FEATURE_DISABLED', igA);
  check('B still can', (await api('POST', '/api/device/create', { token: B.token, body: { name: 'IG B', channel: 'instagram' } })).status === 200);
  await S('PUT', `/api/ops/workspaces/${A.workspaceId}/flags/broadcasts`, { enabled: false, reason: 'Pause broadcasts: quality dropped' });
  await S('PUT', `/api/ops/workspaces/${A.workspaceId}/flags/mcp`, { enabled: false, reason: 'Not in the pilot' });
  const stA = (await api('GET', '/api/billing/status', { token: A.token })).data;
  check('billing status: features.instagram false, broadcast + mcp entitlements "disabled"',
    stA?.features?.instagram === false && stA.entitlements?.broadcast?.reason === 'disabled' && stA.entitlements?.mcp?.reason === 'disabled' && stA.features.messenger === true, { features: stA?.features, b: stA?.entitlements?.broadcast });
  const bcA = await api('POST', `/api/broadcast/send?deviceId=${devA}`, { token: A.token, body: { numbers: JSON.stringify(['6281300000999']), templateName: 'promo', language: 'id' } });
  check('paused broadcasts: A broadcast -> 403 FEATURE_DISABLED', bcA.status === 403 && bcA.data?.code === 'FEATURE_DISABLED', bcA);
  const mcpA = await api('POST', '/api/mcp/servers', { token: A.token, body: { name: 'x', url: 'https://mcp.example.test' } });
  check('MCP off: A cannot add a connection (403 FEATURE_DISABLED)', mcpA.status === 403 && mcpA.data?.code === 'FEATURE_DISABLED', mcpA);
  check('quality page lists A under paused broadcasts', (await V('GET', '/api/ops/quality')).data?.broadcastsPaused?.some((p) => p.workspaceId === A.workspaceId));
  await S('PUT', `/api/ops/workspaces/${A.workspaceId}/flags/broadcasts`, { enabled: null, reason: 'Back to default' });
  check('flag reset to default -> broadcast entitlement no longer disabled', (await checkEntitlement(A.workspaceId, 'broadcast')).reason !== 'disabled');

  // ----- Money: adjustments, approvals, refunds -----
  const small = await F('POST', '/api/ops/finance/adjustments', { workspaceId: A.workspaceId, amount: 50000, reason: 'Compensation for downtime' });
  check('finance: adjustment of Rp50.000 (under the threshold) applied at once', small.status === 201 && small.data?.applied && small.data.result.balance === 50000, small.data);
  check('adjustment without a reason -> 400', (await F('POST', '/api/ops/finance/adjustments', { workspaceId: A.workspaceId, amount: 1000 })).status === 400);
  const big = await O('POST', '/api/ops/finance/adjustments', { workspaceId: A.workspaceId, amount: 150000, reason: 'Goodwill credit after outage' });
  check('owner: adjustment of Rp150.000 -> 202 pending approval', big.status === 202 && big.data?.pending && big.data.approval.status === 'pending', big.data);
  const balanceWhilePending = (await db.one('SELECT balance_idr FROM wallets WHERE workspace_id = ?', [A.workspaceId])).balance_idr;
  check('...and the balance does not move while pending', balanceWhilePending === 50000, balanceWhilePending);
  const approvalId = big.data?.approval?.id;
  const self = await O('POST', `/api/ops/finance/approvals/${approvalId}/approve`, {});
  check('the requesting owner cannot approve their own request (403 SELF_APPROVAL)', self.status === 403 && self.data?.code === 'SELF_APPROVAL', self);
  check('finance cannot approve (owner only)', (await F('POST', `/api/ops/finance/approvals/${approvalId}/approve`, {})).status === 403);
  check('support cannot reject someone else\'s request', (await S('POST', `/api/ops/finance/approvals/${approvalId}/reject`, {})).status === 403);
  check('still pending after those attempts', (await db.one('SELECT status FROM operator_approvals WHERE id = ?', [approvalId])).status === 'pending');
  const approved = await O2('POST', `/api/ops/finance/approvals/${approvalId}/approve`, { note: 'OK' });
  const balAfter = (await db.one('SELECT balance_idr FROM wallets WHERE workspace_id = ?', [A.workspaceId])).balance_idr;
  const ledgerRow = await db.one("SELECT * FROM wallet_ledger WHERE workspace_id = ? AND ref_type = 'approval' AND ref_id = ?", [A.workspaceId, approvalId]);
  check('a second owner approves -> applied (balance Rp200.000, ledger adjustment linked to the approval)',
    approved.status === 200 && approved.data?.status === 'approved' && balAfter === 200000 && ledgerRow?.type === 'adjustment' && Number(ledgerRow.amount_idr) === 150000, { approved: approved.data, balAfter, ledgerRow });
  check('approving twice -> 409', (await O2('POST', `/api/ops/finance/approvals/${approvalId}/approve`, {})).status === 409);
  const bigRefund = await O2('POST', '/api/ops/finance/refunds', { workspaceId: A.workspaceId, amount: 150000, reason: 'Customer closing account' });
  check('refund of Rp150.000 -> pending approval', bigRefund.status === 202 && bigRefund.data?.approval?.kind === 'refund', bigRefund.data);
  const rejected = await O('POST', `/api/ops/finance/approvals/${bigRefund.data?.approval?.id}/reject`, { note: 'Not agreed yet' });
  check('the other owner rejects it -> balance unchanged', rejected.data?.status === 'rejected' && (await db.one('SELECT balance_idr FROM wallets WHERE workspace_id = ?', [A.workspaceId])).balance_idr === 200000, rejected.data);
  const smallRefund = await F('POST', '/api/ops/finance/refunds', { workspaceId: A.workspaceId, amount: 20000, reason: 'Double charge refund' });
  check('refund of Rp20.000 applied as a ledger "refund"', smallRefund.status === 201 && smallRefund.data?.result?.balance === 180000
    && (await db.one("SELECT type, amount_idr FROM wallet_ledger WHERE workspace_id = ? ORDER BY id DESC LIMIT 1", [A.workspaceId]))?.type === 'refund', smallRefund.data);
  const tooMuch = await F('POST', '/api/ops/finance/adjustments', { workspaceId: A.workspaceId, amount: -99999, reason: 'Correction test' });
  check('a negative correction of Rp99.999 (under the threshold) applied', tooMuch.status === 201 && tooMuch.data?.result?.balance === 80001, tooMuch.data);
  check('...and one that would go negative -> 409 INSUFFICIENT_BALANCE', (await F('POST', '/api/ops/finance/refunds', { workspaceId: A.workspaceId, amount: 90000, reason: 'Too much refund' })).data?.code === 'INSUFFICIENT_BALANCE');
  check('notifier got approval.requested', notifierCalls.some((c) => c.event === 'approval.requested'));

  // ----- Manual top-up, Duitku re-check (rate-limited), report, invoices -----
  const manual = await F('POST', '/api/ops/finance/topups/manual', { workspaceId: B.workspaceId, amount: 250000, note: 'BCA transfer from Toko B, ref 123' });
  check('manual top-up with proof note', manual.status === 201 && manual.data?.status === 'paid' && manual.data.amount === 250000, manual.data);
  check('manual top-up without proof -> 400', (await F('POST', '/api/ops/finance/topups/manual', { workspaceId: B.workspaceId, amount: 1000 })).status === 400);
  const duitkuTopup = await api('POST', '/api/billing/topups', { token: A.token, body: { amount: 100000, paymentMethod: 'BC' } });
  check('customer creates a pending Duitku top-up', duitkuTopup.status === 201 && duitkuTopup.data?.status === 'pending', duitkuTopup);
  const recheck = await F('POST', `/api/ops/finance/topups/${duitkuTopup.data?.id}/recheck`);
  check('finance re-checks it with Duitku (signed status call, still pending)', recheck.status === 200 && recheck.data?.result === 'status_mismatch' && duitkuStatusCalls.length === 1, recheck.data);
  const recheck2 = await F('POST', `/api/ops/finance/topups/${duitkuTopup.data?.id}/recheck`);
  check('a second re-check within a minute -> 429 RATE_LIMITED', recheck2.status === 429 && recheck2.data?.code === 'RATE_LIMITED' && duitkuStatusCalls.length === 1, recheck2);
  const allTopups = await V('GET', '/api/ops/finance/topups?status=pending');
  check('viewer lists top-ups across workspaces (filter pending)', allTopups.status === 200 && allTopups.data.some((t) => t.id === duitkuTopup.data?.id) && allTopups.data.every((t) => t.status === 'pending'));
  const events = await F('GET', `/api/ops/finance/payment-events?topupId=${duitkuTopup.data?.id}`);
  check('payment events for the top-up (inquiry + status check)', events.data?.some((e) => e.source === 'inquiry') && events.data.some((e) => e.source === 'status_check'), events.data);
  const report = await F('GET', '/api/ops/finance/report');
  check('monthly report: top-ups by method (manual Rp250.000), refunds Rp20.000', report.data?.topupsByMethod?.some((m) => m.method === 'manual' && m.amount === 250000) && report.data.refunds.amount === 20000, report.data);
  const csv = await api('GET', '/api/ops/finance/report.csv', { token: financeUser.token, ops: financeUser.ops });
  check('report CSV export', csv.status === 200 && String(csv.headers.get('content-type')).includes('text/csv') && String(csv.data).includes('section,item,count') && String(csv.data).includes('topups'), String(csv.data).slice(0, 200));
  const invoices = await F('GET', '/api/ops/finance/invoices');
  check('invoices list includes the manual top-up', invoices.data?.some((i) => i.id === manual.data?.id && i.invoiceNumber.startsWith('INV/')));

  // ----- Pricing -----
  const price = await O('POST', '/api/ops/pricing/prices', { meter: 'ai_reply', unitPrice: 175, reason: 'New AI price' });
  const pricing = await V('GET', '/api/ops/pricing');
  check('owner adds a price (history kept: two ai_reply rows, current 175)', price.status === 201 && pricing.data?.history.filter((h) => h.meter === 'ai_reply').length === 2 && pricing.data.prices.ai_reply === 175, pricing.data?.prices);
  check('a price cannot start in the past', (await O('POST', '/api/ops/pricing/prices', { meter: 'ai_reply', unitPrice: 1, effectiveFrom: Date.now() - 86400000, reason: 'Backdating test' })).status === 400);
  const promo = await O('POST', '/api/ops/pricing/promo-codes', { code: 'hemat10', kind: 'percent', value: 10, maxUses: 5 });
  check('promo code created (upper-cased)', promo.status === 201 && promo.data?.code === 'HEMAT10');
  check('bonus rule created', (await O('POST', '/api/ops/pricing/bonus-rules', { minAmount: 500000, bonusPercent: 5 })).status === 201);

  // ----- Impersonation: read-only, expires -----
  check('impersonation needs a reason', (await S('POST', `/api/ops/workspaces/${B.workspaceId}/impersonate`, {})).status === 400);
  const imp = await S('POST', `/api/ops/workspaces/${B.workspaceId}/impersonate`, { reason: 'Customer asked for help with templates' });
  const impToken = imp.data?.token;
  check('support starts a 30-minute read-only view of B', imp.status === 201 && impToken && Math.abs(imp.data.session.expiresAt - Date.now() - 30 * 60000) < 60000, imp.data?.session);
  const meImp = await api('GET', '/api/auth/me', { token: impToken });
  check('/auth/me with the view token: workspace B, read-only marker, no platform role',
    meImp.status === 200 && meImp.data?.workspace?.id === B.workspaceId && meImp.data.impersonation?.sessionId === imp.data.session.id && meImp.data.platformRole === null, meImp.data);
  check('the view can read B\'s chats', (await api('GET', `/api/chats?deviceId=${devB}`, { token: impToken })).status === 200);
  const impSend = await api('POST', `/api/chats/${encodeURIComponent(`${CB}@c.us`)}/send?deviceId=${devB}`, { token: impToken, body: { message: 'x' } });
  check('the view cannot send (403 IMPERSONATION_READ_ONLY)', impSend.status === 403 && impSend.data?.code === 'IMPERSONATION_READ_ONLY', impSend);
  const impMutations = [
    await api('POST', '/api/device/create', { token: impToken, body: { name: 'x' } }),
    await api('PUT', `/api/auto-responders/x`, { token: impToken, body: {} }),
    await api('DELETE', `/api/device/${devB}`, { token: impToken }),
    await api('POST', '/api/billing/topups', { token: impToken, body: { amount: 100000, paymentMethod: 'BC' } })
  ];
  check('every mutating route refuses the view token (403)', impMutations.every((r) => r.status === 403 && r.data?.code === 'IMPERSONATION_READ_ONLY'), impMutations.map((r) => r.status));
  check('the view cannot reach A\'s devices', (await api('GET', `/api/chats?deviceId=${devA}`, { token: impToken })).status === 404);
  check('the view token cannot open /api/ops', (await api('GET', '/api/ops/dashboard', { token: impToken, ops: support.ops })).status === 403);
  const notesB = (await api('GET', '/api/billing/notifications', { token: B.token })).data?.notifications || [];
  check('B\'s admins are notified (support_access)', notesB.some((n) => n.kind === 'support_access' && n.body.includes('support@example.test')), notesB.map((n) => n.kind));
  check('B\'s agents/others: notification is admin-only', notesB.find((n) => n.kind === 'support_access')?.adminOnly === true);
  await db.run('UPDATE impersonation_sessions SET expires_at = ? WHERE id = ?', [Date.now() - 1000, imp.data.session.id]);
  const expired = await api('GET', '/api/auth/me', { token: impToken });
  check('after 30 minutes the view token stops working (401 IMPERSONATION_ENDED)', expired.status === 401 && expired.data?.code === 'IMPERSONATION_ENDED', expired);
  const imp2 = await S('POST', `/api/ops/workspaces/${B.workspaceId}/impersonate`, { reason: 'Second look at the inbox' });
  const ended = await S('POST', `/api/ops/impersonations/${imp2.data?.session?.id}/end`);
  check('ending the view early revokes it', ended.status === 200 && (await api('GET', '/api/auth/me', { token: imp2.data?.token })).status === 401);

  // ----- Password links -----
  const ownerRow = await db.one('SELECT id, workspace_id FROM users WHERE email = ?', [OWNER.email]);
  check('support cannot create a password link for a platform operator', (await S('POST', `/api/ops/workspaces/${ownerRow.workspace_id}/password-reset`, { userId: ownerRow.id })).status === 403);
  const link = await S('POST', `/api/ops/workspaces/${A.workspaceId}/password-reset`, { userId: A.userId });
  const tokenParam = link.data?.link ? new URL(link.data.link).searchParams.get('token') : null;
  check('support creates a one-time reset link for A\'s admin (shown, not e-mailed)', link.status === 201 && link.data.link.startsWith('https://crm.example.test/reset-password?token=') && link.data.delivered === false, link.data);
  check('only a hash of the token is stored', !(await db.one('SELECT token_hash FROM password_reset_tokens ORDER BY created_at DESC LIMIT 1')).token_hash.includes(tokenParam));
  check('public: the link describes the account', (await api('GET', `/api/auth/reset-password/${tokenParam}`)).data?.email === A.email);
  check('public: the new password is set', (await api('POST', '/api/auth/reset-password', { body: { token: tokenParam, password: 'new-password-a' } })).status === 200
    && (await api('POST', '/api/auth/login', { body: { email: A.email, password: 'new-password-a' } })).status === 200);
  check('the link works once', (await api('POST', '/api/auth/reset-password', { body: { token: tokenParam, password: 'another-pass' } })).status === 404);

  // ----- Leads: public endpoint with honeypot and rate limit -----
  const hp = await api('POST', '/api/public/leads', { body: { name: 'Bot', phone: '081234567890', website: 'http://spam.example' } });
  check('honeypot filled -> 201 but nothing stored', hp.status === 201 && Number((await db.one('SELECT COUNT(*) AS n FROM leads')).n) === 0);
  const lead1 = await api('POST', '/api/public/leads', { body: { name: 'Budi', business: 'Toko Budi', phone: '081234567890', email: 'budi@example.test', message: 'Minta akses' } });
  check('a real lead -> 201 stored as new', lead1.status === 201 && (await db.one("SELECT status, source FROM leads WHERE email = 'budi@example.test'"))?.source === 'landing');
  check('a lead without contact details -> 400', (await api('POST', '/api/public/leads', { body: { name: 'X' } })).status === 400);
  await api('POST', '/api/public/leads', { body: { name: 'Sari', phone: '081234567891' } });
  await api('POST', '/api/public/leads', { body: { name: 'Tono', phone: '081234567892' } });
  const limited = await api('POST', '/api/public/leads', { body: { name: 'Rina', phone: '081234567893' } });
  check('the 6th request from one IP within an hour -> 429', limited.status === 429 && limited.data?.code === 'RATE_LIMITED', limited);
  check('notifier got lead.created', notifierCalls.some((c) => c.event === 'lead.created'));
  const leadList = await S('GET', '/api/ops/leads?status=new');
  const budi = leadList.data?.find((l) => l.email === 'budi@example.test');
  check('support sees the leads (3 new)', leadList.data?.length === 3 && budi, leadList.data);
  check('lead status update', (await S('PUT', `/api/ops/leads/${budi.id}`, { status: 'contacted', notes: 'Called on WhatsApp' })).data?.status === 'contacted');
  const conv = await S('POST', `/api/ops/leads/${budi.id}/convert`, {});
  const invite = conv.data?.link?.link ? new URL(conv.data.link.link).searchParams.get('token') : null;
  check('convert lead -> workspace + admin + set-password link', conv.status === 201 && conv.data.workspace?.name === 'Toko Budi' && conv.data.lead.status === 'converted' && conv.data.link.purpose === 'invite', conv.data);
  check('the invited admin sets a password and signs in', (await api('POST', '/api/auth/reset-password', { body: { token: invite, password: 'budi-password' } })).status === 200
    && (await api('POST', '/api/auth/login', { body: { email: 'budi@example.test', password: 'budi-password' } })).data?.workspace?.id === conv.data.workspace.id);

  // ----- Export only contains that workspace's rows -----
  const exp = await api('GET', `/api/ops/workspaces/${A.workspaceId}/export`, { token: support.token, ops: support.ops, binary: true });
  check('export: a zip download', exp.status === 200 && String(exp.headers.get('content-type')).includes('zip') && exp.buffer.length > 100);
  const zip = await JSZip.loadAsync(exp.buffer);
  const read = async (name) => JSON.parse(await zip.file(`${name}.json`).async('string'));
  const devicesA = new Set((await db.many('SELECT id FROM devices WHERE workspace_id = ?', [A.workspaceId])).map((r) => r.id));
  let foreign = [];
  for (const name of Object.keys(zip.files).filter((n) => n.endsWith('.json') && n !== 'manifest.json')) {
    const rows = await read(name.replace(/\.json$/, ''));
    for (const row of rows) {
      if (name === 'workspaces.json' && row.id !== A.workspaceId) foreign.push([name, row.id]);
      if ('workspace_id' in row && row.workspace_id !== A.workspaceId) foreign.push([name, row.workspace_id]);
      if ('device_id' in row && row.device_id && !devicesA.has(row.device_id)) foreign.push([name, row.device_id]);
    }
  }
  const zipText = (await Promise.all(Object.keys(zip.files).map((n) => zip.file(n).async('string')))).join('\n');
  check('export: every row belongs to A (workspace_id / device_id)', foreign.length === 0, foreign.slice(0, 10));
  check('export: A\'s chats, messages and ledger are there', (await read('chats')).length >= 1 && (await read('messages')).length >= 1 && (await read('wallet_ledger')).length >= 3);
  check('export: no B data, no password hashes, no access tokens', !zipText.includes(B.workspaceId) && !zipText.includes(CB) && !zipText.includes('token-ws-a') && !zipText.includes('token-ws-b') && !zipText.includes('"password_hash":') && !zipText.includes('$2a$') && !zipText.includes('$2b$'), [B.workspaceId, CB, 'token-ws-a', 'token-ws-b', '"password_hash":', '$2a$', '$2b$'].filter((k) => zipText.includes(k)));

  // ----- Announcements -----
  const annAll = await S('POST', '/api/ops/announcements', { title: 'Maintenance Sunday 02:00', body: 'Short downtime', level: 'warning' });
  const annB = await S('POST', '/api/ops/announcements', { title: 'Only for B', audience: 'workspaces', workspaceIds: [B.workspaceId] });
  const seenA = (await api('GET', '/api/announcements', { token: A.token })).data || [];
  const seenB = (await api('GET', '/api/announcements', { token: B.token })).data || [];
  check('announcement for all reaches A and B; the targeted one only B', annAll.status === 201 && annB.status === 201
    && seenA.some((a) => a.id === annAll.data.id) && !seenA.some((a) => a.id === annB.data.id) && seenB.some((a) => a.id === annB.data.id), { seenA, seenB });

  // ----- Quality signals -----
  const { recordChannelInfoChange } = require('../ops/quality');
  await recordChannelInfoChange({ id: devB, workspaceId: B.workspaceId }, { quality_rating: 'GREEN', whatsapp_business_manager_messaging_limit: 'TIER_1K' }, { quality_rating: 'YELLOW', whatsapp_business_manager_messaging_limit: 'TIER_250' });
  const q = await S('GET', '/api/ops/quality');
  check('quality: rating drop and messaging limit change recorded and flagged', q.data?.events?.filter((e) => e.deviceId === devB).length === 2 && q.data.channels.find((c) => c.deviceId === devB)?.flagged === true, q.data?.events);
  check('notifier got channel.quality_dropped', notifierCalls.some((c) => c.event === 'channel.quality_dropped'));

  // ----- System (owner) -----
  const sys = await O('GET', '/api/ops/system');
  check('system: jobs, migrations (003_ops applied), errors', sys.status === 200 && sys.data.jobs?.billing && sys.data.jobs.pipeline && sys.data.migrations.some((m) => m.name === '003_ops') && Array.isArray(sys.data.errors), sys.data?.migrations);
  await api('POST', '/api/whatsapp/webhook', { raw: '{"object":"whatsapp_business_account"}', headers: { 'X-Hub-Signature-256': 'sha256=bad' } });
  check('a rejected webhook shows up in the system errors', await waitFor(async () => (await O('GET', '/api/ops/system?source=webhook')).data?.errors?.some((e) => e.message.includes('invalid X-Hub-Signature-256'))));
  check('support cannot list backups (owner only)', (await S('GET', '/api/ops/system/backups/files')).status === 403);
  check('owner lists backups through Ops', (await O('GET', '/api/ops/system/backups/files')).status === 200);

  // ----- Team: TOTP reset voids the old ops token -----
  check('viewer\'s ops token works before the reset', (await V('GET', '/api/ops/dashboard')).status === 200);
  const reset = await O('POST', `/api/ops/team/${viewer.userId}/reset-mfa`, { reason: 'Lost phone' });
  check('owner resets the viewer\'s TOTP', reset.status === 200 && reset.data.find((m) => m.email === viewer.email)?.mfaEnrolled === false);
  const afterReset = await V('GET', '/api/ops/dashboard');
  check('...the old ops token is void and the viewer must enrol again', afterReset.status === 401 && afterReset.data?.code === 'OPS_MFA_ENROLL_REQUIRED', afterReset);
  check('the last owner cannot be demoted (two owners now, demote one ok, then the other refused)',
    (await O('PUT', '/api/ops/team/role', { email: owner2.email, platformRole: 'support', reason: 'Role change test' })).status === 200
    && (await O('PUT', '/api/ops/team/role', { email: OWNER.email, platformRole: 'viewer', reason: 'Role change test' })).data?.code === 'LAST_OWNER');
  check('a role change voids that operator\'s ops token', (await O2('GET', '/api/ops/dashboard')).status === 401);

  // ----- Audit log -----
  await sleep(200);
  const audit = await O('GET', '/api/ops/audit?limit=500');
  const actions = new Set((audit.data || []).map((a) => a.action));
  const expected = [
    'mfa.enroll_started', 'mfa.enrolled', 'mfa.failed', 'settings.whatsapp.put', 'settings.payments.put', 'pricing.rules_changed', 'team.role_changed',
    'workspace.note_added', 'workspace.onboarding_updated', 'workspace.trial_extended', 'workspace.trial_quota_changed', 'workspace.suspend', 'workspace.unsuspend',
    'workspace.flag_off', 'workspace.flag_reset', 'finance.adjustment_applied', 'finance.adjustment_requested', 'finance.adjustment_approved',
    'finance.refund_requested', 'finance.refund_rejected', 'finance.refund_applied', 'finance.manual_topup', 'finance.topup_rechecked',
    'pricing.price_added', 'pricing.promo_added', 'pricing.bonus_rule_added', 'workspace.impersonation_started', 'workspace.impersonation_ended',
    'workspace.password_link_created', 'lead.updated', 'lead.converted', 'workspace.exported', 'announcement.created', 'team.mfa_reset'
  ];
  const missing = expected.filter((a) => !actions.has(a));
  check('audit log has a row for every action', missing.length === 0, missing);
  const suspendRow = audit.data.find((a) => a.action === 'workspace.suspend');
  check('audit row: actor, role, workspace, reason, IP, time', suspendRow?.actorEmail === support.email && suspendRow.actorRole === 'support' && suspendRow.workspaceId === A.workspaceId
    && suspendRow.reason === 'Spam complaints' && suspendRow.ip && suspendRow.createdAt, suspendRow);
  check('audit payloads never contain secrets', !JSON.stringify(audit.data).includes(APP_SECRET) && !JSON.stringify(audit.data).includes(DUITKU_KEY));
  const search = await O('GET', `/api/ops/audit?q=Spam`);
  check('audit search by text', search.data?.length >= 1 && search.data.every((a) => JSON.stringify(a).includes('Spam')), search.data?.length);
  check('audit filter by workspace', (await O('GET', `/api/ops/audit?workspaceId=${B.workspaceId}`)).data?.every((a) => a.workspaceId === B.workspaceId));
  const tamper = await db.run('UPDATE operator_audit_log SET reason = ? WHERE id = (SELECT MIN(id) FROM operator_audit_log)', ['x']).then(() => 'updated', (e) => e.message);
  const purge = await db.run('DELETE FROM operator_audit_log').then(() => 'deleted', (e) => e.message);
  check('audit log is append-only (UPDATE and early DELETE refused by the database)', /append-only/.test(tamper) && /two years/.test(purge), { tamper, purge });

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
    console.error('smoke-ops crashed:', error);
    if (testPg) await testPg.exit(1);
    else process.exit(1);
  });
