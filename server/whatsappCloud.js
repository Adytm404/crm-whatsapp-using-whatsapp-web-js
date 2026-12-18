// Thin client for the official WhatsApp Business Platform (Cloud API) on the
// Meta Graph API. Stateless: every call takes the phone number id / WABA id and
// the access token it should use, so one process can serve many client numbers.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getWaSettings } = require('./waSettings');

const GRAPH_HOST = 'https://graph.facebook.com';

class GraphApiError extends Error {
  constructor(message, { status, code, subcode, details, type, fbtraceId } = {}) {
    super(message);
    this.name = 'GraphApiError';
    this.status = status;
    this.code = code;
    this.subcode = subcode;
    this.details = details;
    this.type = type;
    this.fbtraceId = fbtraceId;
  }
}

async function graphUrl(pathname, query) {
  const version = (await getWaSettings()).graphApiVersion;
  const url = new URL(`${GRAPH_HOST}/${version}/${String(pathname).replace(/^\/+/, '')}`);
  for (const [key, value] of Object.entries(query || {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  }
  return url.toString();
}

async function parseGraphResponse(res) {
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }

  if (!res.ok || data?.error) {
    const err = data?.error || {};
    const details = err.error_data?.details || err.error_user_msg || null;
    const message = [err.message || `Graph API HTTP ${res.status}`, details].filter(Boolean).join(' — ');
    throw new GraphApiError(message, {
      status: res.status,
      code: err.code,
      subcode: err.error_subcode,
      details,
      type: err.type,
      fbtraceId: err.fbtrace_id
    });
  }
  return data;
}

async function graphRequest(pathname, { method = 'GET', token, query, json, form, absoluteUrl } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(json);
  } else if (form) {
    body = form;
  }
  const res = await fetch(absoluteUrl || await graphUrl(pathname, query), { method, headers, body });
  return parseGraphResponse(res);
}

// ---------- Phone numbers / onboarding ----------

const PHONE_INFO_FIELDS = [
  'display_phone_number',
  'verified_name',
  'quality_rating',
  'code_verification_status',
  'name_status',
  'platform_type',
  'throughput',
  'whatsapp_business_manager_messaging_limit',
  'status'
].join(',');

async function getPhoneNumberInfo(phoneNumberId, token) {
  try {
    return await graphRequest(phoneNumberId, { token, query: { fields: PHONE_INFO_FIELDS } });
  } catch (error) {
    // Some fields are not available on every API version — retry with the core set.
    if (error.code === 100) {
      return graphRequest(phoneNumberId, { token, query: { fields: 'display_phone_number,verified_name,quality_rating' } });
    }
    throw error;
  }
}

async function listWabaPhoneNumbers(wabaId, token) {
  const data = await graphRequest(`${wabaId}/phone_numbers`, { token, query: { fields: 'id,display_phone_number,verified_name' } });
  return Array.isArray(data?.data) ? data.data : [];
}

// Embedded Signup returns a short-lived code; trade it for a business
// integration system user token scoped to the client's WABA.
async function exchangeCodeForToken(code) {
  const { appId, appSecret } = await getWaSettings();
  if (!appId || !appSecret) throw new Error('Meta App ID and App Secret must be set in Settings → WhatsApp API');
  const data = await graphRequest('oauth/access_token', {
    query: { client_id: appId, client_secret: appSecret, code }
  });
  if (!data?.access_token) throw new Error('Meta did not return an access token');
  return data.access_token;
}

async function subscribeAppToWaba(wabaId, token) {
  return graphRequest(`${wabaId}/subscribed_apps`, { method: 'POST', token });
}

async function registerPhoneNumber(phoneNumberId, token, pin) {
  return graphRequest(`${phoneNumberId}/register`, {
    method: 'POST',
    token,
    json: { messaging_product: 'whatsapp', pin: String(pin) }
  });
}

// ---------- Messages ----------

function withContext(payload, replyToMessageId) {
  if (replyToMessageId) payload.context = { message_id: replyToMessageId };
  return payload;
}

// `to` is either a phone number (string) or an address object: { to: '<phone>' }
// or { recipient: '<BSUID>' } for users who hide their number behind a username.
async function sendMessage(phoneNumberId, token, payload) {
  const { to, ...rest } = payload;
  const address = to && typeof to === 'object' ? to : { to };
  const data = await graphRequest(`${phoneNumberId}/messages`, {
    method: 'POST',
    token,
    json: { messaging_product: 'whatsapp', recipient_type: 'individual', ...address, ...rest }
  });
  const id = data?.messages?.[0]?.id;
  if (!id) throw new Error('Cloud API accepted the request but returned no message id');
  return { id, waId: data?.contacts?.[0]?.wa_id || null, raw: data };
}

function sendText(phoneNumberId, token, to, body, { replyTo, previewUrl = true } = {}) {
  return sendMessage(phoneNumberId, token, withContext({
    to,
    type: 'text',
    text: { body: String(body), preview_url: previewUrl }
  }, replyTo));
}

function mediaKindForMime(mimetype) {
  const mime = String(mimetype || '').toLowerCase();
  if (mime === 'image/webp') return 'sticker';
  if (mime === 'image/jpeg' || mime === 'image/png') return 'image';
  if (mime === 'video/mp4' || mime === 'video/3gpp') return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'document';
}

function sendMedia(phoneNumberId, token, to, { kind, mediaId, link, caption, filename, replyTo }) {
  const object = mediaId ? { id: mediaId } : { link };
  if (caption && ['image', 'video', 'document'].includes(kind)) object.caption = caption;
  if (filename && kind === 'document') object.filename = filename;
  return sendMessage(phoneNumberId, token, withContext({ to, type: kind, [kind]: object }, replyTo));
}

function sendTemplate(phoneNumberId, token, to, { name, language, components }) {
  const template = { name, language: { code: language } };
  if (Array.isArray(components) && components.length > 0) template.components = components;
  return sendMessage(phoneNumberId, token, { to, type: 'template', template });
}

// Marks an inbound message (and everything before it) as read. With `typing`
// the contact also sees a typing indicator until we reply (max ~25s).
async function markRead(phoneNumberId, token, messageId, { typing = false } = {}) {
  const json = { messaging_product: 'whatsapp', status: 'read', message_id: messageId };
  if (typing) json.typing_indicator = { type: 'text' };
  return graphRequest(`${phoneNumberId}/messages`, { method: 'POST', token, json });
}

// ---------- Media ----------

async function uploadMedia(phoneNumberId, token, filePath, mimetype, filename) {
  const blob = await fs.openAsBlob(filePath, { type: mimetype || 'application/octet-stream' });
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', mimetype || 'application/octet-stream');
  form.append('file', blob, filename || path.basename(filePath));
  const data = await graphRequest(`${phoneNumberId}/media`, { method: 'POST', token, form });
  if (!data?.id) throw new Error('Media upload returned no id');
  return data.id;
}

async function downloadMedia(mediaId, token) {
  const meta = await graphRequest(mediaId, { token });
  if (!meta?.url) throw new Error('Media URL not available');
  const res = await fetch(meta.url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Media download failed: HTTP ${res.status}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  return { buffer, mimetype: meta.mime_type || res.headers.get('content-type') || 'application/octet-stream', fileSize: meta.file_size };
}

// ---------- Templates ----------

// Example media for a template header goes through the Resumable Upload API and
// yields a handle ("h") that the template's example.header_handle refers to.
async function uploadTemplateExample(appId, token, filePath, mimetype, filename) {
  const size = fs.statSync(filePath).size;
  const session = await graphRequest(`${appId}/uploads`, {
    method: 'POST',
    token,
    query: { file_name: filename || path.basename(filePath), file_length: size, file_type: mimetype }
  });
  if (!session?.id) throw new Error('Meta did not open an upload session');
  const res = await fetch(await graphUrl(session.id), {
    method: 'POST',
    headers: { Authorization: `OAuth ${token}`, file_offset: '0' },
    body: fs.readFileSync(filePath)
  });
  const data = await parseGraphResponse(res);
  if (!data?.h) throw new Error('Meta returned no upload handle');
  return data.h;
}

async function listTemplates(wabaId, token) {
  const results = [];
  let next = null;
  let page = 0;
  do {
    const data = next
      ? await graphRequest(null, { token, absoluteUrl: next })
      : await graphRequest(`${wabaId}/message_templates`, {
        token,
        query: { fields: 'id,name,language,status,category,parameter_format,components,rejected_reason,quality_score', limit: 100 }
      });
    results.push(...(Array.isArray(data?.data) ? data.data : []));
    next = data?.paging?.next || null;
    page += 1;
  } while (next && page < 20);
  return results;
}

function createTemplate(wabaId, token, payload) {
  return graphRequest(`${wabaId}/message_templates`, { method: 'POST', token, json: payload });
}

function deleteTemplate(wabaId, token, name, templateId) {
  return graphRequest(`${wabaId}/message_templates`, {
    method: 'DELETE',
    token,
    query: { name, hsm_id: templateId }
  });
}

// ---------- Webhooks ----------

function verifyWebhookSignature(rawBody, signatureHeader, appSecret) {
  if (!appSecret || !rawBody || !signatureHeader) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const a = Buffer.from(String(signatureHeader));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = {
  GraphApiError,
  graphRequest,
  getPhoneNumberInfo,
  listWabaPhoneNumbers,
  exchangeCodeForToken,
  subscribeAppToWaba,
  registerPhoneNumber,
  sendText,
  sendMedia,
  sendTemplate,
  markRead,
  mediaKindForMime,
  uploadMedia,
  downloadMedia,
  listTemplates,
  createTemplate,
  uploadTemplateExample,
  deleteTemplate,
  verifyWebhookSignature
};
