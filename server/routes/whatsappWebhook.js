// Public Meta webhook endpoint (no JWT). Configure it in the App Dashboard as
//   https://<your-domain>/api/whatsapp/webhook
// with the verify token from Settings → WhatsApp API. The same URL serves the
// WhatsApp Business Account, Page (Messenger) and Instagram webhook objects;
// handleWebhookPayload dispatches on payload.object.
const express = require('express');
const { getWaSettings } = require('../waSettings');
const { verifyWebhookSignature } = require('../whatsappCloud');
const { handleWebhookPayload } = require('../whatsapp');

const router = express.Router();

// Subscription handshake.
router.get('/', async (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  const { webhookVerifyToken } = await getWaSettings();

  if (mode === 'subscribe' && webhookVerifyToken && token === webhookVerifyToken) {
    return res.status(200).type('text/plain').send(String(challenge || ''));
  }
  return res.sendStatus(403);
});

router.post('/', async (req, res) => {
  const { appSecret } = await getWaSettings();
  if (!appSecret) {
    console.warn('[webhook] rejected: App Secret is not set in Settings → WhatsApp API, cannot verify X-Hub-Signature-256');
    return res.sendStatus(403);
  }
  if (!verifyWebhookSignature(req.rawBody, req.get('x-hub-signature-256'), appSecret)) {
    console.warn('[webhook] rejected: invalid X-Hub-Signature-256');
    return res.sendStatus(401);
  }

  // Acknowledge immediately; Meta retries deliveries that take too long.
  res.sendStatus(200);
  handleWebhookPayload(req.body).catch((error) => {
    console.error('[webhook] processing failed:', error);
  });
});

module.exports = router;
