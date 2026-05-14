const express = require('express');
const {
  getChatsStore,
  getChatFromDatabase,
  buildPipelineSummariesFromDatabase,
  getPipelineBoardFromDatabase,
  updateChatPipelineInDatabase
} = require('../whatsapp');
const { DEFAULT_STAGES, getPipelines, createPipeline, updatePipeline, findPipeline } = require('../pipelines');

const router = express.Router();

function getDeviceId(req) {
  return req.query.deviceId || req.body.deviceId;
}

router.get('/', (req, res) => {
  try {
    const deviceId = req.query.deviceId;
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });

    const pipelines = buildPipelineSummariesFromDatabase(deviceId, getPipelines(deviceId));
    res.json(pipelines);
  } catch (error) {
    console.error('Error fetching pipelines:', error);
    res.status(500).json({ error: error.message });
  }
});

router.post('/', (req, res) => {
  try {
    const deviceId = getDeviceId(req);
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });

    const pipeline = createPipeline(deviceId, {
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

router.put('/:pipelineId', (req, res) => {
  try {
    const deviceId = getDeviceId(req);
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });

    const { pipelineId } = req.params;
    const pipeline = updatePipeline(deviceId, pipelineId, {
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

router.get('/board', (req, res) => {
  try {
    const deviceId = req.query.deviceId;
    const pipelineId = req.query.pipelineId;

    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });
    if (!pipelineId) return res.status(400).json({ error: 'pipelineId is required' });

    const pipeline = findPipeline(deviceId, pipelineId);
    if (!pipeline) {
      return res.status(404).json({ error: 'Pipeline not found' });
    }

    res.json(getPipelineBoardFromDatabase(deviceId, pipeline));
  } catch (error) {
    console.error('Error fetching pipeline board:', error);
    res.status(500).json({ error: error.message });
  }
});

router.patch('/assign', (req, res) => {
  try {
    const deviceId = getDeviceId(req);
    const { chatId, pipelineId, stageId } = req.body;

    if (!deviceId) return res.status(400).json({ error: 'deviceId is required' });
    if (!chatId) return res.status(400).json({ error: 'chatId is required' });

    const existingChat = getChatFromDatabase(deviceId, chatId);
    if (!existingChat) {
      return res.status(404).json({ error: 'Chat not found' });
    }

    let nextPipeline = null;
    if (pipelineId) {
      const pipeline = findPipeline(deviceId, pipelineId);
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

    const updatedChat = updateChatPipelineInDatabase(deviceId, chatId, nextPipeline);
    const chatsStore = getChatsStore(deviceId);
    if (chatsStore) chatsStore.set(chatId, updatedChat);

    const io = req.app.get('io');
    if (io) {
      io.emit('chat_updated', { deviceId, chat: updatedChat });
      io.emit('pipeline_updated', { deviceId, chat: updatedChat, pipelineId: nextPipeline?.pipelineId || null });
    }

    res.json(updatedChat);
  } catch (error) {
    console.error('Error assigning pipeline:', error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
