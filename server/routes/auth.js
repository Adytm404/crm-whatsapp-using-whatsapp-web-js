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

const router = express.Router();

// Slow down password guessing: 5 failed logins per email+IP within 15 minutes
// locks that pair out for the rest of the window.
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILS = 5;
const loginFails = new Map(); // key -> { count, first }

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
  const user = findUserByEmail(normalizedEmail);
  const ok = user ? await verifyPassword(password, user.password_hash) : false;
  if (!ok) {
    noteFail(key);
    return res.status(401).json({ error: 'Invalid email or password' });
  }
  loginFails.delete(key);
  const token = issueToken(user);
  res.json({ token, user: publicUser(user) });
});

router.get('/registration', (req, res) => {
  res.json({ enabled: registrationEnabled() });
});

router.post('/register', async (req, res) => {
  if (!registrationEnabled()) {
    return res.status(403).json({ error: 'Pendaftaran ditutup. Minta admin membuatkan akun.' });
  }
  const { name, email, password } = req.body || {};
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    return res.status(400).json({ error: 'Email tidak valid' });
  }
  if (String(password || '').length < 8) {
    return res.status(400).json({ error: 'Password minimal 8 karakter' });
  }
  if (findUserByEmail(normalizedEmail)) {
    return res.status(409).json({ error: 'Email sudah terdaftar' });
  }
  // Self-registered accounts are always agents; only an admin can promote them.
  const user = await createUser({ email: normalizedEmail, name: String(name || '').trim().slice(0, 80), password: String(password), role: 'agent' });
  res.status(201).json({ token: issueToken(user), user: publicUser(user) });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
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
  const user = findUserById(req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  const ok = await verifyPassword(currentPassword, user.password_hash);
  if (!ok) return res.status(401).json({ error: 'Current password incorrect' });
  await updateUserPassword(user.id, newPassword);
  res.json({ ok: true });
});

module.exports = router;
