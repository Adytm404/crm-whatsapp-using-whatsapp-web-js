const express = require('express');
const multer = require('multer');
const path = require('path');
const {
  getMessagesStore,
  getChatFromDatabase,
  listChatsFromDatabase,
  listMessagesFromDatabase,
  searchChatsFromDatabase
} = require('../whatsapp');
const { startChat, sendText, sendTemplate, sendMedia } = require('../providers');

const router = express.Router();

// Multer config for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, path.join(__dirname, '..', 'uploads'));
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, uniqueSuffix + '-' + file.originalname);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 64 * 1024 * 1024 } // 64MB limit
});

function normalizeSearchValue(value) {
  return String(value || '').toLowerCase();
}

// GET /api/chats - List all chats
router.get('/', async (req, res) => {
  try {
    const deviceId = req.query.deviceId;
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });

    const result = listChatsFromDatabase(deviceId, {
      limit: req.query.limit,
      page: req.query.page
    });
    res.json(result);
  } catch (error) {
    console.error('Error getting chats:', error);
    res.status(500).json({ error: error.message });
  }
});

// GET /api/chats/search - Search chats by metadata and stored message history
router.get('/search', async (req, res) => {
  try {
    const deviceId = req.query.deviceId;
    const query = normalizeSearchValue(req.query.q).trim();

    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });

    res.json(searchChatsFromDatabase(deviceId, query, req.query.limit));
  } catch (error) {
    console.error('Error searching chats:', error);
    res.status(500).json({ error: error.message });
  }
});

// GET /api/chats/:chatId/messages - Get messages for a chat
router.post('/start', async (req, res) => {
  try {
    const deviceId = req.query.deviceId || req.body.deviceId;
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });

    const chatSummary = await startChat(deviceId, req.body.number);
    res.json(chatSummary);
  } catch (error) {
    console.error('Error starting chat:', error);
    res.status(500).json({ error: error.message });
  }
});

// GET /api/chats/:chatId - Get one stored chat by id
router.get('/:chatId', (req, res) => {
  try {
    const deviceId = req.query.deviceId;
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });

    const chat = getChatFromDatabase(deviceId, req.params.chatId);
    if (!chat) return res.status(404).json({ error: 'Chat not found' });

    res.json(chat);
  } catch (error) {
    console.error('Error getting chat:', error);
    res.status(500).json({ error: error.message });
  }
});

// GET /api/chats/:chatId/messages - Get messages for a chat
router.get('/:chatId/messages', async (req, res) => {
  try {
    const deviceId = req.query.deviceId;
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });

    const messagesStore = getMessagesStore(deviceId);
    const { chatId } = req.params;

    if (!messagesStore) {
      return res.json([]);
    }

    const result = listMessagesFromDatabase(deviceId, chatId, {
      limit: req.query.limit,
      page: req.query.page
    });

    // Intentionally do NOT call chat.sendSeen() — opening a chat in the CRM
    // must never send a read receipt to the contact. Staff can read without
    // revealing presence; the UI still clears the unread badge locally.

    res.json(result);
  } catch (error) {
    console.error('Error getting messages:', error);
    res.status(500).json({ error: error.message });
  }
});

// POST /api/chats/:chatId/send - Send text message
router.post('/:chatId/send', async (req, res) => {
  try {
    const deviceId = req.query.deviceId || req.body.deviceId;
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });

    const { chatId } = req.params;
    const { message, quotedMessageId } = req.body;
    const sentMsg = await sendText(deviceId, chatId, message, { quotedMessageId });

    res.json({
      success: true,
      messageId: sentMsg?.id?._serialized || sentMsg?.messages?.[0]?.id || sentMsg?.id || null
    });
  } catch (error) {
    console.error('Error sending message:', error);
    res.status(500).json({ error: error.message });
  }
});

// POST /api/chats/:chatId/send-template - Send official WhatsApp template message
router.post('/:chatId/send-template', async (req, res) => {
  try {
    const deviceId = req.query.deviceId || req.body.deviceId;
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });

    const { chatId } = req.params;
    const sentMsg = await sendTemplate(deviceId, chatId, req.body.template || req.body);

    res.json({
      success: true,
      messageId: sentMsg?.messages?.[0]?.id || sentMsg?.id || null
    });
  } catch (error) {
    console.error('Error sending template message:', error);
    res.status(500).json({ error: error.message });
  }
});

// POST /api/chats/:chatId/send-media - Send media message
router.post('/:chatId/send-media', upload.single('file'), async (req, res) => {
  try {
    const deviceId = req.query.deviceId || req.body.deviceId;
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });

    const { chatId } = req.params;
    const { caption, quotedMessageId } = req.body;
    const file = req.file;

    if (!file) {
      return res.status(400).json({ error: 'No file provided' });
    }

    const sentMsg = await sendMedia(deviceId, chatId, file.path, { caption, quotedMessageId, mimetype: file.mimetype });

    res.json({
      success: true,
      messageId: sentMsg?.id?._serialized || sentMsg?.messages?.[0]?.id || sentMsg?.id || null
    });
  } catch (error) {
    console.error('Error sending media:', error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
