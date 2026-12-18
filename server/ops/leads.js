// Ops P9: leads from the landing's "Minta akses" form (POST /api/public/leads,
// rate-limited, honeypot) and from the team; converting a lead creates a
// workspace with an admin account and returns a one-time set-password link.
const crypto = require('crypto');
const { one, many, run } = require('../db');
const { createWorkspace, deleteWorkspace } = require('../tenancy');
const { createUser, findUserByEmail } = require('../auth');
const { createPasswordLink } = require('./passwordReset');
const { notifyTeam } = require('./notifier');

const STATUSES = ['new', 'contacted', 'trial', 'converted', 'lost'];
const PUBLIC_WINDOW_MS = 60 * 60 * 1000;
const PUBLIC_MAX_PER_WINDOW = 5;
const publicHits = new Map(); // ip -> { count, first }

class LeadError extends Error {
  constructor(message, status = 400, code = 'VALIDATION') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function rowToLead(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name || '',
    business: row.business || '',
    phone: row.phone || '',
    email: row.email || '',
    source: row.source || '',
    message: row.message || '',
    status: row.status,
    notes: row.notes || '',
    workspaceId: row.workspace_id || null,
    workspaceName: row.workspace_name || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at || null
  };
}

function text(value, max) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

function cleanInput(input = {}) {
  const email = text(input.email, 120).toLowerCase();
  const phone = text(input.phone, 30).replace(/[^\d+]/g, '');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new LeadError('E-mail is not valid');
  if (phone && !/^\+?\d{8,15}$/.test(phone)) throw new LeadError('Phone number is not valid');
  return {
    name: text(input.name, 80),
    business: text(input.business, 80),
    phone,
    email,
    source: text(input.source, 40),
    message: text(input.message, 1000)
  };
}

function publicRateLimited(ip) {
  const now = Date.now();
  const entry = publicHits.get(ip);
  if (!entry || now - entry.first > PUBLIC_WINDOW_MS) {
    publicHits.set(ip, { count: 1, first: now });
    return false;
  }
  entry.count += 1;
  return entry.count > PUBLIC_MAX_PER_WINDOW;
}

setInterval(() => {
  for (const [key, entry] of publicHits) if (Date.now() - entry.first > PUBLIC_WINDOW_MS) publicHits.delete(key);
}, PUBLIC_WINDOW_MS).unref();

// -> { status, body }. A filled honeypot gets the same 201 as a real lead, but nothing is stored.
async function submitPublicLead(body = {}, { ip = null } = {}) {
  if (publicRateLimited(ip || 'unknown')) return { status: 429, body: { error: 'Too many requests. Try again later.', code: 'RATE_LIMITED' } };
  if (text(body.website, 200) || text(body.company_url, 200)) return { status: 201, body: { ok: true } };
  let lead;
  try {
    lead = cleanInput({ ...body, source: body.source || 'landing' });
  } catch (error) {
    return { status: 400, body: { error: error.message, code: error.code } };
  }
  if (!lead.phone && !lead.email) return { status: 400, body: { error: 'Give a WhatsApp number or an e-mail address', code: 'VALIDATION' } };
  if (!lead.name && !lead.business) return { status: 400, body: { error: 'Give your name or your business name', code: 'VALIDATION' } };
  const created = await createLead(lead, { ip });
  notifyTeam('lead.created', { leadId: created.id, business: created.business, source: created.source });
  return { status: 201, body: { ok: true } };
}

async function createLead(input, { ip = null } = {}) {
  const lead = cleanInput(input);
  const id = `lead_${crypto.randomUUID()}`;
  const now = Date.now();
  await run(`INSERT INTO leads (id, name, business, phone, email, source, message, status, notes, ip, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?)`,
  [id, lead.name || null, lead.business || null, lead.phone || null, lead.email || null, lead.source || null, lead.message || null,
    text(input.notes, 2000) || null, ip, now, now]);
  return getLead(id);
}

async function getLead(id) {
  return rowToLead(await one('SELECT l.*, w.name AS workspace_name FROM leads l LEFT JOIN workspaces w ON w.id = l.workspace_id WHERE l.id = ?', [String(id)]));
}

async function listLeads({ status = null, q = null, limit = 200 } = {}) {
  const where = [];
  const params = [];
  if (status && STATUSES.includes(status)) { where.push('l.status = ?'); params.push(status); }
  if (q) {
    const like = `%${String(q).slice(0, 80)}%`;
    where.push('(l.name ILIKE ? OR l.business ILIKE ? OR l.phone ILIKE ? OR l.email ILIKE ?)');
    params.push(like, like, like, like);
  }
  const rows = await many(`SELECT l.*, w.name AS workspace_name FROM leads l LEFT JOIN workspaces w ON w.id = l.workspace_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY l.created_at DESC LIMIT ?`, [...params, Math.min(500, Number(limit) || 200)]);
  return rows.map(rowToLead);
}

async function updateLead(id, input = {}) {
  const current = await getLead(id);
  if (!current) throw new LeadError('Lead not found', 404, 'NOT_FOUND');
  const merged = cleanInput({ ...current, ...input });
  const status = input.status === undefined ? current.status : String(input.status);
  if (!STATUSES.includes(status)) throw new LeadError('Status must be new, contacted, trial, converted or lost');
  const notes = input.notes === undefined ? current.notes : text(input.notes, 2000);
  await run('UPDATE leads SET name = ?, business = ?, phone = ?, email = ?, source = ?, status = ?, notes = ?, updated_at = ? WHERE id = ?',
    [merged.name || null, merged.business || null, merged.phone || null, merged.email || null, merged.source || null, status, notes || null, Date.now(), current.id]);
  return getLead(current.id);
}

// body: { businessName?, email?, name? } -> { lead, workspace, user, link }
async function convertLead(id, input = {}, { actor = null, req = null } = {}) {
  const lead = await getLead(id);
  if (!lead) throw new LeadError('Lead not found', 404, 'NOT_FOUND');
  if (lead.workspaceId) throw new LeadError('This lead already has a workspace', 409, 'ALREADY_CONVERTED');
  const businessName = text(input.businessName || lead.business || lead.name, 80);
  if (!businessName) throw new LeadError('Business name is required');
  const email = text(input.email || lead.email, 120).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new LeadError('An e-mail address is needed for the admin account');
  if (await findUserByEmail(email)) throw new LeadError('An account with this e-mail already exists', 409, 'EMAIL_TAKEN');
  const workspace = await createWorkspace(businessName);
  let user;
  try {
    // A random password nobody knows: the admin sets their own through the link.
    user = await createUser({ email, name: text(input.name || lead.name, 80), password: crypto.randomBytes(24).toString('base64url'), role: 'admin', workspaceId: workspace.id });
  } catch (error) {
    await deleteWorkspace(workspace.id).catch(() => {});
    throw error;
  }
  const link = await createPasswordLink(user.id, { purpose: 'invite', createdBy: actor, req });
  await run("UPDATE leads SET status = 'converted', workspace_id = ?, email = COALESCE(email, ?), updated_at = ? WHERE id = ?", [workspace.id, email, Date.now(), lead.id]);
  return { lead: await getLead(lead.id), workspace, user: { id: user.id, email: user.email }, link };
}

function resetPublicRateLimit() {
  publicHits.clear();
}

module.exports = { STATUSES, LeadError, submitPublicLead, createLead, getLead, listLeads, updateLead, convertLead, resetPublicRateLimit };
