// Core device + conversation state for every channel.
//
// A "device" is one channel account: a WhatsApp Business phone number
// (phone_number_id inside a WABA), a Facebook Page (Messenger) or an Instagram
// professional account linked to a Page — see channels/index.js. Inbound
// traffic arrives through the one Meta webhook (routes/whatsappWebhook.js →
// handleWebhookPayload, dispatched on payload.object); outbound goes through the
// device's channel adapter. Chats, the 24-hour window, automations and socket
// events are channel-neutral. Chats and messages are cached in per-device Maps
// and written through to PostgreSQL (batched upserts, see markDirty).
const path = require('path');
const fs = require('fs');
const { one, many, run, tx, jsonStringify, jsonParse, toInt, fromInt, DATA_DIR } = require('./db');
const { findMatchingAutoResponder, recordAutoResponse } = require('./autoResponder');
const { findMatchingAiChatbot } = require('./aiChatbots');
const { extractDigits, formatPhoneNumber } = require('./phoneNumbers');
const cloud = require('./whatsappCloud');
const { emitToWorkspace, listWorkspaces } = require('./tenancy');
const { getAdapter, normalizeChannel, adapterForWebhookObject, channelForChatId, PAGE_CHANNELS } = require('./channels');
const pageMessaging = require('./channels/pageMessaging');
const { getWaSettings } = require('./waSettings');
const { sealOnce: sealSecret, openSafe: openSecret } = require('./secretBox');
const billingHooks = require('./billing/hooks');
const { checkEntitlement } = require('./billing/entitlements');
const { logSystemEvent } = require('./ops/systemLog');

let io = null;

// deviceId -> { id, name, workspaceId, channel, status, info, credentials, messagesStore, chatsStore, dirtyChats, dirtyMessages, sentIds }
// Every socket event about a device goes only to its workspace's room (see tenancy.js).
const devices = new Map();

const SERVICE_WINDOW_SECONDS = 24 * 60 * 60;
const HUMAN_AGENT_WINDOW_SECONDS = pageMessaging.HUMAN_AGENT_WINDOW_SECONDS;
// Messenger/Instagram echo every message the Page sends, ours included, and an
// echo can beat the Send API response. Echoes wait this long so our own send is
// recorded first and the echo is recognised as a duplicate.
const ECHO_DELAY_MS = Number(process.env.ECHO_DELAY_MS ?? 2500);
const MEDIA_DIR = path.join(__dirname, 'media');
const UPLOADS_DIR = path.join(__dirname, 'uploads');
const persistTimers = new Map();

for (const dir of [DATA_DIR, MEDIA_DIR, UPLOADS_DIR]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

const SELECT_DEVICES_SQL = `
  SELECT id, name, workspace_id, created_at, phone_number_id, waba_id, access_token, connection_type, phone_info_json, connected_at,
         channel, page_id, ig_user_id, channel_info_json, token_expires_at
  FROM devices`;
const UPDATE_CREDENTIALS_SQL = `
  UPDATE devices SET phone_number_id = ?, waba_id = ?, access_token = ?, connection_type = ?, phone_info_json = ?, connected_at = ?
  WHERE id = ?`;
const UPDATE_PAGE_CREDENTIALS_SQL = `
  UPDATE devices SET page_id = ?, ig_user_id = ?, access_token = ?, connection_type = ?, channel_info_json = ?, connected_at = ?, token_expires_at = ?
  WHERE id = ?`;

const CHAT_COLUMNS = [
  'device_id', 'chat_id', 'name', 'is_group', 'phone_number', 'formatted_phone_number',
  'pipeline_json', 'unread_count', 'last_message_json', 'timestamp', 'profile_pic', 'user_id',
  'assigned_user_id', 'bot_paused_until', 'opted_out', 'opted_out_at', 'custom_name', 'tags_json', 'notes', 'channel',
  'needs_human', 'handoff_reason', 'handoff_at', 'ai_no_answer_streak'
];
const CHAT_UPSERT_TAIL = `
  ON CONFLICT (device_id, chat_id) DO UPDATE SET
    name = excluded.name,
    is_group = excluded.is_group,
    phone_number = excluded.phone_number,
    formatted_phone_number = excluded.formatted_phone_number,
    pipeline_json = excluded.pipeline_json,
    unread_count = excluded.unread_count,
    last_message_json = excluded.last_message_json,
    timestamp = excluded.timestamp,
    profile_pic = excluded.profile_pic,
    user_id = COALESCE(excluded.user_id, chats.user_id),
    assigned_user_id = excluded.assigned_user_id,
    bot_paused_until = excluded.bot_paused_until,
    opted_out = excluded.opted_out,
    opted_out_at = excluded.opted_out_at,
    custom_name = excluded.custom_name,
    tags_json = excluded.tags_json,
    notes = excluded.notes,
    channel = excluded.channel,
    needs_human = excluded.needs_human,
    handoff_reason = excluded.handoff_reason,
    handoff_at = excluded.handoff_at,
    ai_no_answer_streak = excluded.ai_no_answer_streak`;
const MESSAGE_COLUMNS = [
  'id', 'device_id', 'chat_id', 'msg_from', 'msg_to', 'from_me', 'body', 'timestamp',
  'type', 'has_media', 'media_json', 'ack', 'contact_name', 'quoted_message_json', 'error_json', 'meta_json'
];
const MESSAGE_UPSERT_TAIL = `
  ON CONFLICT (device_id, id) DO UPDATE SET
    ack = excluded.ack,
    body = excluded.body,
    media_json = excluded.media_json,
    error_json = excluded.error_json,
    meta_json = excluded.meta_json`;
// Rows per multi-row INSERT (24 columns x 500 rows stays far below PostgreSQL's 65535 parameters).
const UPSERT_CHUNK_ROWS = 500;

// ---------- Errors ----------

class WhatsAppError extends Error {
  constructor(message, code, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

// ---------- Row mapping ----------

function rowToChat(row) {
  return {
    id: row.chat_id,
    name: row.name || '',
    isGroup: fromInt(row.is_group),
    phoneNumber: row.phone_number || null,
    formattedPhoneNumber: row.formatted_phone_number || null,
    pipeline: jsonParse(row.pipeline_json, null),
    unreadCount: Number(row.unread_count) || 0,
    lastMessage: jsonParse(row.last_message_json, null),
    timestamp: Number(row.timestamp) || 0,
    profilePic: row.profile_pic || null,
    userId: row.user_id || null,
    assignedUserId: row.assigned_user_id || null,
    botPausedUntil: Number(row.bot_paused_until) || 0,
    optedOut: fromInt(row.opted_out),
    optedOutAt: Number(row.opted_out_at) || null,
    customName: fromInt(row.custom_name),
    tags: jsonParse(row.tags_json, []) || [],
    notes: row.notes || '',
    channel: row.channel || channelForChatId(row.chat_id),
    needsHuman: fromInt(row.needs_human),
    handoffReason: row.handoff_reason || null,
    handoffAt: Number(row.handoff_at) || null,
    aiNoAnswerStreak: Number(row.ai_no_answer_streak) || 0,
    lastInboundAt: 0
  };
}

function rowToMessage(row) {
  return {
    id: row.id,
    chatId: row.chat_id,
    from: row.msg_from,
    to: row.msg_to,
    fromMe: fromInt(row.from_me),
    body: row.body || '',
    timestamp: Number(row.timestamp) || 0,
    type: row.type,
    hasMedia: fromInt(row.has_media),
    media: jsonParse(row.media_json, null),
    ack: Number(row.ack) || 0,
    contactName: row.contact_name || '',
    quotedMessage: jsonParse(row.quoted_message_json, null),
    error: jsonParse(row.error_json, null),
    meta: jsonParse(row.meta_json, null)
  };
}

function rowChannel(row) {
  return normalizeChannel(row?.channel) || 'whatsapp';
}

function rowToCredentials(row) {
  const channel = rowChannel(row);
  if (PAGE_CHANNELS.includes(channel)) {
    if (!row?.page_id || !row?.access_token) return null;
    if (channel === 'instagram' && !row.ig_user_id) return null;
    return {
      channel,
      pageId: row.page_id,
      igUserId: row.ig_user_id || null,
      accessToken: openSecret(row.access_token),
      connectionType: row.connection_type || 'manual',
      connectedAt: Number(row.connected_at) || null,
      tokenExpiresAt: Number(row.token_expires_at) || null
    };
  }
  if (!row?.phone_number_id || !row?.access_token) return null;
  return {
    phoneNumberId: row.phone_number_id,
    wabaId: row.waba_id || null,
    accessToken: openSecret(row.access_token),
    connectionType: row.connection_type || 'manual',
    connectedAt: Number(row.connected_at) || null
  };
}

async function loadPersistedStores(id) {
  const chatsStore = new Map();
  const messagesStore = new Map();

  for (const row of await many('SELECT * FROM chats WHERE device_id = ?', [id])) {
    const chat = rowToChat(row);
    chatsStore.set(chat.id, chat);
  }

  // row_seq keeps insertion order between messages of the same second.
  for (const row of await many('SELECT * FROM messages WHERE device_id = ? ORDER BY chat_id, timestamp ASC, row_seq ASC', [id])) {
    const message = rowToMessage(row);
    if (!messagesStore.has(message.chatId)) messagesStore.set(message.chatId, []);
    messagesStore.get(message.chatId).push(message);
    if (!message.fromMe) {
      const chat = chatsStore.get(message.chatId);
      if (chat && message.timestamp > chat.lastInboundAt) chat.lastInboundAt = message.timestamp;
    }
  }

  return { chatsStore, messagesStore };
}

// ---------- Persistence ----------

// INTEGER / BIGINT columns: PostgreSQL rejects fractions (SQLite stored anything).
function int(value) {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : 0;
}

function intOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : null;
}

function chatParams(deviceId, chat) {
  return [
    deviceId, chat.id, chat.name || '',
    toInt(chat.isGroup),
    chat.phoneNumber || null,
    chat.formattedPhoneNumber || null,
    jsonStringify(chat.pipeline || null),
    int(chat.unreadCount),
    jsonStringify(chat.lastMessage || null),
    int(chat.timestamp),
    chat.profilePic || null,
    chat.userId || null,
    chat.assignedUserId || null,
    int(chat.botPausedUntil),
    toInt(chat.optedOut),
    intOrNull(chat.optedOutAt),
    toInt(chat.customName),
    jsonStringify(Array.isArray(chat.tags) ? chat.tags : []),
    chat.notes || null,
    chat.channel || channelForChatId(chat.id),
    toInt(chat.needsHuman),
    chat.handoffReason || null,
    intOrNull(chat.handoffAt),
    int(chat.aiNoAnswerStreak)
  ];
}

function messageParams(deviceId, m) {
  return [
    m.id, deviceId, m.chatId,
    m.from || null, m.to || null,
    toInt(m.fromMe),
    m.body || '',
    int(m.timestamp),
    m.type || null,
    toInt(m.hasMedia),
    jsonStringify(m.media || null),
    int(m.ack),
    m.contactName || '',
    jsonStringify(m.quotedMessage || null),
    jsonStringify(m.error || null),
    jsonStringify(m.meta || null)
  ];
}

// INSERT ... VALUES (...), (...) ON CONFLICT DO UPDATE, in chunks. Each row's
// key must be unique inside one statement (callers dedupe).
async function upsertRows(t, table, columns, tail, rows) {
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK_ROWS) {
    const chunk = rows.slice(i, i + UPSERT_CHUNK_ROWS);
    const params = [];
    const tuples = chunk.map((values) => {
      const placeholders = values.map((value) => {
        params.push(value);
        return `$${params.length}`;
      });
      return `(${placeholders.join(', ')})`;
    });
    await t.run(`INSERT INTO ${table} (${columns.join(', ')}) VALUES ${tuples.join(', ')} ${tail}`, params);
  }
}

// One transaction per write: the given chats and messages of one device.
async function writeRows(deviceId, chats, messages) {
  const device = devices.get(deviceId);
  const chatRows = new Map();
  for (const chat of chats) if (chat?.id) chatRows.set(chat.id, chatParams(deviceId, chat));
  const messageRows = new Map();
  for (const m of messages) if (m?.id) messageRows.set(m.id, messageParams(deviceId, m));
  if (chatRows.size === 0 && messageRows.size === 0) return;
  await tx(async (t) => {
    await upsertRows(t, 'chats', CHAT_COLUMNS, CHAT_UPSERT_TAIL, Array.from(chatRows.values()));
    await upsertRows(t, 'messages', MESSAGE_COLUMNS, MESSAGE_UPSERT_TAIL, Array.from(messageRows.values()));
  });
  if (device) device.writeFailures = 0;
}

// Writes for one device run one after the other, so an older snapshot never
// lands after a newer one.
function queueWrite(device, task) {
  const next = (device.writeQueue || Promise.resolve()).then(task);
  device.writeQueue = next.catch(() => {});
  return next;
}

// Writes every chat of the device (plus the messages still waiting in the
// dirty set). Used by code that mutates chats in place without markDirty
// (pipelines, scheduler). Messages are only ever changed inside this module,
// which always marks them dirty, so they are not rewritten wholesale.
async function persistDeviceStores(id) {
  const device = devices.get(id);
  if (!device) return;
  const timer = persistTimers.get(id);
  if (timer) {
    clearTimeout(timer);
    persistTimers.delete(id);
  }
  const chats = Array.from(device.chatsStore.values());
  const messages = Array.from(device.dirtyMessages.values());
  device.dirtyChats.clear();
  device.dirtyMessages.clear();
  try {
    await queueWrite(device, () => writeRows(id, chats, messages));
  } catch (error) {
    console.error(`Error persisting chat cache for ${id}:`, error.message);
    requeueDirty(device, chats.map((c) => c.id), messages);
  }
}

// A failed write (e.g. the database was briefly unreachable) is retried every
// 5 s; after 5 failures in a row the batch is dropped (logged) so one bad row
// cannot block every later write of the device.
const MAX_WRITE_RETRIES = 5;

function requeueDirty(device, chatIds, messages) {
  if (devices.get(device.id) !== device) return;
  device.writeFailures = (device.writeFailures || 0) + 1;
  if (device.writeFailures > MAX_WRITE_RETRIES) {
    console.error(`[whatsapp] device ${device.id}: dropping ${chatIds.length} chat(s) / ${messages.length} message(s) after ${MAX_WRITE_RETRIES} failed writes`);
    device.writeFailures = 0;
    return;
  }
  for (const chatId of chatIds) device.dirtyChats.add(chatId);
  for (const m of messages) if (!device.dirtyMessages.has(m.id)) device.dirtyMessages.set(m.id, m);
  scheduleFlush(device, 5000);
}

async function flushDirty(id) {
  const device = devices.get(id);
  if (!device) return;
  const chatIds = Array.from(device.dirtyChats);
  const chats = chatIds.map((chatId) => device.chatsStore.get(chatId)).filter(Boolean);
  const messages = Array.from(device.dirtyMessages.values());
  device.dirtyChats.clear();
  device.dirtyMessages.clear();
  if (chats.length === 0 && messages.length === 0) return;
  try {
    await queueWrite(device, () => writeRows(id, chats, messages));
  } catch (error) {
    console.error(`Error persisting changes for ${id}:`, error.message);
    requeueDirty(device, chatIds, messages);
  }
}

function scheduleFlush(device, delayMs = 300) {
  const existing = persistTimers.get(device.id);
  if (existing) clearTimeout(existing);
  persistTimers.set(device.id, setTimeout(() => {
    persistTimers.delete(device.id);
    flushDirty(device.id).catch((error) => console.error(`Error persisting changes for ${device.id}:`, error.message));
  }, delayMs));
}

function markDirty(device, { chatId, message } = {}) {
  if (chatId) device.dirtyChats.add(chatId);
  if (message?.id) device.dirtyMessages.set(message.id, message);
  scheduleFlush(device);
}

async function clearPersistedStores(id) {
  const timer = persistTimers.get(id);
  if (timer) {
    clearTimeout(timer);
    persistTimers.delete(id);
  }
  const device = devices.get(id);
  if (device) {
    device.dirtyChats.clear();
    device.dirtyMessages.clear();
    await device.writeQueue;
  }
  await tx(async (t) => {
    await t.run('DELETE FROM messages WHERE device_id = ?', [id]);
    await t.run('DELETE FROM chats WHERE device_id = ?', [id]);
  });
}

// ---------- Device state ----------

function publicState(d) {
  return {
    id: d.id,
    name: d.name,
    workspaceId: d.workspaceId || null,
    channel: d.channel || 'whatsapp',
    capabilities: getAdapter(d.channel).capabilities,
    status: d.status,
    info: d.info,
    error: d.error || null,
    connectionType: d.credentials?.connectionType || null
  };
}

function describeMessagingLimit(phoneInfo) {
  const limit = phoneInfo?.whatsapp_business_manager_messaging_limit ?? phoneInfo?.messaging_limit_tier;
  if (!limit) return null;
  if (typeof limit === 'string') return limit;
  return limit.current_limit || limit.tier || limit.value || null;
}

// `raw` = phone_info_json (WhatsApp) or channel_info_json (Messenger / Instagram).
function buildInfo(credentials, raw, channel = 'whatsapp') {
  if (!credentials) return null;
  if (channel !== 'whatsapp') return getAdapter(channel).buildInfo(credentials, raw);
  return buildWhatsAppInfo(credentials, raw);
}

function buildWhatsAppInfo(credentials, phoneInfo) {
  const display = phoneInfo?.display_phone_number || '';
  return {
    // `phone` / `pushname` kept for components written against the old shape.
    phone: extractDigits(display) || null,
    pushname: phoneInfo?.verified_name || null,
    displayPhoneNumber: display || null,
    verifiedName: phoneInfo?.verified_name || null,
    qualityRating: phoneInfo?.quality_rating || null,
    nameStatus: phoneInfo?.name_status || null,
    codeVerificationStatus: phoneInfo?.code_verification_status || null,
    messagingLimitTier: describeMessagingLimit(phoneInfo),
    throughput: phoneInfo?.throughput?.level || null,
    phoneNumberId: credentials.phoneNumberId,
    wabaId: credentials.wabaId,
    connectionType: credentials.connectionType,
    connectedAt: credentials.connectedAt
  };
}

// Socket events for one device reach only that device's workspace.
function emitForDevice(device, event, payload) {
  if (io && device) emitToWorkspace(io, device.workspaceId, event, payload);
}

// Each workspace gets only its own device list.
function emitDeviceList(workspaceId) {
  if (io && workspaceId) emitToWorkspace(io, workspaceId, 'device_list_updated', getAllDevicesState(workspaceId));
}

function emitDeviceStatus(id) {
  if (!io) return;
  const d = devices.get(id);
  if (!d) return;
  emitForDevice(d, 'device_status', { deviceId: id, state: publicState(d) });
  emitDeviceList(d.workspaceId);
}

function storedInfo(row) {
  return rowChannel(row) === 'whatsapp' ? jsonParse(row.phone_info_json, null) : jsonParse(row.channel_info_json, null);
}

// Loading a device's chats/messages is async: concurrent callers for the same
// id share one load.
const pendingInstances = new Map();

async function createDeviceInstance(row) {
  if (devices.has(row.id)) return devices.get(row.id);
  if (pendingInstances.has(row.id)) return pendingInstances.get(row.id);
  const loading = buildDeviceInstance(row).finally(() => pendingInstances.delete(row.id));
  pendingInstances.set(row.id, loading);
  return loading;
}

async function buildDeviceInstance(row) {
  const { chatsStore, messagesStore } = await loadPersistedStores(row.id);
  if (devices.has(row.id)) return devices.get(row.id);
  const credentials = rowToCredentials(row);
  const channel = rowChannel(row);
  const device = {
    id: row.id,
    name: row.name,
    workspaceId: row.workspace_id || null,
    channel,
    // disconnected | connecting | connected | auth_failure
    status: credentials ? 'connecting' : 'disconnected',
    info: buildInfo(credentials, storedInfo(row), channel),
    error: null,
    credentials,
    messagesStore,
    chatsStore,
    dirtyChats: new Set(),
    dirtyMessages: new Map(),
    writeQueue: Promise.resolve(),
    // Ids of messages this CRM sent (incl. split parts), to drop their echoes.
    sentIds: new Set()
  };
  devices.set(row.id, device);

  if (credentials) verifyDevice(row.id).catch(() => {});
  return device;
}

const AUTH_ERROR_CODES = new Set([190, 102, 10, 200, 100]);

async function verifyDevice(id) {
  const device = devices.get(id);
  if (!device?.credentials) return;
  try {
    const info = await getAdapter(device.channel).verify(device.credentials);
    if (device.channel === 'whatsapp') {
      // Quality rating / messaging limit changes, for Ops → Quality.
      const previous = jsonParse((await one('SELECT phone_info_json FROM devices WHERE id = ?', [id]))?.phone_info_json, null);
      require('./ops/quality').recordChannelInfoChange(device, previous, info).catch(() => {});
      await run('UPDATE devices SET phone_info_json = ? WHERE id = ?', [jsonStringify(info), id]);
    }
    else await run('UPDATE devices SET channel_info_json = ? WHERE id = ?', [jsonStringify(info), id]);
    device.info = buildInfo(device.credentials, info, device.channel);
    device.status = 'connected';
    device.error = null;
  } catch (error) {
    console.error(`[whatsapp] device ${id}: verification failed — ${error.message}`);
    logSystemEvent('meta', `${device.channel} channel verification failed: ${error.message}`, { workspaceId: device.workspaceId, deviceId: id, detail: error.code ? `Graph error ${error.code}` : null });
    if (error instanceof cloud.GraphApiError && AUTH_ERROR_CODES.has(error.code)) {
      device.status = 'auth_failure';
      device.error = error.message;
    } else {
      // Network hiccup / Meta outage: keep the stored credentials usable.
      device.status = 'connected';
      device.error = `Could not refresh ${device.channel === 'whatsapp' ? 'number' : 'account'} info: ${error.message}`;
    }
  }
  emitDeviceStatus(id);
}

async function initWhatsApp(socketIO) {
  io = socketIO;
  for (const row of await many(`${SELECT_DEVICES_SQL} ORDER BY created_at ASC`)) await createDeviceInstance(row);
}

function getWhatsAppState(id) {
  const d = devices.get(id);
  return d ? publicState(d) : null;
}

// Pass a workspace id to get only that workspace's numbers (what every API caller should do).
function getAllDevicesState(workspaceId) {
  const list = Array.from(devices.values());
  return (workspaceId ? list.filter((d) => d.workspaceId === workspaceId) : list).map(publicState);
}

function getMessagesStore(id) {
  return devices.get(id)?.messagesStore || null;
}

function getChatsStore(id) {
  return devices.get(id)?.chatsStore || null;
}

function getDeviceChannel(id) {
  const d = devices.get(id);
  return d ? (d.channel || 'whatsapp') : null;
}

function isDeviceConnected(id) {
  const d = devices.get(id);
  return Boolean(d?.credentials && d.status === 'connected');
}

function getDeviceCredentials(id) {
  return devices.get(id)?.credentials || null;
}

async function refreshDevicesFromDatabase() {
  const rows = await many(`${SELECT_DEVICES_SQL} ORDER BY created_at ASC`);
  const ids = new Set(rows.map((r) => r.id));

  for (const id of Array.from(devices.keys())) {
    if (!ids.has(id)) devices.delete(id);
  }

  for (const row of rows) {
    const existing = devices.get(row.id);
    if (existing) {
      existing.name = row.name;
      existing.workspaceId = row.workspace_id || null;
      existing.channel = rowChannel(row);
      existing.credentials = rowToCredentials(row);
      const { chatsStore, messagesStore } = await loadPersistedStores(row.id);
      existing.chatsStore = chatsStore;
      existing.messagesStore = messagesStore;
      existing.status = existing.credentials ? 'connecting' : 'disconnected';
      existing.info = buildInfo(existing.credentials, storedInfo(row), existing.channel);
      if (existing.credentials) verifyDevice(row.id).catch(() => {});
    } else {
      await createDeviceInstance(row);
    }
    const device = devices.get(row.id);
    emitForDevice(device, 'chats_loaded', { deviceId: row.id, chats: Array.from(device.chatsStore.values()) });
  }

  // A restore can move numbers between workspaces or drop them: refresh every list.
  for (const workspace of await listWorkspaces()) emitDeviceList(workspace.id);
}

async function createDevice(id, name, workspaceId, channel = 'whatsapp') {
  if (!workspaceId) throw new WhatsAppError('workspaceId is required', 'VALIDATION');
  const normalized = normalizeChannel(channel);
  if (!normalized) throw new WhatsAppError('Channel must be whatsapp, messenger or instagram', 'VALIDATION');
  await run('INSERT INTO devices (id, name, created_at, workspace_id, channel) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING',
    [id, name, Date.now(), workspaceId, normalized]);
  const row = await one(`${SELECT_DEVICES_SQL} WHERE id = ?`, [id]);
  const device = await createDeviceInstance(row || { id, name, workspace_id: workspaceId, channel: normalized });
  emitDeviceList(workspaceId);
  return device;
}

async function deleteDevice(id) {
  const workspaceId = devices.get(id)?.workspaceId || null;
  try {
    await disconnectClient(id, { keepHistory: false });
  } catch (e) {
    console.warn(`[whatsapp] disconnect during delete failed for ${id}: ${e.message}`);
  }
  await clearPersistedStores(id);
  devices.delete(id);
  await run('DELETE FROM devices WHERE id = ?', [id]);
  emitDeviceList(workspaceId);
}

// ---------- Connecting numbers ----------

async function assertPhoneNumberIdFree(phoneNumberId, deviceId) {
  const owner = await one('SELECT id FROM devices WHERE phone_number_id = ?', [phoneNumberId]);
  if (owner && owner.id !== deviceId) {
    throw new WhatsAppError('This phone number is already connected to another device in this CRM', 'PHONE_IN_USE', 409);
  }
}

async function saveCredentials(id, { phoneNumberId, wabaId, accessToken, connectionType }) {
  const device = requireChannel(id, 'whatsapp');
  await assertPhoneNumberIdFree(phoneNumberId, id);
  // A second number needs balance (the trial covers one of each channel type).
  await billingHooks.assertCanConnectChannel(device.workspaceId, id, 'whatsapp');

  device.status = 'connecting';
  device.error = null;
  emitDeviceStatus(id);

  let info;
  try {
    info = await cloud.getPhoneNumberInfo(phoneNumberId, accessToken);
  } catch (error) {
    device.status = device.credentials ? device.status : 'disconnected';
    device.error = error.message;
    emitDeviceStatus(id);
    throw new WhatsAppError(`Meta rejected these credentials: ${error.message}`, 'INVALID_CREDENTIALS', 400);
  }

  const credentials = { phoneNumberId, wabaId: wabaId || null, accessToken, connectionType, connectedAt: Date.now() };
  await run(UPDATE_CREDENTIALS_SQL, [
    credentials.phoneNumberId, credentials.wabaId, sealSecret(credentials.accessToken),
    credentials.connectionType, jsonStringify(info), credentials.connectedAt, id
  ]);
  device.credentials = credentials;
  device.info = buildInfo(credentials, info, 'whatsapp');
  device.status = 'connected';
  device.error = null;
  emitDeviceStatus(id);
  // First channel starts the 7-day trial (unless this business had one before).
  await billingHooks.channelConnected(device.workspaceId, {
    channel: 'whatsapp', phoneNumberId, wabaId, phone: info?.display_phone_number || null
  });
  return getWhatsAppState(id);
}

function requireChannel(id, channel) {
  const device = devices.get(id);
  if (!device) throw new WhatsAppError('Device not found', 'NOT_FOUND', 404);
  if ((device.channel || 'whatsapp') !== channel) {
    throw new WhatsAppError(`This channel is ${device.channel}, not ${channel}`, 'CHANNEL_MISMATCH');
  }
  return device;
}

// Manual connection: credentials copied from the Meta App Dashboard (a system
// user token with whatsapp_business_messaging + whatsapp_business_management).
async function connectClient(id, { phoneNumberId, wabaId, accessToken } = {}) {
  const pnid = extractDigits(phoneNumberId);
  const waba = extractDigits(wabaId);
  const token = String(accessToken || '').trim();
  requireChannel(id, 'whatsapp');
  if (!pnid) throw new WhatsAppError('Phone Number ID is required', 'VALIDATION');
  if (!token) throw new WhatsAppError('Access token is required', 'VALIDATION');

  const state = await saveCredentials(id, { phoneNumberId: pnid, wabaId: waba, accessToken: token, connectionType: 'manual' });

  if (waba) {
    // Make sure this Meta app receives the WABA's webhooks. Harmless if already subscribed.
    cloud.subscribeAppToWaba(waba, token).catch((error) => {
      console.warn(`[whatsapp] subscribe app to WABA ${waba} failed: ${error.message}`);
    });
  }
  return state;
}

// Embedded Signup (Tech Provider flow): the browser hands us the code and the
// ids reported by the signup popup; we trade the code for the client's business
// token, subscribe our app to their WABA and register the number if needed.
async function connectEmbeddedSignup(id, { code, phoneNumberId, wabaId, pin, coexistence = false } = {}) {
  const signupDevice = requireChannel(id, 'whatsapp');
  if (!code) throw new WhatsAppError('Missing authorization code from Embedded Signup', 'VALIDATION');
  // Refuse before onboarding a number we would not connect (saveCredentials checks again).
  await billingHooks.assertCanConnectChannel(signupDevice.workspaceId, id, 'whatsapp');
  const waba = extractDigits(wabaId);
  let pnid = extractDigits(phoneNumberId);
  if (!waba) throw new WhatsAppError('Embedded Signup did not report a WABA id', 'VALIDATION');

  const token = await cloud.exchangeCodeForToken(code);

  if (!pnid) {
    const numbers = await cloud.listWabaPhoneNumbers(waba, token);
    if (numbers.length !== 1) {
      throw new WhatsAppError('Could not determine which phone number was onboarded. Connect it manually with its Phone Number ID.', 'AMBIGUOUS_NUMBER');
    }
    pnid = numbers[0].id;
  }

  await cloud.subscribeAppToWaba(waba, token);

  // Coexistence numbers (still on the WhatsApp Business app) are already registered.
  if (!coexistence) {
    if (/^\d{6}$/.test(String(pin || ''))) {
      await cloud.registerPhoneNumber(pnid, token, String(pin)).catch((error) => {
        // "Already registered" and similar are fine; anything else shows up when sending.
        console.warn(`[whatsapp] register ${pnid} failed: ${error.message}`);
      });
    } else {
      console.warn(`[whatsapp] phone ${pnid}: no 6-digit PIN supplied, skipped POST /${pnid}/register`);
    }
  }

  const state = await saveCredentials(id, { phoneNumberId: pnid, wabaId: waba, accessToken: token, connectionType: 'embedded_signup' });
  if (coexistence) requestCoexistenceSync(pnid, token);
  return state;
}

// ---------- Connecting Facebook Pages (Messenger) and Instagram accounts ----------

// After a Facebook Login code exchange, the Pages the person can pick from
// (with their Page tokens) wait here; the tokens never reach the browser.
const pendingPageLogins = new Map(); // deviceId -> { pages, expiresAt }
const PAGE_LOGIN_TTL_MS = 15 * 60 * 1000;

function publicPage(p) {
  const ig = p.instagram_business_account || null;
  return {
    id: String(p.id),
    name: p.name || null,
    picture: p.picture?.data?.url || null,
    instagram: ig?.id ? { id: String(ig.id), username: ig.username || null, name: ig.name || null, profilePicture: ig.profile_picture_url || null } : null
  };
}

function getPendingPageLogin(id) {
  const pending = pendingPageLogins.get(id);
  if (pending && pending.expiresAt > Date.now()) return pending;
  pendingPageLogins.delete(id);
  return null;
}

function listMetaPages(id) {
  const device = devices.get(id);
  if (!device) throw new WhatsAppError('Device not found', 'NOT_FOUND', 404);
  const pending = getPendingPageLogin(id);
  if (!pending) throw new WhatsAppError('The Facebook login has expired. Connect with Facebook again.', 'PAGE_LOGIN_EXPIRED');
  return pending.pages.map(publicPage);
}

function assertPageFree(device, credentials) {
  for (const other of devices.values()) {
    if (other.id === device.id || other.channel !== device.channel || !other.credentials) continue;
    const taken = device.channel === 'instagram'
      ? other.credentials.igUserId === credentials.igUserId
      : other.credentials.pageId === credentials.pageId;
    if (taken) {
      throw new WhatsAppError(`This ${device.channel === 'instagram' ? 'Instagram account' : 'Facebook Page'} is already connected to another channel in this CRM`, 'PAGE_IN_USE', 409);
    }
  }
}

function restoreStatusAfterFailedConnect(device) {
  device.status = device.credentials ? 'connected' : 'disconnected';
  emitDeviceStatus(device.id);
}

// body: { channel, code?, pageId?, pageAccessToken?, igUserId? }
//  (a) Facebook Login for Business: `code` -> business token -> the Pages it manages.
//      With several Pages and no pageId, returns { needsPageSelection, pages };
//      call again with { pageId } (no code) to finish.
//  (b) Manual: a Page access token pasted by an admin (testing before App Review).
async function connectMetaPage(id, { channel, code, pageId, pageAccessToken, igUserId } = {}) {
  const device = devices.get(id);
  if (!device) throw new WhatsAppError('Device not found', 'NOT_FOUND', 404);
  if (!PAGE_CHANNELS.includes(device.channel)) {
    throw new WhatsAppError('This is a WhatsApp channel. Connect it with Embedded Signup or a WhatsApp access token.', 'CHANNEL_MISMATCH');
  }
  if (channel && normalizeChannel(channel) !== device.channel) {
    throw new WhatsAppError(`This channel is ${device.channel}, not ${channel}`, 'CHANNEL_MISMATCH');
  }
  const adapter = getAdapter(device.channel);
  let token = String(pageAccessToken || '').trim();
  let pid = extractDigits(pageId);
  let igId = extractDigits(igUserId) || null;
  let connectionType = 'manual';

  if (code) {
    let pages;
    try {
      const businessToken = await cloud.exchangeCodeForToken(code);
      pages = await pageMessaging.listPages(businessToken);
    } catch (error) {
      throw new WhatsAppError(`Facebook login failed: ${error.message}`, 'LOGIN_FAILED');
    }
    pendingPageLogins.set(id, { pages, expiresAt: Date.now() + PAGE_LOGIN_TTL_MS });
  }

  if (!token) {
    const pending = getPendingPageLogin(id);
    if (!pending) throw new WhatsAppError('Paste a Page access token or connect with Facebook', 'VALIDATION');
    connectionType = 'facebook_login';
    if (pending.pages.length === 0) throw new WhatsAppError('This Facebook login gave access to no Pages', 'NO_PAGES');
    const usable = pending.pages.filter((p) => device.channel !== 'instagram' || p.instagram_business_account?.id);
    const chosen = pid ? pending.pages.find((p) => String(p.id) === pid) : (usable.length === 1 ? usable[0] : null);
    if (!chosen) {
      if (pid) throw new WhatsAppError('That Page was not part of this Facebook login', 'VALIDATION');
      return { needsPageSelection: true, pages: pending.pages.map(publicPage) };
    }
    token = chosen.access_token;
    pid = String(chosen.id);
    if (device.channel === 'instagram' && !igId) igId = chosen.instagram_business_account?.id ? String(chosen.instagram_business_account.id) : null;
    if (!token) throw new WhatsAppError('Meta returned no Page access token for this Page. Check the login configuration permissions.', 'NO_PAGE_TOKEN');
  }

  if (!pid) {
    // A Page access token belongs to exactly one Page.
    try {
      const me = await cloud.graphRequest('me', { token, query: { fields: 'id,name' } });
      pid = extractDigits(me?.id);
    } catch (error) {
      throw new WhatsAppError(`Meta rejected this token: ${error.message}`, 'INVALID_CREDENTIALS');
    }
    if (!pid) throw new WhatsAppError('Page ID is required', 'VALIDATION');
  }

  const credentials = {
    channel: device.channel, pageId: pid, igUserId: igId, accessToken: token,
    connectionType, connectedAt: Date.now(), tokenExpiresAt: null
  };

  device.status = 'connecting';
  device.error = null;
  emitDeviceStatus(id);

  let info;
  try {
    info = await adapter.verify(credentials);
  } catch (error) {
    device.error = error.message;
    restoreStatusAfterFailedConnect(device);
    throw new WhatsAppError(`Meta rejected these credentials: ${error.message}`, 'INVALID_CREDENTIALS');
  }
  if (device.channel === 'instagram') {
    if (!info.igUserId) {
      restoreStatusAfterFailedConnect(device);
      throw new WhatsAppError('This Page has no Instagram professional account linked to it. Link the account to the Page in Instagram or Meta Business Suite, then try again.', 'IG_NOT_LINKED');
    }
    credentials.igUserId = info.igUserId;
  }
  try {
    assertPageFree(device, credentials);
    await billingHooks.assertCanConnectChannel(device.workspaceId, id, device.channel);
  } catch (error) {
    restoreStatusAfterFailedConnect(device);
    throw error;
  }

  await run(UPDATE_PAGE_CREDENTIALS_SQL, [
    credentials.pageId, credentials.igUserId, sealSecret(credentials.accessToken), credentials.connectionType,
    jsonStringify(info), credentials.connectedAt, credentials.tokenExpiresAt, id
  ]);
  device.credentials = credentials;
  device.info = buildInfo(credentials, info, device.channel);
  device.status = 'connected';
  device.error = null;
  pendingPageLogins.delete(id);

  try {
    await adapter.subscribe(credentials);
  } catch (error) {
    console.warn(`[channels] subscribing Page ${credentials.pageId} to webhooks failed: ${error.message}`);
    device.error = `Connected, but subscribing the Page to webhooks failed: ${error.message}`;
  }
  emitDeviceStatus(id);
  await billingHooks.channelConnected(device.workspaceId, { channel: device.channel, pageId: credentials.pageId, igUserId: credentials.igUserId });
  return { state: getWhatsAppState(id) };
}

async function disconnectClient(id, { keepHistory = true } = {}) {
  const device = devices.get(id);
  if (!device) return;
  const previous = device.credentials;

  if (PAGE_CHANNELS.includes(device.channel)) {
    await run(UPDATE_PAGE_CREDENTIALS_SQL, [null, null, null, null, null, null, null, id]);
  } else {
    await run(UPDATE_CREDENTIALS_SQL, [null, null, null, null, null, null, id]);
  }
  device.credentials = null;
  device.info = null;
  device.error = null;
  device.status = 'disconnected';

  // Stop the Page's webhooks only when no other channel still uses that Page.
  if (previous?.pageId) {
    const stillUsed = Array.from(devices.values()).some((d) => d.credentials?.pageId === previous.pageId);
    if (!stillUsed) {
      getAdapter(device.channel).unsubscribe(previous)
        .catch((error) => console.warn(`[channels] unsubscribe from Page ${previous.pageId} failed: ${error.message}`));
    }
  }

  // Stop receiving this WABA's webhooks only when no other device still uses it.
  if (previous?.wabaId && previous.connectionType === 'embedded_signup') {
    const stillUsed = Array.from(devices.values()).some((d) => d.credentials?.wabaId === previous.wabaId);
    if (!stillUsed) {
      cloud.graphRequest(`${previous.wabaId}/subscribed_apps`, { method: 'DELETE', token: previous.accessToken })
        .catch((error) => console.warn(`[whatsapp] unsubscribe from WABA ${previous.wabaId} failed: ${error.message}`));
    }
  }

  if (!keepHistory) {
    await clearPersistedStores(id);
    device.messagesStore.clear();
    device.chatsStore.clear();
  }
  emitDeviceStatus(id);
}

// ---------- Chats ----------

function chatIdForWaId(waId) {
  return `${extractDigits(waId)}@c.us`;
}

// Users who adopted a WhatsApp username may arrive with only a business-scoped
// user id (BSUID, e.g. "ID.12345…") and no phone number. Such chats are keyed
// "<BSUID>@bsuid" until a phone number shows up.
function chatIdForUserId(userId) {
  return `${String(userId).trim()}@bsuid`;
}

function findChatByUserId(device, userId) {
  if (!userId) return null;
  for (const chat of device.chatsStore.values()) {
    if (chat.userId === userId) return chat;
  }
  return null;
}

// Chat for a webhook peer: prefer the phone-number chat (keeps history from the
// whatsapp-web.js era), fall back to the BSUID chat.
function resolvePeerChatId(device, { waId, userId }) {
  const known = findChatByUserId(device, userId);
  if (waId) {
    const phoneChatId = chatIdForWaId(waId);
    if (device.chatsStore.has(phoneChatId) || !known) return phoneChatId;
    return known.id;
  }
  if (known) return known.id;
  return userId ? chatIdForUserId(userId) : null;
}

// WhatsApp: address object for the Cloud API (phone number when we have one,
// else BSUID). Messenger / Instagram: the PSID / IGSID string.
function recipientForChat(chatId, chat, device) {
  const id = String(chatId);
  if (device && device.channel !== 'whatsapp') {
    const suffix = getAdapter(device.channel).chatSuffix;
    const userId = chat?.userId || (id.endsWith(suffix) ? id.slice(0, -suffix.length) : null);
    if (!userId) throw new WhatsAppError('This conversation has no user id to send to.', 'UNSENDABLE_CHAT');
    return userId;
  }
  if (/@(g\.us|lid)$/i.test(id)) {
    throw new WhatsAppError('This conversation came from the old unofficial connection (group or @lid chat) and cannot be messaged through the Cloud API.', 'UNSENDABLE_CHAT');
  }
  const digits = extractDigits(chat?.phoneNumber) || (id.endsWith('@c.us') ? extractDigits(id.split('@')[0]) : '');
  if (digits) return { to: digits };
  const userId = chat?.userId || (id.endsWith('@bsuid') ? id.slice(0, -'@bsuid'.length) : null);
  if (userId) return { recipient: userId };
  throw new WhatsAppError('This conversation has no phone number or WhatsApp user id to send to.', 'UNSENDABLE_CHAT');
}

function ensureChat(device, chatId, { name, waId, userId } = {}) {
  let chat = device.chatsStore.get(chatId);
  const channel = device.channel || channelForChatId(chatId);
  const defaultName = getAdapter(channel).defaultContactName;
  const digits = channel !== 'whatsapp' ? ''
    : (extractDigits(waId) || (String(chatId).endsWith('@c.us') ? extractDigits(String(chatId).split('@')[0]) : ''));
  if (!chat) {
    chat = {
      id: chatId,
      name: name || (digits ? `+${digits}` : defaultName),
      isGroup: false,
      phoneNumber: digits || null,
      formattedPhoneNumber: formatPhoneNumber(digits),
      pipeline: null,
      unreadCount: 0,
      lastMessage: null,
      timestamp: 0,
      profilePic: null,
      userId: userId || null,
      assignedUserId: null,
      botPausedUntil: 0,
      optedOut: false,
      optedOutAt: null,
      customName: false,
      tags: [],
      notes: '',
      channel,
      needsHuman: false,
      handoffReason: null,
      handoffAt: null,
      aiNoAnswerStreak: 0,
      lastInboundAt: 0
    };
    device.chatsStore.set(chatId, chat);
    device.messagesStore.set(chatId, device.messagesStore.get(chatId) || []);
  } else if (name && !chat.customName && (!chat.name || chat.name.startsWith('+') || chat.name === chatId || chat.name === 'WhatsApp user' || chat.name === defaultName)) {
    chat.name = name;
  }
  if (!chat.phoneNumber && digits) {
    chat.phoneNumber = digits;
    chat.formattedPhoneNumber = formatPhoneNumber(digits);
  }
  if (userId && !chat.userId) chat.userId = userId;
  return chat;
}

function startChat(deviceId, number) {
  const device = devices.get(deviceId);
  if (!device) throw new WhatsAppError('Device not found', 'NOT_FOUND', 404);
  if (!getAdapter(device.channel).capabilities.startChat) {
    throw new WhatsAppError('Instagram and Facebook conversations can only be started by the customer', 'CHANNEL_UNSUPPORTED');
  }
  const digits = extractDigits(number).replace(/^0/, '62');
  if (!/^\d{8,15}$/.test(digits)) throw new WhatsAppError('Invalid WhatsApp number', 'VALIDATION');
  const chat = ensureChat(device, chatIdForWaId(digits), { waId: digits });
  markDirty(device, { chatId: chat.id });
  return chat;
}

// Clears the CRM unread badge only — no read receipt is sent to the contact.
function clearUnread(deviceId, chatId) {
  const device = devices.get(deviceId);
  const chat = device?.chatsStore.get(chatId);
  if (!chat || !chat.unreadCount) return chat || null;
  chat.unreadCount = 0;
  markDirty(device, { chatId });
  emitForDevice(device, 'chat_updated', { deviceId, chat });
  return chat;
}

function serviceWindowOpen(chat, nowSec = Math.floor(Date.now() / 1000)) {
  return Boolean(chat?.lastInboundAt && nowSec - chat.lastInboundAt < SERVICE_WINDOW_SECONDS);
}

function summarizeForChat(message) {
  return {
    id: message.id,
    body: message.body,
    timestamp: message.timestamp,
    fromMe: message.fromMe,
    type: message.type,
    hasMedia: message.hasMedia
  };
}

function storeMessage(device, message) {
  if (!device.messagesStore.has(message.chatId)) device.messagesStore.set(message.chatId, []);
  const list = device.messagesStore.get(message.chatId);
  if (list.some((m) => m.id === message.id)) return false;
  list.push(message);
  if (list.length > 50000) list.shift();
  return true;
}

function touchChat(device, chat, message, { historical = false } = {}) {
  if (!historical || Number(message.timestamp) >= (Number(chat.timestamp) || 0)) chat.lastMessage = summarizeForChat(message);
  chat.timestamp = Math.max(Number(chat.timestamp) || 0, Number(message.timestamp) || 0);
  if (historical) {
    if (!message.fromMe) chat.lastInboundAt = Math.max(chat.lastInboundAt || 0, Number(message.timestamp) || 0);
  } else if (!message.fromMe) {
    chat.unreadCount = (Number(chat.unreadCount) || 0) + 1;
    chat.lastInboundAt = Math.max(chat.lastInboundAt || 0, Number(message.timestamp) || 0);
  } else {
    chat.unreadCount = 0;
  }
  markDirty(device, { chatId: chat.id, message });
  emitForDevice(device, 'new_message', { deviceId: device.id, message });
  emitForDevice(device, 'chat_updated', { deviceId: device.id, chat });
}

// ---------- Outbound ----------

function requireConnectedDevice(deviceId) {
  const device = devices.get(deviceId);
  if (!device) throw new WhatsAppError('Device not found', 'NOT_FOUND', 404);
  if (!device.credentials || device.status !== 'connected') {
    throw new WhatsAppError(device.channel === 'whatsapp' ? 'WhatsApp number is not connected' : 'This channel is not connected', 'NOT_CONNECTED');
  }
  return device;
}

function windowClosedError(device) {
  if (!device || device.channel === 'whatsapp') {
    return new WhatsAppError('The 24-hour customer service window is closed. Send an approved template instead.', 'WINDOW_CLOSED');
  }
  return new WhatsAppError(`The 24-hour messaging window is closed. ${getAdapter(device.channel).label} only allows a reply after the customer messages again.`, 'WINDOW_CLOSED');
}

// Decides how a free-form message may go out. Messenger/Instagram: inside 24 h a
// normal reply; a person replying by hand (humanAgent) may use the HUMAN_AGENT
// tag up to 7 days when the platform has Meta's approval for it; automated
// messages outside the window are always refused.
async function sendPolicy(device, chat, { enforceWindow = true, humanAgent = false } = {}) {
  const pageChannel = device.channel !== 'whatsapp';
  if (!pageChannel && !enforceWindow) return {};
  if (serviceWindowOpen(chat)) return {};
  const nowSec = Math.floor(Date.now() / 1000);
  if (pageChannel && humanAgent && (await getWaSettings()).humanAgentEnabled
    && chat.lastInboundAt && nowSec - chat.lastInboundAt < HUMAN_AGENT_WINDOW_SECONDS) {
    return { tag: 'HUMAN_AGENT' };
  }
  throw windowClosedError(device);
}

// Messenger 10/2018278 and Instagram 10/2534022: outside the allowed window.
const PAGE_WINDOW_SUBCODES = new Set([2018278, 2534022]);

function wrapGraphError(error, device) {
  if (!(error instanceof cloud.GraphApiError)) return error;
  if (error.code === 131047) {
    return windowClosedError(null);
  }
  if (device && device.channel !== 'whatsapp' && error.code === 10 && PAGE_WINDOW_SUBCODES.has(Number(error.subcode))) {
    return windowClosedError(device);
  }
  return new WhatsAppError(error.message, `META_${error.code || 'ERROR'}`, 502);
}

// Our own id on the conversation: WhatsApp number digits, Page id or IG account id.
function businessAddress(device) {
  if (device.channel === 'instagram') return device.credentials?.igUserId || null;
  if (device.channel === 'messenger') return device.credentials?.pageId || null;
  return device.info?.phone || null;
}

function businessName(device) {
  return device.info?.verifiedName || device.info?.displayName || '';
}

function rememberSent(device, ids) {
  for (const id of ids) if (id) device.sentIds.add(id);
  while (device.sentIds.size > 5000) device.sentIds.delete(device.sentIds.values().next().value);
}

function recordOutgoing(device, chat, { id, extraIds = [], body, type, media, quotedMessage, meta }) {
  rememberSent(device, [id, ...extraIds]);
  const already = (device.messagesStore.get(chat.id) || []).find((m) => m.id === id);
  if (already) return already;
  const message = {
    id,
    chatId: chat.id,
    from: businessAddress(device),
    to: chat.id,
    fromMe: true,
    body: body || '',
    timestamp: Math.floor(Date.now() / 1000),
    type: type || 'chat',
    hasMedia: Boolean(media),
    media: media || null,
    // Messenger/Instagram report no "sent" status: the Send API answer is it.
    ack: device.channel === 'whatsapp' ? 0 : 1,
    contactName: businessName(device),
    quotedMessage: quotedMessage || null,
    error: null,
    meta: meta || null
  };
  storeMessage(device, message);
  touchChat(device, chat, message);
  return message;
}

function findQuoted(device, chatId, messageId) {
  if (!messageId) return null;
  const quoted = (device.messagesStore.get(chatId) || []).find((m) => m.id === messageId);
  return quoted ? { id: quoted.id, body: quoted.body, type: quoted.type, hasMedia: quoted.hasMedia } : { id: messageId };
}

// Replying counts as reading: mark the latest inbound message read, like the
// official app does. Fire-and-forget.
function markChatRead(device, chatId, { typing = false } = {}) {
  const lastInbound = [...(device.messagesStore.get(chatId) || [])].reverse().find((m) => !m.fromMe);
  if (!lastInbound) return Promise.resolve();
  return markSeen(device, chatId, lastInbound.id, { typing })
    .catch((error) => console.warn(`[${device.channel}] mark read failed: ${error.message}`));
}

// WhatsApp marks a message read; Messenger/Instagram mark the person's thread seen.
async function markSeen(device, chatId, messageId, { typing = false } = {}) {
  const adapter = getAdapter(device.channel);
  const target = device.channel === 'whatsapp'
    ? messageId
    : recipientForChat(chatId, device.chatsStore.get(chatId), device);
  return adapter.markSeen(device.credentials, target, { typing });
}

// `humanAgent`: a staff member typed this in the inbox (see sendPolicy).
// `meta`: extra context stored on the message (e.g. { agentRunId } for AI replies).
async function sendTextMessage(deviceId, chatId, text, { replyTo, enforceWindow = true, humanAgent = false, meta = null } = {}) {
  const device = requireConnectedDevice(deviceId);
  const body = String(text || '').trim();
  if (!body) throw new WhatsAppError('Message is empty', 'VALIDATION');
  const chat = ensureChat(device, chatId);
  const policy = await sendPolicy(device, chat, { enforceWindow, humanAgent });
  const to = recipientForChat(chatId, chat, device);
  try {
    const sent = await getAdapter(device.channel).sendText(device.credentials, to, body, { replyTo, tag: policy.tag });
    markChatRead(device, chatId);
    return recordOutgoing(device, chat, {
      id: sent.id,
      extraIds: sent.extraIds,
      body,
      type: 'chat',
      quotedMessage: findQuoted(device, chatId, replyTo),
      meta: policy.tag || meta ? { ...(meta || {}), ...(policy.tag ? { tag: policy.tag } : {}) } : null
    });
  } catch (error) {
    throw wrapGraphError(error, device);
  }
}

// `file` = { path, mimetype, originalname } (multer shape). The file must live
// in uploads/ so the CRM can show it back from /uploads.
async function sendMediaMessage(deviceId, chatId, file, { caption, replyTo, enforceWindow = true, humanAgent = false } = {}) {
  const device = requireConnectedDevice(deviceId);
  const chat = ensureChat(device, chatId);
  const policy = await sendPolicy(device, chat, { enforceWindow, humanAgent });
  const to = recipientForChat(chatId, chat, device);
  const mimetype = file.mimetype || 'application/octet-stream';
  const filename = file.originalname || path.basename(file.path);
  try {
    const sent = await getAdapter(device.channel).sendMedia(device.credentials, to, { ...file, mimetype, originalname: filename }, {
      caption, replyTo, tag: policy.tag
    });
    markChatRead(device, chatId);
    const relative = path.relative(UPLOADS_DIR, file.path);
    const url = relative && !relative.startsWith('..') ? `/uploads/${relative.split(path.sep).map(encodeURIComponent).join('/')}` : null;
    return recordOutgoing(device, chat, {
      id: sent.id,
      extraIds: sent.extraIds,
      body: caption || '',
      type: sent.kind,
      media: { mimetype, filename, url },
      quotedMessage: findQuoted(device, chatId, replyTo),
      meta: policy.tag ? { tag: policy.tag } : null
    });
  } catch (error) {
    throw wrapGraphError(error, device);
  }
}

// Template messages may be sent at any time (they open a new conversation).
// `previewText` is the rendered body shown in the CRM's own history.
function assertTemplatesSupported(deviceId) {
  const device = devices.get(deviceId);
  if (device && !getAdapter(device.channel).capabilities.templates) {
    throw new WhatsAppError(`Message templates are WhatsApp only. ${getAdapter(device.channel).label} has no templates.`, 'CHANNEL_UNSUPPORTED');
  }
}

async function sendTemplateMessage(deviceId, chatId, { name, language, components, previewText, meta = null }) {
  assertTemplatesSupported(deviceId);
  const device = requireConnectedDevice(deviceId);
  if (!name || !language) throw new WhatsAppError('Template name and language are required', 'VALIDATION');
  const chat = ensureChat(device, chatId);
  const to = recipientForChat(chatId, chat, device);
  try {
    const { id } = await getAdapter('whatsapp').sendTemplate(device.credentials, to, { name, language, components });
    return recordOutgoing(device, chat, { id, body: previewText || `[Template: ${name}]`, type: 'template', meta });
  } catch (error) {
    throw wrapGraphError(error, device);
  }
}

// ---------- Inbound (webhook) ----------

async function saveInboundMedia(device, mediaObject) {
  if (!mediaObject?.id) return null;
  try {
    const { buffer, mimetype } = await cloud.downloadMedia(mediaObject.id, device.credentials.accessToken);
    const ext = (mimetype.split('/')[1] || 'bin').split(';')[0].replace(/[^a-z0-9]/gi, '') || 'bin';
    const filename = `${Date.now()}_${Math.random().toString(36).slice(2, 11)}.${ext}`;
    fs.writeFileSync(path.join(MEDIA_DIR, filename), buffer);
    return {
      mimetype,
      filename: mediaObject.filename || filename,
      url: `/media/${filename}`,
      filesize: buffer.length
    };
  } catch (error) {
    console.error(`[whatsapp] media ${mediaObject.id} download failed: ${error.message}`);
    return { mimetype: mediaObject.mime_type || 'application/octet-stream', filename: mediaObject.filename || null, url: null };
  }
}

const MEDIA_TYPES = new Set(['image', 'video', 'audio', 'document', 'sticker']);

function describeInbound(msg) {
  switch (msg.type) {
    case 'text':
      return { type: 'chat', body: msg.text?.body || '' };
    case 'image':
    case 'video':
    case 'document':
      return { type: msg.type, body: msg[msg.type]?.caption || '' };
    case 'audio':
      return { type: msg.audio?.voice ? 'ptt' : 'audio', body: '' };
    case 'sticker':
      return { type: 'sticker', body: '' };
    case 'location': {
      const loc = msg.location || {};
      const label = [loc.name, loc.address].filter(Boolean).join(', ');
      return { type: 'location', body: `📍 ${label ? `${label} ` : ''}https://maps.google.com/?q=${loc.latitude},${loc.longitude}` };
    }
    case 'contacts': {
      const names = (msg.contacts || []).map((c) => {
        const phone = c.phones?.[0]?.phone || c.phones?.[0]?.wa_id || '';
        return [c.name?.formatted_name, phone].filter(Boolean).join(' ');
      });
      return { type: 'vcard', body: `👤 ${names.join('\n👤 ')}` };
    }
    case 'button':
      return { type: 'chat', body: msg.button?.text || msg.button?.payload || '' };
    case 'interactive': {
      const reply = msg.interactive?.button_reply || msg.interactive?.list_reply || {};
      return { type: 'chat', body: reply.title || reply.id || '[Interactive reply]' };
    }
    case 'reaction':
      return { type: 'reaction', body: msg.reaction?.emoji ? `Reacted ${msg.reaction.emoji}` : 'Removed a reaction' };
    case 'order':
      return { type: 'order', body: `🛒 Order (${(msg.order?.product_items || []).length} item)` };
    case 'system':
      return { type: 'system', body: msg.system?.body || '' };
    default:
      return { type: msg.type || 'unknown', body: `[Unsupported message type: ${msg.type || 'unknown'}]` };
  }
}

function findContact(contacts, { waId, userId }) {
  return contacts.find((c) => (waId && extractDigits(c?.wa_id) === extractDigits(waId)) || (userId && c?.user_id === userId)) || null;
}

async function handleInboundMessage(device, msg, contacts, { fromMe = false, historical = false } = {}) {
  let waId = fromMe ? msg.to : msg.from;
  let userId = fromMe ? (msg.to_user_id || null) : (msg.from_user_id || null);
  const contact = findContact(contacts, { waId, userId }) || (contacts.length === 1 && !fromMe ? contacts[0] : null);
  waId = waId || contact?.wa_id || null;
  userId = userId || contact?.user_id || null;

  const chatId = resolvePeerChatId(device, { waId, userId });
  if (!chatId) return;
  const existingList = device.messagesStore.get(chatId) || [];
  if (existingList.some((m) => m.id === msg.id)) return; // Meta retries deliveries for up to 7 days.

  const profileName = contact?.profile?.name || (contact?.profile?.username ? `@${contact.profile.username}` : null);
  const chat = ensureChat(device, chatId, { name: profileName, waId, userId });

  const { type, body } = describeInbound(msg);
  const hasMedia = MEDIA_TYPES.has(msg.type);
  const media = hasMedia ? await saveInboundMedia(device, msg[msg.type]) : null;

  const quotedId = msg.context?.id || (msg.type === 'reaction' ? msg.reaction?.message_id : null);
  const peerLabel = waId || userId;
  const message = {
    id: msg.id,
    chatId,
    from: fromMe ? device.info?.phone || null : peerLabel,
    to: fromMe ? peerLabel : device.info?.phone || null,
    fromMe,
    body,
    timestamp: Number(msg.timestamp) || Math.floor(Date.now() / 1000),
    type,
    hasMedia,
    media,
    ack: fromMe ? 1 : 0,
    contactName: fromMe ? (device.info?.verifiedName || '') : (profileName || chat.name),
    quotedMessage: findQuoted(device, chatId, quotedId),
    error: null
  };

  storeMessage(device, message);
  if (historical) {
    device.messagesStore.get(chatId).sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    touchChat(device, chat, message, { historical: true });
    return; // imported history: no unread badge, no consent handling, no bot replies
  }
  touchChat(device, chat, message);

  if (!fromMe && type === 'chat' && (await handleConsentKeyword(device, chat, message))) return;

  if (!fromMe && type !== 'reaction' && type !== 'system') {
    runAutomations(device, chat, message).catch((error) => {
      console.error('Error processing automated reply:', error.message);
    });
  }
}

// Other modules (broadcast reports) subscribe to delivery updates.
const statusListeners = new Set();
function onMessageStatus(listener) {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

const ACK_BY_STATUS = { sent: 1, delivered: 2, read: 3, played: 4, failed: -1 };

function handleStatus(device, status) {
  const ack = ACK_BY_STATUS[status.status];
  if (ack === undefined) return;
  const chatId = resolvePeerChatId(device, { waId: status.recipient_id, userId: status.recipient_user_id });

  let message = null;
  let resolvedChatId = chatId;
  const searchLists = chatId && device.messagesStore.has(chatId)
    ? [[chatId, device.messagesStore.get(chatId)], ...Array.from(device.messagesStore.entries())]
    : Array.from(device.messagesStore.entries());
  for (const [cid, list] of searchLists) {
    message = list.find((m) => m.id === status.id);
    if (message) {
      resolvedChatId = cid;
      break;
    }
  }
  if (!message) return;

  // Statuses can arrive out of order: keep the furthest state reached. A failure always wins.
  if (ack !== -1 && message.ack >= ack) return;
  message.ack = ack;
  if (ack === -1) {
    const err = status.errors?.[0] || {};
    message.error = { code: err.code || null, title: err.title || null, message: err.message || err.error_data?.details || null };
  }
  markDirty(device, { message });
  emitForDevice(device, 'message_ack', { deviceId: device.id, chatId: resolvedChatId, messageId: message.id, ack, error: message.error || null });
  for (const listener of statusListeners) {
    try { listener({ deviceId: device.id, messageId: message.id, ack, error: message.error || null }); } catch (e) { console.warn('[whatsapp] status listener failed:', e.message); }
  }
}

async function handleMessagesChange(device, value, { echoes = false } = {}) {
  const contacts = Array.isArray(value.contacts) ? value.contacts : [];
  // Coexistence numbers echo messages sent from the WhatsApp Business app.
  const inbound = echoes ? (value.message_echoes || value.messages || []) : (value.messages || []);
  for (const msg of inbound) {
    try {
      await handleInboundMessage(device, msg, contacts, { fromMe: echoes });
    } catch (error) {
      console.error(`[whatsapp] failed to process message ${msg?.id}: ${error.message}`);
      logSystemEvent('webhook', `WhatsApp message ${msg?.id || ''} not processed: ${error.message}`, { workspaceId: device.workspaceId, deviceId: device.id });
    }
  }
  for (const status of value.statuses || []) handleStatus(device, status);
}

function findDeviceByPhoneNumberId(phoneNumberId) {
  if (!phoneNumberId) return null;
  for (const device of devices.values()) {
    if (device.credentials?.phoneNumberId === String(phoneNumberId)) return device;
  }
  return null;
}

async function handleWebhookPayload(payload) {
  // One webhook URL for the whole Meta app: Messenger ("page") and Instagram DM ("instagram") too.
  if (payload?.object === 'page' || payload?.object === 'instagram') return handlePageWebhook(payload);
  if (payload?.object !== 'whatsapp_business_account') return;

  for (const entry of payload.entry || []) {
    const wabaId = entry.id;
    for (const change of entry.changes || []) {
      const value = change.value || {};
      const field = change.field;

      // Echoes of messages sent outside this CRM (coexistence / other tools): field name
      // smb_message_echoes on older versions, message_echoes on v27+.
      const isEcho = field === 'smb_message_echoes' || field === 'message_echoes';
      if (field === 'messages' || isEcho) {
        const device = findDeviceByPhoneNumberId(value.metadata?.phone_number_id);
        if (!device) {
          console.warn(`[webhook] no connected device for phone_number_id ${value.metadata?.phone_number_id}`);
          continue;
        }
        await handleMessagesChange(device, value, { echoes: isEcho });
      } else if (field === 'history' || field === 'smb_app_state_sync') {
        const device = findDeviceByPhoneNumberId(value.metadata?.phone_number_id);
        if (device) await handleCoexistenceSync(device, field, value);
      } else if (field === 'message_template_status_update' || field === 'message_template_quality_update') {
        // Only the workspaces that have a number on this WABA hear about its templates.
        const workspaceIds = new Set(Array.from(devices.values())
          .filter((d) => d.credentials?.wabaId === wabaId && d.workspaceId)
          .map((d) => d.workspaceId));
        for (const workspaceId of workspaceIds) {
          if (io) emitToWorkspace(io, workspaceId, 'wa_template_updated', { wabaId, event: value.event || null, name: value.message_template_name || null });
        }
      } else if (field === 'phone_number_quality_update' || field === 'phone_number_name_update' || field === 'account_update') {
        for (const device of devices.values()) {
          if (device.credentials?.wabaId === wabaId) verifyDevice(device.id).catch(() => {});
        }
      }
    }
  }
}

// ---------- Inbound: Messenger / Instagram (webhook objects "page" / "instagram") ----------

function findPageDevice({ channel, pageId, igUserId }, businessIds = []) {
  const ids = new Set([pageId, igUserId, ...businessIds].filter(Boolean).map(String));
  let byPage = null;
  for (const device of devices.values()) {
    if (device.channel !== channel || !device.credentials) continue;
    const key = channel === 'instagram' ? device.credentials.igUserId : device.credentials.pageId;
    if (key && ids.has(String(key))) return device;
    if (channel === 'instagram' && device.credentials.pageId && ids.has(String(device.credentials.pageId))) byPage = device;
  }
  return byPage;
}

const PROFILE_REFRESH_MS = 24 * 60 * 60 * 1000;
const profileFetchedAt = new Map(); // `${deviceId}|${chatId}` -> ms

async function refreshPageProfile(device, chat) {
  const key = `${device.id}|${chat.id}`;
  if (Date.now() - (profileFetchedAt.get(key) || 0) < PROFILE_REFRESH_MS) return;
  profileFetchedAt.set(key, Date.now());
  try {
    const profile = await getAdapter(device.channel).fetchProfile(device.credentials, chat.userId);
    if (!profile) return;
    const defaultName = getAdapter(device.channel).defaultContactName;
    if (profile.name && !chat.customName && (!chat.name || chat.name === defaultName)) chat.name = profile.name;
    if (profile.profilePic) chat.profilePic = profile.profilePic;
    if (profile.username) chat.username = profile.username;
    markDirty(device, { chatId: chat.id });
  } catch (error) {
    // Users can hide their profile from apps (or App Review is pending): keep the default name.
    console.warn(`[${device.channel}] profile of ${chat.userId} unavailable: ${error.message}`);
  }
}

function guessMime(attachmentType) {
  return { image: 'image/jpeg', video: 'video/mp4', audio: 'audio/mpeg', story_mention: 'image/jpeg' }[attachmentType] || 'application/octet-stream';
}

// Attachment URLs from Meta's CDN expire: download now, keep the URL only as a fallback.
async function saveRemoteAttachment(device, attachment) {
  if (!attachment?.url) return null;
  try {
    const { buffer, mimetype } = await getAdapter(device.channel).downloadAttachment(attachment.url);
    const ext = (mimetype.split('/')[1] || 'bin').split(';')[0].replace(/[^a-z0-9]/gi, '') || 'bin';
    const filename = `${Date.now()}_${Math.random().toString(36).slice(2, 11)}.${ext}`;
    fs.writeFileSync(path.join(MEDIA_DIR, filename), buffer);
    return { mimetype, filename, url: `/media/${filename}`, filesize: buffer.length };
  } catch (error) {
    console.warn(`[${device.channel}] attachment download failed: ${error.message}`);
    return { mimetype: guessMime(attachment.type), filename: null, url: attachment.url, remote: true };
  }
}

const DOWNLOADABLE_ATTACHMENTS = new Set(['image', 'video', 'audio', 'file', 'story_mention']);
const SHARE_ATTACHMENTS = new Set(['share', 'ig_reel', 'reel', 'ig_post', 'fallback']);

// One webhook message -> one CRM message per attachment (a Messenger message can
// carry several images under one mid); a plain text message -> one message.
async function buildPageMessages(device, chat, msg, { fromMe }) {
  const peer = msg.peerId;
  const base = {
    chatId: chat.id,
    from: fromMe ? businessAddress(device) : peer,
    to: fromMe ? peer : businessAddress(device),
    fromMe,
    timestamp: Number(msg.timestamp) || Math.floor(Date.now() / 1000),
    ack: fromMe ? 1 : 0,
    contactName: fromMe ? businessName(device) : chat.name,
    quotedMessage: findQuoted(device, chat.id, msg.replyToMid),
    error: null
  };
  const meta = {};
  if (msg.story) meta.storyReply = msg.story;
  if (msg.postback) meta.postback = msg.postback;
  if (msg.referral) meta.referral = msg.referral;
  if (msg.quickReplyPayload) meta.quickReply = msg.quickReplyPayload;
  if (msg.isUnsupported) meta.unsupported = true;
  if (fromMe && msg.appId) meta.appId = msg.appId;

  const withMeta = (extra = {}) => {
    const merged = { ...meta, ...extra };
    return Object.keys(merged).length ? merged : null;
  };

  const attachments = msg.attachments || [];
  if (attachments.length === 0) {
    return [{
      ...base,
      id: msg.id,
      type: 'chat',
      body: msg.text || (msg.isUnsupported ? '[Unsupported message]' : ''),
      hasMedia: false,
      media: null,
      meta: withMeta()
    }];
  }

  const out = [];
  for (let i = 0; i < attachments.length; i += 1) {
    const a = attachments[i];
    const id = i === 0 ? msg.id : `${msg.id}#${i}`;
    const text = i === 0 ? (msg.text || '') : '';
    if (DOWNLOADABLE_ATTACHMENTS.has(a.type)) {
      const media = await saveRemoteAttachment(device, a);
      let type = a.type === 'file' ? 'document' : a.type;
      const extra = {};
      if (a.type === 'story_mention') {
        extra.storyMention = true;
        type = String(media?.mimetype || '').startsWith('video/') ? 'video' : 'image';
      }
      out.push({
        ...base, id, type,
        body: text || (a.type === 'story_mention' ? 'Mentioned you in their story' : ''),
        hasMedia: Boolean(media),
        media,
        meta: withMeta(extra)
      });
    } else if (SHARE_ATTACHMENTS.has(a.type)) {
      out.push({
        ...base, id, type: 'chat',
        body: [text, a.title, a.url].filter(Boolean).join('\n') || '[Shared post]',
        hasMedia: false,
        media: null,
        meta: withMeta({ share: { type: a.type, url: a.url || null, title: a.title || null } })
      });
    } else {
      out.push({
        ...base, id, type: 'chat',
        body: text || a.title || a.url || `[${a.type}]`,
        hasMedia: false,
        media: null,
        meta: withMeta()
      });
    }
  }
  return out;
}

function isKnownMessage(device, chatId, id) {
  if (device.sentIds.has(id)) return true;
  return (device.messagesStore.get(chatId) || []).some((m) => m.id === id);
}

async function handlePageMessage(device, msg, { fromMe = false } = {}) {
  const adapter = getAdapter(device.channel);
  const chatId = `${msg.peerId}${adapter.chatSuffix}`;
  // Meta retries deliveries; our own sends come back as echoes.
  if (isKnownMessage(device, chatId, msg.id)) return;

  const chat = ensureChat(device, chatId, { userId: msg.peerId });
  await refreshPageProfile(device, chat);
  const items = await buildPageMessages(device, chat, msg, { fromMe });
  if (isKnownMessage(device, chatId, msg.id)) return; // raced with a retry while downloading
  for (const message of items) {
    storeMessage(device, message);
    touchChat(device, chat, message);
  }
  if (fromMe || items.length === 0) return;
  // A late retry of an old message: Meta allows no automated reply outside 24 h.
  if (!serviceWindowOpen(chat)) return;

  // No STOP/MULAI keywords here: opt-out is a WhatsApp marketing concept.
  const probe = { ...items[0], body: items.map((m) => m.body).filter(Boolean).join('\n') };
  runAutomations(device, chat, probe).catch((error) => {
    console.error(`[${device.channel}] automated reply failed:`, error.message);
  });
}

// Echoes are handled a moment later so a send that is still waiting for its
// Send API answer gets recorded first (and its echo dropped as a duplicate).
function scheduleEcho(device, msg) {
  const run = () => {
    if (devices.get(device.id) !== device) return;
    handlePageMessage(device, msg, { fromMe: true }).catch((error) => {
      console.error(`[${device.channel}] echo ${msg.id} failed: ${error.message}`);
    });
  };
  if (ECHO_DELAY_MS > 0) setTimeout(run, ECHO_DELAY_MS);
  else run();
}

function setMessageAck(device, chatId, message, ack) {
  message.ack = ack;
  markDirty(device, { message });
  emitForDevice(device, 'message_ack', { deviceId: device.id, chatId, messageId: message.id, ack, error: null });
  for (const listener of statusListeners) {
    try { listener({ deviceId: device.id, messageId: message.id, ack, error: null }); } catch (e) { console.warn('[channels] status listener failed:', e.message); }
  }
}

// delivery { mids, watermark } and read { watermark } (Messenger) / read { mid } (Instagram):
// everything we sent up to that point reached the state.
function handlePageStatus(device, status) {
  const chatId = `${status.peerId}${getAdapter(device.channel).chatSuffix}`;
  const list = device.messagesStore.get(chatId) || [];
  const ack = status.type === 'read' ? 3 : 2;
  const mids = new Set(status.mids || []);
  let limitSec = null;
  if (status.mid) {
    const anchor = list.find((m) => m.id === status.mid);
    if (anchor) limitSec = Number(anchor.timestamp) || null;
    else mids.add(status.mid);
  }
  if (status.watermark) limitSec = Math.max(limitSec || 0, Math.floor(status.watermark / 1000));
  for (const message of list) {
    if (!message.fromMe || message.ack === -1 || message.ack >= ack) continue;
    if (mids.has(message.id) || (limitSec !== null && Number(message.timestamp) <= limitSec)) {
      setMessageAck(device, chatId, message, ack);
    }
  }
}

const REACTION_EMOJI = { love: '\u2764\ufe0f', like: '\ud83d\udc4d', laugh: '\ud83d\ude06', wow: '\ud83d\ude2e', sad: '\ud83d\ude22', angry: '\ud83d\ude20', smile: '\ud83d\ude0a' };

function updateMessageMeta(device, chatId, mid, mutate) {
  const message = (device.messagesStore.get(chatId) || []).find((m) => m.id === mid);
  if (!message) return null;
  const meta = { ...(message.meta || {}) };
  mutate(meta, message);
  message.meta = Object.keys(meta).length ? meta : null;
  markDirty(device, { message });
  emitForDevice(device, 'message_updated', { deviceId: device.id, chatId, message });
  return message;
}

// The customer reacted to a message: stored on that message (shown as a badge).
function handlePageReaction(device, reaction) {
  if (!reaction.mid) return;
  const chatId = `${reaction.peerId}${getAdapter(device.channel).chatSuffix}`;
  updateMessageMeta(device, chatId, reaction.mid, (meta) => {
    if (reaction.action === 'unreact') delete meta.reaction;
    else meta.reaction = { emoji: reaction.emoji || REACTION_EMOJI[reaction.reaction] || REACTION_EMOJI.like, reaction: reaction.reaction || null, at: reaction.timestamp };
  });
}

// Instagram "unsend": the customer deleted their message.
function handlePageDeletion(device, deletion) {
  const chatId = `${deletion.peerId}${getAdapter(device.channel).chatSuffix}`;
  updateMessageMeta(device, chatId, deletion.mid, (meta, message) => {
    meta.deleted = true;
    message.body = '';
    message.media = null;
    message.hasMedia = false;
  });
}

async function handlePageWebhook(payload) {
  const adapter = adapterForWebhookObject(payload.object);
  if (!adapter) return;
  for (const batch of adapter.parseWebhook(payload)) {
    const businessIds = [...batch.messages, ...batch.echoes].map((m) => m.businessId).filter(Boolean);
    const device = findPageDevice(batch.deviceLookup, businessIds);
    if (!device) {
      console.warn(`[webhook] no connected ${adapter.channel} channel for ${JSON.stringify(batch.deviceLookup)}`);
      continue;
    }
    for (const msg of batch.messages) {
      try {
        await handlePageMessage(device, msg);
      } catch (error) {
        console.error(`[${adapter.channel}] failed to process message ${msg?.id}: ${error.message}`);
        logSystemEvent('webhook', `${adapter.channel} message ${msg?.id || ''} not processed: ${error.message}`, { workspaceId: device.workspaceId, deviceId: device.id });
      }
    }
    for (const msg of batch.echoes) scheduleEcho(device, msg);
    for (const reaction of batch.reactions) handlePageReaction(device, reaction);
    for (const deletion of batch.deletions) handlePageDeletion(device, deletion);
    for (const status of batch.statuses) handlePageStatus(device, status);
  }
}

// ---------- Automations (auto-responder → AI chatbot) ----------

// ---------- Coexistence (number still on the WhatsApp Business app) ----------

// Ask Meta to send the app's contacts and up to 180 days of chat history. Each
// sync type can only be requested once, within 24 hours of onboarding.
function requestCoexistenceSync(phoneNumberId, token) {
  for (const syncType of ['smb_app_state_sync', 'history']) {
    cloud.graphRequest(`${phoneNumberId}/smb_app_data`, {
      method: 'POST',
      token,
      json: { messaging_product: 'whatsapp', sync_type: syncType }
    }).catch((error) => console.warn(`[whatsapp] coexistence ${syncType} request failed: ${error.message}`));
  }
}

async function handleCoexistenceSync(device, field, value) {
  const businessDigits = extractDigits(device.info?.displayPhoneNumber || device.info?.phone || '');
  if (field === 'smb_app_state_sync') {
    for (const item of value.state_sync || []) {
      const contact = item.contact || {};
      const digits = extractDigits(contact.phone_number);
      if (!digits || item.action === 'remove') continue;
      const chat = ensureChat(device, chatIdForWaId(digits), { waId: digits });
      const fullName = String(contact.full_name || contact.first_name || '').trim();
      if (fullName && !chat.customName) {
        chat.name = fullName;
        chat.customName = true; // the business's own address-book name beats the profile name
      }
      markDirty(device, { chatId: chat.id });
    }
    emitForDevice(device, 'chats_loaded', { deviceId: device.id, chats: Array.from(device.chatsStore.values()) });
    return;
  }
  // history: chunks of threads, each thread = one contact
  for (const chunk of value.history || []) {
    for (const thread of chunk.threads || []) {
      const peer = extractDigits(thread.id);
      for (const msg of thread.messages || []) {
        const fromMe = extractDigits(msg.from) === businessDigits || (peer && extractDigits(msg.from) !== peer);
        const normalized = { ...msg, from: fromMe ? businessDigits : (msg.from || peer), to: fromMe ? peer : businessDigits };
        try {
          await handleInboundMessage(device, normalized, [], { fromMe, historical: true });
        } catch (error) {
          console.warn(`[whatsapp] history message ${msg?.id} skipped: ${error.message}`);
        }
      }
    }
  }
  emitForDevice(device, 'chats_loaded', { deviceId: device.id, chats: Array.from(device.chatsStore.values()) });
}

// ---------- Team workflow: assignment, bot hand-off, marketing opt-out ----------

const BOT_PAUSE_AFTER_HUMAN_MS = 12 * 60 * 60 * 1000;
const OPT_OUT_WORDS = new Set(['stop', 'berhenti', 'unsubscribe', 'stop promo', 'berhenti langganan', 'jangan kirim lagi']);
const OPT_IN_WORDS = new Set(['start', 'mulai', 'subscribe', 'langganan']);

function getChatForUpdate(deviceId, chatId) {
  const device = devices.get(deviceId);
  if (!device) throw new WhatsAppError('Device not found', 'NOT_FOUND', 404);
  const chat = device.chatsStore.get(chatId);
  if (!chat) throw new WhatsAppError('Chat not found', 'NOT_FOUND', 404);
  return { device, chat };
}

function saveChatChange(device, chat) {
  markDirty(device, { chatId: chat.id });
  emitForDevice(device, 'chat_updated', { deviceId: device.id, chat });
  return chat;
}

function assignChat(deviceId, chatId, userId) {
  const { device, chat } = getChatForUpdate(deviceId, chatId);
  chat.assignedUserId = userId || null;
  return saveChatChange(device, chat);
}

// A staff member's own reply: claim an unassigned chat and keep the bot quiet
// so it doesn't talk over them.
function noteHumanReply(deviceId, chatId, userId) {
  const device = devices.get(deviceId);
  const chat = device?.chatsStore.get(chatId);
  if (!chat) return null;
  if (!chat.assignedUserId && userId) chat.assignedUserId = userId;
  chat.botPausedUntil = Date.now() + BOT_PAUSE_AFTER_HUMAN_MS;
  // A person answered: the AI hand-off is done.
  clearHandoffFields(chat);
  return saveChatChange(device, chat);
}

function setBotPaused(deviceId, chatId, paused, hours) {
  const { device, chat } = getChatForUpdate(deviceId, chatId);
  if (!paused) {
    chat.botPausedUntil = 0;
    clearHandoffFields(chat); // resuming the AI also closes its hand-off
  } else if (hours === 0 || hours === 'forever') chat.botPausedUntil = 8640000000000; // until resumed by hand
  else chat.botPausedUntil = Date.now() + (Number(hours) > 0 ? Number(hours) : 12) * 60 * 60 * 1000;
  return saveChatChange(device, chat);
}

function setOptOut(deviceId, chatId, optedOut) {
  const { device, chat } = getChatForUpdate(deviceId, chatId);
  chat.optedOut = Boolean(optedOut);
  chat.optedOutAt = chat.optedOut ? Date.now() : null;
  return saveChatChange(device, chat);
}

// Staff edits: display name (kept even when the WhatsApp profile name changes),
// tags and an internal note.
function updateChatProfile(deviceId, chatId, { name, tags, notes } = {}) {
  const { device, chat } = getChatForUpdate(deviceId, chatId);
  if (name !== undefined) {
    const clean = String(name || '').trim().slice(0, 80);
    chat.customName = Boolean(clean);
    if (clean) chat.name = clean;
  }
  if (tags !== undefined) {
    chat.tags = Array.from(new Set((Array.isArray(tags) ? tags : String(tags).split(','))
      .map((t) => String(t).trim().toLowerCase().slice(0, 30)).filter(Boolean))).slice(0, 20);
  }
  if (notes !== undefined) chat.notes = String(notes || '').slice(0, 2000);
  return saveChatChange(device, chat);
}

function releaseAssignments(userId) {
  for (const device of devices.values()) {
    for (const chat of device.chatsStore.values()) {
      if (chat.assignedUserId === userId) saveChatChange(device, Object.assign(chat, { assignedUserId: null }));
    }
  }
}

// ---------- AI agent hooks (agent/runtime.js) ----------

function clearHandoffFields(chat) {
  chat.needsHuman = false;
  chat.handoffReason = null;
  chat.handoffAt = null;
  chat.aiNoAnswerStreak = 0;
}

// The agent hands the chat to a person: pause the bot (same mechanism as a
// staff reply), flag it for the "Needs a reply" queue with the reason.
function markHandoff(deviceId, chatId, reason, { pauseHours = 12 } = {}) {
  const { device, chat } = getChatForUpdate(deviceId, chatId);
  chat.needsHuman = true;
  chat.handoffReason = String(reason || 'handoff').slice(0, 200);
  chat.handoffAt = Date.now();
  chat.botPausedUntil = pauseHours === 0 ? 8640000000000 : Date.now() + (Number(pauseHours) > 0 ? Number(pauseHours) : 12) * 60 * 60 * 1000;
  saveChatChange(device, chat);
  emitForDevice(device, 'agent_handoff', { deviceId, chatId, reason: chat.handoffReason, at: chat.handoffAt });
  return chat;
}

function clearHandoff(deviceId, chatId, { resumeBot = false } = {}) {
  const { device, chat } = getChatForUpdate(deviceId, chatId);
  clearHandoffFields(chat);
  if (resumeBot) chat.botPausedUntil = 0;
  return saveChatChange(device, chat);
}

function setNoAnswerStreak(deviceId, chatId, value) {
  const device = devices.get(deviceId);
  const chat = device?.chatsStore.get(chatId);
  if (!chat) return 0;
  chat.aiNoAnswerStreak = Math.max(0, Number(value) || 0);
  markDirty(device, { chatId });
  return chat.aiNoAnswerStreak;
}

function getChat(deviceId, chatId) {
  return devices.get(deviceId)?.chatsStore.get(chatId) || null;
}

function getChatMessages(deviceId, chatId) {
  return devices.get(deviceId)?.messagesStore.get(chatId) || [];
}

function getDeviceSummary(deviceId) {
  const device = devices.get(deviceId);
  if (!device) return null;
  return { id: device.id, name: device.name, workspaceId: device.workspaceId, channel: device.channel, status: device.status };
}

// Moves a chat to a pipeline stage (same shape as routes/pipelines.js).
function setChatPipelineStage(deviceId, chatId, pipeline, stage) {
  const { device, chat } = getChatForUpdate(deviceId, chatId);
  chat.pipeline = {
    pipelineId: pipeline.id,
    pipelineName: pipeline.name,
    stageId: stage.id,
    stageName: stage.name,
    stageColor: stage.color,
    assignedAt: Date.now()
  };
  saveChatChange(device, chat);
  emitForDevice(device, 'pipeline_updated', { deviceId, chat, pipelineId: pipeline.id });
  return chat;
}

function isOptedOut(deviceId, chatId) {
  return Boolean(devices.get(deviceId)?.chatsStore.get(chatId)?.optedOut);
}

// "STOP" / "MULAI" replies: record consent and confirm. Returns true when the
// message was a consent keyword (no automations run for it).
async function handleConsentKeyword(device, chat, message) {
  const word = String(message.body || '').trim().toLowerCase().replace(/[.!]+$/, '');
  let reply = null;
  if (OPT_OUT_WORDS.has(word) && !chat.optedOut) {
    chat.optedOut = true;
    chat.optedOutAt = Date.now();
    reply = 'Baik, kamu tidak akan menerima pesan promosi/broadcast lagi dari kami. Balas MULAI kapan saja untuk berlangganan kembali.';
  } else if (OPT_IN_WORDS.has(word) && chat.optedOut) {
    chat.optedOut = false;
    chat.optedOutAt = null;
    reply = 'Terima kasih, kamu akan kembali menerima info dan promo dari kami. Balas STOP untuk berhenti.';
  } else if (!OPT_OUT_WORDS.has(word) && !OPT_IN_WORDS.has(word)) {
    return false;
  }
  saveChatChange(device, chat);
  if (reply) {
    await sendTextMessage(device.id, chat.id, reply, { replyTo: message.id }).catch((error) => {
      console.warn(`[whatsapp] consent confirmation failed: ${error.message}`);
    });
  }
  return true;
}

async function runAutomations(device, chat, message) {
  // A person is handling this chat, or the contact opted out of automated messages.
  if (chat.optedOut || (chat.botPausedUntil && chat.botPausedUntil > Date.now())) return;
  // Matchers were written against whatsapp-web.js messages: body / from / fromMe.
  const probe = { body: message.body, from: chat.id, fromMe: false };
  let autoResponder = await findMatchingAutoResponder(device.id, probe);
  // Billing: keyword auto-replies pause without trial or balance (the AI agent
  // checks its own entitlement and hands the chat to a person).
  if (autoResponder && !(await checkEntitlement(device.workspaceId, 'auto_responder')).allowed) autoResponder = null;
  const aiChatbot = autoResponder ? null : await findMatchingAiChatbot(device.id, probe);
  const responder = autoResponder || aiChatbot;
  if (!responder) return;

  if (responder.enableTyping !== false) {
    // Marks the message read and shows "typing…" until our reply lands.
    await markSeen(device, chat.id, message.id, { typing: true })
      .catch(() => {});
    if (autoResponder) await new Promise((resolve) => setTimeout(resolve, 1200));
  }

  if (autoResponder) {
    const media = autoResponder.media?.path && fs.existsSync(autoResponder.media.path) ? autoResponder.media : null;
    if (media) {
      const file = { path: media.path, mimetype: media.mimetype, originalname: media.originalname || media.filename };
      const separate = autoResponder.messageMode === 'separate';
      await sendMediaMessage(device.id, chat.id, file, {
        caption: separate ? undefined : (autoResponder.replyText || undefined),
        replyTo: message.id
      });
      if (separate && autoResponder.replyText) {
        await sendTextMessage(device.id, chat.id, autoResponder.replyText, { replyTo: message.id });
      }
    } else if (autoResponder.replyText) {
      await sendTextMessage(device.id, chat.id, autoResponder.replyText, { replyTo: message.id });
    }
    await recordAutoResponse(autoResponder.id, device.id, chat.id);
    return;
  }

  // The agent runtime replies, calls tools or hands the chat to a person.
  await require('./agent/runtime').runInboundAgent({ device, chat, message, agent: aiChatbot });
}

// Flush pending writes on shutdown, wait for writes in flight, close the pool.
async function shutdownAll() {
  for (const [id, timer] of persistTimers.entries()) {
    clearTimeout(timer);
    persistTimers.delete(id);
  }
  for (const device of devices.values()) {
    if (device.dirtyChats.size || device.dirtyMessages.size) await flushDirty(device.id);
    await device.writeQueue;
  }
  await require('./db').close();
}

module.exports = {
  WhatsAppError,
  SERVICE_WINDOW_SECONDS,
  HUMAN_AGENT_WINDOW_SECONDS,
  connectMetaPage,
  listMetaPages,
  getDeviceChannel,
  assertTemplatesSupported,
  initWhatsApp,
  createDevice,
  deleteDevice,
  connectClient,
  connectEmbeddedSignup,
  disconnectClient,
  verifyDevice,
  getWhatsAppState,
  getAllDevicesState,
  getMessagesStore,
  getChatsStore,
  getDeviceCredentials,
  isDeviceConnected,
  refreshDevicesFromDatabase,
  persistDeviceStores,
  startChat,
  clearUnread,
  assignChat,
  noteHumanReply,
  setBotPaused,
  setOptOut,
  releaseAssignments,
  updateChatProfile,
  isOptedOut,
  markHandoff,
  clearHandoff,
  setNoAnswerStreak,
  getChat,
  getChatMessages,
  getDeviceSummary,
  setChatPipelineStage,
  markSeenForAgent: (deviceId, chatId, messageId) => {
    const device = devices.get(deviceId);
    return device ? markSeen(device, chatId, messageId, { typing: true }) : Promise.resolve();
  },
  onMessageStatus,
  serviceWindowOpen,
  sendTextMessage,
  sendMediaMessage,
  sendTemplateMessage,
  handleWebhookPayload,
  shutdownAll
};
