// Platform billing settings (one row, platform owner only): the Duitku merchant
// account and when the daily channel meter runs. The API key is sealed at rest
// (secretBox) and never sent back to the browser.
const { one, run } = require('../db');
const { sealOnce, openSafe } = require('../secretBox');

const DEFAULT_CALLBACK_BASE_URL = 'https://crm.zenhosta.com';
const DEFAULT_TIMEZONE = 'Asia/Jakarta';
const DEFAULT_METER_TIME = '00:00';
const ENVIRONMENTS = ['sandbox', 'production'];

class SettingsError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
    this.code = 'VALIDATION';
  }
}

function cleanBaseUrl(value) {
  const raw = String(value || '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new SettingsError('Callback base URL must be a full URL, e.g. https://crm.zenhosta.com');
  }
  if (!['https:', 'http:'].includes(url.protocol)) throw new SettingsError('Callback base URL must start with https://');
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`;
}

function validTimezone(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(0);
    return true;
  } catch {
    return false;
  }
}

async function readRow() {
  return (await one('SELECT * FROM billing_settings WHERE id = 1')) || {};
}

// withSecret: include the decrypted API key (server-side use only).
async function getBillingSettings({ withSecret = false } = {}) {
  const row = await readRow();
  const callbackBaseUrl = row.callback_base_url || DEFAULT_CALLBACK_BASE_URL;
  const settings = {
    merchantCode: row.duitku_merchant_code || '',
    hasApiKey: Boolean(row.duitku_api_key),
    environment: ENVIRONMENTS.includes(row.duitku_environment) ? row.duitku_environment : 'sandbox',
    callbackBaseUrl,
    callbackUrl: `${callbackBaseUrl}/api/billing/duitku/callback`,
    returnUrl: `${callbackBaseUrl}/billing`,
    meterTime: /^\d{2}:\d{2}$/.test(row.meter_time || '') ? row.meter_time : DEFAULT_METER_TIME,
    timezone: row.timezone && validTimezone(row.timezone) ? row.timezone : DEFAULT_TIMEZONE,
    lastMeterDay: row.last_meter_day || null,
    updatedAt: row.updated_at || null
  };
  if (withSecret) settings.apiKey = row.duitku_api_key ? openSafe(row.duitku_api_key) || '' : '';
  settings.configured = Boolean(settings.merchantCode && settings.hasApiKey);
  return settings;
}

function publicSettings(settings) {
  const { apiKey, lastMeterDay, ...rest } = settings;
  return rest;
}

// body: { merchantCode?, apiKey? (empty keeps the stored key), environment?, callbackBaseUrl?, meterTime?, timezone? }
async function saveBillingSettings(body = {}) {
  const current = await readRow();
  const merchantCode = body.merchantCode !== undefined ? String(body.merchantCode || '').trim().slice(0, 40) : (current.duitku_merchant_code || '');
  if (merchantCode && !/^[A-Za-z0-9_-]+$/.test(merchantCode)) throw new SettingsError('Merchant code may only contain letters and digits');
  const apiKeyInput = body.apiKey !== undefined ? String(body.apiKey || '').trim() : '';
  const apiKey = apiKeyInput ? sealOnce(apiKeyInput) : (body.clearApiKey ? null : current.duitku_api_key || null);
  const environment = body.environment !== undefined ? String(body.environment) : (current.duitku_environment || 'sandbox');
  if (!ENVIRONMENTS.includes(environment)) throw new SettingsError('Environment must be sandbox or production');
  const callbackBaseUrl = body.callbackBaseUrl !== undefined ? cleanBaseUrl(body.callbackBaseUrl) || null : current.callback_base_url || null;
  const meterTime = body.meterTime !== undefined ? String(body.meterTime || '').trim() : (current.meter_time || DEFAULT_METER_TIME);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(meterTime)) throw new SettingsError('Meter time must be HH:MM (24-hour)');
  const timezone = body.timezone !== undefined ? String(body.timezone || '').trim() || DEFAULT_TIMEZONE : (current.timezone || DEFAULT_TIMEZONE);
  if (!validTimezone(timezone)) throw new SettingsError('Unknown time zone');
  await run(`
    INSERT INTO billing_settings (id, duitku_merchant_code, duitku_api_key, duitku_environment, callback_base_url, meter_time, timezone, updated_at)
    VALUES (1, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET duitku_merchant_code = EXCLUDED.duitku_merchant_code, duitku_api_key = EXCLUDED.duitku_api_key,
      duitku_environment = EXCLUDED.duitku_environment, callback_base_url = EXCLUDED.callback_base_url,
      meter_time = EXCLUDED.meter_time, timezone = EXCLUDED.timezone, updated_at = EXCLUDED.updated_at`,
  [merchantCode || null, apiKey, environment, callbackBaseUrl, meterTime, timezone, Date.now()]);
  return getBillingSettings();
}

async function setLastMeterDay(day) {
  await run('UPDATE billing_settings SET last_meter_day = ? WHERE id = 1', [day]);
}

// 'YYYY-MM-DD' of `ms` in the billing time zone.
function dayKey(ms, timezone = DEFAULT_TIMEZONE) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}

// 'HH:MM' of `ms` in the billing time zone.
function timeOfDay(ms, timezone = DEFAULT_TIMEZONE) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms));
  const get = (type) => parts.find((p) => p.type === type)?.value || '00';
  return `${get('hour')}:${get('minute')}`;
}

module.exports = {
  DEFAULT_CALLBACK_BASE_URL,
  DEFAULT_TIMEZONE,
  ENVIRONMENTS,
  getBillingSettings,
  publicSettings,
  saveBillingSettings,
  setLastMeterDay,
  dayKey,
  timeOfDay
};
