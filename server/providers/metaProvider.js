const fs = require('fs');
const path = require('path');
const { getDeviceCredential } = require('../deviceCredentials');
const { normalizeAnyPhoneCandidate, formatPhoneNumber, extractDigits } = require('../phoneNumbers');

function getGraphBaseUrl() {
  const version = String(process.env.META_GRAPH_VERSION || 'v25.0').trim().replace(/^\/*/, '');
  return `https://graph.facebook.com/${version}`;
}

class MetaApiError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'MetaApiError';
    this.status = details.status;
    this.code = details.code;
    this.subcode = details.subcode;
    this.type = details.type;
    this.fbtraceId = details.fbtraceId;
    this.metaError = details.metaError;
  }
}

function requireCredential(deviceId) {
  const credential = getDeviceCredential(deviceId, { includeSecrets: true });
  if (!credential?.phoneNumberId || !credential?.accessToken) {
    throw new Error('Meta Cloud API credentials are incomplete');
  }
  return credential;
}

async function graphRequest(credential, pathName, options = {}) {
  const response = await fetch(`${getGraphBaseUrl()}${pathName}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${credential.accessToken}`,
      ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = data?.error || {};
    const suffix = [
      error.code ? `code=${error.code}` : null,
      error.error_subcode ? `subcode=${error.error_subcode}` : null,
      error.fbtrace_id ? `fbtrace_id=${error.fbtrace_id}` : null
    ].filter(Boolean).join(', ');
    throw new MetaApiError(`${error.message || `Meta API request failed (${response.status})`}${suffix ? ` (${suffix})` : ''}`, {
      status: response.status,
      code: error.code,
      subcode: error.error_subcode,
      type: error.type,
      fbtraceId: error.fbtrace_id,
      metaError: error
    });
  }
  return data;
}

async function graphBinaryRequest(credential, url) {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${credential.accessToken}` }
  });
  if (!response.ok) {
    let message = `Meta media download failed (${response.status})`;
    const data = await response.json().catch(() => null);
    if (data?.error?.message) message = data.error.message;
    throw new MetaApiError(message, {
      status: response.status,
      code: data?.error?.code,
      subcode: data?.error?.error_subcode,
      type: data?.error?.type,
      fbtraceId: data?.error?.fbtrace_id
    });
  }
  return Buffer.from(await response.arrayBuffer());
}

function normalizeCloudChatId(value) {
  const digits = extractDigits(value);
  if (!digits) throw new Error('Invalid WhatsApp number');
  return digits;
}

function buildCloudChat(number, name = '') {
  const phoneNumber = normalizeAnyPhoneCandidate(number) || extractDigits(number);
  return {
    id: phoneNumber,
    name: name || (phoneNumber ? `+${phoneNumber}` : String(number || '')),
    isGroup: false,
    phoneNumber,
    formattedPhoneNumber: formatPhoneNumber(phoneNumber),
    pipeline: null,
    unreadCount: 0,
    lastMessage: null,
    timestamp: 0,
    profilePic: null
  };
}

function buildTemplatePayload(to, input = {}) {
  const name = String(input.name || input.templateName || '').trim();
  const languageCode = String(input.language || input.languageCode || 'en_US').trim();
  if (!name) throw new Error('Template name is required');
  if (!languageCode) throw new Error('Template language is required');

  let components = Array.isArray(input.components) ? input.components : null;
  if (!components) {
    const bodyParameters = Array.isArray(input.bodyParameters) ? input.bodyParameters : [];
    components = bodyParameters.length > 0
      ? [{
          type: 'body',
          parameters: bodyParameters.map((value) => (
            typeof value === 'object' && value?.type ? value : { type: 'text', text: String(value ?? '') }
          ))
        }]
      : [];
  }

  return {
    messaging_product: 'whatsapp',
    to,
    type: 'template',
    template: {
      name,
      language: { code: languageCode },
      ...(components.length > 0 ? { components } : {})
    }
  };
}

async function testConnection(deviceId) {
  const credential = requireCredential(deviceId);
  const phone = await graphRequest(credential, `/${credential.phoneNumberId}?fields=id,display_phone_number,verified_name,quality_rating,platform_type`);
  return { ok: true, phoneNumber: phone };
}

async function subscribeWebhook(deviceId) {
  const credential = requireCredential(deviceId);
  if (!credential.businessAccountId) {
    throw new Error('WhatsApp Business Account ID is required to subscribe webhooks');
  }
  return graphRequest(credential, `/${credential.businessAccountId}/subscribed_apps`, { method: 'POST' });
}

async function startChat(_deviceId, number) {
  const chatId = normalizeCloudChatId(number);
  const chat = buildCloudChat(chatId);
  const { persistChatOnly } = require('../whatsapp');
  persistChatOnly(_deviceId, chat);
  return chat;
}

async function sendText(deviceId, chatId, text, options = {}) {
  const credential = requireCredential(deviceId);
  const to = normalizeCloudChatId(chatId);
  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'text',
    text: { preview_url: false, body: String(text || '') }
  };
  if (options.quotedMessageId) payload.context = { message_id: String(options.quotedMessageId) };
  const result = await graphRequest(credential, `/${credential.phoneNumberId}/messages`, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
  const messageId = result?.messages?.[0]?.id || `meta_${Date.now()}`;
  const { handleNormalizedIncomingMessage } = require('../whatsapp');
  await handleNormalizedIncomingMessage(deviceId, {
    id: messageId,
    chatId: to,
    from: credential.businessPhone || credential.phoneNumberId,
    to,
    fromMe: true,
    body: String(text || ''),
    timestamp: Math.floor(Date.now() / 1000),
    type: 'text',
    hasMedia: false,
    media: null,
    ack: 1,
    contactName: to,
    quotedMessage: options.quotedMessageId ? { id: String(options.quotedMessageId) } : null
  }, buildCloudChat(to), { runAutomation: false });
  return result;
}

async function sendTemplate(deviceId, chatId, templateInput = {}) {
  const credential = requireCredential(deviceId);
  const to = normalizeCloudChatId(chatId);
  const payload = buildTemplatePayload(to, templateInput);
  const result = await graphRequest(credential, `/${credential.phoneNumberId}/messages`, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
  const messageId = result?.messages?.[0]?.id || `meta_${Date.now()}`;
  const { handleNormalizedIncomingMessage } = require('../whatsapp');
  await handleNormalizedIncomingMessage(deviceId, {
    id: messageId,
    chatId: to,
    from: credential.businessPhone || credential.phoneNumberId,
    to,
    fromMe: true,
    body: `[Template] ${payload.template.name}`,
    timestamp: Math.floor(Date.now() / 1000),
    type: 'template',
    hasMedia: false,
    media: null,
    ack: 1,
    contactName: to,
    quotedMessage: null
  }, buildCloudChat(to), { runAutomation: false });
  return result;
}

function inferMediaType(mimetype) {
  if (/^image\//.test(mimetype)) return 'image';
  if (/^video\//.test(mimetype)) return 'video';
  if (/^audio\//.test(mimetype)) return 'audio';
  return 'document';
}

async function uploadMedia(credential, filePath, mimetype = '') {
  const content = fs.readFileSync(filePath);
  const blob = new Blob([content], mimetype ? { type: mimetype } : undefined);
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  if (mimetype) form.append('type', mimetype);
  form.append('file', blob, path.basename(filePath));
  return graphRequest(credential, `/${credential.phoneNumberId}/media`, { method: 'POST', body: form });
}

function extensionFromMimetype(mimetype) {
  const map = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'video/mp4': 'mp4',
    'audio/aac': 'aac',
    'audio/mp4': 'm4a',
    'audio/mpeg': 'mp3',
    'audio/ogg': 'ogg',
    'application/pdf': 'pdf'
  };
  return map[mimetype] || mimetype.split('/')[1]?.split(';')[0] || 'bin';
}

async function downloadMedia(deviceId, mediaId, fallback = {}) {
  const credential = requireCredential(deviceId);
  const metadata = fallback.url ? { url: fallback.url } : await graphRequest(credential, `/${mediaId}`);
  if (!metadata?.url) throw new Error('Meta media URL is missing');
  const content = await graphBinaryRequest(credential, metadata.url);
  const mimetype = metadata.mime_type || fallback.mimetype || 'application/octet-stream';
  const ext = extensionFromMimetype(mimetype);
  const filename = `${Date.now()}_${Math.random().toString(36).slice(2, 11)}.${ext}`;
  const mediaDir = path.join(__dirname, '..', 'media');
  if (!fs.existsSync(mediaDir)) fs.mkdirSync(mediaDir, { recursive: true });
  const filePath = path.join(mediaDir, filename);
  fs.writeFileSync(filePath, content);
  return {
    id: mediaId,
    mimetype,
    filename: fallback.filename || metadata.file_name || filename,
    url: `/media/${filename}`,
    sha256: metadata.sha256 || fallback.sha256 || null,
    size: metadata.file_size || null
  };
}

async function sendMedia(deviceId, chatId, filePath, options = {}) {
  const credential = requireCredential(deviceId);
  const to = normalizeCloudChatId(chatId);
  const mimetype = options.mimetype || '';
  const uploaded = await uploadMedia(credential, filePath, mimetype);
  const type = inferMediaType(mimetype || path.extname(filePath));
  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type,
    [type]: {
      id: uploaded.id,
      caption: options.caption || undefined,
      filename: type === 'document' ? path.basename(filePath) : undefined
    }
  };
  if (options.quotedMessageId) payload.context = { message_id: String(options.quotedMessageId) };
  const result = await graphRequest(credential, `/${credential.phoneNumberId}/messages`, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
  const messageId = result?.messages?.[0]?.id || `meta_${Date.now()}`;
  const { handleNormalizedIncomingMessage } = require('../whatsapp');
  await handleNormalizedIncomingMessage(deviceId, {
    id: messageId,
    chatId: to,
    from: credential.businessPhone || credential.phoneNumberId,
    to,
    fromMe: true,
    body: options.caption || '',
    timestamp: Math.floor(Date.now() / 1000),
    type,
    hasMedia: true,
    media: { filename: path.basename(filePath), mimetype: options.mimetype || '', url: null },
    ack: 1,
    contactName: to,
    quotedMessage: options.quotedMessageId ? { id: String(options.quotedMessageId) } : null
  }, buildCloudChat(to), { runAutomation: false });
  return result;
}

module.exports = { testConnection, subscribeWebhook, startChat, sendText, sendTemplate, sendMedia, buildCloudChat, downloadMedia };
