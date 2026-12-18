// /api/users — team accounts of the caller's workspace. Listing names is open to
// every signed-in user (needed to assign chats); creating, editing and removing
// accounts is admin-only. Users of other workspaces are invisible (404).
const express = require('express');
const { listUsers, createUser, updateUser, deleteUser, findUserByEmail, findWorkspaceUser, publicUser, updateUserPassword } = require('../auth');
const { requireAdmin } = require('../middleware/auth');
const { releaseAssignments } = require('../whatsapp');

const router = express.Router();

// Platform staff accounts (e.g. the server operator inside the default workspace)
// can only be changed by a platform owner.
function guardPlatformStaff(req, res, target) {
  if (target.platform_role && req.user.platformRole !== 'owner') {
    res.status(403).json({ error: 'This account can only be changed by the platform operator', code: 'PLATFORM_ONLY' });
    return false;
  }
  return true;
}

router.get('/directory', async (req, res) => {
  res.json((await listUsers(req.user.workspaceId)).map(({ id, name, email }) => ({ id, name, email })));
});

router.get('/', requireAdmin, async (req, res) => {
  res.json(await listUsers(req.user.workspaceId));
});

router.post('/', requireAdmin, async (req, res) => {
  const { email, name, password, role } = req.body || {};
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) return res.status(400).json({ error: 'Invalid email' });
  if (String(password || '').length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  if (await findUserByEmail(normalizedEmail)) return res.status(409).json({ error: 'Email is already registered' });
  try {
    const user = await createUser({
      email: normalizedEmail,
      name: String(name || '').trim().slice(0, 80),
      password: String(password),
      role: role === 'admin' ? 'admin' : 'agent',
      workspaceId: req.user.workspaceId
    });
    res.status(201).json(publicUser(user));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.patch('/:id', requireAdmin, async (req, res) => {
  try {
    const { name, role, password } = req.body || {};
    const target = await findWorkspaceUser(req.params.id, req.user.workspaceId);
    if (!target) return res.status(404).json({ error: 'User not found' });
    if (!guardPlatformStaff(req, res, target)) return;
    if (req.params.id === req.user.id && role && role !== 'admin') {
      return res.status(400).json({ error: 'You cannot remove your own admin role' });
    }
    const user = await updateUser(req.params.id, { name, role });
    if (password !== undefined) {
      if (String(password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
      await updateUserPassword(req.params.id, String(password));
    }
    res.json(publicUser(user));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.delete('/:id', requireAdmin, async (req, res) => {
  try {
    if (req.params.id === req.user.id) return res.status(400).json({ error: 'You cannot delete your own account' });
    const target = await findWorkspaceUser(req.params.id, req.user.workspaceId);
    if (!target) return res.status(404).json({ error: 'User not found' });
    if (!guardPlatformStaff(req, res, target)) return;
    if (!(await deleteUser(req.params.id))) return res.status(404).json({ error: 'User not found' });
    releaseAssignments(req.params.id);
    res.json({ success: true });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

module.exports = router;
