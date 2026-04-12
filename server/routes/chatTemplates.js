const express = require('express');
const {
  getChatTemplates,
  createChatTemplate,
  updateChatTemplate,
  deleteChatTemplate
} = require('../chatTemplates');
const { getAllDevicesState } = require('../whatsapp');

const router = express.Router();

function getDeviceIds() {
  return getAllDevicesState().map((device) => device.id);
}

function parseDeviceIds(value) {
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

router.get('/', (req, res) => {
  res.json(getChatTemplates(req.query.deviceId || null));
});

router.post('/', (req, res) => {
  try {
    const template = createChatTemplate({
      name: req.body.name,
      shortcut: req.body.shortcut,
      content: req.body.content,
      deviceIds: parseDeviceIds(req.body.deviceIds)
    }, getDeviceIds());
    res.json(template);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.put('/:id', (req, res) => {
  try {
    const template = updateChatTemplate(req.params.id, {
      name: req.body.name,
      shortcut: req.body.shortcut,
      content: req.body.content,
      deviceIds: parseDeviceIds(req.body.deviceIds)
    }, getDeviceIds());
    res.json(template);
  } catch (error) {
    const status = error.message === 'Chat template not found' ? 404 : 400;
    res.status(status).json({ error: error.message });
  }
});

router.delete('/:id', (req, res) => {
  try {
    deleteChatTemplate(req.params.id);
    res.json({ success: true });
  } catch (error) {
    const status = error.message === 'Chat template not found' ? 404 : 400;
    res.status(status).json({ error: error.message });
  }
});

module.exports = router;
