const express = require('express');
const { getChatsStore, persistDeviceStores } = require('../whatsapp');
const { DEFAULT_STAGES, getPipelines, createPipeline, updatePipeline, findPipeline } = require('../pipelines');
const { scopedDeviceId, emitToDevice } = require('../tenancy');

const router = express.Router();

function getDeviceId(req) {
  return req.query.deviceId || req.body?.deviceId;
}

// Every pipeline route works on one number: it must be in the caller's workspace.
router.use(async (req, res, next) => {
  if (await scopedDeviceId(req, res, getDeviceId(req))) next();
});

function buildPipelineSummary(pipeline, chats) {
  const assignedChats = chats.filter((chat) => chat.pipeline?.pipelineId === pipeline.id);

  return {
    ...pipeline,
    totalContacts: assignedChats.length,
    stages: pipeline.stages.map((stage) => ({
      ...stage,
      totalContacts: assignedChats.filter((chat) => chat.pipeline?.stageId === stage.id).length
    }))
  };
}

router.get('/', async (req, res) => {
  try {
    const deviceId = req.query.deviceId;
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });

    const chatsStore = getChatsStore(deviceId);
    const chats = chatsStore ? Array.from(chatsStore.values()) : [];
    const pipelines = (await getPipelines(deviceId)).map((pipeline) => buildPipelineSummary(pipeline, chats));
    res.json(pipelines);
  } catch (error) {
    console.error('Error fetching pipelines:', error);
    res.status(500).json({ error: error.message });
  }
});

router.post('/', async (req, res) => {
  try {
    const deviceId = getDeviceId(req);
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });

    const pipeline = await createPipeline(deviceId, {
      name: req.body.name,
      stages: Array.isArray(req.body.stages) && req.body.stages.length > 0 ? req.body.stages : DEFAULT_STAGES,
      maxChats: req.body.maxChats
    });

    res.status(201).json(pipeline);
  } catch (error) {
    console.error('Error creating pipeline:', error);
    res.status(400).json({ error: error.message });
  }
});

router.put('/:pipelineId', async (req, res) => {
  try {
    const deviceId = getDeviceId(req);
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });

    const { pipelineId } = req.params;
    const pipeline = await updatePipeline(deviceId, pipelineId, {
      name: req.body.name,
      stages: req.body.stages,
      maxChats: req.body.maxChats
    });

    res.json(pipeline);
  } catch (error) {
    console.error('Error updating pipeline:', error);
    const status = error.message === 'Pipeline not found' ? 404 : 400;
    res.status(status).json({ error: error.message });
  }
});

router.get('/board', async (req, res) => {
  try {
    const deviceId = req.query.deviceId;
    const pipelineId = req.query.pipelineId;

    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });
    if (!pipelineId) return res.status(400).json({ error: 'pipelineId is required' });

    const pipeline = await findPipeline(deviceId, pipelineId);
    if (!pipeline) {
      return res.status(404).json({ error: 'Pipeline not found' });
    }

    const chatsStore = getChatsStore(deviceId);
    const chats = chatsStore ? Array.from(chatsStore.values()) : [];
    const assignedChats = chats.filter((chat) => chat.pipeline?.pipelineId === pipeline.id);

    res.json({
      pipeline,
      columns: pipeline.stages.map((stage) => ({
        ...stage,
        contacts: assignedChats
          .filter((chat) => chat.pipeline?.stageId === stage.id)
          .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
      }))
    });
  } catch (error) {
    console.error('Error fetching pipeline board:', error);
    res.status(500).json({ error: error.message });
  }
});

router.patch('/assign', async (req, res) => {
  try {
    const deviceId = getDeviceId(req);
    const { chatId, pipelineId, stageId } = req.body;

    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });
    if (!chatId) return res.status(400).json({ error: 'chatId is required' });

    const chatsStore = getChatsStore(deviceId);
    if (!chatsStore) {
      return res.status(400).json({ error: 'Chat store not found for device' });
    }

    const existingChat = chatsStore.get(chatId);
    if (!existingChat) {
      return res.status(404).json({ error: 'Chat not found' });
    }

    let nextPipeline = null;
    if (pipelineId) {
      const pipeline = await findPipeline(deviceId, pipelineId);
      if (!pipeline) {
        return res.status(404).json({ error: 'Pipeline not found' });
      }

      const stage = pipeline.stages.find((item) => item.id === stageId) || pipeline.stages[0];
      if (!stage) {
        return res.status(400).json({ error: 'Pipeline stage not found' });
      }

      nextPipeline = {
        pipelineId: pipeline.id,
        pipelineName: pipeline.name,
        stageId: stage.id,
        stageName: stage.name,
        stageColor: stage.color,
        assignedAt: Date.now()
      };
    }

    const updatedChat = {
      ...existingChat,
      pipeline: nextPipeline
    };

    chatsStore.set(chatId, updatedChat);
    await persistDeviceStores(deviceId);

    const io = req.app.get('io');
    emitToDevice(io, deviceId, 'chat_updated', { deviceId, chat: updatedChat });
    emitToDevice(io, deviceId, 'pipeline_updated', { deviceId, chat: updatedChat, pipelineId: nextPipeline?.pipelineId || null });

    res.json(updatedChat);
  } catch (error) {
    console.error('Error assigning pipeline:', error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
