const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { db } = require('./db');

const SALT_ROUNDS = 10;
const TOKEN_EXPIRY = '7d';

// Static fallback so the app boots without a .env file. Override via
// `JWT_SECRET` env var for production.
const DEV_FALLBACK_SECRET = 'nyandrive-crm-whatsapp-jwt-secret-v1';

function getJwtSecret() {
  return process.env.JWT_SECRET || DEV_FALLBACK_SECRET;
}

async function hashPassword(plain) {
  return bcrypt.hash(plain, SALT_ROUNDS);
}

async function verifyPassword(plain, hash) {
  if (!plain || !hash) return false;
  return bcrypt.compare(plain, hash);
}

async function updateUserPassword(userId, newPasswordPlain) {
  const hash = await bcrypt.hash(newPasswordPlain, SALT_ROUNDS);
  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
    .run(hash, Date.now(), userId);
}

function issueToken(user) {
  return jwt.sign(
    { sub: user.id, email: user.email },
    getJwtSecret(),
    { expiresIn: TOKEN_EXPIRY }
  );
}

function verifyToken(token) {
  try {
    return jwt.verify(token, getJwtSecret());
  } catch {
    return null;
  }
}

function findUserById(id) {
  return db.prepare('SELECT id, email, name, password_hash, created_at, updated_at FROM users WHERE id = ?').get(id);
}

function findUserByEmail(email) {
  return db.prepare('SELECT id, email, name, password_hash, created_at, updated_at FROM users WHERE email = ?').get(email);
}

async function createUser({ email, name, password }) {
  const id = require('crypto').randomUUID();
  const now = Date.now();
  const hash = await bcrypt.hash(password, SALT_ROUNDS);
  db.prepare('INSERT INTO users (id, email, name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, email, name || null, hash, now, now);
  return findUserById(id);
}

// Self-service sign-up is off unless ALLOW_REGISTRATION=true: every user of this
// single-tenant CRM sees every connected number and chat.
function registrationEnabled() {
  return String(process.env.ALLOW_REGISTRATION || '').toLowerCase() === 'true';
}

function publicUser(row) {
  if (!row) return null;
  return { id: row.id, email: row.email, name: row.name || null };
}

module.exports = {
  hashPassword,
  verifyPassword,
  updateUserPassword,
  issueToken,
  verifyToken,
  findUserById,
  findUserByEmail,
  publicUser,
  createUser,
  registrationEnabled
};
