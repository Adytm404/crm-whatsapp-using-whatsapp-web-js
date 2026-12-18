// Channel registry. A device is one channel account: a WhatsApp number, a
// Facebook Page (Messenger) or an Instagram professional account linked to a
// Page. The core (whatsapp.js) keeps chats, automations and the 24-hour window
// channel-neutral and sends through the device's adapter.
//
// Adapter contract:
//   channel, label, chatSuffix, defaultContactName, webhookObject
//   capabilities: { templates, broadcast, optOutKeywords, humanAgentTag, startChat }
//   verify(credentials) → raw account info (stored as phone_info_json / channel_info_json)
//   parseWebhook(payload) → [{ deviceLookup, messages[], echoes[], statuses[], reactions[], deletions[] }]
//   sendText(credentials, recipient, text, { replyTo?, tag? }) → { id, extraIds[] }
//   sendMedia(credentials, recipient, file, { caption?, replyTo?, tag? }) → { id, kind, extraIds[] }
//   markSeen(credentials, target, { typing? })
//   fetchProfile(credentials, userId) → { name, username, profilePic } | null
//   subscribe(credentials) / unsubscribe(credentials) — webhook subscription for the account
const whatsapp = require('./whatsapp');
const messenger = require('./messenger');
const instagram = require('./instagram');

const ADAPTERS = { whatsapp, messenger, instagram };
const CHANNELS = Object.keys(ADAPTERS);
const PAGE_CHANNELS = ['messenger', 'instagram'];

function normalizeChannel(value) {
  const channel = String(value || 'whatsapp').trim().toLowerCase();
  if (channel === 'facebook') return 'messenger';
  return CHANNELS.includes(channel) ? channel : null;
}

function getAdapter(channel) {
  return ADAPTERS[normalizeChannel(channel) || 'whatsapp'];
}

function adapterForWebhookObject(object) {
  return Object.values(ADAPTERS).find((adapter) => adapter.webhookObject === object) || null;
}

// Chat id suffix → channel (old rows have no channel column value of their own).
function channelForChatId(chatId) {
  const id = String(chatId || '');
  if (id.endsWith('@fb')) return 'messenger';
  if (id.endsWith('@ig')) return 'instagram';
  return 'whatsapp';
}

module.exports = { CHANNELS, PAGE_CHANNELS, getAdapter, normalizeChannel, adapterForWebhookObject, channelForChatId };
