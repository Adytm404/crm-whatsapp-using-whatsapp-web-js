const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { findMetaCredentialByPhoneNumberId, findInstagramCredentialByAccountId } = require('../deviceCredentials');
const { handleNormalizedIncomingMessage, updateMessageAckFromProvider } = require('../whatsapp');
const { formatPhoneNumber, normalizeAnyPhoneCandidate } = require('../phoneNumbers');
const { toInternalChatId } = require('../providers/instagramProvider');
const { downloadMedia } = require('../providers/metaProvider');

const router = express.Router();

function logWebhook(message, details = null) {
  const line = `[${new Date().toISOString()}] ${message}${details ? ` ${JSON.stringify(details)}` : ''}`;
  if (details) {
    console.log(`[meta:webhook] ${message}`, details);
  } else {
    console.log(`[meta:webhook] ${message}`);
  }
  try {
    const dataDir = path.join(__dirname, '..', 'data');
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
    fs.appendFileSync(path.join(dataDir, 'meta-webhook.log'), `${line}\n`);
  } catch (_error) {}
}

function extractText(message) {
  if (message.type === 'text') return message.text?.body || '';
  if (message.type === 'button') return message.button?.text || message.button?.payload || '';
  if (message.type === 'interactive') {
    return message.interactive?.button_reply?.title || message.interactive?.list_reply?.title || '';
  }
  return message[message.type]?.caption || '';
}

function mapStatusToAck(status) {
  if (status === 'read') return 3;
  if (status === 'delivered') return 2;
  if (status === 'sent') return 1;
  if (status === 'failed') return -1;
  return 0;
}

function shouldRequireSignature() {
  return String(process.env.META_WEBHOOK_REQUIRE_SIGNATURE || '').toLowerCase() === 'true';
}

function verifySignature(rawBody, appSecret, signatureHeader) {
  if (!rawBody || !appSecret || !signatureHeader?.startsWith('sha256=')) return false;
  const expected = crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const received = signatureHeader.slice('sha256='.length);
  const expectedBuffer = Buffer.from(expected, 'hex');
  const receivedBuffer = Buffer.from(received, 'hex');
  return expectedBuffer.length === receivedBuffer.length && crypto.timingSafeEqual(expectedBuffer, receivedBuffer);
}

async function resolveCloudMedia(deviceId, type, message) {
  if (!['image', 'video', 'audio', 'document', 'sticker'].includes(type)) return null;
  const source = message[type] || {};
  const mediaId = source.id;
  if (!mediaId) return null;
  const fallback = {
    mimetype: source.mime_type || '',
    filename: source.filename || '',
    sha256: source.sha256 || null,
    url: source.url || source.static_url || null
  };
  try {
    return await downloadMedia(deviceId, mediaId, fallback);
  } catch (error) {
    console.warn(`Could not download Meta media ${mediaId}:`, error.message);
    return { id: mediaId, mimetype: fallback.mimetype, filename: fallback.filename, url: null, downloadError: error.message };
  }
}

function getFirstCloudCredential(body) {
  if (body?.field && body?.value) {
    const phoneNumberId = body.value?.metadata?.phone_number_id;
    return phoneNumberId ? findMetaCredentialByPhoneNumberId(phoneNumberId, { includeSecrets: true }) : null;
  }

  for (const entry of body?.entry || []) {
    for (const change of entry.changes || []) {
      const phoneNumberId = change.value?.metadata?.phone_number_id;
      if (!phoneNumberId) continue;
      const credential = findMetaCredentialByPhoneNumberId(phoneNumberId, { includeSecrets: true });
      if (credential?.deviceId) return credential;
    }
  }
  return null;
}

function getWebhookChanges(body) {
  if (body?.field && body?.value) {
    return [{ field: body.field, value: body.value }];
  }

  return (body?.entry || []).flatMap((entry) => entry.changes || []);
}

async function handleInstagramEntry(entry) {
  for (const event of entry.messaging || []) {
    const recipientId = String(event.recipient?.id || entry.id || '').trim();
    const senderId = String(event.sender?.id || '').trim();
    const message = event.message || {};
    if (!recipientId || !senderId || !message.mid) continue;

    const credential = findInstagramCredentialByAccountId(recipientId, { includeSecrets: true });
    if (!credential?.deviceId) continue;
    const chatId = toInternalChatId(senderId);
    await handleNormalizedIncomingMessage(credential.deviceId, {
      id: message.mid,
      chatId,
      from: chatId,
      to: credential.instagramAccountId,
      fromMe: false,
      body: message.text || '',
      timestamp: Number(event.timestamp) ? Math.floor(Number(event.timestamp) / 1000) : Math.floor(Date.now() / 1000),
      type: message.attachments?.length ? 'media' : 'text',
      hasMedia: Boolean(message.attachments?.length),
      media: message.attachments?.[0] || null,
      ack: 0,
      contactName: chatId,
      quotedMessage: message.reply_to?.mid ? { id: message.reply_to.mid } : null
    }, {
      id: chatId,
      name: chatId,
      isGroup: false,
      phoneNumber: null,
      formattedPhoneNumber: null
    });
  }
}

router.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  logWebhook('verify request', { mode, hasToken: Boolean(token), hasChallenge: Boolean(challenge) });
  if (mode !== 'subscribe' || !token) {
    logWebhook('verify rejected: invalid mode/token');
    return res.sendStatus(403);
  }
  if (process.env.META_WEBHOOK_VERIFY_TOKEN && token === process.env.META_WEBHOOK_VERIFY_TOKEN) {
    logWebhook('verify accepted by global token');
    return res.status(200).send(challenge);
  }
  // Meta only sends the verify token, not phone_number_id, during verification.
  // Accept any saved verify token so each official device can use its own token.
  const { db } = require('../db');
  const row = db.prepare('SELECT 1 FROM device_credentials WHERE verify_token = ? LIMIT 1').get(token);
  if (!row) {
    logWebhook('verify rejected: token not found');
    return res.sendStatus(403);
  }
  logWebhook('verify accepted by device token');
  res.status(200).send(challenge);
});

router.post('/webhook', async (req, res) => {
  const body = req.body || {};
  logWebhook('POST received', {
    object: body?.object || null,
    field: body?.field || null,
    entries: Array.isArray(body?.entry) ? body.entry.length : 0,
    hasSignature: Boolean(req.get('x-hub-signature-256')),
    hasRawBody: Boolean(req.rawBody?.length)
  });
  if (body?.object !== 'instagram') {
    const credential = getFirstCloudCredential(body);
    if (credential?.appSecret) {
      const ok = verifySignature(req.rawBody, credential.appSecret, req.get('x-hub-signature-256'));
      logWebhook(ok ? 'signature valid' : 'signature invalid', { deviceId: credential.deviceId, phoneNumberId: credential.phoneNumberId });
      if (!ok) return res.sendStatus(403);
    } else if (shouldRequireSignature()) {
      logWebhook('signature rejected: required but no credential appSecret matched');
      return res.sendStatus(403);
    } else {
      logWebhook('signature skipped', { reason: credential ? 'device appSecret empty' : 'credential not found before processing' });
    }
  }

  res.sendStatus(200);

  try {
    if (body?.object === 'instagram') {
      for (const entry of body.entry || []) {
        await handleInstagramEntry(entry);
      }
      return;
    }

    for (const change of getWebhookChanges(body)) {
        const value = change.value || {};
        const phoneNumberId = value.metadata?.phone_number_id;
        logWebhook('change received', {
          field: change.field || null,
          phoneNumberId: phoneNumberId || null,
          displayPhoneNumber: value.metadata?.display_phone_number || null,
          messages: Array.isArray(value.messages) ? value.messages.length : 0,
          statuses: Array.isArray(value.statuses) ? value.statuses.length : 0
        });
        if (!phoneNumberId) {
          logWebhook('change skipped: missing phone_number_id');
          continue;
        }

        const credential = findMetaCredentialByPhoneNumberId(phoneNumberId, { includeSecrets: true });
        if (!credential?.deviceId) {
          logWebhook('change skipped: credential not found', { phoneNumberId });
          continue;
        }
        logWebhook('credential found', { phoneNumberId, deviceId: credential.deviceId });
        const contactByWaId = new Map((value.contacts || []).map((contact) => [contact.wa_id, contact]));

        for (const message of value.messages || []) {
          const from = normalizeAnyPhoneCandidate(message.from) || message.from;
          const contact = contactByWaId.get(message.from);
          const contactName = contact?.profile?.name || from;
          const type = message.type || 'unknown';
          const media = await resolveCloudMedia(credential.deviceId, type, message);
          logWebhook('saving message', {
            deviceId: credential.deviceId,
            id: message.id,
            from,
            type,
            body: extractText(message).slice(0, 120)
          });

          const saved = await handleNormalizedIncomingMessage(credential.deviceId, {
            id: message.id,
            chatId: from,
            from,
            to: credential.businessPhone || credential.phoneNumberId,
            fromMe: false,
            body: extractText(message),
            timestamp: Number(message.timestamp) || Math.floor(Date.now() / 1000),
            type,
            hasMedia: Boolean(media),
            media,
            ack: 0,
            contactName,
            quotedMessage: message.context?.id ? { id: message.context.id } : null
          }, {
            id: from,
            name: contactName,
            isGroup: false,
            phoneNumber: from,
            formattedPhoneNumber: formatPhoneNumber(from)
          });
          logWebhook(saved ? 'message saved' : 'message not saved', { deviceId: credential.deviceId, chatId: from, id: message.id });
        }

        for (const status of value.statuses || []) {
          const chatId = normalizeAnyPhoneCandidate(status.recipient_id) || status.recipient_id;
          if (status.status === 'failed' && status.errors?.length) {
            console.warn('Meta message failed:', JSON.stringify({ deviceId: credential.deviceId, messageId: status.id, errors: status.errors }));
          }
          updateMessageAckFromProvider(credential.deviceId, status.id, chatId, mapStatusToAck(status.status));
        }
    }
  } catch (error) {
    console.error('Error processing Meta webhook:', error.message);
  }
});

module.exports = router;
