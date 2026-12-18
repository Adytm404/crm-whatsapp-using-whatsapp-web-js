const express = require('express');
const {
  getChatTemplates,
  createChatTemplate,
  updateChatTemplate,
  deleteChatTemplate
} = require('../chatTemplates');
const { listWorkspaceDeviceIds } = require('../tenancy');

const router = express.Router();

// A quick reply may only be assigned to numbers of the caller's workspace.
function getDeviceIds(req) {
  return listWorkspaceDeviceIds(req.user.workspaceId);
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
  res.json(getChatTemplates(req.user.workspaceId, req.query.deviceId || null));
});

router.post('/', (req, res) => {
  try {
    const template = createChatTemplate({
      name: req.body.name,
      shortcut: req.body.shortcut,
      content: req.body.content,
      deviceIds: parseDeviceIds(req.body.deviceIds)
    }, getDeviceIds(req), req.user.workspaceId);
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
    }, getDeviceIds(req), req.user.workspaceId);
    res.json(template);
  } catch (error) {
    const status = error.message === 'Chat template not found' ? 404 : 400;
    res.status(status).json({ error: error.message });
  }
});

router.delete('/:id', (req, res) => {
  try {
    deleteChatTemplate(req.params.id, req.user.workspaceId);
    res.json({ success: true });
  } catch (error) {
    const status = error.message === 'Chat template not found' ? 404 : 400;
    res.status(status).json({ error: error.message });
  }
});

module.exports = router;
