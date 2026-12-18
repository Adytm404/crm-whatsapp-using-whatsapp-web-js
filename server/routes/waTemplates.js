// /api/wa-templates — Meta-approved message templates of a device's WABA.
const express = require('express');
const multer = require('multer');
const path = require('path');
const { getWaSettings } = require('../waSettings');

const upload = multer({ dest: path.join(__dirname, '..', 'uploads'), limits: { fileSize: 100 * 1024 * 1024 } });
const { getDeviceCredentials, getDeviceChannel } = require('../whatsapp');
const { scopedDeviceId } = require('../tenancy');
const cloud = require('../whatsappCloud');
const { getTemplates, invalidateTemplates, buildCreatePayload } = require('../waTemplates');

const router = express.Router();

// The device must be in the caller's workspace (404 otherwise) and have a WABA.
async function requireWaba(req, res) {
  const deviceId = await scopedDeviceId(req, res, req.query.deviceId || req.body?.deviceId);
  if (!deviceId) return null;
  if (getDeviceChannel(deviceId) !== 'whatsapp') {
    res.status(400).json({ error: 'Message templates are WhatsApp only', code: 'CHANNEL_UNSUPPORTED' });
    return null;
  }
  const credentials = getDeviceCredentials(deviceId);
  if (!credentials) {
    res.status(400).json({ error: 'WhatsApp number is not connected', code: 'NOT_CONNECTED' });
    return null;
  }
  if (!credentials.wabaId) {
    res.status(400).json({ error: 'This number was connected without a WABA ID. Reconnect it with the WhatsApp Business Account ID to manage templates.', code: 'NO_WABA' });
    return null;
  }
  return credentials;
}

router.get('/', async (req, res) => {
  const credentials = await requireWaba(req, res);
  if (!credentials) return;
  try {
    const templates = await getTemplates(credentials.wabaId, credentials.accessToken, { force: req.query.refresh === '1' });
    const onlyApproved = req.query.status === 'APPROVED';
    res.json(onlyApproved ? templates.filter((t) => t.status === 'APPROVED') : templates);
  } catch (error) {
    res.status(502).json({ error: error.message });
  }
});

// JSON, or multipart with "data" (JSON form) + "headerFile" for media headers.
router.post('/', upload.single('headerFile'), async (req, res) => {
  const credentials = await requireWaba(req, res);
  if (!credentials) return;
  let payload;
  try {
    const input = typeof req.body?.data === 'string' ? JSON.parse(req.body.data) : (req.body || {});
    if (req.file && ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(String(input.headerFormat || '').toUpperCase())) {
      const { appId } = await getWaSettings();
      if (!appId) return res.status(400).json({ error: 'Set the Meta App ID in Settings → WhatsApp API first' });
      try {
        input.headerHandle = await cloud.uploadTemplateExample(appId, credentials.accessToken, req.file.path, req.file.mimetype, req.file.originalname);
      } catch (error) {
        return res.status(502).json({ error: `Example upload failed: ${error.message}` });
      }
    }
    payload = buildCreatePayload(input);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
  try {
    const result = await cloud.createTemplate(credentials.wabaId, credentials.accessToken, payload);
    invalidateTemplates(credentials.wabaId);
    res.json({ success: true, id: result?.id || null, status: result?.status || 'PENDING', category: result?.category || payload.category });
  } catch (error) {
    res.status(502).json({ error: error.message });
  }
});

router.delete('/:name', async (req, res) => {
  const credentials = await requireWaba(req, res);
  if (!credentials) return;
  try {
    await cloud.deleteTemplate(credentials.wabaId, credentials.accessToken, req.params.name, req.query.templateId);
    invalidateTemplates(credentials.wabaId);
    res.json({ success: true });
  } catch (error) {
    res.status(502).json({ error: error.message });
  }
});

module.exports = router;
