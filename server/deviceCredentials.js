const { db, jsonStringify, jsonParse } = require('./db');

const selectStmt = db.prepare('SELECT * FROM device_credentials WHERE device_id = ?');
const selectByPhoneNumberStmt = db.prepare('SELECT * FROM device_credentials WHERE provider = ? AND phone_number_id = ?');
const selectByInstagramAccountStmt = db.prepare('SELECT * FROM device_credentials WHERE provider = ? AND instagram_account_id = ?');
const upsertStmt = db.prepare(`
  INSERT INTO device_credentials (
    device_id, provider, phone_number_id, business_account_id, access_token,
    app_secret, verify_token, business_phone, page_id, instagram_account_id,
    token_expires_at, scopes_json, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(device_id) DO UPDATE SET
    provider = excluded.provider,
    phone_number_id = excluded.phone_number_id,
    business_account_id = excluded.business_account_id,
    access_token = COALESCE(excluded.access_token, device_credentials.access_token),
    app_secret = COALESCE(excluded.app_secret, device_credentials.app_secret),
    verify_token = COALESCE(excluded.verify_token, device_credentials.verify_token),
    business_phone = excluded.business_phone,
    page_id = excluded.page_id,
    instagram_account_id = excluded.instagram_account_id,
    token_expires_at = excluded.token_expires_at,
    scopes_json = excluded.scopes_json,
    updated_at = excluded.updated_at
`);
const deleteStmt = db.prepare('DELETE FROM device_credentials WHERE device_id = ?');

function maskSecret(value) {
  const raw = String(value || '');
  if (!raw) return '';
  if (raw.length <= 8) return '********';
  return `${raw.slice(0, 4)}...${raw.slice(-4)}`;
}

function rowToCredential(row, { includeSecrets = false } = {}) {
  if (!row) return null;
  return {
    deviceId: row.device_id,
    provider: row.provider,
    phoneNumberId: row.phone_number_id || '',
    businessAccountId: row.business_account_id || '',
    accessToken: includeSecrets ? row.access_token || '' : maskSecret(row.access_token),
    appSecret: includeSecrets ? row.app_secret || '' : maskSecret(row.app_secret),
    verifyToken: includeSecrets ? row.verify_token || '' : maskSecret(row.verify_token),
    businessPhone: row.business_phone || '',
    pageId: row.page_id || '',
    instagramAccountId: row.instagram_account_id || '',
    tokenExpiresAt: Number(row.token_expires_at) || null,
    scopes: jsonParse(row.scopes_json, []),
    updatedAt: Number(row.updated_at) || null
  };
}

function normalizeProvider(value) {
  return ['cloud', 'instagram'].includes(value) ? value : 'web';
}

function getDeviceCredential(deviceId, options = {}) {
  return rowToCredential(selectStmt.get(deviceId), options);
}

function findMetaCredentialByPhoneNumberId(phoneNumberId, options = {}) {
  return rowToCredential(selectByPhoneNumberStmt.get('cloud', phoneNumberId), options);
}

function findInstagramCredentialByAccountId(instagramAccountId, options = {}) {
  return rowToCredential(selectByInstagramAccountStmt.get('instagram', instagramAccountId), options);
}

function saveDeviceCredential(deviceId, input) {
  const provider = normalizeProvider(input?.provider);
  upsertStmt.run(
    deviceId,
    provider,
    String(input?.phoneNumberId || '').trim() || null,
    String(input?.businessAccountId || '').trim() || null,
    String(input?.accessToken || '').trim() || null,
    String(input?.appSecret || '').trim() || null,
    String(input?.verifyToken || '').trim() || null,
    String(input?.businessPhone || '').trim() || null,
    String(input?.pageId || '').trim() || null,
    String(input?.instagramAccountId || '').trim() || null,
    Number(input?.tokenExpiresAt) || null,
    jsonStringify(Array.isArray(input?.scopes) ? input.scopes : []),
    Date.now()
  );
  return getDeviceCredential(deviceId);
}

function deleteDeviceCredential(deviceId) {
  deleteStmt.run(deviceId);
}

module.exports = {
  getDeviceCredential,
  findMetaCredentialByPhoneNumberId,
  findInstagramCredentialByAccountId,
  saveDeviceCredential,
  deleteDeviceCredential
};
