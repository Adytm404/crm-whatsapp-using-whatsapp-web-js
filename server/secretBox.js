// Encrypts secrets (access tokens, app secret, API keys) inside backup files so
// a leaked backup does not leak live credentials, and at rest in the live DB
// (Meta tokens, the AI API key, MCP / connection secrets). Key: BACKUP_SECRET,
// falling back to JWT_SECRET — restoring on another server needs the same value.
const crypto = require('crypto');

const PREFIX = 'enc:v1:';

function key() {
  const secret = process.env.BACKUP_SECRET || process.env.JWT_SECRET || 'nyandrive-crm-whatsapp-jwt-secret-v1';
  return crypto.createHash('sha256').update(String(secret)).digest();
}

function seal(value) {
  if (value === null || value === undefined || value === '') return value;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

function open(value) {
  if (typeof value !== 'string' || !value.startsWith(PREFIX)) return value;
  const raw = Buffer.from(value.slice(PREFIX.length), 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

function isSealed(value) {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

// For values at rest: never double-seal.
function sealOnce(value) {
  return isSealed(value) ? value : seal(value);
}

// Reading a live secret must not crash the server when the key changed: the
// value is treated as missing (the user reconnects).
function openSafe(value) {
  try {
    return open(value);
  } catch {
    console.warn('[secretBox] a stored secret could not be decrypted (BACKUP_SECRET/JWT_SECRET changed?)');
    return null;
  }
}

module.exports = { seal, open, sealOnce, openSafe, isSealed, PREFIX };
