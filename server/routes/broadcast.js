// Broadcasts go out as approved template messages: recipients are usually
// outside the 24-hour customer service window, where free-form text is refused.
// Campaigns are stored in the database (history survives restarts), contacts who
// replied STOP are skipped, {nama} personalises variables, and a campaign can
// be scheduled for later.
const express = require('express');
const multer = require('multer');
const path = require('path');
const { statement, jsonStringify, jsonParse } = require('../db');
const { getChatsStore, isDeviceConnected, sendTemplateMessage, isOptedOut, onMessageStatus, getDeviceChannel } = require('../whatsapp');
const { prepareTemplate, parseParams, renderPreview } = require('../waTemplates');
const { extractDigits } = require('../phoneNumbers');
const { scopedDeviceId, isDeviceInWorkspace, emitToDevice, getDeviceWorkspaceId } = require('../tenancy');
const { requireActiveWorkspace } = require('../middleware/auth');
const { checkEntitlement, recordUsage } = require('../billing/entitlements');

const router = express.Router();

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(__dirname, '..', 'uploads')),
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, uniqueSuffix + '-' + file.originalname.replace(/[^\w.\-]+/g, '_'));
  }
});
const upload = multer({ storage, limits: { fileSize: 100 * 1024 * 1024 } });

const insertStmt = statement(`
  INSERT INTO broadcasts (id, device_id, template_name, language, created_by, total, sent, failed, skipped, status,
    results_json, numbers_json, payload_json, delay_min, delay_max, scheduled_at, created_at, finished_at)
  VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, ?, '[]', ?, ?, ?, ?, ?, ?, NULL)
`);
const progressStmt = statement('UPDATE broadcasts SET sent = ?, failed = ?, skipped = ?, status = ?, results_json = ?, finished_at = ? WHERE id = ?');
const selectOneStmt = statement('SELECT * FROM broadcasts WHERE id = ?');
const selectRecentStmt = statement('SELECT * FROM broadcasts ORDER BY created_at DESC LIMIT ?');
const selectByStatusStmt = statement('SELECT * FROM broadcasts WHERE status = ?');
const claimStmt = statement("UPDATE broadcasts SET status = 'running' WHERE id = ? AND status = 'scheduled'");
// Campaigns of one workspace = campaigns of its numbers.
const selectRecentForWorkspaceStmt = statement(`
  SELECT * FROM broadcasts
  WHERE device_id IN (SELECT id FROM devices WHERE workspace_id = ?)
  ORDER BY created_at DESC LIMIT ?
`);

// Campaigns being sent right now (live counters); everything else comes from the database.
const running = new Map();
// wamid -> broadcast id, so late delivery failures update the campaign report.
const messageIndex = new Map();
let io = null;

function rowToBroadcast(row) {
  const live = running.get(row.id);
  if (live) return publicState(live);
  return {
    id: row.id,
    deviceId: row.device_id,
    templateName: row.template_name,
    language: row.language,
    createdBy: row.created_by,
    total: row.total,
    sent: row.sent,
    failed: row.failed,
    skipped: row.skipped || 0,
    pending: Math.max(0, row.total - row.sent - row.failed - (row.skipped || 0)),
    status: row.status,
    results: jsonParse(row.results_json, []),
    scheduledAt: row.scheduled_at || null,
    createdAt: row.created_at,
    finishedAt: row.finished_at || null
  };
}

function publicState(state) {
  const { prepared, numbers, ...rest } = state;
  return rest;
}

// Used by the dashboard: the workspace's campaigns, keyed by id.
async function getActiveBroadcasts(workspaceId) {
  const map = new Map();
  if (!workspaceId) return map;
  for (const row of await selectRecentForWorkspaceStmt.all(workspaceId, 1000)) map.set(row.id, rowToBroadcast(row));
  return map;
}

// A campaign row only when its number belongs to the caller's workspace.
async function findWorkspaceBroadcast(req, id) {
  const row = await selectOneStmt.get(id);
  return row && await isDeviceInWorkspace(row.device_id, req.user?.workspaceId) ? row : null;
}

async function save(state) {
  await progressStmt.run(state.sent, state.failed, state.skipped, state.status, jsonStringify(state.results), state.finishedAt || null, state.id);
}

function toChatId(input) {
  const raw = String(input || '').trim();
  if (/@(c\.us|bsuid)$/.test(raw)) return raw;
  let digits = extractDigits(raw);
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
  if (!/^\d{8,15}$/.test(digits)) throw new Error('Invalid target number');
  return `${digits}@c.us`;
}

// "{nama}" in a variable becomes the contact's saved name (or "Kak").
function personalise(input, chat) {
  const name = chat?.name && !/^\+?\d+$/.test(chat.name) && chat.name !== 'WhatsApp user' ? chat.name.split(' ')[0] : 'Kak';
  const fill = (v) => String(v ?? '').replace(/\{nama\}/gi, name);
  return {
    ...input,
    headerValues: (input.headerValues || []).map(fill),
    bodyValues: (input.bodyValues || []).map(fill),
    buttonValues: Object.fromEntries(Object.entries(input.buttonValues || {}).map(([k, vals]) => [k, (vals || []).map(fill)]))
  };
}

function emitProgress(state, currentNumber) {
  emitToDevice(io, state.deviceId, 'broadcast_progress', {
    deviceId: state.deviceId,
    broadcastId: state.id,
    sent: state.sent,
    failed: state.failed,
    skipped: state.skipped,
    pending: state.pending,
    total: state.total,
    currentNumber
  });
}

async function processBroadcast(state) {
  const { buildComponents } = require('../waTemplates');
  const { template, input } = state.prepared;
  const chats = getChatsStore(state.deviceId);
  state.status = 'running';
  await save(state);

  for (let i = 0; i < state.numbers.length; i++) {
    const target = state.numbers[i];
    try {
      const chatId = toChatId(target);
      if (isOptedOut(state.deviceId, chatId)) {
        state.skipped++;
        state.results.push({ number: target, status: 'skipped', error: 'Contact replied STOP (opted out)', timestamp: Date.now() });
      } else {
        const personal = personalise(input, chats?.get(chatId));
        const components = buildComponents(template, personal);
        const msg = await sendTemplateMessage(state.deviceId, chatId, {
          name: template.name,
          language: template.language,
          components,
          previewText: renderPreview(template, personal)
        });
        state.sent++;
        messageIndex.set(msg.id, state.id);
        state.results.push({ number: target, status: 'sent', messageId: msg.id, timestamp: Date.now() });
      }
    } catch (error) {
      state.failed++;
      state.results.push({ number: target, status: 'failed', error: error.message, timestamp: Date.now() });
    }
    state.pending--;
    emitProgress(state, target);
    if (i % 10 === 9) await save(state);

    if (i < state.numbers.length - 1) {
      const delay = (state.delayMin + Math.random() * (state.delayMax - state.delayMin)) * 1000;
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  state.status = 'completed';
  state.finishedAt = Date.now();
  await save(state);
  running.delete(state.id);
  emitToDevice(io, state.deviceId, 'broadcast_complete', {
    deviceId: state.deviceId,
    broadcastId: state.id,
    sent: state.sent,
    failed: state.failed,
    skipped: state.skipped,
    total: state.total
  });
}

function start(state) {
  running.set(state.id, state);
  // Trial quota counts recipients (Meta bills the template messages themselves).
  getDeviceWorkspaceId(state.deviceId)
    .then((workspaceId) => recordUsage(workspaceId, 'broadcast_recipient', state.total, { broadcastId: state.id, refType: 'broadcast' }))
    .catch((error) => console.warn('[broadcast] usage not recorded:', error.message));
  processBroadcast(state).catch((error) => {
    console.error('Error processing broadcast:', error);
    state.status = 'failed';
    state.finishedAt = Date.now();
    save(state).catch((e) => console.error('Error saving broadcast:', e.message));
    running.delete(state.id);
    emitToDevice(io, state.deviceId, 'broadcast_complete', {
      deviceId: state.deviceId, broadcastId: state.id, sent: state.sent, failed: state.failed, total: state.total, error: error.message
    });
  });
}

function stateFromRow(row) {
  const payload = jsonParse(row.payload_json, null);
  return {
    id: row.id,
    deviceId: row.device_id,
    templateName: row.template_name,
    language: row.language,
    createdBy: row.created_by,
    total: row.total,
    sent: 0,
    failed: 0,
    skipped: 0,
    pending: row.total,
    status: row.status,
    results: [],
    scheduledAt: row.scheduled_at || null,
    createdAt: row.created_at,
    numbers: jsonParse(row.numbers_json, []),
    prepared: payload,
    delayMin: row.delay_min ?? 1,
    delayMax: row.delay_max ?? 1
  };
}

async function startDueCampaigns() {
  for (const row of await selectByStatusStmt.all('scheduled')) {
    if (row.scheduled_at > Date.now()) continue;
    if (!isDeviceConnected(row.device_id)) continue;
    // Locked by billing: stays scheduled and goes out once the workspace has a balance again.
    const workspaceId = await getDeviceWorkspaceId(row.device_id);
    if (!(await checkEntitlement(workspaceId, 'broadcast', { quantity: row.total })).allowed) continue;
    // Claim it first so two app instances never send the same campaign.
    const claimed = await claimStmt.run(row.id);
    if (!claimed.changes) continue;
    start(stateFromRow({ ...row, status: 'running' }));
  }
}

// Start scheduled campaigns that are due; mark campaigns that were cut off by a restart.
async function initBroadcasts(socketIO) {
  io = socketIO;
  for (const row of await selectByStatusStmt.all('running')) {
    await progressStmt.run(row.sent, row.failed, row.skipped || 0, 'interrupted', row.results_json, Date.now(), row.id);
  }
  for (const row of await selectRecentStmt.all(50)) {
    for (const r of jsonParse(row.results_json, [])) if (r.messageId) messageIndex.set(r.messageId, row.id);
  }
  const tick = () => startDueCampaigns().catch((error) => console.error('[broadcast] scheduler tick failed:', error.message));
  setInterval(tick, 30 * 1000).unref();
  setTimeout(tick, 5000).unref();

  // A message Meta accepted can still fail later (e.g. the number isn't on WhatsApp).
  onMessageStatus(({ messageId, ack, error }) => {
    if (ack !== -1) return;
    const broadcastId = messageIndex.get(messageId);
    if (!broadcastId) return;
    markLateFailure(broadcastId, messageId, error).catch((e) => console.warn('[broadcast] late failure not saved:', e.message));
  });
}

async function markLateFailure(broadcastId, messageId, error) {
  {
    const live = running.get(broadcastId);
    const row = live ? null : await selectOneStmt.get(broadcastId);
    const state = live || (row && { ...rowToBroadcast(row), finishedAt: row.finished_at });
    if (!state) return;
    const result = state.results.find((r) => r.messageId === messageId);
    if (!result || result.status !== 'sent') return;
    result.status = 'failed';
    result.error = error?.title || error?.message || 'Not delivered';
    state.sent--;
    state.failed++;
    await save(state);
  }
}

// POST /api/broadcast/send — multipart:
//   numbers (JSON array), templateName, language, params (JSON), headerFile?, delayMin, delayMax (seconds),
//   scheduledAt? (ISO time or ms) — omit to send now
router.post('/send', requireActiveWorkspace, upload.single('headerFile'), async (req, res) => {
  try {
    const deviceId = await scopedDeviceId(req, res, req.query.deviceId || req.body?.deviceId);
    if (!deviceId) return;
    if (getDeviceChannel(deviceId) !== 'whatsapp') return res.status(400).json({ error: 'Broadcasts are WhatsApp only', code: 'CHANNEL_UNSUPPORTED' });
    if (!isDeviceConnected(deviceId)) return res.status(400).json({ error: 'WhatsApp number is not connected' });

    let numberList;
    try { numberList = JSON.parse(req.body.numbers || '[]'); } catch { numberList = []; }
    numberList = Array.from(new Set((Array.isArray(numberList) ? numberList : []).map((n) => String(n).trim()).filter(Boolean)));
    if (numberList.length === 0) return res.status(400).json({ error: 'No numbers provided' });

    const { templateName, language } = req.body;
    if (!templateName || !language) return res.status(400).json({ error: 'Choose an approved template' });

    const entitlement = await checkEntitlement(req.user.workspaceId, 'broadcast', { quantity: numberList.length });
    if (!entitlement.allowed && entitlement.reason === 'disabled') {
      return res.status(403).json({ error: 'Broadcasts are paused for this workspace. Contact support.', code: 'FEATURE_DISABLED', flag: entitlement.detail });
    }
    if (!entitlement.allowed) {
      const message = entitlement.detail === 'trial_quota'
        ? 'The trial includes 100 broadcast recipients in total. Top up to send to more.'
        : 'Broadcasts are paused until the balance is topped up.';
      return res.status(entitlement.reason === 'suspended' ? 423 : 402).json({ error: message, code: entitlement.reason === 'suspended' ? 'WORKSPACE_SUSPENDED' : 'needs_deposit', reason: entitlement.reason, detail: entitlement.detail || null });
    }

    let scheduledAt = null;
    if (req.body.scheduledAt) {
      scheduledAt = Number.isFinite(Number(req.body.scheduledAt)) ? Number(req.body.scheduledAt) : Date.parse(req.body.scheduledAt);
      if (!Number.isFinite(scheduledAt)) return res.status(400).json({ error: 'Invalid schedule time' });
      if (scheduledAt < Date.now() - 60 * 1000) return res.status(400).json({ error: 'Schedule time is in the past' });
    }

    // "{nama}" is filled per recipient, so validate with a sample name.
    const params = parseParams(req.body.params);
    const prepared = await prepareTemplate(deviceId, { name: templateName, language, params: personalise(params, null) }, req.file);
    prepared.input = { ...params, headerMediaId: prepared.input.headerMediaId };

    const num = (v, fallback) => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : fallback);
    const delayMin = Math.max(0, num(req.body.delayMin, 1));
    const delayMax = Math.max(delayMin, num(req.body.delayMax, delayMin));
    // Random tail: campaigns from different workspaces can start in the same millisecond.
    const id = `${Date.now()}${Math.floor(Math.random() * 1000).toString().padStart(3, '0')}`;
    const status = scheduledAt && scheduledAt > Date.now() ? 'scheduled' : 'queued';
    await insertStmt.run(
      id, deviceId, prepared.template.name, prepared.template.language, req.user?.id || null, numberList.length, status,
      jsonStringify(numberList), jsonStringify({ template: prepared.template, input: prepared.input }),
      delayMin, delayMax, scheduledAt, Date.now()
    );

    res.json({ broadcastId: id, total: numberList.length, status, scheduledAt });
    if (status === 'queued') start(stateFromRow(await selectOneStmt.get(id)));
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('Error starting broadcast:', error);
    res.status(status).json({ error: error.message });
  }
});

// POST /api/broadcast/:id/cancel — only for scheduled campaigns
router.post('/:id/cancel', async (req, res) => {
  const row = await findWorkspaceBroadcast(req, req.params.id);
  if (!row) return res.status(404).json({ error: 'Broadcast not found' });
  if (row.status !== 'scheduled') return res.status(400).json({ error: 'Only scheduled broadcasts can be cancelled' });
  await progressStmt.run(0, 0, 0, 'cancelled', '[]', Date.now(), row.id);
  res.json({ success: true });
});

// GET /api/broadcast/import-session — phone numbers of every 1:1 chat this number has
// (contacts who opted out are left out).
router.get('/import-session', async (req, res) => {
  const deviceId = await scopedDeviceId(req, res, req.query.deviceId);
  if (!deviceId) return;
  const chats = Array.from(getChatsStore(deviceId)?.values() || []);
  const direct = chats.filter((chat) => !chat.isGroup && !chat.optedOut);
  const numbers = Array.from(new Set(direct.map((chat) => extractDigits(chat.phoneNumber)).filter((d) => /^\d{8,15}$/.test(d)))).sort();
  res.json({
    numbers,
    total: numbers.length,
    stats: {
      source: 'store',
      chatsScanned: direct.length,
      optedOut: chats.filter((c) => c.optedOut).length,
      resolvedCount: numbers.length,
      unresolvedCount: direct.length - numbers.length
    }
  });
});

// GET /api/broadcast/status/:id
router.get('/status/:id', async (req, res) => {
  const row = await findWorkspaceBroadcast(req, req.params.id);
  if (!row) return res.status(404).json({ error: 'Broadcast not found' });
  res.json(rowToBroadcast(row));
});

// GET /api/broadcast/history?deviceId=
router.get('/history', async (req, res) => {
  const list = (await selectRecentForWorkspaceStmt.all(req.user.workspaceId, 200)).map(rowToBroadcast)
    .filter((b) => !req.query.deviceId || b.deviceId === req.query.deviceId)
    .map(({ results, ...rest }) => rest);
  res.json(list);
});

module.exports = { router, getActiveBroadcasts, initBroadcasts };
