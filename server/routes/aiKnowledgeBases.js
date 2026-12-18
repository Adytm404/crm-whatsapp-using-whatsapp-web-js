const express = require('express');
const {
  getAiKnowledgeBases,
  createAiKnowledgeBase,
  updateAiKnowledgeBase,
  deleteAiKnowledgeBase
} = require('../aiKnowledgeBases');
const { getAiChatbots } = require('../aiChatbots');
const { listWorkspaceDeviceIds } = require('../tenancy');

const router = express.Router();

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
    items: parseJsonArray(body.items)
  };
}

router.get('/', async (req, res) => {
  res.json(await getAiKnowledgeBases(req.user.workspaceId));
});

router.post('/', async (req, res) => {
  try {
    const knowledgeBase = await createAiKnowledgeBase(buildPayload(req.body), req.user.workspaceId);
    res.json(knowledgeBase);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.put('/:id', async (req, res) => {
  try {
    const knowledgeBase = await updateAiKnowledgeBase(req.params.id, buildPayload(req.body), req.user.workspaceId);
    res.json(knowledgeBase);
  } catch (error) {
    const status = error.message === 'AI knowledge base not found' ? 404 : 400;
    res.status(status).json({ error: error.message });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const isInUse = (await getAiChatbots(await listWorkspaceDeviceIds(req.user.workspaceId)))
      .some((chatbot) => chatbot.knowledgeBaseId === req.params.id);
    if (isInUse) {
      return res.status(400).json({ error: 'Knowledge base is still used by an AI chatbot' });
    }

    await deleteAiKnowledgeBase(req.params.id, req.user.workspaceId);
    res.json({ success: true });
  } catch (error) {
    const status = error.message === 'AI knowledge base not found' ? 404 : 400;
    res.status(status).json({ error: error.message });
  }
});

module.exports = router;
