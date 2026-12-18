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
  return db.prepare('SELECT id, email, name, role, password_hash, created_at, updated_at FROM users WHERE id = ?').get(id);
}

function findUserByEmail(email) {
  return db.prepare('SELECT id, email, name, role, password_hash, created_at, updated_at FROM users WHERE email = ?').get(email);
}

const ROLES = ['admin', 'agent'];

async function createUser({ email, name, password, role = 'agent' }) {
  const id = require('crypto').randomUUID();
  const now = Date.now();
  const hash = await bcrypt.hash(password, SALT_ROUNDS);
  db.prepare('INSERT INTO users (id, email, name, password_hash, created_at, updated_at, role) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, email, name || null, hash, now, now, ROLES.includes(role) ? role : 'agent');
  return findUserById(id);
}

// Self-service sign-up is off unless ALLOW_REGISTRATION=true: every user of this
// single-tenant CRM sees every connected number and chat.
function registrationEnabled() {
  return String(process.env.ALLOW_REGISTRATION || '').toLowerCase() === 'true';
}

function publicUser(row) {
  if (!row) return null;
  return { id: row.id, email: row.email, name: row.name || null, role: row.role || 'agent' };
}

function listUsers() {
  return db.prepare('SELECT id, email, name, role, created_at FROM users ORDER BY created_at ASC').all()
    .map((row) => ({ ...publicUser(row), createdAt: row.created_at }));
}

function countAdmins() {
  return db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").get().c;
}

function updateUser(id, { name, role }) {
  const user = findUserById(id);
  if (!user) return null;
  const nextRole = role === undefined ? user.role : role;
  if (!ROLES.includes(nextRole)) throw new Error('Role must be admin or agent');
  if (user.role === 'admin' && nextRole !== 'admin' && countAdmins() <= 1) {
    throw new Error('At least one admin must remain');
  }
  const nextName = name === undefined ? user.name : (String(name || '').trim().slice(0, 80) || null);
  db.prepare('UPDATE users SET name = ?, role = ?, updated_at = ? WHERE id = ?').run(nextName, nextRole, Date.now(), id);
  return findUserById(id);
}

function deleteUser(id) {
  const user = findUserById(id);
  if (!user) return false;
  if (user.role === 'admin' && countAdmins() <= 1) throw new Error('At least one admin must remain');
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  // Release the chats this user was handling.
  db.prepare('UPDATE chats SET assigned_user_id = NULL WHERE assigned_user_id = ?').run(id);
  return true;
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
  registrationEnabled,
  listUsers,
  updateUser,
  deleteUser,
  ROLES
};
