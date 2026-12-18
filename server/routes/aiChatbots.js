const express = require('express');
const {
  getAiChatbots,
  createAiChatbot,
  updateAiChatbot,
  deleteAiChatbot
} = require('../aiChatbots');
const { listWorkspaceDeviceIds } = require('../tenancy');

const router = express.Router();

// Numbers of the caller's workspace: chatbots can only be read, created or moved within them.
function getDeviceIds(req) {
  return listWorkspaceDeviceIds(req.user.workspaceId);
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
    return [];
  }
}

function buildPayload(body = {}) {
  return {
    name: body.name,
    deviceId: body.deviceId,
    enabled: parseBoolean(body.enabled, true),
    enableTyping: parseBoolean(body.enableTyping, true),
    triggerType: body.triggerType,
    keywords: parseJsonArray(body.keywords),
    historyCount: body.historyCount,
    systemPrompt: body.systemPrompt,
    fallbackMessage: body.fallbackMessage,
    knowledgeBaseId: body.knowledgeBaseId,
    knowledgeItems: parseJsonArray(body.knowledgeItems),
    scheduleType: body.scheduleType,
    days: parseJsonArray(body.days),
    startTime: body.startTime,
    endTime: body.endTime
  };
}

router.get('/', (req, res) => {
  res.json(getAiChatbots(getDeviceIds(req)));
});

router.post('/', (req, res) => {
  try {
    const chatbot = createAiChatbot(buildPayload(req.body), getDeviceIds(req), { workspaceId: req.user.workspaceId });
    res.json(chatbot);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.put('/:id', (req, res) => {
  try {
    const chatbot = updateAiChatbot(req.params.id, buildPayload(req.body), getDeviceIds(req), { workspaceId: req.user.workspaceId });
    res.json(chatbot);
  } catch (error) {
    const status = error.message === 'AI chatbot not found' ? 404 : 400;
    res.status(status).json({ error: error.message });
  }
});

router.delete('/:id', (req, res) => {
  try {
    deleteAiChatbot(req.params.id, getDeviceIds(req));
    res.json({ success: true });
  } catch (error) {
    const status = error.message === 'AI chatbot not found' ? 404 : 400;
    res.status(status).json({ error: error.message });
  }
});

module.exports = router;
