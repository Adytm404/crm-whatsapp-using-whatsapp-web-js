const express = require('express');
const {
  getAiChatbots,
  createAiChatbot,
  updateAiChatbot,
  deleteAiChatbot
} = require('../aiChatbots');
const { listWorkspaceDeviceIds } = require('../tenancy');
const { requireAdmin } = require('../middleware/auth');

const router = express.Router();

// Numbers of the caller's workspace: chatbots can only be read, created or moved within them.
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
    return [];
  }
}

function buildPayload(body = {}) {
  return {
    name: body.name,
    deviceId: body.deviceId,
    enabled: body.enabled === undefined ? undefined : parseBoolean(body.enabled, true),
    enableTyping: body.enableTyping === undefined ? undefined : parseBoolean(body.enableTyping, true),
    triggerType: body.triggerType,
    keywords: body.keywords === undefined ? undefined : parseJsonArray(body.keywords),
    historyCount: body.historyCount,
    systemPrompt: body.systemPrompt,
    fallbackMessage: body.fallbackMessage,
    knowledgeBaseId: body.knowledgeBaseId,
    knowledgeItems: body.knowledgeItems === undefined ? undefined : parseJsonArray(body.knowledgeItems),
    scheduleType: body.scheduleType,
    days: body.days === undefined ? undefined : parseJsonArray(body.days),
    startTime: body.startTime,
    endTime: body.endTime,
    // Agent fields (absent from the old editor: undefined keeps the defaults).
    tools: parseJsonObject(body.tools),
    handoffRules: parseJsonObject(body.handoffRules),
    collectionIds: body.collectionIds === undefined ? undefined : parseJsonArray(body.collectionIds),
    mode: body.mode,
    maxReplyChars: body.maxReplyChars
  };
}

function parseJsonObject(value) {
  if (value && typeof value === 'object') return value;
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

// Only keys the caller sent, so a partial update keeps the stored values.
function definedOnly(payload) {
  return Object.fromEntries(Object.entries(payload).filter(([, value]) => value !== undefined));
}

router.get('/', async (req, res) => {
  res.json(await getAiChatbots(await getDeviceIds(req)));
});

router.post('/', requireAdmin, async (req, res) => {
  try {
    const chatbot = await createAiChatbot(buildPayload(req.body), await getDeviceIds(req), { workspaceId: req.user.workspaceId });
    res.json(chatbot);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.put('/:id', requireAdmin, async (req, res) => {
  try {
    const chatbot = await updateAiChatbot(req.params.id, definedOnly(buildPayload(req.body)), await getDeviceIds(req), { workspaceId: req.user.workspaceId });
    res.json(chatbot);
  } catch (error) {
    const status = error.message === 'AI chatbot not found' ? 404 : 400;
    res.status(status).json({ error: error.message });
  }
});

router.delete('/:id', requireAdmin, async (req, res) => {
  try {
    await deleteAiChatbot(req.params.id, await getDeviceIds(req));
    res.json({ success: true });
  } catch (error) {
    const status = error.message === 'AI chatbot not found' ? 404 : 400;
    res.status(status).json({ error: error.message });
  }
});

module.exports = router;
