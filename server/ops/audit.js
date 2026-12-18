// Operator audit log: who did what, to which workspace, why, from where.
// Append-only (a trigger refuses UPDATE and DELETE of rows younger than two
// years, migration 003). Every mutating /api/ops call writes one row.
const { one, many, jsonStringify, jsonParse } = require('../db');

const MAX_PAYLOAD_CHARS = 4000;
// Never written into the log, whatever a handler passes in.
const SECRET_KEYS = /password|secret|api_?key|access_?token|totp|^(token|code)$/i;

function scrub(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (depth > 4) return '[…]';
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => scrub(v, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [key, v] of Object.entries(value)) {
      out[key] = SECRET_KEYS.test(key) ? (v ? '[redacted]' : v) : scrub(v, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string' && value.length > 500) return `${value.slice(0, 500)}…`;
  return value;
}

function actorOf(req) {
  return {
    id: req?.user?.id || null,
    email: req?.user?.email || null,
    role: req?.user?.platformRole || null,
    ip: req?.ip || null
  };
}

// t: optional transaction helpers (so the audit row commits with the action).
async function writeAudit(req, { action, workspaceId = null, target = null, payload = null, reason = null }, t = null) {
  const actor = actorOf(req);
  let json = payload === null || payload === undefined ? null : jsonStringify(scrub(payload));
  if (json && json.length > MAX_PAYLOAD_CHARS) json = jsonStringify({ truncated: true, preview: json.slice(0, MAX_PAYLOAD_CHARS) });
  const db = t || { one };
  return db.one(`
    INSERT INTO operator_audit_log (actor_id, actor_email, actor_role, action, workspace_id, target, payload_json, reason, ip, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
  [actor.id, actor.email, actor.role, String(action), workspaceId, target ? String(target).slice(0, 200) : null, json,
    reason ? String(reason).slice(0, 1000) : null, actor.ip, Date.now()]);
}

function rowToAudit(row) {
  return {
    id: Number(row.id),
    actorId: row.actor_id,
    actorEmail: row.actor_email,
    actorRole: row.actor_role,
    action: row.action,
    workspaceId: row.workspace_id,
    workspaceName: row.workspace_name || null,
    target: row.target,
    payload: jsonParse(row.payload_json, null),
    reason: row.reason,
    ip: row.ip,
    createdAt: row.created_at
  };
}

// filters: { q, action, actor, workspaceId, from, to, before (id), limit }
async function listAudit(filters = {}) {
  const where = [];
  const params = [];
  if (filters.workspaceId) { where.push('a.workspace_id = ?'); params.push(String(filters.workspaceId)); }
  if (filters.action) { where.push('a.action LIKE ?'); params.push(`${String(filters.action).replace(/[%_]/g, '')}%`); }
  if (filters.actor) { where.push('(a.actor_email ILIKE ? OR a.actor_id = ?)'); params.push(`%${filters.actor}%`, String(filters.actor)); }
  if (filters.from) { where.push('a.created_at >= ?'); params.push(Number(filters.from)); }
  if (filters.to) { where.push('a.created_at <= ?'); params.push(Number(filters.to)); }
  if (filters.before) { where.push('a.id < ?'); params.push(Number(filters.before)); }
  if (filters.q) {
    const q = `%${String(filters.q).slice(0, 100)}%`;
    where.push('(a.action ILIKE ? OR a.reason ILIKE ? OR a.actor_email ILIKE ? OR a.target ILIKE ? OR w.name ILIKE ? OR a.payload_json ILIKE ?)');
    params.push(q, q, q, q, q, q);
  }
  const limit = Math.min(500, Math.max(1, Number(filters.limit) || 100));
  const rows = await many(`
    SELECT a.*, w.name AS workspace_name FROM operator_audit_log a
    LEFT JOIN workspaces w ON w.id = a.workspace_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY a.id DESC LIMIT ?`, [...params, limit]);
  return rows.map(rowToAudit);
}

module.exports = { writeAudit, listAudit, scrub };
