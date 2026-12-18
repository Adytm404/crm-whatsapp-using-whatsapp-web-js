// In-app notifications for a workspace (trial and balance reminders, top-ups).
// A dedupe key makes a reminder appear once however often the sweep runs.
// Emitted to the workspace room as `billing_notice` after the row is written.
const crypto = require('crypto');
const { one, many, run } = require('../db');
const realtime = require('../realtime');
const clock = require('./clock');

function rowToNotification(row) {
  if (!row) return null;
  return {
    id: row.id,
    kind: row.kind,
    level: row.level,
    title: row.title,
    body: row.body || '',
    link: row.link || null,
    adminOnly: row.admin_only === 1,
    readAt: row.read_at || null,
    createdAt: row.created_at
  };
}

// Inside a transaction pass its helpers as `t`; the caller emits afterwards
// (emitNotification) so a rolled-back reminder is never shown.
async function insertNotification(t, workspaceId, { kind, level = 'info', title, body = '', link = null, adminOnly = false, dedupeKey = null }) {
  const db = t || { one };
  const row = await db.one(`
    INSERT INTO notifications (id, workspace_id, kind, level, title, body, link, admin_only, dedupe_key, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT DO NOTHING
    RETURNING *`,
  [`ntf_${crypto.randomUUID()}`, workspaceId, kind, level, title, body, link, adminOnly ? 1 : 0, dedupeKey, clock.now()]);
  return rowToNotification(row);
}

function emitNotification(workspaceId, notification) {
  if (notification) realtime.toWorkspace(workspaceId, 'billing_notice', { workspaceId, notification });
}

async function notify(workspaceId, input) {
  const notification = await insertNotification(null, workspaceId, input);
  emitNotification(workspaceId, notification);
  return notification;
}

async function listNotifications(workspaceId, { isAdmin = false, limit = 30 } = {}) {
  const rows = await many(`
    SELECT * FROM notifications
    WHERE workspace_id = ? AND (admin_only = 0 OR ?::int = 1)
    ORDER BY created_at DESC LIMIT ?`, [workspaceId, isAdmin ? 1 : 0, Math.min(100, Math.max(1, Number(limit) || 30))]);
  const unread = await one(`
    SELECT COUNT(*) AS n FROM notifications
    WHERE workspace_id = ? AND read_at IS NULL AND (admin_only = 0 OR ?::int = 1)`, [workspaceId, isAdmin ? 1 : 0]);
  return { notifications: rows.map(rowToNotification), unread: unread?.n || 0 };
}

async function markRead(workspaceId, ids = null) {
  if (Array.isArray(ids) && ids.length) {
    const clean = ids.map(String).slice(0, 200);
    await run(`UPDATE notifications SET read_at = ? WHERE workspace_id = ? AND read_at IS NULL AND id = ANY(?::text[])`, [clock.now(), workspaceId, clean]);
  } else {
    await run('UPDATE notifications SET read_at = ? WHERE workspace_id = ? AND read_at IS NULL', [clock.now(), workspaceId]);
  }
}

module.exports = { insertNotification, emitNotification, notify, listNotifications, markRead, rowToNotification };
