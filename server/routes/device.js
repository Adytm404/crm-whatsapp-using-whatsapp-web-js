const express = require('express');
const {
  getWhatsAppState,
  getAllDevicesState,
  createDevice,
  deleteDevice,
  connectClient,
  connectEmbeddedSignup,
  connectMetaPage,
  listMetaPages,
  disconnectClient,
  verifyDevice
} = require('../whatsapp');
const { normalizeChannel } = require('../channels');
const { deleteAutoRespondersByDevice } = require('../autoResponder');
const { removeDeviceFromChatTemplates } = require('../chatTemplates');
const { deleteAiChatbotsByDevice } = require('../aiChatbots');
const { requireAdmin, requireActiveWorkspace } = require('../middleware/auth');
const { isDeviceInWorkspace } = require('../tenancy');
const { isFeatureEnabled, featureDisabledBody } = require('../ops/flags');

const router = express.Router();

// Every /:id route: the device must belong to the caller's workspace (404 otherwise).
router.param('id', async (req, res, next, id) => {
  try {
    if (!(await isDeviceInWorkspace(id, req.user?.workspaceId))) {
      return res.status(404).json({ error: 'Device not found', code: 'NOT_FOUND' });
    }
  } catch (error) {
    return next(error);
  }
  next();
});

function sendError(res, error) {
  const status = error.status || 500;
  if (status >= 500) console.error('[device]', error);
  res.status(status).json({ error: error.message, code: error.code || null });
}

// GET /api/device/list
router.get('/list', (req, res) => {
  res.json(getAllDevicesState(req.user.workspaceId));
});

// POST /api/device/create — body: { name, channel?: 'whatsapp' | 'messenger' | 'instagram' }
router.post('/create', requireAdmin, requireActiveWorkspace, async (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Name is required' });
  const channel = normalizeChannel(req.body?.channel);
  if (!channel) return res.status(400).json({ error: 'Channel must be whatsapp, messenger or instagram', code: 'VALIDATION' });
  // Instagram / Messenger can be switched off per workspace in Ops.
  if (channel !== 'whatsapp' && !(await isFeatureEnabled(req.user.workspaceId, channel))) return res.status(403).json(featureDisabledBody(channel));
  // Random suffix: two workspaces may create a number in the same millisecond.
  const id = `device_${Date.now()}${Math.floor(Math.random() * 1000).toString().padStart(3, '0')}`;
  const device = await createDevice(id, name, req.user.workspaceId, channel);
  res.json({ success: true, device: { id: device.id, name: device.name, status: device.status, channel: device.channel } });
});

// DELETE /api/device/:id
router.delete('/:id', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    await deleteAutoRespondersByDevice(id);
    await removeDeviceFromChatTemplates(id);
    await deleteAiChatbotsByDevice(id);
    // Connections keep device ids in a JSON column (no FK): clean them by hand.
    await require('../mcp/connections').removeDeviceFromServers(id);
    await deleteDevice(id);
    res.json({ success: true, message: 'Device deleted' });
  } catch (error) {
    sendError(res, error);
  }
});

// POST /api/device/:id/connect — manual credentials from the Meta App Dashboard
// body: { phoneNumberId, wabaId, accessToken }
router.post('/:id/connect', requireAdmin, requireActiveWorkspace, async (req, res) => {
  try {
    if (!getWhatsAppState(req.params.id)) return res.status(404).json({ error: 'Device not found' });
    const state = await connectClient(req.params.id, req.body || {});
    res.json({ success: true, state });
  } catch (error) {
    sendError(res, error);
  }
});

// POST /api/device/:id/embedded-signup — finish the Tech Provider onboarding
// body: { code, phoneNumberId, wabaId, pin? }
router.post('/:id/embedded-signup', requireAdmin, requireActiveWorkspace, async (req, res) => {
  try {
    if (!getWhatsAppState(req.params.id)) return res.status(404).json({ error: 'Device not found' });
    const state = await connectEmbeddedSignup(req.params.id, req.body || {});
    res.json({ success: true, state });
  } catch (error) {
    sendError(res, error);
  }
});

// POST /api/device/:id/connect-meta-page — Messenger / Instagram channels
// body: { channel, code? } (Facebook Login for Business) or { channel, pageAccessToken, pageId?, igUserId? } (manual),
//       then { channel, pageId } to pick a Page after a login that returned several.
// → { success, state } or { success: false, needsPageSelection: true, pages: [...] }
router.post('/:id/connect-meta-page', requireAdmin, requireActiveWorkspace, async (req, res) => {
  try {
    const channel = getWhatsAppState(req.params.id)?.channel;
    if (channel && channel !== 'whatsapp' && !(await isFeatureEnabled(req.user.workspaceId, channel))) return res.status(403).json(featureDisabledBody(channel));
    const result = await connectMetaPage(req.params.id, req.body || {});
    if (result.needsPageSelection) return res.json({ success: false, needsPageSelection: true, pages: result.pages });
    res.json({ success: true, state: result.state });
  } catch (error) {
    sendError(res, error);
  }
});

// GET /api/device/:id/meta-pages — Pages from the last Facebook login (no tokens)
router.get('/:id/meta-pages', requireAdmin, (req, res) => {
  try {
    res.json(listMetaPages(req.params.id));
  } catch (error) {
    sendError(res, error);
  }
});

// POST /api/device/:id/disconnect — forget the credentials, keep chat history
router.post('/:id/disconnect', requireAdmin, async (req, res) => {
  try {
    await disconnectClient(req.params.id, { keepHistory: true });
    res.json({ message: 'Disconnected successfully', status: 'disconnected' });
  } catch (error) {
    sendError(res, error);
  }
});

// POST /api/device/:id/refresh — re-read number info (quality, limits, name status)
router.post('/:id/refresh', requireAdmin, async (req, res) => {
  try {
    await verifyDevice(req.params.id);
    res.json(getWhatsAppState(req.params.id));
  } catch (error) {
    sendError(res, error);
  }
});

// GET /api/device/:id/info
router.get('/:id/info', (req, res) => {
  res.json(getWhatsAppState(req.params.id)?.info || null);
});

module.exports = router;
