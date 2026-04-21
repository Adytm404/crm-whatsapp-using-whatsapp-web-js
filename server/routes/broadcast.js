const express = require('express');
const multer = require('multer');
const path = require('path');
const { MessageMedia } = require('whatsapp-web.js');
const { getClient } = require('../whatsapp');
const {
  extractDigits,
  extractPhoneNumbersFromText,
  resolveWhatsAppContactNumber
} = require('../phoneNumbers');

const router = express.Router();

// Multer config
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, path.join(__dirname, '..', 'uploads'));
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, uniqueSuffix + '-' + file.originalname);
  }
});

const upload = multer({ storage, limits: { fileSize: 64 * 1024 * 1024 } });

// Active broadcasts tracking
const activeBroadcasts = new Map();
const getActiveBroadcasts = () => activeBroadcasts;

function isImportablePhoneNumber(digits) {
  return /^62\d{8,13}$/.test(String(digits || ''));
}

function isDirectChatId(value) {
  return /@(c|lid)\.us$/.test(String(value || '').trim());
}

async function collectSessionNumbers(client) {
  const details = await inspectSessionNumbers(client);
  return Array.from(new Set(
    details.filter((item) => item.resolvedNumber).map((item) => item.resolvedNumber)
  )).sort();
}

async function inspectSessionNumbers(client) {
  const items = [];

  try {
    const chats = await client.getChats();
    for (const chat of chats) {
      if (!chat || chat.isGroup || chat.id?._serialized === 'status@broadcast') {
        continue;
      }

      const chatId = String(chat.id?._serialized || '').trim();
      const contact = await chat.getContact().catch(() => null);
      let formattedNumber = null;

      try {
        formattedNumber = await client.getFormattedNumber(chatId);
      } catch (e) {}

      const textValues = [
        chat.name,
        contact?.pushname,
        contact?.name,
        contact?.shortName,
        contact?.verifiedName,
        formattedNumber
      ].filter(Boolean);

      const textCandidates = textValues.flatMap((value) => extractPhoneNumbersFromText(value));
      const resolvedNumber = resolveWhatsAppContactNumber({
        chatId,
        contactNumber: contact?.number,
        formattedNumber,
        textValues
      });

      items.push({
        chatId,
        chatName: chat.name || null,
        contactName: contact?.name || null,
        pushname: contact?.pushname || null,
        shortName: contact?.shortName || null,
        verifiedName: contact?.verifiedName || null,
        contactNumber: extractDigits(contact?.number) || null,
        formattedNumber: extractDigits(formattedNumber) || null,
        textCandidates,
        resolvedNumber: resolvedNumber && isImportablePhoneNumber(resolvedNumber) ? resolvedNumber : null
      });
    }
  } catch (error) {
    console.error('Error collecting broadcast chats:', error.message);
  }

  return items.sort((a, b) => {
    if (a.resolvedNumber && !b.resolvedNumber) return -1;
    if (!a.resolvedNumber && b.resolvedNumber) return 1;
    return String(a.chatName || '').localeCompare(String(b.chatName || ''));
  });
}

// POST /api/broadcast/send
router.post('/send', upload.single('file'), async (req, res) => {
  try {
    const deviceId = req.query.deviceId || req.body.deviceId;
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });

    const client = getClient(deviceId);
    if (!client) {
      return res.status(400).json({ error: 'WhatsApp not connected' });
    }

    const { numbers, message, delayMin, delayMax, enableTyping } = req.body;
    const file = req.file;

    const numberList = JSON.parse(numbers);
    if (!numberList || numberList.length === 0) {
      return res.status(400).json({ error: 'No numbers provided' });
    }

    const broadcastId = Date.now().toString();
    const io = req.app.get('io');

    const broadcastState = {
      id: broadcastId,
      total: numberList.length,
      sent: 0,
      failed: 0,
      pending: numberList.length,
      status: 'running',
      results: []
    };

    activeBroadcasts.set(broadcastId, broadcastState);

    // Send response immediately
    res.json({ broadcastId, total: numberList.length });

    // Process broadcast in background
    processBroadcast({
      broadcastId,
      numberList,
      message,
      file,
      delayMin: parseInt(delayMin) || 3,
      delayMax: parseInt(delayMax) || 7,
      enableTyping: enableTyping === 'true',
      client,
      io,
      deviceId,
      broadcastState
    }).catch((error) => {
      console.error('Error processing broadcast:', error);
      broadcastState.status = 'failed';
      io.emit('broadcast_complete', {
        deviceId,
        broadcastId,
        sent: broadcastState.sent,
        failed: broadcastState.failed,
        total: broadcastState.total,
        error: error.message
      });
    });

  } catch (error) {
    console.error('Error starting broadcast:', error);
    res.status(500).json({ error: error.message });
  }
});

// GET /api/broadcast/import-session
router.get('/import-session', async (req, res) => {
  try {
    const deviceId = req.query.deviceId;
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });

    const client = getClient(deviceId);
    if (!client) {
      return res.status(400).json({ error: 'WhatsApp not connected' });
    }

    const numbers = await collectSessionNumbers(client);
    res.json({ numbers, total: numbers.length });
  } catch (error) {
    console.error('Error importing session numbers:', error);
    res.status(500).json({ error: error.message });
  }
});

router.get('/import-session-debug', async (req, res) => {
  try {
    const deviceId = req.query.deviceId;
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });

    const client = getClient(deviceId);
    if (!client) {
      return res.status(400).json({ error: 'WhatsApp not connected' });
    }

    const items = await inspectSessionNumbers(client);
    res.json({
      total: items.length,
      resolved: items.filter((item) => item.resolvedNumber).length,
      items
    });
  } catch (error) {
    console.error('Error debugging session numbers:', error);
    res.status(500).json({ error: error.message });
  }
});

function normalizeChatId(input) {
  const rawInput = String(input || '').trim();
  if (isDirectChatId(rawInput)) {
    return {
      digits: extractDigits(rawInput),
      chatId: rawInput
    };
  }

  const digits = extractDigits(rawInput);
  if (!digits) {
    throw new Error('Invalid target number');
  }

  return {
    digits,
    chatId: `${digits}@c.us`
  };
}

// GET /api/broadcast/status/:id
router.get('/status/:id', (req, res) => {
  const broadcast = activeBroadcasts.get(req.params.id);
  if (!broadcast) {
    return res.status(404).json({ error: 'Broadcast not found' });
  }
  res.json(broadcast);
});

// GET /api/broadcast/history
router.get('/history', (req, res) => {
  const history = Array.from(activeBroadcasts.values())
    .sort((a, b) => parseInt(b.id) - parseInt(a.id));
  res.json(history);
});

async function processBroadcast({ broadcastId, numberList, message, file, delayMin, delayMax, enableTyping, client, io, deviceId, broadcastState }) {
  let media = null;
  if (file) {
    media = MessageMedia.fromFilePath(file.path);
  }

  for (let i = 0; i < numberList.length; i++) {
    try {
      const { digits, chatId: fallbackChatId } = normalizeChatId(numberList[i]);
      let chatId = fallbackChatId;

    try {
        if (!isDirectChatId(numberList[i])) {
          // Use canonical WA ID when available, but don't block sending on lookup failures.
          const registered = await client.getNumberId(digits);
          if (registered && registered._serialized) {
            chatId = registered._serialized;
          }
        }
      } catch (checkErr) {
        console.warn(`Broadcast lookup fallback for ${digits}:`, checkErr.message);
      }

      if (enableTyping) {
        try {
          const chat = await client.getChatById(chatId);
          await chat.sendStateTyping();
          // Typing duration: 2-4 seconds
          const typingDuration = Math.floor(Math.random() * 2000) + 2000;
          await new Promise(resolve => setTimeout(resolve, typingDuration));
          await chat.clearState();
        } catch (e) {
          // Chat might not exist yet, continue
        }
      }

      if (media) {
        await client.sendMessage(chatId, media, { caption: message || '' });
      } else {
        await client.sendMessage(chatId, message);
      }

      broadcastState.sent++;
      broadcastState.pending--;
      broadcastState.results.push({
        number: numberList[i],
        status: 'sent',
        timestamp: Date.now()
      });

    } catch (error) {
      broadcastState.failed++;
      broadcastState.pending--;
      broadcastState.results.push({
        number: numberList[i],
        status: 'failed',
        error: error.message,
        timestamp: Date.now()
      });
    }

    // Emit progress
    io.emit('broadcast_progress', {
      deviceId,
      broadcastId,
      sent: broadcastState.sent,
      failed: broadcastState.failed,
      pending: broadcastState.pending,
      total: broadcastState.total,
      currentNumber: numberList[i]
    });

    // Delay between messages
    if (i < numberList.length - 1) {
      const delay = (Math.floor(Math.random() * (delayMax - delayMin + 1)) + delayMin) * 1000;
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }

  broadcastState.status = 'completed';
  io.emit('broadcast_complete', {
    deviceId,
    broadcastId,
    sent: broadcastState.sent,
    failed: broadcastState.failed,
    total: broadcastState.total
  });
}

module.exports = { router, getActiveBroadcasts };
