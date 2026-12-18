// Recent processing errors for Ops → System and the dashboard alerts: webhook
// processing, Meta API (number verification), Duitku. Kept in a small
// in-memory ring buffer and in system_events (pruned to the newest rows).
// Never throws: logging must not break the code path that failed.
const { many, run } = require('../db');

const RING_SIZE = 200;
const KEEP_ROWS = 5000;
const MAX_PER_MINUTE = 120;

const ring = [];
let minuteStart = 0;
let minuteCount = 0;
let sincePrune = 0;

async function recordSystemEvent(source, message, { level = 'error', detail = null, workspaceId = null, deviceId = null } = {}) {
  const event = {
    source: String(source || 'app').slice(0, 40),
    level,
    message: String(message || '').slice(0, 500),
    detail: detail === null || detail === undefined ? null : String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 2000),
    workspaceId,
    deviceId,
    createdAt: Date.now()
  };
  ring.push(event);
  if (ring.length > RING_SIZE) ring.shift();
  const now = Date.now();
  if (now - minuteStart > 60000) {
    minuteStart = now;
    minuteCount = 0;
  }
  minuteCount += 1;
  if (minuteCount > MAX_PER_MINUTE) return event; // a storm: the ring buffer still has it
  try {
    await run('INSERT INTO system_events (source, level, message, detail, workspace_id, device_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [event.source, event.level, event.message, event.detail, workspaceId, deviceId, event.createdAt]);
    sincePrune += 1;
    if (sincePrune >= 200) {
      sincePrune = 0;
      await run('DELETE FROM system_events WHERE id < (SELECT MIN(id) FROM (SELECT id FROM system_events ORDER BY id DESC LIMIT ?) AS keep)', [KEEP_ROWS]);
    }
  } catch (error) {
    // The table may not exist yet during boot, or the DB is the thing failing.
    if (!/does not exist/.test(error.message)) console.warn(`[systemLog] not stored: ${error.message}`);
  }
  return event;
}

// Fire-and-forget form for sync code paths.
function logSystemEvent(source, message, extra) {
  recordSystemEvent(source, message, extra).catch(() => {});
}

async function listSystemEvents({ source = null, limit = 100, since = null } = {}) {
  const where = [];
  const params = [];
  if (source) { where.push('source = ?'); params.push(String(source)); }
  if (since) { where.push('created_at >= ?'); params.push(Number(since)); }
  const rows = await many(`
    SELECT e.*, w.name AS workspace_name FROM system_events e LEFT JOIN workspaces w ON w.id = e.workspace_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY e.id DESC LIMIT ?`,
  [...params, Math.min(500, Math.max(1, Number(limit) || 100))]);
  return rows.map((r) => ({
    id: Number(r.id), source: r.source, level: r.level, message: r.message, detail: r.detail,
    workspaceId: r.workspace_id, workspaceName: r.workspace_name || null, deviceId: r.device_id, createdAt: r.created_at
  }));
}

async function countSince(since) {
  const rows = await many('SELECT source, COUNT(*) AS n FROM system_events WHERE created_at >= ? GROUP BY source', [since]);
  return Object.fromEntries(rows.map((r) => [r.source, Number(r.n)]));
}

function recentInMemory() {
  return ring.slice().reverse();
}

module.exports = { recordSystemEvent, logSystemEvent, listSystemEvents, countSince, recentInMemory };
