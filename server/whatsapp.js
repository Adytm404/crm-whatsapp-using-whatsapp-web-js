// Core device + conversation state, backed by the official WhatsApp Cloud API.
//
// A "device" is one WhatsApp Business phone number (phone_number_id) inside a
// WhatsApp Business Account (WABA), with its own access token. Inbound traffic
// arrives through the Meta webhook (see routes/whatsappWebhook.js →
// handleWebhookPayload); outbound goes through whatsappCloud.js. Chats and
// messages are cached in per-device Maps and written through to SQLite.
const path = require('path');
const fs = require('fs');
const { db, jsonStringify, jsonParse, toInt, fromInt, DATA_DIR } = require('./db');
const { findMatchingAutoResponder, recordAutoResponse } = require('./autoResponder');
const { findMatchingAiChatbot, generateAiReply } = require('./aiChatbots');
const { extractDigits, formatPhoneNumber } = require('./phoneNumbers');
const cloud = require('./whatsappCloud');
const { emitToWorkspace, listWorkspaces } = require('./tenancy');

let io = null;

// deviceId -> { id, name, workspaceId, status, info, credentials, messagesStore, chatsStore, dirtyChats, dirtyMessages }
// Every socket event about a device goes only to its workspace's room (see tenancy.js).
const devices = new Map();

const SERVICE_WINDOW_SECONDS = 24 * 60 * 60;
const MEDIA_DIR = path.join(__dirname, 'media');
const UPLOADS_DIR = path.join(__dirname, 'uploads');
const persistTimers = new Map();

for (const dir of [DATA_DIR, MEDIA_DIR, UPLOADS_DIR]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

const selectDevicesStmt = db.prepare(`
  SELECT id, name, workspace_id, created_at, phone_number_id, waba_id, access_token, connection_type, phone_info_json, connected_at
  FROM devices ORDER BY created_at ASC
`);
const insertDeviceStmt = db.prepare('INSERT OR IGNORE INTO devices (id, name, created_at, workspace_id) VALUES (?, ?, ?, ?)');
const deleteDeviceStmt = db.prepare('DELETE FROM devices WHERE id = ?');
const updateCredentialsStmt = db.prepare(`
  UPDATE devices SET phone_number_id = ?, waba_id = ?, access_token = ?, connection_type = ?, phone_info_json = ?, connected_at = ?
  WHERE id = ?
`);
const updatePhoneInfoStmt = db.prepare('UPDATE devices SET phone_info_json = ? WHERE id = ?');
const findDeviceByPhoneNumberIdStmt = db.prepare('SELECT id FROM devices WHERE phone_number_id = ?');

const selectChatsStmt = db.prepare('SELECT * FROM chats WHERE device_id = ?');
const selectMessagesStmt = db.prepare('SELECT * FROM messages WHERE device_id = ? ORDER BY chat_id, timestamp ASC');
const upsertChatStmt = db.prepare(`
  INSERT INTO chats (
    device_id, chat_id, name, is_group, phone_number, formatted_phone_number,
    pipeline_json, unread_count, last_message_json, timestamp, profile_pic, user_id,
    assigned_user_id, bot_paused_until, opted_out, opted_out_at, custom_name, tags_json, notes
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(device_id, chat_id) DO UPDATE SET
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
    notes = excluded.notes
`);
const upsertMessageStmt = db.prepare(`
  INSERT INTO messages (
    id, device_id, chat_id, msg_from, msg_to, from_me, body, timestamp,
    type, has_media, media_json, ack, contact_name, quoted_message_json, error_json
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(device_id, id) DO UPDATE SET
    ack = excluded.ack,
    body = excluded.body,
    media_json = excluded.media_json,
    error_json = excluded.error_json
`);
const deleteChatsForDeviceStmt = db.prepare('DELETE FROM chats WHERE device_id = ?');
const deleteMessagesForDeviceStmt = db.prepare('DELETE FROM messages WHERE device_id = ?');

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
    error: jsonParse(row.error_json, null)
  };
}

function rowToCredentials(row) {
  if (!row?.phone_number_id || !row?.access_token) return null;
  return {
    phoneNumberId: row.phone_number_id,
    wabaId: row.waba_id || null,
    accessToken: row.access_token,
    connectionType: row.connection_type || 'manual',
    connectedAt: Number(row.connected_at) || null
  };
}

function loadPersistedStores(id) {
  const chatsStore = new Map();
  const messagesStore = new Map();

  for (const row of selectChatsStmt.all(id)) {
    const chat = rowToChat(row);
    chatsStore.set(chat.id, chat);
  }

  for (const row of selectMessagesStmt.all(id)) {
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

function writeChat(deviceId, chat) {
  upsertChatStmt.run(
    deviceId, chat.id, chat.name || '',
    toInt(chat.isGroup),
    chat.phoneNumber || null,
    chat.formattedPhoneNumber || null,
    jsonStringify(chat.pipeline || null),
    Number(chat.unreadCount) || 0,
    jsonStringify(chat.lastMessage || null),
    Number(chat.timestamp) || 0,
    chat.profilePic || null,
    chat.userId || null,
    chat.assignedUserId || null,
    Number(chat.botPausedUntil) || 0,
    toInt(chat.optedOut),
    chat.optedOutAt || null,
    toInt(chat.customName),
    jsonStringify(Array.isArray(chat.tags) ? chat.tags : []),
    chat.notes || null
  );
}

function writeMessage(deviceId, m) {
  upsertMessageStmt.run(
    m.id, deviceId, m.chatId,
    m.from || null, m.to || null,
    toInt(m.fromMe),
    m.body || '',
    Number(m.timestamp) || 0,
    m.type || null,
    toInt(m.hasMedia),
    jsonStringify(m.media || null),
    Number(m.ack) || 0,
    m.contactName || '',
    jsonStringify(m.quotedMessage || null),
    jsonStringify(m.error || null)
  );
}

// Full write of every chat + message. Used by routes that mutate chats in place
// (pipelines, scheduler) — they don't know which rows changed.
function persistDeviceStores(id) {
  const device = devices.get(id);
  if (!device) return;
  try {
    db.transaction(() => {
      for (const chat of device.chatsStore.values()) writeChat(id, chat);
      for (const items of device.messagesStore.values()) {
        for (const m of items || []) if (m?.id) writeMessage(id, m);
      }
    })();
    device.dirtyChats.clear();
    device.dirtyMessages.clear();
  } catch (error) {
    console.error(`Error persisting chat cache for ${id}:`, error.message);
  }
}

function flushDirty(id) {
  const device = devices.get(id);
  if (!device) return;
  try {
    db.transaction(() => {
      for (const chatId of device.dirtyChats) {
        const chat = device.chatsStore.get(chatId);
        if (chat) writeChat(id, chat);
      }
      for (const m of device.dirtyMessages.values()) writeMessage(id, m);
    })();
  } catch (error) {
    console.error(`Error persisting changes for ${id}:`, error.message);
  }
  device.dirtyChats.clear();
  device.dirtyMessages.clear();
}

function markDirty(device, { chatId, message } = {}) {
  if (chatId) device.dirtyChats.add(chatId);
  if (message?.id) device.dirtyMessages.set(message.id, message);
  const existing = persistTimers.get(device.id);
  if (existing) clearTimeout(existing);
  persistTimers.set(device.id, setTimeout(() => {
    persistTimers.delete(device.id);
    flushDirty(device.id);
  }, 300));
}

function clearPersistedStores(id) {
  const timer = persistTimers.get(id);
  if (timer) {
    clearTimeout(timer);
    persistTimers.delete(id);
  }
  db.transaction(() => {
    deleteMessagesForDeviceStmt.run(id);
    deleteChatsForDeviceStmt.run(id);
  })();
}

// ---------- Device state ----------

function publicState(d) {
  return {
    id: d.id,
    name: d.name,
    workspaceId: d.workspaceId || null,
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

function buildInfo(credentials, phoneInfo) {
  if (!credentials) return null;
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

function createDeviceInstance(row) {
  if (devices.has(row.id)) return devices.get(row.id);

  const { chatsStore, messagesStore } = loadPersistedStores(row.id);
  const credentials = rowToCredentials(row);
  const device = {
    id: row.id,
    name: row.name,
    workspaceId: row.workspace_id || null,
    // disconnected | connecting | connected | auth_failure
    status: credentials ? 'connecting' : 'disconnected',
    info: buildInfo(credentials, jsonParse(row.phone_info_json, null)),
    error: null,
    credentials,
    messagesStore,
    chatsStore,
    dirtyChats: new Set(),
    dirtyMessages: new Map()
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
    const info = await cloud.getPhoneNumberInfo(device.credentials.phoneNumberId, device.credentials.accessToken);
    updatePhoneInfoStmt.run(jsonStringify(info), id);
    device.info = buildInfo(device.credentials, info);
    device.status = 'connected';
    device.error = null;
  } catch (error) {
    console.error(`[whatsapp] device ${id}: verification failed — ${error.message}`);
    if (error instanceof cloud.GraphApiError && AUTH_ERROR_CODES.has(error.code)) {
      device.status = 'auth_failure';
      device.error = error.message;
    } else {
      // Network hiccup / Meta outage: keep the stored credentials usable.
      device.status = 'connected';
      device.error = `Could not refresh number info: ${error.message}`;
    }
  }
  emitDeviceStatus(id);
}

async function initWhatsApp(socketIO) {
  io = socketIO;
  for (const row of selectDevicesStmt.all()) createDeviceInstance(row);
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

function isDeviceConnected(id) {
  const d = devices.get(id);
  return Boolean(d?.credentials && d.status === 'connected');
}

function getDeviceCredentials(id) {
  return devices.get(id)?.credentials || null;
}

async function refreshDevicesFromDatabase() {
  const rows = selectDevicesStmt.all();
  const ids = new Set(rows.map((r) => r.id));

  for (const id of Array.from(devices.keys())) {
    if (!ids.has(id)) devices.delete(id);
  }

  for (const row of rows) {
    const existing = devices.get(row.id);
    if (existing) {
      existing.name = row.name;
      existing.workspaceId = row.workspace_id || null;
      existing.credentials = rowToCredentials(row);
      const { chatsStore, messagesStore } = loadPersistedStores(row.id);
      existing.chatsStore = chatsStore;
      existing.messagesStore = messagesStore;
      existing.status = existing.credentials ? 'connecting' : 'disconnected';
      existing.info = buildInfo(existing.credentials, jsonParse(row.phone_info_json, null));
      if (existing.credentials) verifyDevice(row.id).catch(() => {});
    } else {
      createDeviceInstance(row);
    }
    const device = devices.get(row.id);
    emitForDevice(device, 'chats_loaded', { deviceId: row.id, chats: Array.from(device.chatsStore.values()) });
  }

  // A restore can move numbers between workspaces or drop them: refresh every list.
  for (const workspace of listWorkspaces()) emitDeviceList(workspace.id);
}

function createDevice(id, name, workspaceId) {
  if (!workspaceId) throw new WhatsAppError('workspaceId is required', 'VALIDATION');
  insertDeviceStmt.run(id, name, Date.now(), workspaceId);
  const row = selectDevicesStmt.all().find((r) => r.id === id);
  const device = createDeviceInstance(row || { id, name, workspace_id: workspaceId });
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
  devices.delete(id);
  clearPersistedStores(id);
  deleteDeviceStmt.run(id);
  emitDeviceList(workspaceId);
}

// ---------- Connecting numbers ----------

function assertPhoneNumberIdFree(phoneNumberId, deviceId) {
  const owner = findDeviceByPhoneNumberIdStmt.get(phoneNumberId);
  if (owner && owner.id !== deviceId) {
    throw new WhatsAppError('This phone number is already connected to another device in this CRM', 'PHONE_IN_USE', 409);
  }
}

async function saveCredentials(id, { phoneNumberId, wabaId, accessToken, connectionType }) {
  const device = devices.get(id);
  if (!device) throw new WhatsAppError('Device not found', 'NOT_FOUND', 404);
  assertPhoneNumberIdFree(phoneNumberId, id);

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
  updateCredentialsStmt.run(
    credentials.phoneNumberId, credentials.wabaId, credentials.accessToken,
    credentials.connectionType, jsonStringify(info), credentials.connectedAt, id
  );
  device.credentials = credentials;
  device.info = buildInfo(credentials, info);
  device.status = 'connected';
  device.error = null;
  emitDeviceStatus(id);
  return getWhatsAppState(id);
}

// Manual connection: credentials copied from the Meta App Dashboard (a system
// user token with whatsapp_business_messaging + whatsapp_business_management).
async function connectClient(id, { phoneNumberId, wabaId, accessToken } = {}) {
  const pnid = extractDigits(phoneNumberId);
  const waba = extractDigits(wabaId);
  const token = String(accessToken || '').trim();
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
  if (!code) throw new WhatsAppError('Missing authorization code from Embedded Signup', 'VALIDATION');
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

async function disconnectClient(id, { keepHistory = true } = {}) {
  const device = devices.get(id);
  if (!device) return;
  const previous = device.credentials;

  updateCredentialsStmt.run(null, null, null, null, null, null, id);
  device.credentials = null;
  device.info = null;
  device.error = null;
  device.status = 'disconnected';

  // Stop receiving this WABA's webhooks only when no other device still uses it.
  if (previous?.wabaId && previous.connectionType === 'embedded_signup') {
    const stillUsed = Array.from(devices.values()).some((d) => d.credentials?.wabaId === previous.wabaId);
    if (!stillUsed) {
      cloud.graphRequest(`${previous.wabaId}/subscribed_apps`, { method: 'DELETE', token: previous.accessToken })
        .catch((error) => console.warn(`[whatsapp] unsubscribe from WABA ${previous.wabaId} failed: ${error.message}`));
    }
  }

  if (!keepHistory) {
    clearPersistedStores(id);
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

// Address object for the Cloud API: phone number when we have one, else BSUID.
function recipientForChat(chatId, chat) {
  const id = String(chatId);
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
  const digits = extractDigits(waId) || (String(chatId).endsWith('@c.us') ? extractDigits(String(chatId).split('@')[0]) : '');
  if (!chat) {
    chat = {
      id: chatId,
      name: name || (digits ? `+${digits}` : 'WhatsApp user'),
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
      lastInboundAt: 0
    };
    device.chatsStore.set(chatId, chat);
    device.messagesStore.set(chatId, device.messagesStore.get(chatId) || []);
  } else if (name && !chat.customName && (!chat.name || chat.name.startsWith('+') || chat.name === chatId || chat.name === 'WhatsApp user')) {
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
    throw new WhatsAppError('WhatsApp number is not connected', 'NOT_CONNECTED');
  }
  return device;
}

function wrapGraphError(error) {
  if (!(error instanceof cloud.GraphApiError)) return error;
  if (error.code === 131047) {
    return new WhatsAppError('The 24-hour customer service window is closed. Send an approved template instead.', 'WINDOW_CLOSED');
  }
  return new WhatsAppError(error.message, `META_${error.code || 'ERROR'}`, 502);
}

function recordOutgoing(device, chat, { id, body, type, media, quotedMessage }) {
  const message = {
    id,
    chatId: chat.id,
    from: device.info?.phone || null,
    to: chat.id,
    fromMe: true,
    body: body || '',
    timestamp: Math.floor(Date.now() / 1000),
    type: type || 'chat',
    hasMedia: Boolean(media),
    media: media || null,
    ack: 0,
    contactName: device.info?.verifiedName || '',
    quotedMessage: quotedMessage || null,
    error: null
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
  return cloud.markRead(device.credentials.phoneNumberId, device.credentials.accessToken, lastInbound.id, { typing })
    .catch((error) => console.warn(`[whatsapp] mark read failed: ${error.message}`));
}

async function sendTextMessage(deviceId, chatId, text, { replyTo, enforceWindow = true } = {}) {
  const device = requireConnectedDevice(deviceId);
  const body = String(text || '').trim();
  if (!body) throw new WhatsAppError('Message is empty', 'VALIDATION');
  const chat = ensureChat(device, chatId);
  if (enforceWindow && !serviceWindowOpen(chat)) {
    throw new WhatsAppError('The 24-hour customer service window is closed. Send an approved template instead.', 'WINDOW_CLOSED');
  }
  const to = recipientForChat(chatId, chat);
  try {
    const { id } = await cloud.sendText(device.credentials.phoneNumberId, device.credentials.accessToken, to, body, { replyTo });
    markChatRead(device, chatId);
    return recordOutgoing(device, chat, { id, body, type: 'chat', quotedMessage: findQuoted(device, chatId, replyTo) });
  } catch (error) {
    throw wrapGraphError(error);
  }
}

// `file` = { path, mimetype, originalname } (multer shape). The file must live
// in uploads/ so the CRM can show it back from /uploads.
async function sendMediaMessage(deviceId, chatId, file, { caption, replyTo, enforceWindow = true } = {}) {
  const device = requireConnectedDevice(deviceId);
  const chat = ensureChat(device, chatId);
  if (enforceWindow && !serviceWindowOpen(chat)) {
    throw new WhatsAppError('The 24-hour customer service window is closed. Send an approved template instead.', 'WINDOW_CLOSED');
  }
  const to = recipientForChat(chatId, chat);
  const mimetype = file.mimetype || 'application/octet-stream';
  const filename = file.originalname || path.basename(file.path);
  const kind = cloud.mediaKindForMime(mimetype);
  try {
    const mediaId = await cloud.uploadMedia(device.credentials.phoneNumberId, device.credentials.accessToken, file.path, mimetype, filename);
    const { id } = await cloud.sendMedia(device.credentials.phoneNumberId, device.credentials.accessToken, to, {
      kind, mediaId, caption, filename, replyTo
    });
    markChatRead(device, chatId);
    const relative = path.relative(UPLOADS_DIR, file.path);
    const url = relative && !relative.startsWith('..') ? `/uploads/${relative.split(path.sep).map(encodeURIComponent).join('/')}` : null;
    return recordOutgoing(device, chat, {
      id,
      body: caption || '',
      type: kind,
      media: { mimetype, filename, url },
      quotedMessage: findQuoted(device, chatId, replyTo)
    });
  } catch (error) {
    throw wrapGraphError(error);
  }
}

// Template messages may be sent at any time (they open a new conversation).
// `previewText` is the rendered body shown in the CRM's own history.
async function sendTemplateMessage(deviceId, chatId, { name, language, components, previewText }) {
  const device = requireConnectedDevice(deviceId);
  if (!name || !language) throw new WhatsAppError('Template name and language are required', 'VALIDATION');
  const chat = ensureChat(device, chatId);
  const to = recipientForChat(chatId, chat);
  try {
    const { id } = await cloud.sendTemplate(device.credentials.phoneNumberId, device.credentials.accessToken, to, { name, language, components });
    return recordOutgoing(device, chat, { id, body: previewText || `[Template: ${name}]`, type: 'template' });
  } catch (error) {
    throw wrapGraphError(error);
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
  return saveChatChange(device, chat);
}

function setBotPaused(deviceId, chatId, paused, hours) {
  const { device, chat } = getChatForUpdate(deviceId, chatId);
  if (!paused) chat.botPausedUntil = 0;
  else if (hours === 0 || hours === 'forever') chat.botPausedUntil = 8640000000000; // until resumed by hand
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
  const autoResponder = findMatchingAutoResponder(device.id, probe);
  const aiChatbot = autoResponder ? null : findMatchingAiChatbot(device.id, probe);
  const responder = autoResponder || aiChatbot;
  if (!responder) return;

  if (responder.enableTyping !== false) {
    // Marks the message read and shows "typing…" until our reply lands.
    await cloud.markRead(device.credentials.phoneNumberId, device.credentials.accessToken, message.id, { typing: true })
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
    recordAutoResponse(autoResponder.id, device.id, chat.id);
    return;
  }

  const history = (device.messagesStore.get(chat.id) || []).filter((m) => m.id !== message.id);
  const reply = await generateAiReply(aiChatbot, message.body, history);
  if (reply) await sendTextMessage(device.id, chat.id, reply, { replyTo: message.id });
}

// Flush pending writes on shutdown.
async function shutdownAll() {
  for (const [id, timer] of persistTimers.entries()) {
    clearTimeout(timer);
    persistTimers.delete(id);
    flushDirty(id);
  }
}

module.exports = {
  WhatsAppError,
  SERVICE_WINDOW_SECONDS,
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
  onMessageStatus,
  serviceWindowOpen,
  sendTextMessage,
  sendMediaMessage,
  sendTemplateMessage,
  handleWebhookPayload,
  shutdownAll
};
