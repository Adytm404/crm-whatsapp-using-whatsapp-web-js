const crypto = require('crypto');
const { db } = require('./db');

// Platform-level settings for the Meta app that owns the webhook and Embedded
// Signup. Per-number credentials (phone_number_id / waba_id / token) live on the
// `devices` row instead.
const DEFAULT_GRAPH_API_VERSION = 'v27.0';

const selectStmt = db.prepare(`
  SELECT app_id, app_secret, webhook_verify_token, embedded_signup_config_id, graph_api_version
  FROM wa_platform_settings WHERE id = 1
`);
const upsertStmt = db.prepare(`
  INSERT INTO wa_platform_settings (id, app_id, app_secret, webhook_verify_token, embedded_signup_config_id, graph_api_version)
  VALUES (1, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    app_id = excluded.app_id,
    app_secret = excluded.app_secret,
    webhook_verify_token = excluded.webhook_verify_token,
    embedded_signup_config_id = excluded.embedded_signup_config_id,
    graph_api_version = excluded.graph_api_version
`);

function normalizeGraphVersion(value) {
  const raw = String(value || '').trim();
  if (!raw) return DEFAULT_GRAPH_API_VERSION;
  const match = raw.match(/^v?(\d+)(?:\.(\d+))?$/i);
  if (!match) throw new Error('Graph API version must look like v27.0');
  return `v${match[1]}.${match[2] || '0'}`;
}

function getWaSettings() {
  const row = selectStmt.get() || {};
  return {
    appId: String(row.app_id || '').trim(),
    appSecret: String(row.app_secret || '').trim(),
    webhookVerifyToken: String(row.webhook_verify_token || '').trim(),
    embeddedSignupConfigId: String(row.embedded_signup_config_id || '').trim(),
    graphApiVersion: normalizeGraphVersion(row.graph_api_version)
  };
}

// Safe for the browser: never returns the app secret itself.
function getPublicWaSettings() {
  const settings = getWaSettings();
  return {
    appId: settings.appId,
    hasAppSecret: Boolean(settings.appSecret),
    webhookVerifyToken: settings.webhookVerifyToken,
    embeddedSignupConfigId: settings.embeddedSignupConfigId,
    graphApiVersion: settings.graphApiVersion,
    embeddedSignupReady: Boolean(settings.appId && settings.appSecret && settings.embeddedSignupConfigId)
  };
}

function updateWaSettings(input = {}) {
  const current = getWaSettings();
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
    graphApiVersion: normalizeGraphVersion(input.graphApiVersion ?? current.graphApiVersion)
  };

  if (input.clearAppSecret) next.appSecret = '';
  if (next.appId && !/^\d+$/.test(next.appId)) throw new Error('App ID must be numeric');
  if (!next.webhookVerifyToken) next.webhookVerifyToken = crypto.randomBytes(16).toString('hex');

  upsertStmt.run(next.appId, next.appSecret, next.webhookVerifyToken, next.embeddedSignupConfigId, next.graphApiVersion);
  return getPublicWaSettings();
}

module.exports = {
  getWaSettings,
  getPublicWaSettings,
  updateWaSettings,
  DEFAULT_GRAPH_API_VERSION
};
