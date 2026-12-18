// Facebook Messenger (a Facebook Page's inbox) through the Messenger Platform.
// Chat ids: "<PSID>@fb". Credentials: { pageId, accessToken } (Page access token).
const { graphRequest } = require('../whatsappCloud');
const page = require('./pageMessaging');

const messaging = page.createPageMessaging('messenger', { maxChars: 2000 });

function buildInfo(credentials, raw) {
  if (!credentials) return null;
  return {
    phone: null,
    pushname: raw?.pageName || null,
    displayName: raw?.pageName || null,
    pageId: credentials.pageId,
    pageName: raw?.pageName || null,
    profilePic: raw?.pagePicture || null,
    connectionType: credentials.connectionType,
    connectedAt: credentials.connectedAt
  };
}

// → channel_info_json (what we show on the channel card)
async function verify(credentials) {
  const p = await page.getPage(credentials.pageId, credentials.accessToken);
  return { pageId: String(p.id || credentials.pageId), pageName: p.name || null, pagePicture: p.picture?.data?.url || null };
}

async function fetchProfile(credentials, psid) {
  const data = await graphRequest(String(psid), { token: credentials.accessToken, query: { fields: 'first_name,last_name,profile_pic' } });
  const name = [data?.first_name, data?.last_name].filter(Boolean).join(' ').trim();
  return { name: name || null, username: null, profilePic: data?.profile_pic || null };
}

module.exports = {
  channel: 'messenger',
  label: 'Facebook',
  chatSuffix: '@fb',
  defaultContactName: 'Facebook user',
  webhookObject: 'page',
  capabilities: { templates: false, broadcast: false, optOutKeywords: false, humanAgentTag: true, startChat: false },
  buildInfo,
  verify,
  parseWebhook: (payload) => page.parsePageWebhook(payload, 'messenger'),
  sendText: messaging.sendText,
  sendMedia: messaging.sendMedia,
  markSeen: messaging.markSeen,
  fetchProfile,
  subscribe: (credentials) => page.subscribePage(credentials.pageId, credentials.accessToken),
  unsubscribe: (credentials) => page.unsubscribePage(credentials.pageId, credentials.accessToken),
  downloadAttachment: page.downloadAttachment
};
