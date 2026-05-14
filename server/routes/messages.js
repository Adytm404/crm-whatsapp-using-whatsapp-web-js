const express = require('express');
const multer = require('multer');
const path = require('path');
const { MessageMedia } = require('whatsapp-web.js');
const {
  getClient,
  getMessagesStore,
  getChatsStore,
  persistDeviceStores,
  getChatFromDatabase,
  listChatsFromDatabase,
  listMessagesFromDatabase,
  searchChatsFromDatabase
} = require('../whatsapp');
const { resolveWhatsAppContactNumber, formatPhoneNumber, normalizeAnyPhoneCandidate } = require('../phoneNumbers');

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

async function buildChatSummary(client, chatId, contact, existingChat = null) {
  let profilePic = existingChat?.profilePic || null;
  if (!profilePic && contact?.id?._serialized) {
    profilePic = await client.getProfilePicUrl(contact.id._serialized).catch(() => null);
  }

  let formattedPhoneNumber = null;
  if (contact?.getFormattedNumber) {
    try {
      formattedPhoneNumber = await contact.getFormattedNumber();
    } catch (e) {}
  }
  if (!formattedPhoneNumber) {
    try {
      formattedPhoneNumber = await client.getFormattedNumber(chatId);
    } catch (e) {}
  }

  const phoneNumber = resolveWhatsAppContactNumber({
    chatId,
    contactNumber: contact?.number,
    formattedNumber: formattedPhoneNumber,
    textValues: [contact?.pushname, contact?.name, contact?.shortName, contact?.verifiedName, existingChat?.name]
  }) || normalizeAnyPhoneCandidate(contact?.number)
    || normalizeAnyPhoneCandidate(formattedPhoneNumber)
    || normalizeAnyPhoneCandidate(contact?.id?.user)
    || normalizeAnyPhoneCandidate(chatId);
  const displayName = contact?.pushname || contact?.name || existingChat?.name || (phoneNumber ? `+${phoneNumber}` : chatId);

  return {
    id: chatId,
    name: displayName,
    isGroup: false,
    phoneNumber,
    formattedPhoneNumber: formatPhoneNumber(phoneNumber),
    pipeline: existingChat?.pipeline || null,
    unreadCount: existingChat?.unreadCount || 0,
    lastMessage: existingChat?.lastMessage || null,
    timestamp: existingChat?.timestamp || 0,
    profilePic
  };
}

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

    const client = getClient(deviceId);
    const chatsStore = getChatsStore(deviceId);
    const messagesStore = getMessagesStore(deviceId);
    if (!client || !chatsStore || !messagesStore) {
      return res.status(400).json({ error: 'WhatsApp not connected' });
    }

    const digits = extractDigits(req.body.number);
    if (!digits) {
      return res.status(400).json({ error: 'Invalid WhatsApp number' });
    }

    let chatId = `${digits}@c.us`;
    try {
      const registered = await client.getNumberId(digits);
      if (registered?._serialized) {
        chatId = registered._serialized;
      }
    } catch (e) {}

    let contact = null;
    let existingChat = chatsStore.get(chatId) || null;

    try {
      const chat = await client.getChatById(chatId);
      contact = await chat.getContact().catch(() => null);
      existingChat = {
        ...existingChat,
        unreadCount: chat.unreadCount || 0,
        lastMessage: existingChat?.lastMessage || (chat.lastMessage ? {
          body: chat.lastMessage.body,
          timestamp: chat.lastMessage.timestamp,
          fromMe: chat.lastMessage.fromMe,
          type: chat.lastMessage.type,
          hasMedia: chat.lastMessage.hasMedia
        } : null),
        timestamp: existingChat?.timestamp || chat.lastMessage?.timestamp || 0
      };
    } catch (e) {}

    const chatSummary = await buildChatSummary(client, chatId, contact, existingChat);
    chatsStore.set(chatId, chatSummary);
    if (!messagesStore.has(chatId)) {
      messagesStore.set(chatId, []);
    }
    persistDeviceStores(deviceId);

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

    const client = getClient(deviceId);
    if (!client) {
      return res.status(400).json({ error: 'WhatsApp not connected' });
    }

    const { chatId } = req.params;
    const { message, quotedMessageId } = req.body;

    // Simulate typing
    const chat = await client.getChatById(chatId);
    await chat.sendStateTyping();

    // Small delay for typing effect
    await new Promise(resolve => setTimeout(resolve, 1000));
    await chat.clearState();

    let sentMsg;
    if (quotedMessageId) {
      try {
        const quotedMsg = await client.getMessageById(quotedMessageId);
        if (quotedMsg) {
          sentMsg = await quotedMsg.reply(message);
        }
      } catch (e) {
        console.error('Error finding quoted message:', e.message);
      }
    }

    if (!sentMsg) {
      sentMsg = await client.sendMessage(chatId, message);
    }

    res.json({
      success: true,
      messageId: sentMsg.id._serialized
    });
  } catch (error) {
    console.error('Error sending message:', error);
    res.status(500).json({ error: error.message });
  }
});

// POST /api/chats/:chatId/send-media - Send media message
router.post('/:chatId/send-media', upload.single('file'), async (req, res) => {
  try {
    const deviceId = req.query.deviceId || req.body.deviceId;
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });

    const client = getClient(deviceId);
    if (!client) {
      return res.status(400).json({ error: 'WhatsApp not connected' });
    }

    const { chatId } = req.params;
    const { caption, quotedMessageId } = req.body;
    const file = req.file;

    if (!file) {
      return res.status(400).json({ error: 'No file provided' });
    }

    const media = MessageMedia.fromFilePath(file.path);

    // Simulate typing
    const chat = await client.getChatById(chatId);
    await chat.sendStateTyping();
    await new Promise(resolve => setTimeout(resolve, 500));
    await chat.clearState();

    const options = { caption: caption || '' };

    let sentMsg;
    if (quotedMessageId) {
      try {
        const quotedMsg = await client.getMessageById(quotedMessageId);
        if (quotedMsg) {
          sentMsg = await quotedMsg.reply(media, chatId, options);
        }
      } catch (e) {
        console.error('Error finding quoted message:', e.message);
      }
    }

    if (!sentMsg) {
      sentMsg = await client.sendMessage(chatId, media, options);
    }

    res.json({
      success: true,
      messageId: sentMsg.id._serialized
    });
  } catch (error) {
    console.error('Error sending media:', error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
