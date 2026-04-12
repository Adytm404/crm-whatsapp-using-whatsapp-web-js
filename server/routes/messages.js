const express = require('express');
const multer = require('multer');
const path = require('path');
const { MessageMedia } = require('whatsapp-web.js');
const { getClient, getMessagesStore, getChatsStore } = require('../whatsapp');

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

// GET /api/chats - List all chats
router.get('/', async (req, res) => {
  try {
    const deviceId = req.query.deviceId;
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });

    const client = getClient(deviceId);
    const chatsStore = getChatsStore(deviceId);

    if (!client || !chatsStore) {
      return res.json([]);
    }

    const chats = Array.from(chatsStore.values())
      .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

    res.json(chats);
  } catch (error) {
    console.error('Error getting chats:', error);
    res.status(500).json({ error: error.message });
  }
});

// GET /api/chats/:chatId/messages - Get messages for a chat
router.get('/:chatId/messages', async (req, res) => {
  try {
    const deviceId = req.query.deviceId;
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });

    const client = getClient(deviceId);
    const messagesStore = getMessagesStore(deviceId);
    const { chatId } = req.params;

    if (!client || !messagesStore) {
      return res.json([]);
    }

    // Return stored messages
    let messages = messagesStore.get(chatId) || [];

    // If no stored messages, fetch from WhatsApp
    if (messages.length === 0) {
      try {
        const chat = await client.getChatById(chatId);

        let fetchedMessages = [];
        try {
          // Do not pass limit to avoid whatsapp-web.js unhandled rejection crashes triggered by WA Web update
          fetchedMessages = await chat.fetchMessages({});
        } catch (fetchErr) {
          console.error('Error fetching history:', fetchErr.message);
        }

        for (const msg of fetchedMessages) {
          const contact = await msg.getContact();

          let mediaData = null;
          if (msg.hasMedia) {
            try {
              const media = await msg.downloadMedia();
              if (media) {
                const ext = media.mimetype?.split('/')[1]?.split(';')[0] || 'bin';
                const filename = `${Date.now()}_${Math.random().toString(36).substr(2, 9)}.${ext}`;
                const fs = require('fs');
                const filepath = path.join(__dirname, '..', 'media', filename);
                fs.writeFileSync(filepath, Buffer.from(media.data, 'base64'));
                mediaData = {
                  mimetype: media.mimetype || 'application/octet-stream',
                  filename: media.filename || filename,
                  url: `/media/${filename}`,
                  filesize: media.filesize
                };
              }
            } catch (e) {
              console.error('Error downloading media:', e.message);
            }
          }

          messages.push({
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
            contactName: contact.pushname || contact.name || contact.number
          });
        }

        messagesStore.set(chatId, messages);
      } catch (e) {
        console.error('Error fetching messages:', e.message);
      }
    }

    // Mark chat as seen
    try {
      const chat = await client.getChatById(chatId);
      await chat.sendSeen();
    } catch (e) {
      // ignore
    }

    res.json(messages);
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
