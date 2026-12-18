const { verifyToken, findUserById, publicUser } = require('../auth');

function extractToken(req) {
  const header = req.headers.authorization || req.headers.Authorization;
  if (!header || typeof header !== 'string') return null;
  const [scheme, token] = header.split(' ');
  if (!scheme || scheme.toLowerCase() !== 'bearer' || !token) return null;
  return token.trim();
}

function requireAuth(req, res, next) {
  const token = extractToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const payload = verifyToken(token);
  if (!payload?.sub) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
  const user = findUserById(payload.sub);
  if (!user) {
    return res.status(401).json({ error: 'User no longer exists' });
  }
  req.user = publicUser(user);
  next();
}

function socketAuth(socket, next) {
  const token = socket.handshake?.auth?.token
    || (typeof socket.handshake?.headers?.authorization === 'string'
      ? socket.handshake.headers.authorization.replace(/^Bearer\s+/i, '')
      : null);
  if (!token) return next(new Error('Authentication required'));
  const payload = verifyToken(token);
  if (!payload?.sub) return next(new Error('Invalid or expired token'));
  const user = findUserById(payload.sub);
  if (!user) return next(new Error('User no longer exists'));
  socket.user = publicUser(user);
  next();
}

// Use after requireAuth. Agents work the inbox; admins manage numbers, Meta and
// AI credentials, backups and users.
function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Only admins can do this', code: 'ADMIN_ONLY' });
  }
  next();
}

module.exports = { requireAuth, socketAuth, requireAdmin };
