// Ops P14: in-app announcement banners for every workspace or chosen ones
// (maintenance, new features, Meta price changes). The customer app reads
// GET /api/announcements; Ops does the CRUD.
const crypto = require('crypto');
const { one, many, run, jsonParse, jsonStringify } = require('../db');

const LEVELS = ['info', 'success', 'warning', 'danger'];

class AnnouncementError extends Error {
  constructor(message, status = 400, code = 'VALIDATION') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function rowToAnnouncement(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    body: row.body || '',
    level: row.level,
    audience: row.audience,
    workspaceIds: jsonParse(row.workspace_ids_json, []) || [],
    startsAt: row.starts_at || null,
    endsAt: row.ends_at || null,
    createdBy: row.created_by || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at || null
  };
}

function parseTime(value, label) {
  if (value === null || value === undefined || value === '') return null;
  const ms = typeof value === 'number' ? value : (Number.isFinite(Number(value)) ? Number(value) : Date.parse(value));
  if (!Number.isFinite(ms)) throw new AnnouncementError(`${label} is not a valid date`);
  return ms;
}

function clean(input = {}) {
  const title = String(input.title || '').trim().slice(0, 120);
  if (!title) throw new AnnouncementError('Title is required');
  const level = LEVELS.includes(input.level) ? input.level : 'info';
  const audience = input.audience === 'workspaces' ? 'workspaces' : 'all';
  const workspaceIds = audience === 'workspaces'
    ? Array.from(new Set((Array.isArray(input.workspaceIds) ? input.workspaceIds : []).map(String).filter(Boolean))).slice(0, 500)
    : [];
  if (audience === 'workspaces' && !workspaceIds.length) throw new AnnouncementError('Choose at least one workspace');
  const startsAt = parseTime(input.startsAt, 'Start');
  const endsAt = parseTime(input.endsAt, 'End');
  if (startsAt && endsAt && endsAt <= startsAt) throw new AnnouncementError('End must be after start');
  return { title, body: String(input.body || '').trim().slice(0, 1000), level, audience, workspaceIds, startsAt, endsAt };
}

async function listAnnouncements() {
  return (await many('SELECT * FROM announcements ORDER BY created_at DESC')).map(rowToAnnouncement);
}

async function createAnnouncement(input, actor) {
  const a = clean(input);
  const id = `ann_${crypto.randomUUID()}`;
  const now = Date.now();
  await run(`INSERT INTO announcements (id, title, body, level, audience, workspace_ids_json, starts_at, ends_at, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  [id, a.title, a.body, a.level, a.audience, jsonStringify(a.workspaceIds), a.startsAt, a.endsAt, actor, now, now]);
  return rowToAnnouncement(await one('SELECT * FROM announcements WHERE id = ?', [id]));
}

async function updateAnnouncement(id, input) {
  const a = clean(input);
  const result = await run(`UPDATE announcements SET title = ?, body = ?, level = ?, audience = ?, workspace_ids_json = ?, starts_at = ?, ends_at = ?, updated_at = ? WHERE id = ?`,
    [a.title, a.body, a.level, a.audience, jsonStringify(a.workspaceIds), a.startsAt, a.endsAt, Date.now(), String(id)]);
  if (!result.rowCount) throw new AnnouncementError('Announcement not found', 404, 'NOT_FOUND');
  return rowToAnnouncement(await one('SELECT * FROM announcements WHERE id = ?', [String(id)]));
}

async function deleteAnnouncement(id) {
  return (await run('DELETE FROM announcements WHERE id = ?', [String(id)])).rowCount > 0;
}

// What a workspace's users see now.
async function activeAnnouncements(workspaceId, now = Date.now()) {
  const rows = await many(`
    SELECT * FROM announcements WHERE (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at > ?)
    ORDER BY created_at DESC LIMIT 20`, [now, now]);
  return rows.map(rowToAnnouncement)
    .filter((a) => a.audience === 'all' || a.workspaceIds.includes(workspaceId))
    .map(({ id, title, body, level, startsAt, endsAt }) => ({ id, title, body, level, startsAt, endsAt }));
}

module.exports = { LEVELS, AnnouncementError, listAnnouncements, createAnnouncement, updateAnnouncement, deleteAnnouncement, activeAnnouncements };
