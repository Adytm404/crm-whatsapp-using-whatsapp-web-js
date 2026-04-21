const express = require('express');
const { getStatus, triggerNow } = require('../pipelineScheduler');

const router = express.Router();

router.get('/status', (req, res) => {
  res.json(getStatus());
});

router.post('/trigger', async (req, res) => {
  try {
    const deviceId = req.body?.deviceId ? String(req.body.deviceId) : null;
    const pipelineId = req.body?.pipelineId ? String(req.body.pipelineId) : null;
    const result = await triggerNow({ deviceId, pipelineId });
    res.json({ success: true, result, status: getStatus() });
  } catch (error) {
    console.error('Error triggering pipeline scheduler:', error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
