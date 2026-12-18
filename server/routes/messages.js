const express = require('express');
const multer = require('multer');
const path = require('path');
const {
  getMessagesStore,
  getChatsStore,
  startChat,
  clearUnread,
  assignChat,
  noteHumanReply,
  setBotPaused,
  setOptOut,
  updateChatProfile,
  sendTextMessage,
  sendMediaMessage,
  sendTemplateMessage,
  assertTemplatesSupported
} = require('../whatsapp');
const { prepareTemplate, parseParams, renderPreview } = require('../waTemplates');
const { findWorkspaceUser } = require('../auth');
const { scopedDeviceId } = require('../tenancy');
const { requireActiveWorkspace } = require('../middleware/auth');
const { requireEntitlement } = require('../billing/entitlements');

const router = express.Router();

// Billing: after the grace period the inbox is read-only (402 READ_ONLY).
const canSend = requireEntitlement('manual_send', { message: 'The inbox is read-only until the balance is topped up. Top up to reply again.' });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(__dirname, '..', 'uploads')),
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, uniqueSuffix + '-' + file.originalname.replace(/[^\w.\-]+/g, '_'));
  }
});

// Cloud API caps: documents 100 MB, video/audio 16 MB, images 5 MB.
const upload = multer({ storage, limits: { fileSize: 100 * 1024 * 1024 } });

function deviceIdOf(req) {
  return req.query.deviceId || req.body?.deviceId;
}

function sendError(res, error) {
  const status = error.status || 500;
  if (status >= 500) console.error('[chats]', error);
  res.status(status).json({ error: error.message, code: error.code || null });
}

function normalizeSearchValue(value) {
  return String(value || '').toLowerCase();
}

function buildSearchSnippet(text, query) {
  const source = String(text || '');
  const normalizedQuery = normalizeSearchValue(query).trim();
  if (!source || !normalizedQuery) return null;
  const matchIndex = normalizeSearchValue(source).indexOf(normalizedQuery);
  if (matchIndex === -1) return null;
  const snippetStart = Math.max(0, matchIndex - 24);
  const snippetEnd = Math.min(source.length, matchIndex + normalizedQuery.length + 36);
  const prefix = snippetStart > 0 ? '...' : '';
  const suffix = snippetEnd < source.length ? '...' : '';
  return `${prefix}${source.slice(snippetStart, snippetEnd).trim()}${suffix}`;
}

function sortedChats(chatsStore) {
  return Array.from(chatsStore.values()).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
}

// GET /api/chats — history stays readable even while the number is disconnected.
router.get('/', async (req, res) => {
  // 400 without deviceId, 404 when the number is not in the caller's workspace.
  const deviceId = await scopedDeviceId(req, res, deviceIdOf(req));
  if (!deviceId) return;
  const chatsStore = getChatsStore(deviceId);
  res.json(chatsStore ? sortedChats(chatsStore) : []);
});

// GET /api/chats/search
router.get('/search', async (req, res) => {
  const deviceId = await scopedDeviceId(req, res, deviceIdOf(req));
  if (!deviceId) return;
  const query = normalizeSearchValue(req.query.q).trim();

  const chatsStore = getChatsStore(deviceId);
  const messagesStore = getMessagesStore(deviceId);
  if (!chatsStore || !messagesStore) return res.json([]);

  const chats = sortedChats(chatsStore);
  if (!query) return res.json(chats);

  const matched = chats.flatMap((chat) => {
    const fields = [chat.name, chat.phoneNumber, chat.formattedPhoneNumber, chat.lastMessage?.body, (chat.tags || []).join(' '), chat.notes].map(normalizeSearchValue);
    if (fields.some((value) => value.includes(query))) {
      return [{
        ...chat,
        searchMatch: { snippet: buildSearchSnippet(chat.lastMessage?.body || chat.name || chat.formattedPhoneNumber || chat.phoneNumber, query) }
      }];
    }
    const hit = (messagesStore.get(chat.id) || []).find((message) => normalizeSearchValue(message.body).includes(query));
    return hit ? [{ ...chat, searchMatch: { snippet: buildSearchSnippet(hit.body, query) } }] : [];
  });

  res.json(matched);
});

// POST /api/chats/start — open (or create) a conversation with a phone number.
// The first message to a new contact must be a template.
router.post('/start', requireActiveWorkspace, async (req, res) => {
  try {
    const deviceId = await scopedDeviceId(req, res, deviceIdOf(req));
    if (!deviceId) return;
    res.json(startChat(deviceId, req.body?.number));
  } catch (error) {
    sendError(res, error);
  }
});

// GET /api/chats/:chatId/messages
router.get('/:chatId/messages', async (req, res) => {
  const deviceId = await scopedDeviceId(req, res, deviceIdOf(req));
  if (!deviceId) return;
  const messagesStore = getMessagesStore(deviceId);
  res.json(messagesStore?.get(req.params.chatId) || []);
});

// POST /api/chats/:chatId/seen — clear the CRM unread badge (no read receipt).
router.post('/:chatId/seen', async (req, res) => {
  const deviceId = await scopedDeviceId(req, res, deviceIdOf(req));
  if (!deviceId) return;
  res.json({ success: true, chat: clearUnread(deviceId, req.params.chatId) });
});

// POST /api/chats/:chatId/send — free-form text (only inside the 24h window)
router.post('/:chatId/send', requireActiveWorkspace, canSend, async (req, res) => {
  try {
    const deviceId = await scopedDeviceId(req, res, deviceIdOf(req));
    if (!deviceId) return;
    const { message, quotedMessageId } = req.body || {};
    // humanAgent: typed by a person, so Messenger/Instagram may use the Human Agent tag (see sendPolicy).
    const sent = await sendTextMessage(deviceId, req.params.chatId, message, { replyTo: quotedMessageId || undefined, humanAgent: true });
    noteHumanReply(deviceId, req.params.chatId, req.user?.id);
    res.json({ success: true, messageId: sent.id, message: sent });
  } catch (error) {
    sendError(res, error);
  }
});

// POST /api/chats/:chatId/send-media — multipart: file, caption?, quotedMessageId?
router.post('/:chatId/send-media', requireActiveWorkspace, canSend, upload.single('file'), async (req, res) => {
  try {
    const deviceId = await scopedDeviceId(req, res, deviceIdOf(req));
    if (!deviceId) return;
    if (!req.file) return res.status(400).json({ error: 'No file provided' });
    const sent = await sendMediaMessage(deviceId, req.params.chatId, req.file, {
      caption: req.body?.caption || undefined,
      replyTo: req.body?.quotedMessageId || undefined,
      humanAgent: true
    });
    noteHumanReply(deviceId, req.params.chatId, req.user?.id);
    res.json({ success: true, messageId: sent.id, message: sent });
  } catch (error) {
    sendError(res, error);
  }
});

// POST /api/chats/:chatId/send-template — JSON or multipart (headerFile)
// body: { name, language, params: { headerValues, bodyValues, buttonValues } }
router.post('/:chatId/send-template', requireActiveWorkspace, canSend, upload.single('headerFile'), async (req, res) => {
  try {
    const deviceId = await scopedDeviceId(req, res, deviceIdOf(req));
    if (!deviceId) return;
    assertTemplatesSupported(deviceId);
    const { name, language } = req.body || {};
    const { template, components, input } = await prepareTemplate(deviceId, {
      name, language, params: parseParams(req.body?.params)
    }, req.file);
    const sent = await sendTemplateMessage(deviceId, req.params.chatId, {
      name: template.name,
      language: template.language,
      components,
      previewText: renderPreview(template, input)
    });
    noteHumanReply(deviceId, req.params.chatId, req.user?.id);
    res.json({ success: true, messageId: sent.id, message: sent });
  } catch (error) {
    sendError(res, error);
  }
});

// PATCH /api/chats/:chatId/assign — body: { userId | null }
router.patch('/:chatId/assign', async (req, res) => {
  try {
    const deviceId = await scopedDeviceId(req, res, deviceIdOf(req));
    if (!deviceId) return;
    const userId = req.body?.userId || null;
    if (userId && !await findWorkspaceUser(userId, req.user.workspaceId)) return res.status(400).json({ error: 'User not found' });
    res.json(assignChat(deviceId, req.params.chatId, userId));
  } catch (error) {
    sendError(res, error);
  }
});

// PATCH /api/chats/:chatId/profile — body: { name?, tags?: string[], notes? }
router.patch('/:chatId/profile', async (req, res) => {
  try {
    const deviceId = await scopedDeviceId(req, res, deviceIdOf(req));
    if (!deviceId) return;
    res.json(updateChatProfile(deviceId, req.params.chatId, req.body || {}));
  } catch (error) {
    sendError(res, error);
  }
});

// PATCH /api/chats/:chatId/bot — body: { paused: boolean, hours?: number (0 = until resumed) }
router.patch('/:chatId/bot', async (req, res) => {
  try {
    const deviceId = await scopedDeviceId(req, res, deviceIdOf(req));
    if (!deviceId) return;
    res.json(setBotPaused(deviceId, req.params.chatId, Boolean(req.body?.paused), req.body?.hours));
  } catch (error) {
    sendError(res, error);
  }
});

// PATCH /api/chats/:chatId/opt-out — body: { optedOut: boolean }
router.patch('/:chatId/opt-out', async (req, res) => {
  try {
    const deviceId = await scopedDeviceId(req, res, deviceIdOf(req));
    if (!deviceId) return;
    res.json(setOptOut(deviceId, req.params.chatId, Boolean(req.body?.optedOut)));
  } catch (error) {
    sendError(res, error);
  }
});

module.exports = router;
