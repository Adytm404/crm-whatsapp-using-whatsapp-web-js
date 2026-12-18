const crypto = require('crypto');
const { one, run } = require('./db');
const { sealOnce, openSafe } = require('./secretBox');

// Platform-level settings for the Meta app that owns the webhook and Embedded
// Signup. Per-number credentials (phone_number_id / waba_id / token) live on the
// `devices` row instead.
const DEFAULT_GRAPH_API_VERSION = 'v27.0';

const SELECT_SQL = `
  SELECT app_id, app_secret, webhook_verify_token, embedded_signup_config_id, graph_api_version,
         pages_login_config_id, human_agent_enabled
  FROM wa_platform_settings WHERE id = 1
`;
const UPSERT_SQL = `
  INSERT INTO wa_platform_settings (id, app_id, app_secret, webhook_verify_token, embedded_signup_config_id, graph_api_version,
    pages_login_config_id, human_agent_enabled)
  VALUES (1, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    app_id = excluded.app_id,
    app_secret = excluded.app_secret,
    webhook_verify_token = excluded.webhook_verify_token,
    embedded_signup_config_id = excluded.embedded_signup_config_id,
    graph_api_version = excluded.graph_api_version,
    pages_login_config_id = excluded.pages_login_config_id,
    human_agent_enabled = excluded.human_agent_enabled
`;

function normalizeGraphVersion(value) {
  const raw = String(value || '').trim();
  if (!raw) return DEFAULT_GRAPH_API_VERSION;
  const match = raw.match(/^v?(\d+)(?:\.(\d+))?$/i);
  if (!match) throw new Error('Graph API version must look like v27.0');
  return `v${match[1]}.${match[2] || '0'}`;
}

// The App Secret is stored sealed (secretBox) and opened here; a value that can
// no longer be decrypted (key changed) reads as "not set".
async function getWaSettings() {
  const row = (await one(SELECT_SQL)) || {};
  return {
    appId: String(row.app_id || '').trim(),
    appSecret: String(openSafe(row.app_secret) || '').trim(),
    webhookVerifyToken: String(row.webhook_verify_token || '').trim(),
    embeddedSignupConfigId: String(row.embedded_signup_config_id || '').trim(),
    graphApiVersion: normalizeGraphVersion(row.graph_api_version),
    // Facebook Login for Business configuration for Pages + Instagram (Messenger / IG DM channels).
    pagesLoginConfigId: String(row.pages_login_config_id || '').trim(),
    // Meta's Human Agent feature (manual replies up to 7 days on Messenger/Instagram) needs approval.
    humanAgentEnabled: row.human_agent_enabled === 1
  };
}

// Safe for the browser: never returns the app secret itself.
async function getPublicWaSettings() {
  const settings = await getWaSettings();
  return {
    appId: settings.appId,
    hasAppSecret: Boolean(settings.appSecret),
    webhookVerifyToken: settings.webhookVerifyToken,
    embeddedSignupConfigId: settings.embeddedSignupConfigId,
    graphApiVersion: settings.graphApiVersion,
    embeddedSignupReady: Boolean(settings.appId && settings.appSecret && settings.embeddedSignupConfigId),
    pagesLoginConfigId: settings.pagesLoginConfigId,
    pagesLoginReady: Boolean(settings.appId && settings.appSecret && settings.pagesLoginConfigId),
    humanAgentEnabled: settings.humanAgentEnabled
  };
}

async function updateWaSettings(input = {}) {
  const current = await getWaSettings();
  const next = {
    appId: input.appId !== undefined ? String(input.appId || '').trim() : current.appId,
    // An empty appSecret in the form means "keep the stored one".
    appSecret: input.appSecret ? String(input.appSecret).trim() : current.appSecret,
    webhookVerifyToken: input.webhookVerifyToken !== undefined
      ? String(input.webhookVerifyToken || '').trim()
      : current.webhookVerifyToken,
    embeddedSignupConfigId: input.embeddedSignupConfigId !== undefined
      ? String(input.embeddedSignupConfigId || '').trim()
      : current.embeddedSignupConfigId,
    graphApiVersion: normalizeGraphVersion(input.graphApiVersion ?? current.graphApiVersion),
    pagesLoginConfigId: input.pagesLoginConfigId !== undefined
      ? String(input.pagesLoginConfigId || '').trim()
      : current.pagesLoginConfigId,
    humanAgentEnabled: input.humanAgentEnabled !== undefined
      ? input.humanAgentEnabled === true || input.humanAgentEnabled === 'true' || input.humanAgentEnabled === 1
      : current.humanAgentEnabled
  };

  if (input.clearAppSecret) next.appSecret = '';
  if (next.appId && !/^\d+$/.test(next.appId)) throw new Error('App ID must be numeric');
  if (!next.webhookVerifyToken) next.webhookVerifyToken = crypto.randomBytes(16).toString('hex');

  if (next.pagesLoginConfigId && !/^\d+$/.test(next.pagesLoginConfigId)) throw new Error('Pages login configuration ID must be numeric');
  await run(UPSERT_SQL, [
    next.appId, next.appSecret ? sealOnce(next.appSecret) : '', next.webhookVerifyToken, next.embeddedSignupConfigId, next.graphApiVersion,
    next.pagesLoginConfigId || null, next.humanAgentEnabled ? 1 : 0
  ]);
  return getPublicWaSettings();
}

module.exports = {
  getWaSettings,
  getPublicWaSettings,
  updateWaSettings,
  DEFAULT_GRAPH_API_VERSION
};
