const express = require('express');
const multer = require('multer');
const path = require('path');
const {
  getAutoResponders,
  createAutoResponder,
  updateAutoResponder,
  deleteAutoResponder
} = require('../autoResponder');
const { listWorkspaceDeviceIds } = require('../tenancy');

const router = express.Router();

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, path.join(__dirname, '..', 'uploads'));
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, `auto-responder-${uniqueSuffix}-${file.originalname}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 64 * 1024 * 1024 }
});

// Numbers of the caller's workspace: rules can only be read, created or moved within them.
async function getDeviceIds(req) {
  return await listWorkspaceDeviceIds(req.user.workspaceId);
}

function parseBoolean(value, defaultValue = false) {
  if (value === undefined) {
    return defaultValue;
  }

  if (typeof value === 'boolean') {
    return value;
  }

  return String(value).toLowerCase() === 'true';
}

function parseJsonArray(value) {
  if (Array.isArray(value)) {
    return value;
  }

  if (!value) {
    return [];
  }

  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return String(value).split(',').map((item) => item.trim()).filter(Boolean);
  }
}

function parseJsonObject(value) {
  if (!value) {
    return null;
  }

  if (typeof value === 'object') {
    return value;
  }

  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (error) {
    return null;
  }
}

function buildPayload(req) {
  return {
    name: req.body.name,
    deviceId: req.body.deviceId,
    enabled: parseBoolean(req.body.enabled, true),
    enableTyping: parseBoolean(req.body.enableTyping, true),
    oncePerDayPerUser: parseBoolean(req.body.oncePerDayPerUser, false),
    triggerType: req.body.triggerType,
    keywords: parseJsonArray(req.body.keywords),
    replyText: req.body.replyText,
    messageMode: req.body.messageMode,
    scheduleType: req.body.scheduleType,
    days: parseJsonArray(req.body.days),
    startTime: req.body.startTime,
    endTime: req.body.endTime,
    media: req.body.keepExistingMedia === 'true' ? parseJsonObject(req.body.existingMedia) : null
  };
}

function attachUploadedMedia(payload, file) {
  if (!file) {
    return payload;
  }

  return {
    ...payload,
    media: {
      path: file.path,
      url: `/uploads/${file.filename}`,
      filename: file.filename,
      originalname: file.originalname,
      mimetype: file.mimetype
    }
  };
}

router.get('/', async (req, res) => {
  res.json(await getAutoResponders(await getDeviceIds(req)));
});

router.post('/', upload.single('file'), async (req, res) => {
  try {
    const payload = attachUploadedMedia(buildPayload(req), req.file);
    const rule = await createAutoResponder(payload, await getDeviceIds(req));
    res.json(rule);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.put('/:id', upload.single('file'), async (req, res) => {
  try {
    const payload = attachUploadedMedia(buildPayload(req), req.file);
    const rule = await updateAutoResponder(req.params.id, payload, await getDeviceIds(req));
    res.json(rule);
  } catch (error) {
    const status = error.message === 'Auto responder not found' ? 404 : 400;
    res.status(status).json({ error: error.message });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    await deleteAutoResponder(req.params.id, await getDeviceIds(req));
    res.json({ success: true });
  } catch (error) {
    const status = error.message === 'Auto responder not found' ? 404 : 400;
    res.status(status).json({ error: error.message });
  }
});

module.exports = router;
