const express = require('express');
const { 
  getWhatsAppState, 
  getAllDevicesState, 
  createDevice, 
  deleteDevice, 
  connectClient, 
  disconnectClient, 
  getClient 
} = require('../whatsapp');
const { deleteAutoRespondersByDevice } = require('../autoResponder');
const { removeDeviceFromChatTemplates } = require('../chatTemplates');
const { deleteAiChatbotsByDevice } = require('../aiChatbots');
const { normalizePhoneNumberCandidate, normalizeAnyPhoneCandidate } = require('../phoneNumbers');

const router = express.Router();

// GET /api/device/list - List all devices
router.get('/list', (req, res) => {
  res.json(getAllDevicesState());
});

// POST /api/device/create - Create a new device
router.post('/create', (req, res) => {
  const { name } = req.body;
  if (!name) return res.status(400).json({ error: 'Name is required' });
  const id = 'device_' + Date.now();
  const device = createDevice(id, name);
  res.json({ success: true, device: { id: device.id, name: device.name, status: device.status } });
});

// DELETE /api/device/:id - Delete a device
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    deleteAutoRespondersByDevice(id);
    removeDeviceFromChatTemplates(id);
    deleteAiChatbotsByDevice(id);
    await deleteDevice(id);
    res.json({ success: true, message: 'Device deleted' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/device/:id/connect
router.post('/:id/connect', async (req, res) => {
  try {
    const { id } = req.params;
    const state = getWhatsAppState(id);
    if (!state) return res.status(404).json({ error: 'Device not found' });
    if (state.status === 'connected') {
      return res.json({ message: 'Already connected', status: state.status });
    }
    const authMethod = req.body?.authMethod === 'pair' ? 'pair' : 'qr';
    const phoneNumber = authMethod === 'pair'
      ? (normalizePhoneNumberCandidate(req.body?.phoneNumber) || normalizeAnyPhoneCandidate(req.body?.phoneNumber))
      : null;

    if (authMethod === 'pair' && !phoneNumber) {
      return res.status(400).json({ error: 'Valid phone number is required for pair code login' });
    }

    await connectClient(id, { authMethod, phoneNumber });
    res.json({
      message: authMethod === 'pair' ? 'Connecting... Please enter pair code on WhatsApp' : 'Connecting... Please scan QR code',
      status: 'connecting'
    });
  } catch (error) {
    console.error('Error connecting:', error);
    res.status(500).json({ error: error.message });
  }
});

// POST /api/device/:id/disconnect
router.post('/:id/disconnect', async (req, res) => {
  try {
    const { id } = req.params;
    await disconnectClient(id);
    res.json({ message: 'Disconnected successfully', status: 'disconnected' });
  } catch (error) {
    console.error('Error disconnecting:', error);
    res.status(500).json({ error: error.message });
  }
});

// GET /api/device/:id/info
router.get('/:id/info', async (req, res) => {
  try {
    const { id } = req.params;
    const client = getClient(id);
    if (!client || !client.info) {
      return res.json(null);
    }

    const info = client.info;
    res.json({
      pushname: info.pushname,
      phone: info.wid.user,
      platform: info.platform
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
