const { verifyToken, findUserById, publicUser } = require('../auth');
const { getWorkspace, publicWorkspace } = require('../tenancy');

function extractToken(req) {
  const header = req.headers.authorization || req.headers.Authorization;
  if (!header || typeof header !== 'string') return null;
  const [scheme, token] = header.split(' ');
  if (!scheme || scheme.toLowerCase() !== 'bearer' || !token) return null;
  return token.trim();
}

// Loads the user and their workspace fresh from the DB on every request/handshake,
// so role changes, deletions and workspace suspension apply immediately.
// Returns { user, workspace } or { error, code }.
async function loadAuthContext(token) {
  if (!token) return { error: 'Authentication required', code: 'AUTH_REQUIRED' };
  const payload = verifyToken(token);
  if (!payload?.sub) return { error: 'Invalid or expired token', code: 'INVALID_TOKEN' };
  const row = await findUserById(payload.sub);
  if (!row) return { error: 'User no longer exists', code: 'USER_MISSING' };
  const workspace = await getWorkspace(row.workspace_id);
  if (!workspace) return { error: 'Workspace not found', code: 'WORKSPACE_MISSING' };
  if (workspace.status === 'closed') return { error: 'This workspace has been closed', code: 'WORKSPACE_CLOSED' };
  const { id, email, name, role, workspaceId, platformRole } = publicUser(row);
  return { user: { id, email, name, role, workspaceId, platformRole }, workspace: publicWorkspace(workspace) };
}

async function requireAuth(req, res, next) {
  let context;
  try {
    context = await loadAuthContext(extractToken(req));
  } catch (error) {
    return next(error);
  }
  if (context.error) return res.status(401).json({ error: context.error, code: context.code });
  req.user = context.user;
  req.workspace = context.workspace;
  next();
}

async function socketAuth(socket, next) {
  const token = socket.handshake?.auth?.token
    || (typeof socket.handshake?.headers?.authorization === 'string'
      ? socket.handshake.headers.authorization.replace(/^Bearer\s+/i, '')
      : null);
  let context;
  try {
    context = await loadAuthContext(token);
  } catch (error) {
    console.error('[auth] socket handshake failed:', error.message);
    return next(new Error('Authentication unavailable'));
  }
  if (context.error) return next(new Error(context.error));
  socket.user = context.user;
  socket.workspace = context.workspace;
  next();
}

// Use after requireAuth. Admin of the user's own workspace: manages its numbers,
// users, automations. Agents work the inbox.
function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Only admins can do this', code: 'ADMIN_ONLY' });
  }
  next();
}

// Use after requireAuth. Platform staff (the operator of this server), independent
// of the workspace role: Meta app + AI credentials, backups of the whole DB.
function requirePlatformRole(...roles) {
  return (req, res, next) => {
    if (!req.user?.platformRole || !roles.includes(req.user.platformRole)) {
      return res.status(403).json({ error: 'Only the platform operator can do this', code: 'PLATFORM_ONLY' });
    }
    next();
  };
}

// Use after requireAuth on routes that send messages or connect numbers. A
// suspended workspace can still sign in and read its data.
function requireActiveWorkspace(req, res, next) {
  if (req.workspace?.status === 'suspended') {
    return res.status(423).json({ error: 'This workspace is suspended. Contact support to reactivate it.', code: 'WORKSPACE_SUSPENDED' });
  }
  next();
}

module.exports = { requireAuth, socketAuth, requireAdmin, requirePlatformRole, requireActiveWorkspace, loadAuthContext };
