const express = require('express');
const { getStatus, triggerNow } = require('../pipelineScheduler');
const { isDeviceInWorkspace } = require('../tenancy');

const router = express.Router();

router.get('/status', async (req, res) => {
  res.json(await getStatus(req.user.workspaceId));
});

// A manual run only classifies the caller's workspace (one number when deviceId is given).
router.post('/trigger', async (req, res) => {
  try {
    const deviceId = req.body?.deviceId ? String(req.body.deviceId) : null;
    const pipelineId = req.body?.pipelineId ? String(req.body.pipelineId) : null;
    if (deviceId && !await isDeviceInWorkspace(deviceId, req.user.workspaceId)) {
      return res.status(404).json({ error: 'Device not found', code: 'NOT_FOUND' });
    }
    const result = await triggerNow({ deviceId, pipelineId, workspaceId: req.user.workspaceId });
    res.json({ success: true, result, status: await getStatus(req.user.workspaceId) });
  } catch (error) {
    console.error('Error triggering pipeline scheduler:', error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
