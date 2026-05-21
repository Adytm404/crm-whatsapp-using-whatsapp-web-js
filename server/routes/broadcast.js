const express = require('express');
const multer = require('multer');
const path = require('path');
const { getClient, getChatsStore } = require('../whatsapp');
const { getProviderName, sendText, sendTemplate, sendMedia } = require('../providers');
const {
  extractDigits,
  extractPhoneNumbersFromText,
  normalizeAnyPhoneCandidate,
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
  const value = String(digits || '');
  return /^\d{8,15}$/.test(value);
}

function isDirectChatId(value) {
  return /@(c|lid)\.us$/.test(String(value || '').trim());
}

async function collectSessionNumbers(deviceId, client) {
  const details = await inspectSessionNumbers(deviceId, client);
  const numbers = Array.from(new Set(
    details.items.filter((item) => item.resolvedNumber).map((item) => item.resolvedNumber)
  )).sort();
  return {
    numbers,
    stats: details.stats
  };
}

function resolveFromStoredChat(storedChat) {
  if (!storedChat || storedChat.isGroup) {
    return null;
  }

  const directCandidates = [storedChat.phoneNumber, storedChat.formattedPhoneNumber, storedChat.id];
  for (const candidate of directCandidates) {
    const digits = extractDigits(candidate);
    if (digits && isImportablePhoneNumber(digits)) {
      return digits;
    }
  }

  const fallback = resolveWhatsAppContactNumber(
    {
      chatId: storedChat.id,
      contactNumber: null,
      formattedNumber: storedChat.formattedPhoneNumber,
      textValues: [storedChat.name]
    },
    { strict: false }
  );

  if (fallback && isImportablePhoneNumber(fallback)) {
    return fallback;
  }

  return null;
}

async function inspectSessionNumbers(deviceId, client) {
  const items = [];
  const stats = {
    chatsScanned: 0,
    groupsSkipped: 0,
    resolvedCount: 0,
    unresolvedCount: 0,
    source: 'live'
  };

  const storedChats = deviceId ? getChatsStore(deviceId) : null;
  const storedChatList = storedChats ? Array.from(storedChats.values()) : [];
  const storedResolved = [];
  const storedChatById = new Map();

  for (const storedChat of storedChatList) {
    if (!storedChat) continue;
    storedChatById.set(storedChat.id, storedChat);
    if (storedChat.isGroup) continue;
    const resolved = resolveFromStoredChat(storedChat);
    if (resolved) {
      storedResolved.push({ storedChat, resolved });
    }
  }

  if (storedResolved.length > 0) {
    stats.source = 'store';
    for (const { storedChat, resolved } of storedResolved) {
      stats.chatsScanned += 1;
      stats.resolvedCount += 1;
      items.push({
        chatId: storedChat.id,
        chatName: storedChat.name || null,
        contactName: null,
        pushname: null,
        shortName: null,
        verifiedName: null,
        contactNumber: extractDigits(storedChat.phoneNumber) || null,
        formattedNumber: extractDigits(storedChat.formattedPhoneNumber) || null,
        textCandidates: [],
        resolvedNumber: resolved
      });
    }

    for (const storedChat of storedChatList) {
      if (!storedChat) continue;
      if (storedChat.isGroup) {
        stats.groupsSkipped += 1;
        continue;
      }
      if (!storedResolved.some((entry) => entry.storedChat.id === storedChat.id)) {
        stats.chatsScanned += 1;
        stats.unresolvedCount += 1;
        items.push({
          chatId: storedChat.id,
          chatName: storedChat.name || null,
          contactName: null,
          pushname: null,
          shortName: null,
          verifiedName: null,
          contactNumber: extractDigits(storedChat.phoneNumber) || null,
          formattedNumber: extractDigits(storedChat.formattedPhoneNumber) || null,
          textCandidates: [],
          resolvedNumber: null
        });
      }
    }

    return { items: sortInspectedItems(items), stats };
  }

  try {
    const chats = await client.getChats();
    for (const chat of chats) {
      if (!chat || chat.id?._serialized === 'status@broadcast') {
        continue;
      }

      if (chat.isGroup) {
        stats.groupsSkipped += 1;
        continue;
      }

      stats.chatsScanned += 1;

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

      const textCandidates = textValues.flatMap((value) => extractPhoneNumbersFromText(value, { strict: false }));
      let resolvedNumber = resolveWhatsAppContactNumber(
        {
          chatId,
          contactNumber: contact?.number,
          formattedNumber,
          textValues
        },
        { strict: false }
      );

      if (!resolvedNumber) {
        const idUser = typeof chat.id?.user === 'string' ? chat.id.user : null;
        const fallback = normalizeAnyPhoneCandidate(idUser || chatId);
        if (fallback) {
          resolvedNumber = fallback;
        }
      }

      const finalNumber = resolvedNumber && isImportablePhoneNumber(resolvedNumber) ? resolvedNumber : null;
      if (finalNumber) {
        stats.resolvedCount += 1;
      } else {
        stats.unresolvedCount += 1;
      }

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
        resolvedNumber: finalNumber
      });
    }
  } catch (error) {
    console.error('Error collecting broadcast chats:', error.message);
  }

  return { items: sortInspectedItems(items), stats };
}

function sortInspectedItems(items) {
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

    const provider = getProviderName(deviceId);
    if (provider === 'instagram') {
      return res.status(400).json({ error: 'Broadcast is not available for Instagram devices' });
    }
    const client = provider === 'web' ? getClient(deviceId) : null;
    if (provider === 'web' && !client) {
      return res.status(400).json({ error: 'WhatsApp not connected' });
    }

    const { numbers, message, delayMin, delayMax, enableTyping } = req.body;
    const file = req.file;
    let template = null;
    if (req.body.template) {
      try {
        template = typeof req.body.template === 'string' ? JSON.parse(req.body.template) : req.body.template;
      } catch (_error) {
        return res.status(400).json({ error: 'Invalid template payload' });
      }
    }

    const numberList = JSON.parse(numbers);
    if (!numberList || numberList.length === 0) {
      return res.status(400).json({ error: 'No numbers provided' });
    }

    const broadcastId = Date.now().toString();
    const io = req.app.get('io');

    const broadcastState = {
      id: broadcastId,
      deviceId,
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
      template,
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
    if (getProviderName(deviceId) !== 'web') {
      return res.status(400).json({ error: 'Session import is only available for unofficial WhatsApp Web devices' });
    }
    if (!client) {
      return res.status(400).json({ error: 'WhatsApp not connected' });
    }

    const { numbers, stats } = await collectSessionNumbers(deviceId, client);
    res.json({ numbers, total: numbers.length, stats });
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
    if (getProviderName(deviceId) !== 'web') {
      return res.status(400).json({ error: 'Session import debug is only available for unofficial WhatsApp Web devices' });
    }
    if (!client) {
      return res.status(400).json({ error: 'WhatsApp not connected' });
    }

    const { items, stats } = await inspectSessionNumbers(deviceId, client);
    res.json({
      total: items.length,
      resolved: items.filter((item) => item.resolvedNumber).length,
      stats,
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

function serializeBroadcastError(error) {
  return {
    message: error?.message || String(error),
    name: error?.name || 'Error',
    status: error?.status || null,
    code: error?.code || null,
    subcode: error?.subcode || null,
    type: error?.type || null,
    fbtraceId: error?.fbtraceId || null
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

async function processBroadcast({ broadcastId, numberList, message, template, file, delayMin, delayMax, enableTyping, client, io, deviceId, broadcastState }) {
  const provider = getProviderName(deviceId);

  for (let i = 0; i < numberList.length; i++) {
    let currentResult = null;
    try {
      const { digits, chatId: fallbackChatId } = normalizeChatId(numberList[i]);
      let chatId = provider === 'cloud' ? digits : fallbackChatId;

      try {
        if (provider === 'web' && !isDirectChatId(numberList[i])) {
          // Use canonical WA ID when available, but don't block sending on lookup failures.
          const registered = await client.getNumberId(digits);
          if (registered && registered._serialized) {
            chatId = registered._serialized;
          }
        }
      } catch (checkErr) {
        console.warn(`Broadcast lookup fallback for ${digits}:`, checkErr.message);
      }

      if (provider === 'web' && enableTyping) {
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

      if (template && provider === 'cloud') {
        console.log(`[broadcast:${broadcastId}] sending template`, {
          deviceId,
          number: numberList[i],
          to: chatId,
          template: template.name || template.templateName || template.template?.name || null,
          language: template.language || template.languageCode || template.template?.language?.code || null
        });
        await sendTemplate(deviceId, chatId, template);
      } else if (file) {
        await sendMedia(deviceId, chatId, file.path, { caption: message || '', mimetype: file.mimetype });
      } else {
        await sendText(deviceId, chatId, message, { enableTyping });
      }

      broadcastState.sent++;
      broadcastState.pending--;
      currentResult = {
        number: numberList[i],
        status: 'sent',
        timestamp: Date.now()
      };
      broadcastState.results.push(currentResult);

    } catch (error) {
      const errorDetails = serializeBroadcastError(error);
      console.error(`[broadcast:${broadcastId}] failed`, {
        deviceId,
        provider,
        number: numberList[i],
        template: template?.name || template?.templateName || template?.template?.name || null,
        error: errorDetails
      });
      broadcastState.failed++;
      broadcastState.pending--;
      currentResult = {
        number: numberList[i],
        status: 'failed',
        error: error.message,
        errorDetails,
        timestamp: Date.now()
      };
      broadcastState.results.push(currentResult);
    }

    // Emit progress
    io.emit('broadcast_progress', {
      deviceId,
      broadcastId,
      sent: broadcastState.sent,
      failed: broadcastState.failed,
      pending: broadcastState.pending,
      total: broadcastState.total,
      currentNumber: numberList[i],
      lastResult: currentResult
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
