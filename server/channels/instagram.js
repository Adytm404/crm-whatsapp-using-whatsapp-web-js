// Instagram DM for a professional account linked to a Facebook Page ("Jalur A":
// Facebook Login for Business, Page access token, Messenger Platform Send API
// on the Page). Chat ids: "<IGSID>@ig".
// Credentials: { pageId, igUserId, accessToken } (Page access token).
const { graphRequest } = require('../whatsappCloud');
const page = require('./pageMessaging');

const messaging = page.createPageMessaging('instagram', { maxBytes: 1000 });

function buildInfo(credentials, raw) {
  if (!credentials) return null;
  const username = raw?.igUsername || null;
  return {
    phone: null,
    pushname: username ? `@${username}` : (raw?.igName || null),
    displayName: username ? `@${username}` : (raw?.igName || raw?.pageName || null),
    pageId: credentials.pageId,
    pageName: raw?.pageName || null,
    igUserId: credentials.igUserId,
    igUsername: username,
    igName: raw?.igName || null,
    profilePic: raw?.igProfilePic || raw?.pagePicture || null,
    connectionType: credentials.connectionType,
    connectedAt: credentials.connectedAt
  };
}

async function verify(credentials) {
  const p = await page.getPage(credentials.pageId, credentials.accessToken);
  const linked = p.instagram_business_account || null;
  const igUserId = String(credentials.igUserId || linked?.id || '');
  let account = linked && String(linked.id) === igUserId ? linked : null;
  if (!account && igUserId) account = await page.getInstagramAccount(igUserId, credentials.accessToken);
  return {
    pageId: String(p.id || credentials.pageId),
    pageName: p.name || null,
    pagePicture: p.picture?.data?.url || null,
    igUserId: account?.id ? String(account.id) : (igUserId || null),
    igUsername: account?.username || null,
    igName: account?.name || null,
    igProfilePic: account?.profile_picture_url || null,
    linkedToPage: Boolean(linked?.id)
  };
}

async function fetchProfile(credentials, igsid) {
  const data = await graphRequest(String(igsid), { token: credentials.accessToken, query: { fields: 'name,username,profile_pic' } });
  return {
    name: data?.name || (data?.username ? `@${data.username}` : null),
    username: data?.username || null,
    profilePic: data?.profile_pic || null
  };
}

module.exports = {
  channel: 'instagram',
  label: 'Instagram',
  chatSuffix: '@ig',
  defaultContactName: 'Instagram user',
  webhookObject: 'instagram',
  capabilities: { templates: false, broadcast: false, optOutKeywords: false, humanAgentTag: true, startChat: false },
  buildInfo,
  verify,
  parseWebhook: (payload) => page.parsePageWebhook(payload, 'instagram'),
  sendText: messaging.sendText,
  sendMedia: messaging.sendMedia,
  markSeen: messaging.markSeen,
  fetchProfile,
  // Instagram messaging webhooks for a Page-linked account need the Page subscribed to the app
  // (plus the app-level "instagram" webhook object configured in the App Dashboard).
  subscribe: (credentials) => page.subscribePage(credentials.pageId, credentials.accessToken),
  unsubscribe: (credentials) => page.unsubscribePage(credentials.pageId, credentials.accessToken),
  downloadAttachment: page.downloadAttachment
};
