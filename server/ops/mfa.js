// Operator step-up: TOTP enrolment and the short-lived "ops token".
//
// Operators are users with a platform_role. They sign in with their normal
// account (customer JWT, Authorization header) and, to use /api/ops/*, also
// send an ops token (X-Ops-Token): a JWT with audience 'ops', valid 8 hours,
// issued only after a TOTP code verified. It carries the user's ops_epoch, so
// resetting their TOTP or changing their platform role voids every token.
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { one, run } = require('../db');
const { sealOnce, openSafe } = require('../secretBox');
const { findUserById } = require('../auth');
const totp = require('./totp');

const OPS_AUDIENCE = 'ops';
const OPS_TOKEN_TTL_SECONDS = 8 * 60 * 60;
const FAIL_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = 5;
const fails = new Map(); // userId -> { count, first }

function jwtSecret() {
  return process.env.JWT_SECRET || 'nyandrive-crm-whatsapp-jwt-secret-v1';
}

function issuer() {
  return String(process.env.OPS_TOTP_ISSUER || 'Zenhosta CRM Ops').slice(0, 40);
}

class MfaError extends Error {
  constructor(message, status = 400, code = 'MFA_ERROR', extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    Object.assign(this, extra);
  }
}

async function mfaRow(userId) {
  return one('SELECT id, email, platform_role, totp_secret, totp_pending_secret, totp_enabled, totp_enabled_at, totp_last_step, ops_epoch FROM users WHERE id = ?', [String(userId)]);
}

async function getMfaStatus(userId) {
  const row = await mfaRow(userId);
  return {
    enrolled: row?.totp_enabled === 1,
    enrolledAt: row?.totp_enabled_at || null,
    enrollmentPending: Boolean(row && row.totp_enabled !== 1 && row.totp_pending_secret)
  };
}

// A new secret each call until the first code verifies (scanning twice is harmless).
async function startEnrollment(userId) {
  const row = await mfaRow(userId);
  if (!row) throw new MfaError('User not found', 404, 'NOT_FOUND');
  if (row.totp_enabled === 1) throw new MfaError('Two-factor authentication is already set up. Ask an owner to reset it.', 409, 'MFA_ALREADY_ENROLLED');
  const secret = totp.generateSecret();
  await run('UPDATE users SET totp_pending_secret = ?, updated_at = ? WHERE id = ?', [sealOnce(secret), Date.now(), row.id]);
  return {
    secret,
    issuer: issuer(),
    account: row.email,
    otpauthUri: totp.otpauthUri({ secret, account: row.email, issuer: issuer() })
  };
}

function lockedMinutes(userId) {
  const entry = fails.get(userId);
  if (!entry) return 0;
  if (Date.now() - entry.first > FAIL_WINDOW_MS) {
    fails.delete(userId);
    return 0;
  }
  return entry.count >= MAX_FAILS ? Math.ceil((entry.first + FAIL_WINDOW_MS - Date.now()) / 60000) : 0;
}

function noteFail(userId) {
  const entry = fails.get(userId);
  if (!entry || Date.now() - entry.first > FAIL_WINDOW_MS) fails.set(userId, { count: 1, first: Date.now() });
  else entry.count += 1;
}

setInterval(() => {
  for (const [key, entry] of fails) if (Date.now() - entry.first > FAIL_WINDOW_MS) fails.delete(key);
}, FAIL_WINDOW_MS).unref();

function issueOpsToken(row) {
  return jwt.sign(
    { sub: row.id, role: row.platform_role, epoch: Number(row.ops_epoch) || 0, jti: crypto.randomUUID() },
    jwtSecret(),
    { audience: OPS_AUDIENCE, expiresIn: OPS_TOKEN_TTL_SECONDS }
  );
}

// Verifies a code (finishing enrolment when one is pending) and returns
// { opsToken, expiresAt, enrolledNow }.
async function verifyCode(userId, code) {
  const minutes = lockedMinutes(userId);
  if (minutes) throw new MfaError(`Too many wrong codes. Try again in ${minutes} minute(s).`, 429, 'MFA_LOCKED');
  const row = await mfaRow(userId);
  if (!row) throw new MfaError('User not found', 404, 'NOT_FOUND');
  const enrolled = row.totp_enabled === 1;
  const sealed = enrolled ? row.totp_secret : row.totp_pending_secret;
  if (!sealed) throw new MfaError('Set up two-factor authentication first', 409, 'OPS_MFA_ENROLL_REQUIRED');
  const secret = openSafe(sealed);
  if (!secret) throw new MfaError('The stored secret cannot be read. Ask an owner to reset your two-factor authentication.', 409, 'MFA_SECRET_UNREADABLE');
  const step = totp.verify(secret, code);
  if (step === null || (row.totp_last_step !== null && row.totp_last_step !== undefined && step <= Number(row.totp_last_step))) {
    noteFail(userId);
    throw new MfaError('That code is not valid. Use the current 6-digit code from your authenticator app.', 401, 'MFA_INVALID_CODE');
  }
  fails.delete(userId);
  const now = Date.now();
  if (enrolled) {
    await run('UPDATE users SET totp_last_step = ? WHERE id = ?', [step, row.id]);
  } else {
    await run(`UPDATE users SET totp_secret = totp_pending_secret, totp_pending_secret = NULL, totp_enabled = 1, totp_enabled_at = ?,
      totp_last_step = ?, updated_at = ? WHERE id = ?`, [now, step, now, row.id]);
  }
  const fresh = await mfaRow(row.id);
  return { opsToken: issueOpsToken(fresh), expiresAt: now + OPS_TOKEN_TTL_SECONDS * 1000, enrolledNow: !enrolled };
}

// -> { ok: true, expiresAt } | { ok: false, code, enrolled }
async function checkOpsToken(userId, token) {
  const row = await findUserById(userId);
  const mfa = await mfaRow(userId);
  if (!row || !mfa) return { ok: false, code: 'OPS_MFA_REQUIRED', enrolled: false };
  if (mfa.totp_enabled !== 1) return { ok: false, code: 'OPS_MFA_ENROLL_REQUIRED', enrolled: false };
  if (!token) return { ok: false, code: 'OPS_MFA_REQUIRED', enrolled: true };
  let payload;
  try {
    payload = jwt.verify(token, jwtSecret(), { audience: OPS_AUDIENCE });
  } catch {
    return { ok: false, code: 'OPS_MFA_REQUIRED', enrolled: true };
  }
  if (payload.sub !== row.id || Number(payload.epoch) !== (Number(mfa.ops_epoch) || 0) || payload.role !== row.platform_role) {
    return { ok: false, code: 'OPS_MFA_REQUIRED', enrolled: true };
  }
  return { ok: true, expiresAt: payload.exp * 1000 };
}

// Owner action (P15): the operator enrols again on their next visit; open ops sessions end.
async function resetMfa(userId) {
  const result = await run(`UPDATE users SET totp_secret = NULL, totp_pending_secret = NULL, totp_enabled = 0, totp_enabled_at = NULL,
    totp_last_step = NULL, ops_epoch = ops_epoch + 1, updated_at = ? WHERE id = ?`, [Date.now(), String(userId)]);
  fails.delete(String(userId));
  return result.rowCount > 0;
}

async function bumpOpsEpoch(userId) {
  await run('UPDATE users SET ops_epoch = ops_epoch + 1 WHERE id = ?', [String(userId)]);
}

module.exports = {
  OPS_AUDIENCE,
  OPS_TOKEN_TTL_SECONDS,
  MfaError,
  getMfaStatus,
  startEnrollment,
  verifyCode,
  checkOpsToken,
  resetMfa,
  bumpOpsEpoch,
  issueOpsToken
};
