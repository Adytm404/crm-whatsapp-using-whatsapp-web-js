const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { one, many, run, tx } = require('./db');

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
  await run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', [hash, Date.now(), userId]);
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

const USER_COLUMNS = 'id, email, name, role, workspace_id, platform_role, password_hash, created_at, updated_at';

async function findUserById(id) {
  if (!id) return null;
  return one(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, [String(id)]);
}

async function findUserByEmail(email) {
  if (!email) return null;
  return one(`SELECT ${USER_COLUMNS} FROM users WHERE email = ?`, [String(email)]);
}

// The user only when it belongs to this workspace (null otherwise, so callers answer 404).
async function findWorkspaceUser(id, workspaceId) {
  const user = await findUserById(id);
  return user && workspaceId && user.workspace_id === workspaceId ? user : null;
}

// Role inside the workspace. Platform roles (owner/support/finance/viewer) are separate.
const ROLES = ['admin', 'agent'];

async function createUser({ email, name, password, role = 'agent', workspaceId }) {
  if (!workspaceId) throw new Error('workspaceId is required');
  const id = require('crypto').randomUUID();
  const now = Date.now();
  const hash = await bcrypt.hash(password, SALT_ROUNDS);
  await run('INSERT INTO users (id, email, name, password_hash, created_at, updated_at, role, workspace_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, email, name || null, hash, now, now, ROLES.includes(role) ? role : 'agent', workspaceId]);
  return findUserById(id);
}

// Self-service sign-up is off unless ALLOW_REGISTRATION=true. Each sign-up
// creates a new workspace with the new user as its admin.
function registrationEnabled() {
  return String(process.env.ALLOW_REGISTRATION || '').toLowerCase() === 'true';
}

function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name || null,
    role: row.role || 'agent',
    workspaceId: row.workspace_id || null,
    platformRole: row.platform_role || null
  };
}

async function listUsers(workspaceId) {
  if (!workspaceId) return [];
  return (await many(`SELECT ${USER_COLUMNS} FROM users WHERE workspace_id = ? ORDER BY created_at ASC`, [workspaceId]))
    .map((row) => ({ ...publicUser(row), createdAt: row.created_at }));
}

async function countAdmins(workspaceId) {
  return (await one("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND workspace_id IS NOT DISTINCT FROM ?", [workspaceId || null])).c;
}

async function updateUser(id, { name, role }) {
  const user = await findUserById(id);
  if (!user) return null;
  const nextRole = role === undefined ? user.role : role;
  if (!ROLES.includes(nextRole)) throw new Error('Role must be admin or agent');
  if (user.role === 'admin' && nextRole !== 'admin' && (await countAdmins(user.workspace_id)) <= 1) {
    throw new Error('At least one admin must remain');
  }
  const nextName = name === undefined ? user.name : (String(name || '').trim().slice(0, 80) || null);
  await run('UPDATE users SET name = ?, role = ?, updated_at = ? WHERE id = ?', [nextName, nextRole, Date.now(), id]);
  return findUserById(id);
}

async function deleteUser(id) {
  const user = await findUserById(id);
  if (!user) return false;
  if (user.role === 'admin' && (await countAdmins(user.workspace_id)) <= 1) throw new Error('At least one admin must remain');
  await tx(async (t) => {
    await t.run('DELETE FROM users WHERE id = ?', [id]);
    // Release the chats this user was handling.
    await t.run('UPDATE chats SET assigned_user_id = NULL WHERE assigned_user_id = ?', [id]);
  });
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
  findWorkspaceUser,
  publicUser,
  createUser,
  registrationEnabled,
  listUsers,
  updateUser,
  deleteUser,
  ROLES
};
