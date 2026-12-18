const express = require('express');
const {
  findUserByEmail,
  findUserById,
  verifyPassword,
  updateUserPassword,
  issueToken,
  publicUser,
  createUser,
  registrationEnabled
} = require('../auth');
const { requireAuth } = require('../middleware/auth');
const { getWorkspace, createWorkspace, deleteWorkspace, publicWorkspace } = require('../tenancy');
const passwordReset = require('../ops/passwordReset');

const router = express.Router();

// Slow down password guessing: 5 failed logins per email+IP within 15 minutes
// locks that pair out for the rest of the window.
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILS = 5;
const loginFails = new Map(); // key -> { count, first }

// Login/me/register payload: the user plus their workspace and platform role.
async function sessionPayload(row) {
  const workspace = publicWorkspace(await getWorkspace(row.workspace_id));
  const user = publicUser(row);
  return { user: { ...user, workspace }, workspace, platformRole: user.platformRole };
}

function loginKey(req, email) {
  return `${req.ip}|${email}`;
}

function isLockedOut(key) {
  const entry = loginFails.get(key);
  if (!entry) return 0;
  if (Date.now() - entry.first > LOGIN_WINDOW_MS) {
    loginFails.delete(key);
    return 0;
  }
  return entry.count >= LOGIN_MAX_FAILS ? Math.ceil((entry.first + LOGIN_WINDOW_MS - Date.now()) / 60000) : 0;
}

function noteFail(key) {
  const entry = loginFails.get(key);
  if (!entry || Date.now() - entry.first > LOGIN_WINDOW_MS) loginFails.set(key, { count: 1, first: Date.now() });
  else entry.count += 1;
}

setInterval(() => {
  for (const [key, entry] of loginFails) if (Date.now() - entry.first > LOGIN_WINDOW_MS) loginFails.delete(key);
}, LOGIN_WINDOW_MS).unref();

router.post('/login', async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }
  const normalizedEmail = String(email).trim().toLowerCase();
  const key = loginKey(req, normalizedEmail);
  const lockedMinutes = isLockedOut(key);
  if (lockedMinutes) {
    return res.status(429).json({ error: `Too many failed attempts. Try again in ${lockedMinutes} minute(s).` });
  }
  const user = await findUserByEmail(normalizedEmail);
  const ok = user ? await verifyPassword(password, user.password_hash) : false;
  if (!ok) {
    noteFail(key);
    return res.status(401).json({ error: 'Invalid email or password' });
  }
  loginFails.delete(key);
  const workspace = await getWorkspace(user.workspace_id);
  if (!workspace) return res.status(403).json({ error: 'Akun ini belum terhubung ke workspace. Hubungi admin.', code: 'WORKSPACE_MISSING' });
  if (workspace.status === 'closed') return res.status(403).json({ error: 'Workspace ini sudah ditutup.', code: 'WORKSPACE_CLOSED' });
  const token = issueToken(user);
  res.json({ token, ...(await sessionPayload(user)) });
});

router.get('/registration', (req, res) => {
  res.json({ enabled: registrationEnabled() });
});

router.post('/register', async (req, res) => {
  if (!registrationEnabled()) {
    return res.status(403).json({ error: 'Pendaftaran ditutup. Minta admin membuatkan akun.' });
  }
  const { name, email, password, businessName } = req.body || {};
  const cleanBusinessName = String(businessName || '').trim();
  if (!cleanBusinessName) {
    return res.status(400).json({ error: 'Nama bisnis wajib diisi' });
  }
  if (cleanBusinessName.length > 80) {
    return res.status(400).json({ error: 'Nama bisnis maksimal 80 karakter' });
  }
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    return res.status(400).json({ error: 'Email tidak valid' });
  }
  if (String(password || '').length < 8) {
    return res.status(400).json({ error: 'Password minimal 8 karakter' });
  }
  if (await findUserByEmail(normalizedEmail)) {
    return res.status(409).json({ error: 'Email sudah terdaftar' });
  }
  // Every sign-up is a new business: its own workspace, with this user as its admin.
  const workspace = await createWorkspace(cleanBusinessName);
  let user;
  try {
    user = await createUser({
      email: normalizedEmail,
      name: String(name || '').trim().slice(0, 80),
      password: String(password),
      role: 'admin',
      workspaceId: workspace.id
    });
  } catch (error) {
    await deleteWorkspace(workspace.id).catch(() => {});
    if (/UNIQUE/i.test(error.message)) return res.status(409).json({ error: 'Email sudah terdaftar' });
    console.error('[auth] registration failed:', error);
    return res.status(500).json({ error: 'Pendaftaran gagal, coba lagi' });
  }
  res.status(201).json({ token: issueToken(user), ...(await sessionPayload(user)) });
});

router.get('/me', requireAuth, async (req, res) => {
  if (req.user.impersonation) {
    // Read-only support view: the workspace being viewed, not the operator's own.
    const { impersonation, ...user } = req.user;
    return res.json({ user: { ...user, workspace: req.workspace }, workspace: req.workspace, platformRole: null, impersonation });
  }
  const row = await findUserById(req.user.id);
  res.json(await sessionPayload(row));
});

// ---------- One-time password links (from Ops: reset, or invite after a lead) ----------
const resetAttempts = new Map(); // ip -> { count, first }
function resetLimited(req) {
  const now = Date.now();
  const entry = resetAttempts.get(req.ip);
  if (!entry || now - entry.first > LOGIN_WINDOW_MS) {
    resetAttempts.set(req.ip, { count: 1, first: now });
    return false;
  }
  entry.count += 1;
  return entry.count > 20;
}
setInterval(() => {
  for (const [key, entry] of resetAttempts) if (Date.now() - entry.first > LOGIN_WINDOW_MS) resetAttempts.delete(key);
}, LOGIN_WINDOW_MS).unref();

router.get('/reset-password/:token', async (req, res) => {
  if (resetLimited(req)) return res.status(429).json({ error: 'Too many attempts. Try again later.', code: 'RATE_LIMITED' });
  try {
    res.json(await passwordReset.describeToken(req.params.token));
  } catch (error) {
    res.status(error.status || 500).json({ error: error.message, code: error.code || null });
  }
});

// body: { token, password }
router.post('/reset-password', async (req, res) => {
  if (resetLimited(req)) return res.status(429).json({ error: 'Too many attempts. Try again later.', code: 'RATE_LIMITED' });
  try {
    res.json({ ok: true, ...(await passwordReset.consumeToken(req.body?.token, req.body?.password)) });
  } catch (error) {
    res.status(error.status || 500).json({ error: error.message, code: error.code || null });
  }
});

router.post('/logout', requireAuth, (req, res) => {
  res.json({ ok: true });
});

router.post('/change-password', requireAuth, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: 'Current and new password required' });
  }
  if (String(newPassword).length < 6) {
    return res.status(400).json({ error: 'New password must be at least 6 characters' });
  }
  const user = await findUserById(req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  const ok = await verifyPassword(currentPassword, user.password_hash);
  if (!ok) return res.status(401).json({ error: 'Current password incorrect' });
  await updateUserPassword(user.id, newPassword);
  res.json({ ok: true });
});

module.exports = router;
