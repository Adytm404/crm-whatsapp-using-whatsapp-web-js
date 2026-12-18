// Billing API. Everything is scoped to the caller's workspace; money (balance,
// ledger, top-ups, invoices) is for workspace admins only, while the state and
// the feature locks (GET /status) are for everyone. Platform settings (Duitku
// credentials) and manual top-ups are for the platform owner. The Duitku
// callback is a separate public router (signature-verified, form-encoded).
const express = require('express');
const { requireAdmin, requirePlatformRole } = require('../middleware/auth');
const { getWorkspace } = require('../tenancy');
const { getBillingStatus, usageByDay, listLedger, listWorkspaceBalances } = require('../billing/status');
const topups = require('../billing/topups');
const { listNotifications, markRead } = require('../billing/notifications');
const { getBillingSettings, publicSettings, saveBillingSettings } = require('../billing/settings');
const { renderInvoice } = require('../billing/invoice');
const { BillingError } = require('../billing/account');
const { logSystemEvent } = require('../ops/systemLog');

function sendError(res, error) {
  const status = Number(error.status) || 500;
  if (status >= 500 && status !== 502 && status !== 503) console.error('[billing]', error);
  const body = { error: status >= 500 && status !== 502 && status !== 503 ? 'Internal server error' : error.message, code: error.code || null };
  if (error.minimum) body.minimum = error.minimum;
  res.status(status).json(body);
}

const router = express.Router();

// Billing state + feature locks (+ balance and estimate for admins).
router.get('/status', async (req, res) => {
  try {
    const status = await getBillingStatus(req.user.workspaceId, { isAdmin: req.user.role === 'admin' });
    if (!status) return res.status(404).json({ error: 'Workspace not found', code: 'NOT_FOUND' });
    res.json(status);
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/notifications', async (req, res) => {
  try {
    res.json(await listNotifications(req.user.workspaceId, { isAdmin: req.user.role === 'admin', limit: req.query.limit }));
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/notifications/read', async (req, res) => {
  try {
    await markRead(req.user.workspaceId, Array.isArray(req.body?.ids) ? req.body.ids : null);
    res.json({ success: true });
  } catch (error) {
    sendError(res, error);
  }
});

// ---------- Platform owner ----------

router.get('/platform-settings', requirePlatformRole('owner'), async (req, res) => {
  try {
    res.json(publicSettings(await getBillingSettings()));
  } catch (error) {
    sendError(res, error);
  }
});

router.put('/platform-settings', requirePlatformRole('owner'), async (req, res) => {
  try {
    res.json(publicSettings(await saveBillingSettings(req.body || {})));
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/platform/workspaces', requirePlatformRole('owner'), async (req, res) => {
  try {
    res.json(await listWorkspaceBalances());
  } catch (error) {
    sendError(res, error);
  }
});

// body: { workspaceId, amount, note }
router.post('/topups/manual', requirePlatformRole('owner'), async (req, res) => {
  try {
    const { workspaceId, amount, note } = req.body || {};
    if (!workspaceId) throw new BillingError('workspaceId is required');
    const topup = await topups.manualTopup({ workspaceId: String(workspaceId), amount, note, actor: req.user.email || req.user.id });
    res.status(201).json(topup);
  } catch (error) {
    sendError(res, error);
  }
});

// ---------- Workspace admins ----------

router.use(requireAdmin);

router.get('/usage', async (req, res) => {
  try {
    res.json(await usageByDay(req.user.workspaceId, req.query.days));
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/ledger', async (req, res) => {
  try {
    res.json(await listLedger(req.user.workspaceId, { limit: req.query.limit, before: req.query.before }));
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/payment-methods', async (req, res) => {
  try {
    res.json(await topups.listPaymentMethods(req.user.workspaceId, req.query.amount));
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/topups', async (req, res) => {
  try {
    res.json(await topups.listTopups(req.user.workspaceId, { limit: req.query.limit }));
  } catch (error) {
    sendError(res, error);
  }
});

// body: { amount, paymentMethod }
router.post('/topups', async (req, res) => {
  try {
    const workspace = await getWorkspace(req.user.workspaceId);
    const topup = await topups.createTopup({ workspace, user: req.user, amount: req.body?.amount, paymentMethod: req.body?.paymentMethod, promoCode: req.body?.promoCode });
    res.status(201).json(topup);
  } catch (error) {
    sendError(res, error);
  }
});

// The return page asks by Duitku's merchantOrderId; the answer comes only from our DB.
router.get('/topups/by-order/:merchantOrderId', async (req, res) => {
  try {
    const topup = await topups.getTopupByOrder(req.user.workspaceId, req.params.merchantOrderId);
    if (!topup) return res.status(404).json({ error: 'Top-up not found', code: 'NOT_FOUND' });
    res.json(topup);
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/topups/:id', async (req, res) => {
  try {
    const topup = await topups.getTopup(req.user.workspaceId, req.params.id);
    if (!topup) return res.status(404).json({ error: 'Top-up not found', code: 'NOT_FOUND' });
    res.json(topup);
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/invoices/:topupId', async (req, res) => {
  try {
    const topup = await topups.getTopup(req.user.workspaceId, req.params.topupId);
    if (!topup) return res.status(404).json({ error: 'Invoice not found', code: 'NOT_FOUND' });
    if (topup.status !== 'paid') return res.status(409).json({ error: 'An invoice is issued once the top-up is paid', code: 'NOT_PAID' });
    const workspace = await getWorkspace(req.user.workspaceId);
    res.type('html').set('Cache-Control', 'no-store').send(renderInvoice({ topup, workspace, billedTo: req.user.email }));
  } catch (error) {
    sendError(res, error);
  }
});

// ---------- Duitku callback (public) ----------

const callbackRouter = express.Router();
// Duitku posts application/x-www-form-urlencoded fields.
callbackRouter.post('/callback', express.urlencoded({ extended: false }), async (req, res) => {
  try {
    const { httpStatus, result } = await topups.handleCallback(req.body || {}, { ip: req.ip });
    if (httpStatus !== 200) {
      console.warn(`[billing] Duitku callback rejected (${result}) from ${req.ip}`);
      logSystemEvent('duitku', `Duitku callback rejected (${result})`, { level: 'warning', detail: req.ip });
    }
    res.status(httpStatus).type('text/plain').send(httpStatus === 200 ? 'OK' : 'Invalid request');
  } catch (error) {
    console.error('[billing] Duitku callback failed:', error);
    logSystemEvent('duitku', `Duitku callback failed: ${error.message}`);
    // Not a 200: Duitku retries, and the reconciliation job also catches it.
    res.status(500).type('text/plain').send('Error');
  }
});

module.exports = { router, callbackRouter };
