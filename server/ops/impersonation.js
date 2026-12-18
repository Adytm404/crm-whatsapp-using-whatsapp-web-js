// Ops P11: a read-only view of a workspace for support (decision A4): reason
// required, 30 minutes, audit-logged, and the workspace admins get an in-app
// notification. The token (audience 'impersonation') is checked by
// middleware/auth.js, which refuses every non-GET request with
// 403 IMPERSONATION_READ_ONLY.
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { one, many, run } = require('../db');
const { notify } = require('../billing/notifications');

const DURATION_MS = 30 * 60 * 1000;

function jwtSecret() {
  return process.env.JWT_SECRET || 'nyandrive-crm-whatsapp-jwt-secret-v1';
}

class ImpersonationError extends Error {
  constructor(message, status = 400, code = 'VALIDATION') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function rowToSession(row) {
  if (!row) return null;
  return {
    id: row.id,
    operatorId: row.operator_id,
    operatorEmail: row.operator_email,
    workspaceId: row.workspace_id,
    workspaceName: row.workspace_name || null,
    reason: row.reason,
    startedAt: row.started_at,
    expiresAt: Number(row.expires_at),
    endedAt: row.ended_at || null,
    active: !row.ended_at && Number(row.expires_at) > Date.now()
  };
}

async function startImpersonation({ operator, workspace, reason, ip, durationMs = DURATION_MS }) {
  const cleanReason = String(reason || '').trim();
  if (cleanReason.length < 5) throw new ImpersonationError('Give a reason (at least 5 characters)');
  if (!workspace) throw new ImpersonationError('Workspace not found', 404, 'NOT_FOUND');
  const id = `imp_${crypto.randomUUID()}`;
  const now = Date.now();
  const expiresAt = now + durationMs;
  await run(`INSERT INTO impersonation_sessions (id, operator_id, operator_email, workspace_id, reason, ip, started_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [id, operator.id, operator.email, workspace.id, cleanReason.slice(0, 500), ip || null, now, expiresAt]);
  const token = jwt.sign({ sub: operator.id, sid: id }, jwtSecret(), { audience: 'impersonation', expiresIn: Math.ceil(durationMs / 1000) });
  await notify(workspace.id, {
    kind: 'support_access', level: 'warning', adminOnly: true,
    title: 'Support is viewing your workspace',
    body: `${operator.email} from the platform team opened a read-only view of this workspace for 30 minutes. Reason: ${cleanReason.slice(0, 200)}`,
    dedupeKey: `impersonation:${id}`
  });
  return { session: rowToSession({ id, operator_id: operator.id, operator_email: operator.email, workspace_id: workspace.id, workspace_name: workspace.name, reason: cleanReason, started_at: now, expires_at: expiresAt }), token };
}

async function endImpersonation(sessionId, operatorId = null) {
  const row = await one('SELECT * FROM impersonation_sessions WHERE id = ?', [String(sessionId)]);
  if (!row) throw new ImpersonationError('Session not found', 404, 'NOT_FOUND');
  if (operatorId && row.operator_id !== operatorId) throw new ImpersonationError('Session not found', 404, 'NOT_FOUND');
  if (!row.ended_at) await run('UPDATE impersonation_sessions SET ended_at = ? WHERE id = ? AND ended_at IS NULL', [Date.now(), row.id]);
  return rowToSession({ ...row, ended_at: row.ended_at || Date.now() });
}

async function listImpersonations({ workspaceId = null, limit = 50 } = {}) {
  const rows = await many(`
    SELECT s.*, w.name AS workspace_name FROM impersonation_sessions s LEFT JOIN workspaces w ON w.id = s.workspace_id
    ${workspaceId ? 'WHERE s.workspace_id = ?' : ''} ORDER BY s.started_at DESC LIMIT ?`,
  workspaceId ? [workspaceId, Math.min(200, Number(limit) || 50)] : [Math.min(200, Number(limit) || 50)]);
  return rows.map(rowToSession);
}

module.exports = { DURATION_MS, ImpersonationError, startImpersonation, endImpersonation, listImpersonations };
