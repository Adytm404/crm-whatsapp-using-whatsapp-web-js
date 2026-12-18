// /api/users — team accounts. Listing names is open to every signed-in user
// (needed to assign chats); creating, editing and removing accounts is admin-only.
const express = require('express');
const { listUsers, createUser, updateUser, deleteUser, findUserByEmail, findUserById, publicUser, updateUserPassword } = require('../auth');
const { requireAdmin } = require('../middleware/auth');
const { releaseAssignments } = require('../whatsapp');

const router = express.Router();

router.get('/directory', (req, res) => {
  res.json(listUsers().map(({ id, name, email }) => ({ id, name, email })));
});

router.get('/', requireAdmin, (req, res) => {
  res.json(listUsers());
});

router.post('/', requireAdmin, async (req, res) => {
  const { email, name, password, role } = req.body || {};
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) return res.status(400).json({ error: 'Invalid email' });
  if (String(password || '').length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  if (findUserByEmail(normalizedEmail)) return res.status(409).json({ error: 'Email is already registered' });
  const user = await createUser({
    email: normalizedEmail,
    name: String(name || '').trim().slice(0, 80),
    password: String(password),
    role: role === 'admin' ? 'admin' : 'agent'
  });
  res.status(201).json(publicUser(user));
});

router.patch('/:id', requireAdmin, async (req, res) => {
  try {
    const { name, role, password } = req.body || {};
    if (!findUserById(req.params.id)) return res.status(404).json({ error: 'User not found' });
    if (req.params.id === req.user.id && role && role !== 'admin') {
      return res.status(400).json({ error: 'You cannot remove your own admin role' });
    }
    const user = updateUser(req.params.id, { name, role });
    if (password !== undefined) {
      if (String(password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
      await updateUserPassword(req.params.id, String(password));
    }
    res.json(publicUser(user));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.delete('/:id', requireAdmin, (req, res) => {
  try {
    if (req.params.id === req.user.id) return res.status(400).json({ error: 'You cannot delete your own account' });
    if (!deleteUser(req.params.id)) return res.status(404).json({ error: 'User not found' });
    releaseAssignments(req.params.id);
    res.json({ success: true });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

module.exports = router;
