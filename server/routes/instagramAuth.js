const express = require('express');
const crypto = require('crypto');
const { createDevice, refreshDevicesFromDatabase } = require('../whatsapp');
const { saveDeviceCredential } = require('../deviceCredentials');

const router = express.Router();
const GRAPH_BASE_URL = 'https://graph.facebook.com/v20.0';
const OAUTH_BASE_URL = 'https://www.facebook.com/v20.0/dialog/oauth';
const SCOPES = ['instagram_basic', 'instagram_manage_messages', 'pages_show_list', 'pages_manage_metadata', 'pages_messaging'];
const pendingStates = new Map();

function getAppConfig(req) {
  const appId = process.env.META_APP_ID || process.env.FACEBOOK_APP_ID;
  const appSecret = process.env.META_APP_SECRET || process.env.FACEBOOK_APP_SECRET;
  const baseUrl = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
  return { appId, appSecret, redirectUri: `${baseUrl}/api/instagram/auth/callback` };
}

async function graphGet(pathName, accessToken) {
  const response = await fetch(`${GRAPH_BASE_URL}${pathName}`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error?.message || `Meta API request failed (${response.status})`);
  return data;
}

router.get('/auth/start', (req, res) => {
  const { appId, appSecret, redirectUri } = getAppConfig(req);
  if (!appId || !appSecret) {
    return res.status(400).send('META_APP_ID and META_APP_SECRET must be configured on the server.');
  }

  const state = crypto.randomBytes(16).toString('hex');
  pendingStates.set(state, Date.now());
  const url = new URL(OAUTH_BASE_URL);
  url.searchParams.set('client_id', appId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', state);
  url.searchParams.set('scope', SCOPES.join(','));
  url.searchParams.set('response_type', 'code');
  res.redirect(url.toString());
});

router.get('/auth/callback', async (req, res) => {
  try {
    const { appId, appSecret, redirectUri } = getAppConfig(req);
    const code = String(req.query.code || '');
    const state = String(req.query.state || '');
    if (!code || !state || !pendingStates.has(state)) return res.status(400).send('Invalid OAuth callback state.');
    pendingStates.delete(state);

    const tokenUrl = new URL(`${GRAPH_BASE_URL}/oauth/access_token`);
    tokenUrl.searchParams.set('client_id', appId);
    tokenUrl.searchParams.set('client_secret', appSecret);
    tokenUrl.searchParams.set('redirect_uri', redirectUri);
    tokenUrl.searchParams.set('code', code);
    const tokenResponse = await fetch(tokenUrl);
    const tokenData = await tokenResponse.json().catch(() => ({}));
    if (!tokenResponse.ok) throw new Error(tokenData?.error?.message || 'Failed to exchange OAuth code.');

    const accessToken = tokenData.access_token;
    const expiresAt = tokenData.expires_in ? Date.now() + (Number(tokenData.expires_in) * 1000) : null;
    const pages = await graphGet('/me/accounts?fields=id,name,access_token,instagram_business_account{id,username,name}', accessToken);
    const connected = [];

    for (const page of pages.data || []) {
      const ig = page.instagram_business_account;
      if (!ig?.id || !page.access_token) continue;
      const id = `instagram_${ig.id}`;
      const name = ig.username ? `Instagram @${ig.username}` : `Instagram ${ig.id}`;
      createDevice(id, name, { provider: 'instagram', instagramAccountId: ig.id });
      saveDeviceCredential(id, {
        provider: 'instagram',
        accessToken: page.access_token,
        pageId: page.id,
        instagramAccountId: ig.id,
        tokenExpiresAt: expiresAt,
        scopes: SCOPES
      });
      connected.push(name);
    }

    await refreshDevicesFromDatabase();
    res.send(`<!doctype html><title>Instagram Connected</title><body style="font-family:sans-serif;padding:24px"><h2>Instagram connected</h2><p>${connected.length ? connected.join('<br>') : 'No linked Instagram Business account was found.'}</p><p>You can close this tab and return to Settings.</p></body>`);
  } catch (error) {
    res.status(400).send(`Instagram OAuth failed: ${error.message}`);
  }
});

module.exports = router;
