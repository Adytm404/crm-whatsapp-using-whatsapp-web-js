// One-time password links: "reset" (an operator sends one to a workspace
// admin, P4) and "invite" (an admin account created from a lead, P9). Only the
// SHA-256 of the token is stored; the link is shown once to the operator (no
// e-mail sender is configured on this server) and works once.
const crypto = require('crypto');
const { one, run, tx } = require('../db');
const { findUserById, updateUserPassword } = require('../auth');

const TTL_MS = { reset: 24 * 60 * 60 * 1000, invite: 7 * 24 * 60 * 60 * 1000 };

class ResetError extends Error {
  constructor(message, status = 400, code = 'VALIDATION') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function publicBaseUrl(req) {
  const env = String(process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  if (env) return env;
  return req ? `${req.protocol}://${req.get('host')}` : '';
}

// -> { link, expiresAt, delivered: false }
async function createPasswordLink(userId, { purpose = 'reset', createdBy = null, req = null } = {}) {
  const user = await findUserById(userId);
  if (!user) throw new ResetError('User not found', 404, 'NOT_FOUND');
  const kind = purpose === 'invite' ? 'invite' : 'reset';
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const expiresAt = now + TTL_MS[kind];
  await tx(async (t) => {
    // Only the newest link works.
    await t.run('UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL', [now, user.id]);
    await t.run('INSERT INTO password_reset_tokens (id, user_id, token_hash, purpose, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [`prt_${crypto.randomUUID()}`, user.id, hashToken(token), kind, createdBy, now, expiresAt]);
  });
  return { link: `${publicBaseUrl(req)}/reset-password?token=${encodeURIComponent(token)}`, expiresAt, purpose: kind, email: user.email, delivered: false };
}

async function findValid(token) {
  if (!token || String(token).length < 20) return null;
  const row = await one('SELECT * FROM password_reset_tokens WHERE token_hash = ?', [hashToken(token)]);
  if (!row || row.used_at || Number(row.expires_at) <= Date.now()) return null;
  return row;
}

async function describeToken(token) {
  const row = await findValid(token);
  if (!row) throw new ResetError('This link is invalid or has expired. Ask for a new one.', 404, 'LINK_INVALID');
  const user = await findUserById(row.user_id);
  if (!user) throw new ResetError('This link is invalid or has expired. Ask for a new one.', 404, 'LINK_INVALID');
  return { email: user.email, purpose: row.purpose, expiresAt: Number(row.expires_at) };
}

async function consumeToken(token, password) {
  if (String(password || '').length < 8) throw new ResetError('Password must be at least 8 characters');
  const row = await findValid(token);
  if (!row) throw new ResetError('This link is invalid or has expired. Ask for a new one.', 404, 'LINK_INVALID');
  const claimed = await run('UPDATE password_reset_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL', [Date.now(), row.id]);
  if (!claimed.rowCount) throw new ResetError('This link has already been used.', 409, 'LINK_USED');
  await updateUserPassword(row.user_id, String(password));
  const user = await findUserById(row.user_id);
  return { email: user?.email || null };
}

module.exports = { createPasswordLink, describeToken, consumeToken, ResetError, hashToken };
