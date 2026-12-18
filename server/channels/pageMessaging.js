// Shared Graph API plumbing for the two Page-based channels: Facebook Messenger
// and Instagram DM (Instagram professional account linked to a Facebook Page,
// "Jalur A" in docs/plan-instagram-facebook.md). Both use the Messenger
// Platform Send API on the Page (POST /{page-id}/messages with a Page access
// token) and deliver webhooks as entry[].messaging[] events.
//
// Stateless like whatsappCloud.js: every call takes the credentials it should use.
const fs = require('fs');
const path = require('path');
const { graphRequest } = require('../whatsappCloud');

// Files under uploads/ and media/ are served publicly; Meta fetches attachments from this origin.
const PUBLIC_BASE_URL = String(process.env.PUBLIC_BASE_URL || 'https://crm.zenhosta.com').replace(/\/+$/, '');
const SERVER_DIR = path.join(__dirname, '..');
const PUBLIC_DIRS = [['uploads', path.join(SERVER_DIR, 'uploads')], ['media', path.join(SERVER_DIR, 'media')]];

const HUMAN_AGENT_WINDOW_SECONDS = 7 * 24 * 60 * 60;

// Our own validation errors (as opposed to Meta's GraphApiError): `status` goes straight to the HTTP response.
class ChannelError extends Error {
  constructor(message, code, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function publicUrlFor(filePath) {
  if (!filePath) return null;
  const absolute = path.resolve(filePath);
  for (const [prefix, dir] of PUBLIC_DIRS) {
    const relative = path.relative(dir, absolute);
    if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
      return `${PUBLIC_BASE_URL}/${prefix}/${relative.split(path.sep).map(encodeURIComponent).join('/')}`;
    }
  }
  return null;
}

// Messenger: image | video | audio | file. Instagram accepts the same names
// (file = PDF only).
function attachmentTypeForMime(mimetype) {
  const mime = String(mimetype || '').toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'file';
}

// Long texts (AI replies) are split: Messenger caps a text message at 2000
// characters, Instagram at 1000 bytes.
function splitText(text, { maxChars, maxBytes }) {
  const parts = [];
  let rest = String(text || '');
  const fits = (s) => (!maxChars || s.length <= maxChars) && (!maxBytes || Buffer.byteLength(s, 'utf8') <= maxBytes);
  while (rest && !fits(rest)) {
    let cut = Math.min(rest.length, maxChars || rest.length);
    while (cut > 1 && !fits(rest.slice(0, cut))) cut = Math.floor(cut * 0.9);
    // Prefer to break on a paragraph, line or word boundary.
    const window = rest.slice(0, cut);
    const boundary = Math.max(window.lastIndexOf('\n\n'), window.lastIndexOf('\n'), window.lastIndexOf(' '));
    if (boundary > cut * 0.5) cut = boundary;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts.filter(Boolean);
}

async function postMessage(credentials, json) {
  const data = await graphRequest(`${credentials.pageId}/messages`, { method: 'POST', token: credentials.accessToken, json });
  const id = data?.message_id;
  if (!id) throw new Error('Meta accepted the request but returned no message id');
  return { id, raw: data };
}

// `tag` = 'HUMAN_AGENT' for a manual reply outside the 24-hour window (needs
// Meta's Human Agent approval). Otherwise a plain RESPONSE.
function envelope(channel, recipientId, { tag } = {}) {
  const json = { recipient: { id: String(recipientId) } };
  if (tag) {
    json.messaging_type = 'MESSAGE_TAG';
    json.tag = tag;
  } else if (channel === 'messenger') {
    // Instagram's own samples leave messaging_type out; Messenger requires it.
    json.messaging_type = 'RESPONSE';
  }
  return json;
}

function createPageMessaging(channel, { maxChars, maxBytes }) {
  async function sendText(credentials, recipientId, text, options = {}) {
    const parts = splitText(text, { maxChars, maxBytes });
    if (parts.length === 0) throw new ChannelError('Message is empty', 'VALIDATION');
    const ids = [];
    for (const part of parts) {
      const { id } = await postMessage(credentials, { ...envelope(channel, recipientId, options), message: { text: part } });
      ids.push(id);
    }
    return { id: ids[0], extraIds: ids.slice(1) };
  }

  // Messenger attachment upload API: used when the file has no public URL.
  async function uploadAttachment(credentials, type, filePath, mimetype, filename) {
    const blob = await fs.openAsBlob(filePath, { type: mimetype || 'application/octet-stream' });
    const form = new FormData();
    form.append('message', JSON.stringify({ attachment: { type, payload: { is_reusable: true } } }));
    form.append('filedata', blob, filename || path.basename(filePath));
    const data = await graphRequest(`${credentials.pageId}/message_attachments`, { method: 'POST', token: credentials.accessToken, form });
    if (!data?.attachment_id) throw new Error('Attachment upload returned no attachment_id');
    return data.attachment_id;
  }

  // file = { path, mimetype, originalname }. A caption goes out as a separate
  // text message (attachments carry no caption on these channels).
  async function sendMedia(credentials, recipientId, file, { caption, tag } = {}) {
    const type = attachmentTypeForMime(file.mimetype);
    if (channel === 'instagram' && type === 'file' && !/pdf/i.test(String(file.mimetype || ''))) {
      throw new ChannelError('Instagram only accepts images, videos, audio and PDF files', 'UNSUPPORTED_MEDIA');
    }
    const url = publicUrlFor(file.path);
    let payload;
    if (url) {
      payload = channel === 'messenger' ? { url, is_reusable: true } : { url };
    } else if (channel === 'messenger') {
      payload = { attachment_id: await uploadAttachment(credentials, type, file.path, file.mimetype, file.originalname) };
    } else {
      throw new ChannelError(`Instagram fetches attachments by URL, and this file is not under ${PUBLIC_BASE_URL}/uploads`, 'MEDIA_NOT_PUBLIC');
    }
    const { id } = await postMessage(credentials, { ...envelope(channel, recipientId, { tag }), message: { attachment: { type, payload } } });
    const extraIds = [];
    if (caption && String(caption).trim()) {
      const sent = await sendText(credentials, recipientId, caption, { tag });
      extraIds.push(sent.id, ...sent.extraIds);
    }
    return { id, kind: type === 'file' ? 'document' : type, extraIds, url };
  }

  // sender_action: mark_seen, typing_on (one action per request).
  async function senderAction(credentials, recipientId, action) {
    return graphRequest(`${credentials.pageId}/messages`, {
      method: 'POST',
      token: credentials.accessToken,
      json: { recipient: { id: String(recipientId) }, sender_action: action }
    });
  }

  async function markSeen(credentials, recipientId, { typing = false } = {}) {
    await senderAction(credentials, recipientId, 'mark_seen');
    if (typing) await senderAction(credentials, recipientId, 'typing_on');
  }

  return { sendText, sendMedia, markSeen, senderAction };
}

// ---------- Webhooks ----------

function toSeconds(ms) {
  const n = Number(ms);
  return Number.isFinite(n) && n > 0 ? Math.floor(n / 1000) : Math.floor(Date.now() / 1000);
}

// One entry[].messaging[] event → normalized pieces. `businessIds` are the ids
// our side may appear under (Page id, IG account id).
function parseMessagingEvent(event) {
  const out = { messages: [], echoes: [], statuses: [], reactions: [], deletions: [] };
  const sender = event?.sender?.id ? String(event.sender.id) : null;
  const recipient = event?.recipient?.id ? String(event.recipient.id) : null;
  const timestamp = toSeconds(event?.timestamp);

  if (event.message) {
    const m = event.message;
    const isEcho = Boolean(m.is_echo);
    const peerId = isEcho ? recipient : sender;
    if (!peerId || !m.mid) return out;
    if (m.is_deleted) {
      out.deletions.push({ peerId, mid: String(m.mid) });
      return out;
    }
    const attachments = (Array.isArray(m.attachments) ? m.attachments : []).map((a) => ({
      type: String(a?.type || 'file'),
      url: a?.payload?.url || null,
      title: a?.payload?.title || a?.title || null
    }));
    const normalized = {
      id: String(m.mid),
      peerId,
      businessId: isEcho ? sender : recipient,
      timestamp,
      text: typeof m.text === 'string' ? m.text : '',
      attachments,
      replyToMid: m.reply_to?.mid ? String(m.reply_to.mid) : null,
      story: m.reply_to?.story ? { id: m.reply_to.story.id || null, url: m.reply_to.story.url || null } : null,
      quickReplyPayload: m.quick_reply?.payload || null,
      referral: m.referral || null,
      appId: m.app_id ? String(m.app_id) : null,
      isUnsupported: Boolean(m.is_unsupported)
    };
    (isEcho ? out.echoes : out.messages).push(normalized);
    return out;
  }

  if (event.postback && sender) {
    // A tapped button reads like the customer typed its title.
    out.messages.push({
      id: String(event.postback.mid || `postback.${sender}.${event.timestamp || Date.now()}`),
      peerId: sender,
      businessId: recipient,
      timestamp,
      text: event.postback.title || event.postback.payload || '',
      attachments: [],
      postback: { title: event.postback.title || null, payload: event.postback.payload || null },
      referral: event.postback.referral || null
    });
    return out;
  }

  if (event.reaction && sender) {
    out.reactions.push({
      peerId: sender,
      mid: event.reaction.mid ? String(event.reaction.mid) : null,
      action: event.reaction.action || 'react',
      emoji: event.reaction.emoji || null,
      reaction: event.reaction.reaction || null,
      timestamp
    });
    return out;
  }

  if (event.read && sender) {
    // Messenger: { watermark } (ms); Instagram: { mid }.
    out.statuses.push({ type: 'read', peerId: sender, mid: event.read.mid ? String(event.read.mid) : null, watermark: Number(event.read.watermark) || null });
    return out;
  }

  if (event.delivery && sender) {
    out.statuses.push({
      type: 'delivered',
      peerId: sender,
      mids: (event.delivery.mids || []).map(String),
      watermark: Number(event.delivery.watermark) || null
    });
  }
  return out;
}

// payload → [{ deviceLookup, messages, echoes, statuses, reactions, deletions }]
function parsePageWebhook(payload, channel) {
  const batches = [];
  for (const entry of payload?.entry || []) {
    const entryId = entry?.id ? String(entry.id) : null;
    const batch = {
      deviceLookup: channel === 'instagram' ? { channel, igUserId: entryId } : { channel, pageId: entryId },
      messages: [], echoes: [], statuses: [], reactions: [], deletions: []
    };
    for (const event of entry?.messaging || []) {
      const parsed = parseMessagingEvent(event);
      for (const key of Object.keys(parsed)) batch[key].push(...parsed[key]);
    }
    batches.push(batch);
  }
  return batches;
}

// Attachment URLs are short-lived CDN links: fetch them right away.
async function downloadAttachment(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Attachment download failed: HTTP ${res.status}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  return { buffer, mimetype: (res.headers.get('content-type') || 'application/octet-stream').split(';')[0] };
}

// ---------- Pages / connecting ----------

const PAGE_FIELDS = 'id,name,picture{url},instagram_business_account{id,username,name,profile_picture_url}';

async function getPage(pageId, token) {
  try {
    return await graphRequest(String(pageId), { token, query: { fields: PAGE_FIELDS } });
  } catch (error) {
    // Pages without Instagram access (or tokens without instagram_basic) reject the nested field.
    if (error.code === 100 || error.code === 10) return graphRequest(String(pageId), { token, query: { fields: 'id,name,picture{url}' } });
    throw error;
  }
}

async function getInstagramAccount(igUserId, token) {
  return graphRequest(String(igUserId), { token, query: { fields: 'id,username,name,profile_picture_url' } });
}

// Pages the token can manage, with their Page tokens. Works for user tokens and
// for the business system-user token from Facebook Login for Business.
async function listPages(token) {
  const pages = [];
  let next = null;
  let guard = 0;
  do {
    const data = next
      ? await graphRequest(null, { token, absoluteUrl: next })
      : await graphRequest('me/accounts', { token, query: { fields: `access_token,${PAGE_FIELDS}`, limit: 100 } });
    pages.push(...(Array.isArray(data?.data) ? data.data : []));
    next = data?.paging?.next || null;
    guard += 1;
  } while (next && guard < 10);
  return pages;
}

const PAGE_SUBSCRIBED_FIELDS = ['messages', 'messaging_postbacks', 'message_deliveries', 'message_reads', 'message_reactions', 'message_echoes'];

async function subscribePage(pageId, token, fields = PAGE_SUBSCRIBED_FIELDS) {
  return graphRequest(`${pageId}/subscribed_apps`, {
    method: 'POST',
    token,
    query: { subscribed_fields: fields.join(',') }
  });
}

async function unsubscribePage(pageId, token) {
  return graphRequest(`${pageId}/subscribed_apps`, { method: 'DELETE', token });
}

module.exports = {
  ChannelError,
  PUBLIC_BASE_URL,
  HUMAN_AGENT_WINDOW_SECONDS,
  PAGE_SUBSCRIBED_FIELDS,
  publicUrlFor,
  attachmentTypeForMime,
  splitText,
  createPageMessaging,
  parseMessagingEvent,
  parsePageWebhook,
  downloadAttachment,
  getPage,
  getInstagramAccount,
  listPages,
  subscribePage,
  unsubscribePage
};
