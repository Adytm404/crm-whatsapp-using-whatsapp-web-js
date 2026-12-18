// Broadcasts go out as approved template messages: recipients are usually
// outside the 24-hour customer service window, where free-form text is refused.
const express = require('express');
const multer = require('multer');
const path = require('path');
const { getChatsStore, isDeviceConnected, sendTemplateMessage } = require('../whatsapp');
const { prepareTemplate, parseParams, renderPreview } = require('../waTemplates');
const { extractDigits } = require('../phoneNumbers');

const router = express.Router();

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(__dirname, '..', 'uploads')),
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, uniqueSuffix + '-' + file.originalname.replace(/[^\w.\-]+/g, '_'));
  }
});
const upload = multer({ storage, limits: { fileSize: 100 * 1024 * 1024 } });

const activeBroadcasts = new Map();
const getActiveBroadcasts = () => activeBroadcasts;

function toChatId(input) {
  const raw = String(input || '').trim();
  if (/@(c\.us|bsuid)$/.test(raw)) return raw;
  let digits = extractDigits(raw);
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
  if (!/^\d{8,15}$/.test(digits)) throw new Error('Invalid target number');
  return `${digits}@c.us`;
}

// POST /api/broadcast/send — multipart:
//   numbers (JSON array), templateName, language, params (JSON), headerFile?, delayMin, delayMax (seconds)
router.post('/send', upload.single('headerFile'), async (req, res) => {
  try {
    const deviceId = req.query.deviceId || req.body.deviceId;
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });
    if (!isDeviceConnected(deviceId)) return res.status(400).json({ error: 'WhatsApp number is not connected' });

    let numberList;
    try { numberList = JSON.parse(req.body.numbers || '[]'); } catch { numberList = []; }
    numberList = Array.from(new Set((Array.isArray(numberList) ? numberList : []).map((n) => String(n).trim()).filter(Boolean)));
    if (numberList.length === 0) return res.status(400).json({ error: 'No numbers provided' });

    const { templateName, language } = req.body;
    if (!templateName || !language) return res.status(400).json({ error: 'Choose an approved template' });

    // Validates the template + variables and uploads the header file once.
    const prepared = await prepareTemplate(deviceId, {
      name: templateName,
      language,
      params: parseParams(req.body.params)
    }, req.file);

    const broadcastId = Date.now().toString();
    const io = req.app.get('io');
    const broadcastState = {
      id: broadcastId,
      deviceId,
      templateName,
      total: numberList.length,
      sent: 0,
      failed: 0,
      pending: numberList.length,
      status: 'running',
      results: []
    };
    activeBroadcasts.set(broadcastId, broadcastState);
    res.json({ broadcastId, total: numberList.length });

    const delayMin = Math.max(0, parseFloat(req.body.delayMin) || 1);
    const delayMax = Math.max(delayMin, parseFloat(req.body.delayMax) || delayMin);

    processBroadcast({ broadcastId, numberList, prepared, delayMin, delayMax, io, deviceId, broadcastState })
      .catch((error) => {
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
    const status = error.status || 500;
    if (status >= 500) console.error('Error starting broadcast:', error);
    res.status(status).json({ error: error.message });
  }
});

// GET /api/broadcast/import-session — phone numbers of every 1:1 chat this number has.
router.get('/import-session', (req, res) => {
  const deviceId = req.query.deviceId;
  if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });
  const chats = Array.from(getChatsStore(deviceId)?.values() || []);
  const direct = chats.filter((chat) => !chat.isGroup);
  const numbers = Array.from(new Set(direct.map((chat) => extractDigits(chat.phoneNumber)).filter((d) => /^\d{8,15}$/.test(d)))).sort();
  res.json({
    numbers,
    total: numbers.length,
    stats: {
      source: 'store',
      chatsScanned: direct.length,
      groupsSkipped: chats.length - direct.length,
      resolvedCount: numbers.length,
      unresolvedCount: direct.length - numbers.length
    }
  });
});

// GET /api/broadcast/status/:id
router.get('/status/:id', (req, res) => {
  const broadcast = activeBroadcasts.get(req.params.id);
  if (!broadcast) return res.status(404).json({ error: 'Broadcast not found' });
  res.json(broadcast);
});

// GET /api/broadcast/history
router.get('/history', (req, res) => {
  res.json(Array.from(activeBroadcasts.values()).sort((a, b) => parseInt(b.id) - parseInt(a.id)));
});

async function processBroadcast({ broadcastId, numberList, prepared, delayMin, delayMax, io, deviceId, broadcastState }) {
  const { template, components, input } = prepared;
  const previewText = renderPreview(template, input);

  for (let i = 0; i < numberList.length; i++) {
    const target = numberList[i];
    try {
      await sendTemplateMessage(deviceId, toChatId(target), {
        name: template.name,
        language: template.language,
        components,
        previewText
      });
      broadcastState.sent++;
      broadcastState.results.push({ number: target, status: 'sent', timestamp: Date.now() });
    } catch (error) {
      broadcastState.failed++;
      broadcastState.results.push({ number: target, status: 'failed', error: error.message, timestamp: Date.now() });
    }
    broadcastState.pending--;

    io.emit('broadcast_progress', {
      deviceId,
      broadcastId,
      sent: broadcastState.sent,
      failed: broadcastState.failed,
      pending: broadcastState.pending,
      total: broadcastState.total,
      currentNumber: target
    });

    if (i < numberList.length - 1) {
      const delay = (delayMin + Math.random() * (delayMax - delayMin)) * 1000;
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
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
