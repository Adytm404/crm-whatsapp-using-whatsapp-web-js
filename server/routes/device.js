const express = require('express');
const { 
  getWhatsAppState, 
  getAllDevicesState, 
  createDevice, 
  deleteDevice, 
  connectClient, 
  disconnectClient, 
  getClient,
  getDeviceProvider
} = require('../whatsapp');
const { saveDeviceCredential, getDeviceCredential } = require('../deviceCredentials');
const { testConnection, subscribeWebhook } = require('../providers');
const { deleteAutoRespondersByDevice } = require('../autoResponder');
const { removeDeviceFromChatTemplates } = require('../chatTemplates');
const { deleteAiChatbotsByDevice } = require('../aiChatbots');
const { normalizePhoneNumberCandidate, normalizeAnyPhoneCandidate } = require('../phoneNumbers');

const router = express.Router();

function normalizeProvider(value) {
  return ['cloud', 'instagram'].includes(value) ? value : 'web';
}

// GET /api/device/list - List all devices
router.get('/list', (req, res) => {
  res.json(getAllDevicesState());
});

// POST /api/device/create - Create a new device
router.post('/create', (req, res) => {
  const { name } = req.body;
  if (!name) return res.status(400).json({ error: 'Name is required' });
  const provider = normalizeProvider(req.body?.provider);
  if (provider === 'instagram') {
    return res.status(400).json({ error: 'Use Connect Instagram OAuth to add Instagram devices' });
  }
  if (provider === 'cloud' && (!req.body?.phoneNumberId || !req.body?.accessToken || !req.body?.verifyToken)) {
    return res.status(400).json({ error: 'Phone Number ID, access token, and webhook verify token are required for official devices' });
  }
  const id = 'device_' + Date.now();
  const device = createDevice(id, name, { provider, businessPhone: req.body?.businessPhone });
  if (provider === 'cloud') {
    saveDeviceCredential(id, {
      provider,
      phoneNumberId: req.body.phoneNumberId,
      businessAccountId: req.body.businessAccountId,
      accessToken: req.body.accessToken,
      appSecret: req.body.appSecret,
      verifyToken: req.body.verifyToken,
      businessPhone: req.body.businessPhone
    });
  }
  res.json({ success: true, device: { id: device.id, name: device.name, provider: device.provider, status: device.status } });
});

router.get('/:id/credentials', (req, res) => {
  const state = getWhatsAppState(req.params.id);
  if (!state) return res.status(404).json({ error: 'Device not found' });
  res.json(getDeviceCredential(req.params.id) || { provider: state.provider || 'web' });
});

router.put('/:id/credentials', (req, res) => {
  const state = getWhatsAppState(req.params.id);
  if (!state) return res.status(404).json({ error: 'Device not found' });
  if (getDeviceProvider(req.params.id) !== 'cloud') {
    return res.status(400).json({ error: 'Credentials are only configurable for official Meta Cloud API devices' });
  }
  res.json(saveDeviceCredential(req.params.id, { ...req.body, provider: 'cloud' }));
});

router.post('/:id/test-connection', async (req, res) => {
  try {
    const state = getWhatsAppState(req.params.id);
    if (!state) return res.status(404).json({ error: 'Device not found' });
    res.json(await testConnection(req.params.id));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.post('/:id/subscribe-webhook', async (req, res) => {
  try {
    const state = getWhatsAppState(req.params.id);
    if (!state) return res.status(404).json({ error: 'Device not found' });
    if (state.provider !== 'cloud') return res.status(400).json({ error: 'Webhook subscription is only available for official Meta Cloud API devices' });
    res.json(await subscribeWebhook(req.params.id));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.get('/:id/meta-debug', (req, res) => {
  const state = getWhatsAppState(req.params.id);
  if (!state) return res.status(404).json({ error: 'Device not found' });
  const credential = getDeviceCredential(req.params.id) || null;
  res.json({
    device: {
      id: state.id,
      name: state.name,
      provider: state.provider,
      status: state.status
    },
    credential: credential ? {
      provider: credential.provider,
      phoneNumberId: credential.phoneNumberId,
      businessAccountId: credential.businessAccountId,
      businessPhone: credential.businessPhone,
      hasAccessToken: Boolean(credential.accessToken),
      hasAppSecret: Boolean(credential.appSecret),
      hasVerifyToken: Boolean(credential.verifyToken)
    } : null
  });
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
    if (state.status === 'connected' && state.provider === 'web') {
      return res.json({ message: 'Already connected', status: state.status });
    }
    if (state.provider === 'cloud' || state.provider === 'instagram') {
      if (state.provider === 'cloud') {
        await testConnection(id);
        await subscribeWebhook(id);
      }
      await connectClient(id);
      return res.json({ message: 'Official API device enabled', status: 'connected' });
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
    const state = getWhatsAppState(id);
    if (state?.provider === 'cloud') {
      return res.json(state.info || null);
    }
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
