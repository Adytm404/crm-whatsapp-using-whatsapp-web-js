const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const qrcode = require('qrcode');
const path = require('path');
const fs = require('fs');
const { db, jsonStringify, jsonParse, toInt, fromInt } = require('./db');
const { findMatchingAutoResponder, recordAutoResponse } = require('./autoResponder');
const { findMatchingAiChatbot, generateAiReply } = require('./aiChatbots');
const { getDeviceCredential, deleteDeviceCredential } = require('./deviceCredentials');
const {
  resolveWhatsAppContactNumber,
  formatPhoneNumber,
  normalizeAnyPhoneCandidate
} = require('./phoneNumbers');

let io = null;

// Multi-device state structure
// deviceId -> { id, name, client, status, info, qr, pairCode, messagesStore, chatsStore }
const devices = new Map();

const DATA_DIR = path.join(__dirname, 'data');
const IN_MEMORY_CHAT_LIMIT = 500;

const persistTimers = new Map();

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const selectDevicesStmt = db.prepare('SELECT id, name, created_at, provider FROM devices ORDER BY created_at ASC');
const insertDeviceStmt = db.prepare('INSERT OR IGNORE INTO devices (id, name, created_at, provider) VALUES (?, ?, ?, ?)');
const deleteDeviceStmt = db.prepare('DELETE FROM devices WHERE id = ?');
const selectDeviceProviderStmt = db.prepare('SELECT provider FROM devices WHERE id = ?');

const upsertChatStmt = db.prepare(`
  INSERT INTO chats (
    device_id, chat_id, name, is_group, phone_number, formatted_phone_number,
    pipeline_json, unread_count, last_message_json, timestamp, profile_pic
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(device_id, chat_id) DO UPDATE SET
    name = excluded.name,
    is_group = excluded.is_group,
    phone_number = excluded.phone_number,
    formatted_phone_number = excluded.formatted_phone_number,
    pipeline_json = excluded.pipeline_json,
    unread_count = excluded.unread_count,
    last_message_json = excluded.last_message_json,
    timestamp = excluded.timestamp,
    profile_pic = excluded.profile_pic
`);
const upsertMessageStmt = db.prepare(`
  INSERT INTO messages (
    id, device_id, chat_id, msg_from, msg_to, from_me, body, timestamp,
    type, has_media, media_json, ack, contact_name, quoted_message_json
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(device_id, id) DO UPDATE SET
    ack = excluded.ack,
    body = excluded.body,
    media_json = excluded.media_json
`);
const deleteChatsForDeviceStmt = db.prepare('DELETE FROM chats WHERE device_id = ?');
const deleteMessagesForDeviceStmt = db.prepare('DELETE FROM messages WHERE device_id = ?');
const deleteMessageSearchForDeviceStmt = db.prepare('DELETE FROM message_search WHERE device_id = ?');
const updateMessageAckStmt = db.prepare('UPDATE messages SET ack = ? WHERE device_id = ? AND id = ?');
const selectChatMessagesStmt = db.prepare('SELECT * FROM messages WHERE device_id = ? AND chat_id = ? ORDER BY timestamp ASC');
const selectChatMessagesPagedStmt = db.prepare('SELECT * FROM messages WHERE device_id = ? AND chat_id = ? ORDER BY timestamp DESC LIMIT ? OFFSET ?');
const countChatMessagesStmt = db.prepare('SELECT COUNT(*) AS total FROM messages WHERE device_id = ? AND chat_id = ?');
const selectRecentChatMessagesStmt = db.prepare('SELECT * FROM messages WHERE device_id = ? AND chat_id = ? ORDER BY timestamp DESC LIMIT ?');
const selectChatsOrderedStmt = db.prepare('SELECT * FROM chats WHERE device_id = ? ORDER BY timestamp DESC');
const selectChatsPagedStmt = db.prepare('SELECT * FROM chats WHERE device_id = ? ORDER BY timestamp DESC LIMIT ? OFFSET ?');
const countChatsStmt = db.prepare('SELECT COUNT(*) AS total FROM chats WHERE device_id = ?');
const selectChatByIdStmt = db.prepare('SELECT * FROM chats WHERE device_id = ? AND chat_id = ?');
const selectPipelineChatsStmt = db.prepare('SELECT * FROM chats WHERE device_id = ? AND pipeline_json IS NOT NULL');
const updateChatPipelineStmt = db.prepare('UPDATE chats SET pipeline_json = ? WHERE device_id = ? AND chat_id = ?');
const deleteMessageSearchStmt = db.prepare('DELETE FROM message_search WHERE device_id = ? AND id = ?');
const insertMessageSearchStmt = db.prepare('INSERT INTO message_search (id, device_id, chat_id, body) VALUES (?, ?, ?, ?)');
const countMessageSearchStmt = db.prepare('SELECT COUNT(*) AS total FROM message_search');
const backfillMessageSearchStmt = db.prepare(`
  INSERT INTO message_search (id, device_id, chat_id, body)
  SELECT id, device_id, chat_id, body
  FROM messages
  WHERE COALESCE(body, '') != ''
`);
const searchChatsStmt = db.prepare(`
  SELECT c.*, NULL AS matched_body
  FROM chats c
  WHERE c.device_id = ?
    AND (
      LOWER(COALESCE(c.name, '')) LIKE ?
      OR LOWER(COALESCE(c.phone_number, '')) LIKE ?
      OR LOWER(COALESCE(c.formatted_phone_number, '')) LIKE ?
      OR LOWER(COALESCE(c.last_message_json, '')) LIKE ?
    )
  ORDER BY c.timestamp DESC
  LIMIT ?
`);
const searchChatsByFtsStmt = db.prepare(`
  WITH matched AS (
    SELECT device_id, chat_id, snippet(message_search, 3, '', '', '...', 12) AS matched_body
    FROM message_search
    WHERE device_id = ?
      AND body MATCH ?
    GROUP BY device_id, chat_id
  )
  SELECT c.*, matched.matched_body
  FROM chats c
  JOIN matched ON matched.device_id = c.device_id AND matched.chat_id = c.chat_id
  ORDER BY c.timestamp DESC
  LIMIT ?
`);

try {
  if ((Number(countMessageSearchStmt.get()?.total) || 0) === 0) {
    backfillMessageSearchStmt.run();
  }
} catch (error) {
  console.warn('[whatsapp] message search index is not available:', error.message);
}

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
    profilePic: row.profile_pic || null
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
    quotedMessage: jsonParse(row.quoted_message_json, null)
  };
}

function loadConfiguredDevices() {
  return selectDevicesStmt.all().map((row) => ({
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    provider: normalizeProvider(row.provider)
  }));
}

function normalizeProvider(value) {
  return ['cloud', 'instagram'].includes(value) ? value : 'web';
}

function upsertDevice(id, name, provider = 'web') {
  insertDeviceStmt.run(id, name, Date.now(), normalizeProvider(provider));
}

function removeDeviceRow(id) {
  deleteDeviceStmt.run(id);
}

function loadPersistedStores(id) {
  const chatsStore = new Map();
  const messagesStore = new Map();

  for (const row of selectChatsPagedStmt.all(id, IN_MEMORY_CHAT_LIMIT, 0)) {
    const chat = rowToChat(row);
    chatsStore.set(chat.id, chat);
  }

  return { chatsStore, messagesStore };
}

function persistDeviceStores(id) {
  const device = devices.get(id);
  if (!device) return;

  try {
    const chats = Array.from(device.chatsStore.values());
    const messageEntries = Array.from(device.messagesStore.entries());

    const tx = db.transaction(() => {
      for (const chat of chats) {
        persistChat(id, chat);
      }

      for (const [chatId, items] of messageEntries) {
        if (!Array.isArray(items)) continue;
        for (const m of items) {
          persistMessage(id, chatId, m);
        }
      }
    });
    tx();
  } catch (error) {
    console.error(`Error persisting chat cache for ${id}:`, error.message);
  }
}

function schedulePersistDeviceStores(id) {
  const existingTimer = persistTimers.get(id);
  if (existingTimer) {
    clearTimeout(existingTimer);
  }

  const nextTimer = setTimeout(() => {
    persistTimers.delete(id);
    persistDeviceStores(id);
  }, 300);

  persistTimers.set(id, nextTimer);
}

function clearPersistedStores(id) {
  const existingTimer = persistTimers.get(id);
  if (existingTimer) {
    clearTimeout(existingTimer);
    persistTimers.delete(id);
  }

  const tx = db.transaction(() => {
    deleteMessageSearchForDeviceStmt.run(id);
    deleteMessagesForDeviceStmt.run(id);
    deleteChatsForDeviceStmt.run(id);
  });
  tx();
}

async function initWhatsApp(socketIO) {
  io = socketIO;
  
  const configured = loadConfiguredDevices();
  for (const config of configured) {
    createDeviceInstance(config.id, config.name, config.provider);
  }
}

function createDeviceInstance(id, name, provider = 'web') {
  if (devices.has(id)) {
    return devices.get(id);
  }

  const persistedStores = loadPersistedStores(id);

  const newDevice = {
    id,
    name,
    provider: normalizeProvider(provider),
    client: null,
    status: 'disconnected', // disconnected, qr_pending, pair_pending, connected, connecting, authenticated, auth_failure
    info: null,
    qr: null,
    pairCode: null,
    pairingPhone: null,
    messagesStore: persistedStores.messagesStore, // chatId -> messages[]
    chatsStore: persistedStores.chatsStore // chatId -> chat info
  };

  devices.set(id, newDevice);

  if (newDevice.provider === 'cloud' || newDevice.provider === 'instagram') {
    const credential = getDeviceCredential(id, { includeSecrets: true });
    if (credential?.accessToken && (credential?.phoneNumberId || credential?.instagramAccountId)) {
      newDevice.status = 'connected';
      newDevice.info = {
        pushname: name,
        phone: credential.businessPhone || credential.phoneNumberId || credential.instagramAccountId,
        platform: newDevice.provider === 'instagram' ? 'Instagram Messaging API' : 'Meta Cloud API'
      };
    }
  }
  
  // Initialize client if we want it to automatically start (or we could wait for user to click connect)
  // Let's connect automatically if it was previously authenticated
  const authPath = path.join(__dirname, `.wwebjs_auth/session-${id}`);
  if (newDevice.provider === 'web' && fs.existsSync(authPath)) {
    connectClient(id);
  }
  
  return newDevice;
}

function getWhatsAppState(id) {
  if (!devices.has(id)) return null;
  const d = devices.get(id);
  return { id: d.id, name: d.name, provider: d.provider, status: d.status, info: d.info, qr: d.qr, pairCode: d.pairCode, pairingPhone: d.pairingPhone };
}

function persistChat(id, chat) {
  if (!chat?.id) return;
  upsertChatStmt.run(
    id, chat.id, chat.name || '',
    toInt(chat.isGroup),
    chat.phoneNumber || null,
    chat.formattedPhoneNumber || null,
    jsonStringify(chat.pipeline || null),
    Number(chat.unreadCount) || 0,
    jsonStringify(chat.lastMessage || null),
    Number(chat.timestamp) || 0,
    chat.profilePic || null
  );
}

function persistMessage(id, chatId, m) {
  if (!chatId || !m?.id) return;
  upsertMessageStmt.run(
    m.id, id, chatId,
    m.from || null, m.to || null,
    toInt(m.fromMe),
    m.body || '',
    Number(m.timestamp) || 0,
    m.type || null,
    toInt(m.hasMedia),
    jsonStringify(m.media || null),
    Number(m.ack) || 0,
    m.contactName || '',
    jsonStringify(m.quotedMessage || null)
  );
  deleteMessageSearchStmt.run(id, m.id);
  if (String(m.body || '').trim()) {
    insertMessageSearchStmt.run(m.id, id, chatId, m.body);
  }
}

function persistChatAndMessage(id, chat, message) {
  const tx = db.transaction(() => {
    if (chat) persistChat(id, chat);
    if (message) persistMessage(id, message.chatId, message);
  });
  tx();
}

function getAllDevicesState() {
  const result = [];
  for (const [id, d] of devices.entries()) {
    result.push({ id: d.id, name: d.name, provider: d.provider, status: d.status, info: d.info, qr: d.qr, pairCode: d.pairCode, pairingPhone: d.pairingPhone });
  }
  return result;
}

async function refreshDevicesFromDatabase() {
  const configured = loadConfiguredDevices();
  const configuredIds = new Set(configured.map((item) => item.id));

  for (const [id, device] of Array.from(devices.entries())) {
    if (configuredIds.has(id)) {
      const next = configured.find((item) => item.id === id);
      if (next) {
        device.name = next.name;
        device.provider = next.provider;
        const persisted = loadPersistedStores(id);
        device.chatsStore = persisted.chatsStore;
        device.messagesStore = persisted.messagesStore;
        if (io) {
          io.emit('chats_loaded', { deviceId: id });
          emitDeviceStatus(id);
        }
      }
      continue;
    }

    try {
      if (device.client) {
        await device.client.destroy();
      }
    } catch (error) {}

    devices.delete(id);
  }

  for (const deviceConfig of configured) {
    const device = createDeviceInstance(deviceConfig.id, deviceConfig.name, deviceConfig.provider);
    device.name = deviceConfig.name;
    device.provider = deviceConfig.provider;
    const persisted = loadPersistedStores(deviceConfig.id);
    device.chatsStore = persisted.chatsStore;
    device.messagesStore = persisted.messagesStore;
    if (io) {
      io.emit('chats_loaded', { deviceId: deviceConfig.id });
      emitDeviceStatus(deviceConfig.id);
    }
  }

  if (io) {
    io.emit('device_list_updated', getAllDevicesState());
  }
}

function getClient(id) {
  return devices.get(id)?.client || null;
}

function persistChatOnly(deviceId, chat) {
  if (!chat) return;
  persistChat(deviceId, chat);
  const chatsStore = devices.get(deviceId)?.chatsStore;
  if (chatsStore) chatsStore.set(chat.id, chat);
}

function getDeviceProvider(id) {
  const cached = devices.get(id)?.provider;
  if (cached) return normalizeProvider(cached);
  const row = selectDeviceProviderStmt.get(id);
  return normalizeProvider(row?.provider);
}

function getDeviceInfo(id) {
  const device = devices.get(id);
  if (!device) return null;
  return { id: device.id, name: device.name, provider: device.provider, status: device.status, info: device.info };
}

function getMessagesStore(id) {
  return devices.get(id)?.messagesStore || null;
}

function getChatsStore(id) {
  return devices.get(id)?.chatsStore || null;
}

function normalizePositiveInt(value, fallback, max = 500) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(Math.floor(parsed), max);
}

function listChatsFromDatabase(deviceId, options = {}) {
  const limit = normalizePositiveInt(options.limit, null, 500);
  if (!limit) {
    return selectChatsOrderedStmt.all(deviceId).map(rowToChat);
  }

  const page = normalizePositiveInt(options.page, 1, Number.MAX_SAFE_INTEGER);
  const offset = (page - 1) * limit;
  const rows = selectChatsPagedStmt.all(deviceId, limit, offset).map(rowToChat);
  const total = Number(countChatsStmt.get(deviceId)?.total) || 0;
  return {
    data: rows,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      hasPrev: page > 1,
      hasNext: offset + rows.length < total
    }
  };
}

function listMessagesFromDatabase(deviceId, chatId, options = {}) {
  const limit = normalizePositiveInt(options.limit, null, 500);
  if (!limit) {
    return selectChatMessagesStmt.all(deviceId, chatId).map(rowToMessage);
  }

  const page = normalizePositiveInt(options.page, 1, Number.MAX_SAFE_INTEGER);
  const offset = (page - 1) * limit;
  const rows = selectChatMessagesPagedStmt.all(deviceId, chatId, limit, offset)
    .map(rowToMessage)
    .reverse();
  const total = Number(countChatMessagesStmt.get(deviceId, chatId)?.total) || 0;
  return {
    data: rows,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      hasPrev: page > 1,
      hasNext: offset + rows.length < total
    }
  };
}

function getChatFromDatabase(deviceId, chatId) {
  const row = selectChatByIdStmt.get(deviceId, chatId);
  return row ? rowToChat(row) : null;
}

function listPipelineChatsFromDatabase(deviceId, pipelineId = null) {
  return selectPipelineChatsStmt
    .all(deviceId)
    .map(rowToChat)
    .filter((chat) => !pipelineId || chat.pipeline?.pipelineId === pipelineId);
}

function buildPipelineSummariesFromDatabase(deviceId, pipelines) {
  const counts = new Map();

  for (const chat of listPipelineChatsFromDatabase(deviceId)) {
    const pipelineId = chat.pipeline?.pipelineId;
    const stageId = chat.pipeline?.stageId;
    if (!pipelineId) continue;

    const pipelineCounts = counts.get(pipelineId) || { total: 0, stages: new Map() };
    pipelineCounts.total += 1;
    if (stageId) {
      pipelineCounts.stages.set(stageId, (pipelineCounts.stages.get(stageId) || 0) + 1);
    }
    counts.set(pipelineId, pipelineCounts);
  }

  return pipelines.map((pipeline) => {
    const pipelineCounts = counts.get(pipeline.id) || { total: 0, stages: new Map() };
    return {
      ...pipeline,
      totalContacts: pipelineCounts.total,
      stages: pipeline.stages.map((stage) => ({
        ...stage,
        totalContacts: pipelineCounts.stages.get(stage.id) || 0
      }))
    };
  });
}

function getPipelineBoardFromDatabase(deviceId, pipeline) {
  const assignedChats = listPipelineChatsFromDatabase(deviceId, pipeline.id);
  return {
    pipeline,
    columns: pipeline.stages.map((stage) => ({
      ...stage,
      contacts: assignedChats
        .filter((chat) => chat.pipeline?.stageId === stage.id)
        .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
    }))
  };
}

function listPipelineCandidatesFromDatabase(deviceId, limit = 200) {
  const result = listChatsFromDatabase(deviceId, { limit, page: 1 });
  const chats = Array.isArray(result) ? result : result.data || [];
  return chats.filter((chat) => !chat.isGroup);
}

function updateChatPipelineInDatabase(deviceId, chatId, pipeline) {
  const existingChat = getChatFromDatabase(deviceId, chatId);
  if (!existingChat) return null;

  updateChatPipelineStmt.run(jsonStringify(pipeline), deviceId, chatId);
  return { ...existingChat, pipeline };
}

function getRecentMessagesFromDatabase(deviceId, chatId, limit = 20) {
  return selectRecentChatMessagesStmt
    .all(deviceId, chatId, normalizePositiveInt(limit, 20, 100))
    .map(rowToMessage)
    .reverse();
}

function buildSearchSnippet(text, query) {
  const source = String(text || '');
  const normalizedSource = source.toLowerCase();
  const normalizedQuery = String(query || '').trim().toLowerCase();
  if (!source || !normalizedQuery) return null;
  const matchIndex = normalizedSource.indexOf(normalizedQuery);
  if (matchIndex === -1) return null;
  const snippetStart = Math.max(0, matchIndex - 24);
  const snippetEnd = Math.min(source.length, matchIndex + normalizedQuery.length + 36);
  return `${snippetStart > 0 ? '...' : ''}${source.slice(snippetStart, snippetEnd).trim()}${snippetEnd < source.length ? '...' : ''}`;
}

function buildFtsQuery(query) {
  const terms = String(query || '')
    .toLowerCase()
    .match(/[\p{L}\p{N}_]+/gu);
  if (!terms?.length) return null;
  return terms.map((term) => `${term.replace(/"/g, '""')}*`).join(' ');
}

function searchChatsFromDatabase(deviceId, query, limit = 100) {
  const normalizedQuery = String(query || '').trim().toLowerCase();
  if (!normalizedQuery) return listChatsFromDatabase(deviceId);
  const like = `%${normalizedQuery}%`;
  const resolvedLimit = normalizePositiveInt(limit, 100, 500);
  const rowsByChatId = new Map();

  for (const row of searchChatsStmt.all(deviceId, like, like, like, like, resolvedLimit)) {
    rowsByChatId.set(row.chat_id, row);
  }

  const ftsQuery = buildFtsQuery(normalizedQuery);
  if (ftsQuery) {
    try {
      for (const row of searchChatsByFtsStmt.all(deviceId, ftsQuery, resolvedLimit)) {
        if (!rowsByChatId.has(row.chat_id)) rowsByChatId.set(row.chat_id, row);
      }
    } catch (error) {}
  }

  return Array.from(rowsByChatId.values())
    .sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0))
    .slice(0, resolvedLimit)
    .map((row) => {
      const chat = rowToChat(row);
      const snippetSource = row.matched_body || chat.lastMessage?.body || chat.name || chat.formattedPhoneNumber || chat.phoneNumber;
      return {
        ...chat,
        searchMatch: { snippet: buildSearchSnippet(snippetSource, normalizedQuery) }
      };
    });
}

function getDashboardStatsFromDatabase(deviceIds, dateRange) {
  const ids = Array.isArray(deviceIds) ? deviceIds : [];
  if (ids.length === 0) {
    return {
      totalChats: 0,
      unreadChats: 0,
      totalMessagesReceived: 0,
      totalMessagesSent: 0,
      periodMessagesReceived: 0,
      periodMessagesSent: 0,
      newChatsInRange: 0,
      activeChatsInRange: 0
    };
  }

  const placeholders = ids.map(() => '?').join(',');
  const chatStats = db.prepare(`
    SELECT COUNT(*) AS total_chats,
      SUM(CASE WHEN unread_count > 0 THEN 1 ELSE 0 END) AS unread_chats
    FROM chats
    WHERE device_id IN (${placeholders})
  `).get(...ids);
  const messageStats = db.prepare(`
    SELECT
      SUM(CASE WHEN from_me = 0 THEN 1 ELSE 0 END) AS total_received,
      SUM(CASE WHEN from_me = 1 THEN 1 ELSE 0 END) AS total_sent,
      SUM(CASE WHEN from_me = 0 AND timestamp BETWEEN ? AND ? THEN 1 ELSE 0 END) AS period_received,
      SUM(CASE WHEN from_me = 1 AND timestamp BETWEEN ? AND ? THEN 1 ELSE 0 END) AS period_sent
    FROM messages
    WHERE device_id IN (${placeholders})
  `).get(dateRange.startSec, dateRange.endSec, dateRange.startSec, dateRange.endSec, ...ids);
  const activeChats = db.prepare(`
    SELECT COUNT(*) AS total
    FROM (
      SELECT device_id, chat_id
      FROM messages
      WHERE device_id IN (${placeholders})
        AND timestamp BETWEEN ? AND ?
      GROUP BY device_id, chat_id
    )
  `).get(...ids, dateRange.startSec, dateRange.endSec);
  const newChats = db.prepare(`
    SELECT COUNT(*) AS total
    FROM (
      SELECT device_id, chat_id, MIN(timestamp) AS first_inbound
      FROM messages
      WHERE device_id IN (${placeholders})
        AND from_me = 0
      GROUP BY device_id, chat_id
      HAVING first_inbound BETWEEN ? AND ?
    )
  `).get(...ids, dateRange.startSec, dateRange.endSec);

  return {
    totalChats: Number(chatStats?.total_chats) || 0,
    unreadChats: Number(chatStats?.unread_chats) || 0,
    totalMessagesReceived: Number(messageStats?.total_received) || 0,
    totalMessagesSent: Number(messageStats?.total_sent) || 0,
    periodMessagesReceived: Number(messageStats?.period_received) || 0,
    periodMessagesSent: Number(messageStats?.period_sent) || 0,
    newChatsInRange: Number(newChats?.total) || 0,
    activeChatsInRange: Number(activeChats?.total) || 0
  };
}

// Best-effort fallback for @lid contacts: the WA Web internal Store often
// keeps the real phone on the Contact model even when public APIs don't expose
// it. This is fragile (depends on WA Web minor version) — wrapped in try/catch.
async function resolveLidPhone(client, chatId) {
  if (!client?.pupPage) return null;
  try {
    const raw = await client.pupPage.evaluate((id) => {
      const store = window.Store || window.WWebJS?.Store;
      if (!store) return null;
      const wid = store.WidFactory?.createWid?.(id);
      const contact = wid ? store.Contact?.get?.(wid) : store.Contact?.get?.(id);
      if (!contact) return null;
      const candidates = [
        contact.phoneNumber,
        contact.__x_phoneNumber,
        contact.pn,
        contact.id?.phoneNumber,
        contact.id?.user,
        contact.lid?.user
      ];
      for (const c of candidates) {
        if (typeof c === 'string' && /\d{8,}/.test(c)) return c;
      }
      return null;
    }, chatId);

    if (!raw) return null;
    return normalizeAnyPhoneCandidate(raw);
  } catch {
    return null;
  }
}

async function resolveChatPhoneNumber(client, chatId, contact, isGroup) {
  if (isGroup) {
    return { phoneNumber: null, formattedPhoneNumber: null };
  }

  let formattedNumber = null;

  if (contact?.getFormattedNumber) {
    try {
      formattedNumber = await contact.getFormattedNumber();
    } catch (e) {}
  }

  if (!formattedNumber) {
    try {
      formattedNumber = await client.getFormattedNumber(chatId);
    } catch (e) {}
  }

  let phoneNumber = resolveWhatsAppContactNumber({
    chatId,
    contactNumber: contact?.number,
    formattedNumber,
    textValues: [contact?.pushname, contact?.name, contact?.shortName, contact?.verifiedName]
  });

  if (!phoneNumber) {
    phoneNumber = normalizeAnyPhoneCandidate(contact?.number)
      || normalizeAnyPhoneCandidate(formattedNumber)
      || normalizeAnyPhoneCandidate(contact?.id?.user)
      || normalizeAnyPhoneCandidate(chatId);
  }

  if (!phoneNumber && /@lid(\.us)?$/i.test(String(chatId || '')) && client?.getContactLidAndPhone) {
    try {
      const pairs = await client.getContactLidAndPhone([chatId]);
      const pair = Array.isArray(pairs) ? pairs.find((item) => item?.pn || item?.phone) : null;
      phoneNumber = normalizeAnyPhoneCandidate(pair?.pn || pair?.phone);
    } catch (e) {}
  }

  if (!phoneNumber && /@lid(\.us)?$/i.test(String(chatId || ''))) {
    phoneNumber = await resolveLidPhone(client, chatId);
  }

  if (!phoneNumber) {
    return {
      phoneNumber: null,
      formattedPhoneNumber: null
    };
  }

  return {
    phoneNumber,
    formattedPhoneNumber: formatPhoneNumber(phoneNumber)
  };
}

function createDevice(id, name, options = {}) {
  const provider = normalizeProvider(options.provider);
  upsertDevice(id, name, provider);
  const newDevice = createDeviceInstance(id, name, provider);
  if (provider === 'cloud' || provider === 'instagram') {
    newDevice.status = 'connected';
    newDevice.info = {
      pushname: name,
      phone: options.businessPhone || options.instagramAccountId || '',
      platform: provider === 'instagram' ? 'Instagram Messaging API' : 'Meta Cloud API'
    };
  }

  if (io) {
    io.emit('device_list_updated', getAllDevicesState());
  }

  return newDevice;
}

async function deleteDevice(id) {
  // disconnectClient may throw if Chrome is orphaned — swallow it so the
  // in-memory + DB cleanup below always runs. User gets a clean delete on the
  // server side even if the auth folder is locked.
  try {
    await disconnectClient(id);
  } catch (e) {
    console.warn(`[whatsapp] disconnectClient failed during delete for ${id}: ${e.message}`);
  }
  devices.delete(id);

  clearPersistedStores(id);
  deleteDeviceCredential(id);
  removeDeviceRow(id);

  if (io) {
    io.emit('device_list_updated', getAllDevicesState());
  }
}

// Chrome writes `SingletonLock` / `SingletonCookie` / `SingletonSocket` into
// the user-data-dir to prevent concurrent launches. When our Node process
// dies without a chance to shut Chrome down (Ctrl+C, crash, --watch restart),
// these files stay behind and the next init fails with
// "The browser is already running for <path>". They're safe to remove when no
// Chrome is actually using the dir — if one IS using it, the rm will fail and
// Puppeteer will surface the same error as before.
function cleanupStaleSingletonLocks(sessionPath) {
  if (!sessionPath || !fs.existsSync(sessionPath)) return;
  for (const name of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) {
    const fp = path.join(sessionPath, name);
    try {
      const stat = fs.lstatSync(fp);
      if (stat) fs.rmSync(fp, { force: true });
    } catch (_) {
      // ENOENT or Chrome still holding it — nothing useful we can do.
    }
  }
}

async function connectClient(id, options = {}) {
  const device = devices.get(id);
  if (!device) throw new Error('Device not found');

  if (device.provider === 'cloud' || device.provider === 'instagram') {
    const credential = getDeviceCredential(id, { includeSecrets: true });
    if (!credential?.accessToken || (!credential?.phoneNumberId && !credential?.instagramAccountId)) {
      throw new Error('Official API credentials are incomplete');
    }
    device.status = 'connected';
    device.info = {
      pushname: device.name,
      phone: credential.businessPhone || credential.phoneNumberId || credential.instagramAccountId,
      platform: device.provider === 'instagram' ? 'Instagram Messaging API' : 'Meta Cloud API'
    };
    device.qr = null;
    device.pairCode = null;
    device.pairingPhone = null;
    emitDeviceStatus(id);
    if (io) io.emit('chats_loaded', { deviceId: id });
    return;
  }

  const authMethod = options.authMethod === 'pair' ? 'pair' : 'qr';
  const phoneNumber = String(options.phoneNumber || '').replace(/[^0-9]/g, '');

  if (authMethod === 'pair' && !/^\d{8,15}$/.test(phoneNumber)) {
    throw new Error('Valid phone number is required for pair code login');
  }

  if (device.client) {
    try { await device.client.destroy(); } catch (e) {}
  }

  cleanupStaleSingletonLocks(path.join(__dirname, `.wwebjs_auth/session-${id}`));

  device.status = 'connecting';
  device.info = null;
  device.qr = null;
  device.pairCode = null;
  device.pairingPhone = authMethod === 'pair' ? phoneNumber : null;
  emitDeviceStatus(id);

  const client = new Client({
    authStrategy: new LocalAuth({
      clientId: id, // ISOLATE SESSION!
      dataPath: path.join(__dirname, '.wwebjs_auth')
    }),
    puppeteer: {
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-accelerated-2d-canvas',
        '--no-first-run',
        '--no-zygote',
        '--disable-gpu'
      ]
    },
    pairWithPhoneNumber: authMethod === 'pair'
      ? { phoneNumber, showNotification: true, intervalMs: 180000 }
      : undefined
  });

  device.client = client;

  client.on('qr', async (qr) => {
    try {
      const qrDataUrl = await qrcode.toDataURL(qr, { width: 300, margin: 2 });
      device.status = 'qr_pending';
      device.qr = qrDataUrl;
      device.pairCode = null;
      device.pairingPhone = null;
      if (io) io.emit('qr_code', { deviceId: id, qr: qrDataUrl });
      emitDeviceStatus(id);
    } catch (err) {
      console.error('QR generation error:', err);
    }
  });

  client.on('code', (code) => {
    device.status = 'pair_pending';
    device.qr = null;
    device.pairCode = code;
    if (io) io.emit('pair_code', { deviceId: id, code, phoneNumber });
    emitDeviceStatus(id);
  });

  client.on('ready', () => {
    const info = client.info;
    device.status = 'connected';
    device.info = {
      pushname: info.pushname,
      phone: info.wid.user,
      platform: info.platform
    };
    device.qr = null;
    device.pairCode = null;
    device.pairingPhone = null;
    emitDeviceStatus(id);
    // Do not bulk-load old WhatsApp history on connect. The DB is the source
    // for existing CRM data; new chats/messages are captured from live events.
    if (io) io.emit('chats_loaded', { deviceId: id });
  });

  client.on('authenticated', () => {
    device.status = 'authenticated';
    emitDeviceStatus(id);
  });

  client.on('auth_failure', (msg) => {
    device.status = 'auth_failure';
    device.pairCode = null;
    emitDeviceStatus(id);
  });

  client.on('disconnected', (reason) => {
    device.status = 'disconnected';
    device.info = null;
    device.qr = null;
    device.pairCode = null;
    device.pairingPhone = null;
    emitDeviceStatus(id);
  });

  client.on('message', async (msg) => {
    await handleIncomingMessage(id, msg);
  });

  client.on('message_create', async (msg) => {
    if (msg.fromMe) {
      await handleIncomingMessage(id, msg);
    }
  });

  client.on('message_ack', (msg, ack) => {
    const chatId = msg.fromMe ? msg.to : msg.from;
    updateMessageAckStmt.run(ack, id, msg.id._serialized);
    const existingMsg = device.messagesStore.get(chatId)?.find(m => m.id === msg.id._serialized);
    if (existingMsg) {
      existingMsg.ack = ack;
      if (io) {
        io.emit('message_ack', {
          deviceId: id,
          chatId,
          messageId: msg.id._serialized,
          ack
        });
      }
    }
  });

  // Fires when the real device reads/unreads a chat — reset the CRM unread badge to match.
  client.on('unread_count', (chat) => {
    const chatId = chat?.id?._serialized;
    if (!chatId) return;
    const existingChat = device.chatsStore.get(chatId);
    if (!existingChat) return;
    const next = Number(chat.unreadCount) || 0;
    if (existingChat.unreadCount === next) return;
    existingChat.unreadCount = next;
    persistChat(id, existingChat);
    if (io) {
      io.emit('chat_updated', { deviceId: id, chat: existingChat });
    }
  });

  client.initialize().catch(e => {
    const msg = e?.message || String(e);
    if (/browser is already running/i.test(msg)) {
      console.error(`[whatsapp] device ${id}: Chrome lock held by another process. Kill stale chrome.exe/chromium processes in Task Manager and click "Connect" again. Original error: ${msg}`);
    } else {
      console.error(`[whatsapp] device ${id}: failed to init client — ${msg}`);
    }
    device.status = 'disconnected';
    device.pairCode = null;
    emitDeviceStatus(id);
  });
}

function emitDeviceStatus(id) {
  if (io) {
    const state = getWhatsAppState(id);
    io.emit('device_status', { deviceId: id, state });
    io.emit('device_list_updated', getAllDevicesState());
  }
}

async function disconnectClient(id) {
  const device = devices.get(id);
  if (!device) return;

  if (device.provider === 'cloud' || device.provider === 'instagram') {
    device.status = 'disconnected';
    device.info = null;
    device.qr = null;
    device.pairCode = null;
    device.pairingPhone = null;
    emitDeviceStatus(id);
    return;
  }

  clearPersistedStores(id);

  if (device.client) {
    try {
      await device.client.logout();
      await device.client.destroy();
    } catch (e) {}
    device.client = null;
  }

  device.status = 'disconnected';
  device.info = null;
  device.qr = null;
  device.pairCode = null;
  device.pairingPhone = null;
  device.messagesStore.clear();
  device.chatsStore.clear();

  // Auth folder removal may fail on Windows if a zombie Chrome still holds
  // the session dir. Retry a couple times after a short delay to give the
  // process a chance to release handles — and if it still fails, log but
  // don't throw so the delete flow can finish (DB row already gone).
  const authPath = path.join(__dirname, `.wwebjs_auth/session-${id}`);
  if (fs.existsSync(authPath)) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        fs.rmSync(authPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
        break;
      } catch (e) {
        if (attempt === 2) {
          console.warn(`[whatsapp] could not remove ${authPath}: ${e.message}. Likely a stale Chrome process is holding it — kill it manually and delete the folder.`);
        } else {
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
      }
    }
  }

  emitDeviceStatus(id);
}

function updateMessageAckFromProvider(deviceId, messageId, chatId, ack) {
  updateMessageAckStmt.run(ack, deviceId, messageId);
  const existingMsg = devices.get(deviceId)?.messagesStore.get(chatId)?.find((m) => m.id === messageId);
  if (existingMsg) existingMsg.ack = ack;
  if (io) io.emit('message_ack', { deviceId, chatId, messageId, ack });
}

async function handleNormalizedIncomingMessage(deviceId, messageData, chatSummary, options = {}) {
  const device = devices.get(deviceId);
  if (!device) return null;
  const chatId = messageData?.chatId;
  if (!chatId || chatId === 'status@broadcast' || !messageData?.id) return null;

  const existingChat = device.chatsStore.get(chatId) || getChatFromDatabase(deviceId, chatId) || null;
  const nextChat = {
    id: chatId,
    name: chatSummary?.name || existingChat?.name || messageData.contactName || chatId,
    isGroup: Boolean(chatSummary?.isGroup || existingChat?.isGroup),
    phoneNumber: chatSummary?.phoneNumber || existingChat?.phoneNumber || normalizeAnyPhoneCandidate(chatId),
    formattedPhoneNumber: chatSummary?.formattedPhoneNumber || existingChat?.formattedPhoneNumber || formatPhoneNumber(normalizeAnyPhoneCandidate(chatId)),
    pipeline: existingChat?.pipeline || chatSummary?.pipeline || null,
    unreadCount: messageData.fromMe ? (existingChat?.unreadCount || 0) : (Number(existingChat?.unreadCount) || 0) + 1,
    lastMessage: messageData,
    timestamp: Number(messageData.timestamp) || Math.floor(Date.now() / 1000),
    profilePic: chatSummary?.profilePic || existingChat?.profilePic || null
  };

  if (!device.messagesStore.has(chatId)) device.messagesStore.set(chatId, []);
  const messages = device.messagesStore.get(chatId);
  if (!messages.find((m) => m.id === messageData.id)) {
    messages.push(messageData);
    if (messages.length > 500) messages.shift();
  }
  device.chatsStore.set(chatId, nextChat);
  persistChatAndMessage(deviceId, nextChat, messageData);

  if (io) {
    io.emit('new_message', { deviceId, message: messageData });
    io.emit('chat_updated', { deviceId, chat: nextChat });
  }

  if (!messageData.fromMe && options.runAutomation !== false) {
    try {
      const msgLike = { ...messageData, from: messageData.from || chatId, body: messageData.body || '', fromMe: false };
      const autoResponder = findMatchingAutoResponder(deviceId, msgLike);
      const aiChatbot = autoResponder ? null : findMatchingAiChatbot(deviceId, msgLike);

      if (autoResponder?.replyText || autoResponder?.media?.path) {
        const { sendText, sendMedia } = require('./providers');
        if (autoResponder.media?.path) {
          await sendMedia(deviceId, chatId, autoResponder.media.path, {
            caption: autoResponder.messageMode === 'caption' ? autoResponder.replyText : ''
          });
          if (autoResponder.messageMode === 'separate' && autoResponder.replyText) {
            await sendText(deviceId, chatId, autoResponder.replyText);
          }
        } else {
          await sendText(deviceId, chatId, autoResponder.replyText);
        }
        recordAutoResponse(autoResponder.id, deviceId, msgLike.from);
      } else if (aiChatbot) {
        const { sendText } = require('./providers');
        const chatHistory = getRecentMessagesFromDatabase(deviceId, chatId, aiChatbot.historyCount || 20)
          .filter((message) => message.id !== messageData.id);
        const aiReply = await generateAiReply(aiChatbot, messageData.body, chatHistory);
        if (aiReply) await sendText(deviceId, chatId, aiReply);
      }
    } catch (error) {
      console.error('Error processing normalized automated reply:', error.message);
    }
  }

  return { chat: nextChat, message: messageData };
}

async function handleIncomingMessage(deviceId, msg) {
  const device = devices.get(deviceId);
  if (!device || !device.client) return;

  const chatId = msg.fromMe ? msg.to : msg.from;
  if (chatId === 'status@broadcast') return;

  const contact = await msg.getContact().catch(()=>null);
  
  let mediaData = null;
  if (msg.hasMedia) {
    try {
      const media = await msg.downloadMedia();
      if (media) {
        const ext = media.mimetype?.split('/')[1]?.split(';')[0] || 'bin';
        const filename = `${Date.now()}_${Math.random().toString(36).substr(2, 9)}.${ext}`;
        const filepath = path.join(__dirname, 'media', filename);
        fs.writeFileSync(filepath, Buffer.from(media.data, 'base64'));
        mediaData = {
          mimetype: media.mimetype || 'application/octet-stream',
          filename: media.filename || filename,
          url: `/media/${filename}`,
          filesize: media.filesize
        };
      }
    } catch (e) {}
  }

  let quotedMessage = null;
  if (msg.hasQuotedMsg) {
    try {
      const quoted = await msg.getQuotedMessage();
      if (quoted) {
        quotedMessage = {
          id: quoted.id._serialized,
          body: quoted.body,
          type: quoted.type,
          hasMedia: quoted.hasMedia
        };
      }
    } catch (e) {}
  }

  const contactName = contact ? (contact.pushname || contact.name || contact.number) : msg.author || msg.from;

  const messageData = {
    id: msg.id._serialized,
    chatId,
    from: msg.from,
    to: msg.to,
    fromMe: msg.fromMe,
    body: msg.body,
    timestamp: msg.timestamp,
    type: msg.type,
    hasMedia: msg.hasMedia,
    media: mediaData,
    ack: msg.ack,
    contactName,
    quotedMessage
  };

  if (!device.messagesStore.has(chatId)) {
    device.messagesStore.set(chatId, []);
  }
  const messages = device.messagesStore.get(chatId);
  
  if (!messages.find(m => m.id === messageData.id)) {
    messages.push(messageData);
    if (messages.length > 500) messages.shift();
  }

  const chat = await msg.getChat().catch(()=>null);
  const profilePicUrl = contact ? await device.client.getProfilePicUrl(contact.id._serialized).catch(() => null) : null;
  
  let chatSummary = null;
  if (chat) {
    const existingChat = device.chatsStore.get(chatId) || null;
    const { phoneNumber, formattedPhoneNumber } = await resolveChatPhoneNumber(device.client, chatId, contact, chat.isGroup);

    chatSummary = {
      id: chatId,
      name: chat.name || contactName,
      isGroup: chat.isGroup,
      phoneNumber,
      formattedPhoneNumber,
      pipeline: existingChat?.pipeline || null,
      unreadCount: chat.unreadCount,
      lastMessage: messageData,
      timestamp: msg.timestamp,
      profilePic: profilePicUrl
    };
    device.chatsStore.set(chatId, chatSummary);
  }

  persistChatAndMessage(deviceId, chatSummary || device.chatsStore.get(chatId), messageData);

  if (io) {
    io.emit('new_message', { deviceId, message: messageData });
    io.emit('chat_updated', { deviceId, chat: device.chatsStore.get(chatId) });
  }

  if (!msg.fromMe) {
    try {
      const autoResponder = findMatchingAutoResponder(deviceId, msg);
      const aiChatbot = autoResponder ? null : findMatchingAiChatbot(deviceId, msg);
      const responder = autoResponder || aiChatbot;

      if (responder) {
        if (responder.enableTyping !== false) {
          try {
            const chat = await device.client.getChatById(chatId);
            await chat.sendStateTyping();
            await new Promise((resolve) => setTimeout(resolve, 1200));
            await chat.clearState();
          } catch (typingError) {}
        }

        if (autoResponder?.media?.path) {
          const media = MessageMedia.fromFilePath(autoResponder.media.path);
          if (autoResponder.messageMode === 'separate') {
            await msg.reply(media);
            if (autoResponder.replyText) {
              await msg.reply(autoResponder.replyText);
            }
          } else {
            await msg.reply(media, undefined, {
              caption: autoResponder.replyText || undefined
            });
          }
        } else if (autoResponder?.replyText) {
          await msg.reply(autoResponder.replyText);
        }

        if (autoResponder) {
          recordAutoResponse(autoResponder.id, deviceId, msg.from);
        } else if (aiChatbot) {
          const chatHistory = getRecentMessagesFromDatabase(deviceId, chatId, aiChatbot.historyCount || 20)
            .filter((message) => message.id !== messageData.id);
          const aiReply = await generateAiReply(aiChatbot, msg.body, chatHistory);
          if (aiReply) {
            await msg.reply(aiReply);
          }
        }
      }
    } catch (error) {
      console.error('Error processing automated reply:', error.message);
    }
  }
}

// Destroy all live WhatsApp clients so their Chrome processes exit cleanly
// and release the user-data-dir lock. Called on SIGINT/SIGTERM — without it,
// Ctrl+C leaves orphaned chrome.exe on Windows which blocks the next boot.
async function shutdownAll() {
  const pending = [];
  for (const [, device] of devices.entries()) {
    if (!device.client) continue;
    pending.push(
      Promise.resolve()
        .then(() => device.client.destroy())
        .catch(() => {})
    );
  }
  await Promise.allSettled(pending);
}

module.exports = {
  initWhatsApp,
  createDevice,
  deleteDevice,
  connectClient,
  disconnectClient,
  getWhatsAppState,
  getAllDevicesState,
  getClient,
  getDeviceProvider,
  getDeviceInfo,
  getMessagesStore,
  getChatsStore,
  refreshDevicesFromDatabase,
  persistDeviceStores,
  persistChatOnly,
  listChatsFromDatabase,
  listMessagesFromDatabase,
  searchChatsFromDatabase,
  getChatFromDatabase,
  buildPipelineSummariesFromDatabase,
  getPipelineBoardFromDatabase,
  listPipelineCandidatesFromDatabase,
  updateChatPipelineInDatabase,
  getRecentMessagesFromDatabase,
  getDashboardStatsFromDatabase,
  handleNormalizedIncomingMessage,
  updateMessageAckFromProvider,
  shutdownAll
};
