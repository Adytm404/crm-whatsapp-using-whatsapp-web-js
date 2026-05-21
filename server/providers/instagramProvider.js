const { getDeviceCredential } = require('../deviceCredentials');

const GRAPH_BASE_URL = 'https://graph.facebook.com/v20.0';

function requireCredential(deviceId) {
  const credential = getDeviceCredential(deviceId, { includeSecrets: true });
  if (!credential?.instagramAccountId || !credential?.accessToken) {
    throw new Error('Instagram credentials are incomplete');
  }
  return credential;
}

async function graphRequest(credential, pathName, options = {}) {
  const response = await fetch(`${GRAPH_BASE_URL}${pathName}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${credential.accessToken}`,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error?.message || `Instagram API request failed (${response.status})`);
  }
  return data;
}

function normalizeIgChatId(value) {
  const raw = String(value || '').trim();
  if (!raw) throw new Error('Invalid Instagram recipient');
  return raw.startsWith('ig:') ? raw.slice(3) : raw;
}

function toInternalChatId(value) {
  const raw = normalizeIgChatId(value);
  return `ig:${raw}`;
}

async function testConnection(deviceId) {
  const credential = requireCredential(deviceId);
  return graphRequest(credential, `/${credential.instagramAccountId}?fields=id,username,name`);
}

async function startChat() {
  throw new Error('Starting new Instagram chats is not supported. Reply to an existing DM from Inbox.');
}

async function sendText(deviceId, chatId, text) {
  const credential = requireCredential(deviceId);
  const recipientId = normalizeIgChatId(chatId);
  const result = await graphRequest(credential, `/${credential.instagramAccountId}/messages`, {
    method: 'POST',
    body: JSON.stringify({
      recipient: { id: recipientId },
      message: { text: String(text || '') }
    })
  });

  const { handleNormalizedIncomingMessage } = require('../whatsapp');
  const internalChatId = toInternalChatId(recipientId);
  await handleNormalizedIncomingMessage(deviceId, {
    id: result?.message_id || result?.id || `ig_${Date.now()}`,
    chatId: internalChatId,
    from: credential.instagramAccountId,
    to: internalChatId,
    fromMe: true,
    body: String(text || ''),
    timestamp: Math.floor(Date.now() / 1000),
    type: 'text',
    hasMedia: false,
    media: null,
    ack: 1,
    contactName: internalChatId,
    quotedMessage: null
  }, {
    id: internalChatId,
    name: internalChatId,
    isGroup: false,
    phoneNumber: null,
    formattedPhoneNumber: null
  }, { runAutomation: false });

  return result;
}

async function sendMedia() {
  throw new Error('Instagram media replies are not supported yet');
}

module.exports = {
  testConnection,
  startChat,
  sendText,
  sendMedia,
  toInternalChatId
};
