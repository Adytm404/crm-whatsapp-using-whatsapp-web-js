// WhatsApp Cloud API adapter: a thin wrapper over whatsappCloud.js so the core
// can send through `getAdapter(device.channel)`. Inbound WhatsApp webhooks are
// still parsed by the core (whatsapp.js handleWebhookPayload): that path
// carries contacts, BSUIDs, coexistence history and template events, and was
// left untouched on purpose.
// Credentials: { phoneNumberId, wabaId, accessToken }.
const path = require('path');
const cloud = require('../whatsappCloud');

async function sendText(credentials, to, text, { replyTo } = {}) {
  const { id } = await cloud.sendText(credentials.phoneNumberId, credentials.accessToken, to, text, { replyTo });
  return { id, extraIds: [] };
}

async function sendMedia(credentials, to, file, { caption, replyTo } = {}) {
  const mimetype = file.mimetype || 'application/octet-stream';
  const filename = file.originalname || path.basename(file.path);
  const kind = cloud.mediaKindForMime(mimetype);
  const mediaId = await cloud.uploadMedia(credentials.phoneNumberId, credentials.accessToken, file.path, mimetype, filename);
  const { id } = await cloud.sendMedia(credentials.phoneNumberId, credentials.accessToken, to, { kind, mediaId, caption, filename, replyTo });
  return { id, kind, extraIds: [] };
}

function sendTemplate(credentials, to, template) {
  return cloud.sendTemplate(credentials.phoneNumberId, credentials.accessToken, to, template);
}

// WhatsApp marks a message (not a person) read; `messageId` is the latest inbound one.
function markSeen(credentials, messageId, { typing = false } = {}) {
  return cloud.markRead(credentials.phoneNumberId, credentials.accessToken, messageId, { typing });
}

module.exports = {
  channel: 'whatsapp',
  label: 'WhatsApp',
  chatSuffix: '@c.us',
  defaultContactName: 'WhatsApp user',
  webhookObject: 'whatsapp_business_account',
  capabilities: { templates: true, broadcast: true, optOutKeywords: true, humanAgentTag: false, startChat: true },
  verify: (credentials) => cloud.getPhoneNumberInfo(credentials.phoneNumberId, credentials.accessToken),
  // Raw pass-through: the core handles WhatsApp changes itself.
  parseWebhook: (payload) => (payload?.entry || []).flatMap((entry) => (entry.changes || []).map((change) => ({
    deviceLookup: { channel: 'whatsapp', phoneNumberId: change.value?.metadata?.phone_number_id || null, wabaId: entry.id },
    field: change.field,
    value: change.value || {}
  }))),
  sendText,
  sendMedia,
  sendTemplate,
  markSeen,
  // Names come with the webhook's `contacts`; there is no profile lookup.
  fetchProfile: async () => null,
  subscribe: (credentials) => (credentials.wabaId ? cloud.subscribeAppToWaba(credentials.wabaId, credentials.accessToken) : null),
  unsubscribe: (credentials) => (credentials.wabaId
    ? cloud.graphRequest(`${credentials.wabaId}/subscribed_apps`, { method: 'DELETE', token: credentials.accessToken })
    : null)
};
