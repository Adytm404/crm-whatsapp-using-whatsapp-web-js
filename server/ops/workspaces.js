// Ops P2/P3/P4: workspace list and detail, and the actions on a workspace
// (trial, quotas, suspend, close, notes, onboarding, export). The panel shows
// numbers, never chat contents (plan section 3) and never customer tokens.
const JSZip = require('jszip');
const { one, many, run, tx, jsonParse, jsonStringify } = require('../db');
const account = require('../billing/account');
const { listLedger } = require('../billing/status');
const { dayKey } = require('../billing/settings');
const { QUOTA_KEYS } = require('../billing/rules');
const realtime = require('../realtime');
const { messagingLimitOf } = require('./quality');
const { listFlagRows } = require('./flags');

const DAY_MS = 24 * 60 * 60 * 1000;
const LOW_BALANCE_IDR = 20000;
const SORTS = {
  created: 'w.created_at DESC',
  name: 'LOWER(w.name) ASC',
  balance: 'balance_idr DESC',
  usage: 'usage_30d DESC',
  trial_end: 'w.trial_ends_at ASC NULLS LAST'
};

class WorkspaceOpsError extends Error {
  constructor(message, status = 400, code = 'VALIDATION') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// filters: { q, state (billing_state | 'suspended' | 'closed' | 'low_balance'), sort, limit, offset }
async function listWorkspacesForOps(filters = {}) {
  const where = [];
  const params = [dayKey(Date.now() - 29 * DAY_MS)];
  const state = String(filters.state || '');
  if (state === 'suspended' || state === 'closed') {
    where.push('w.status = ?');
    params.push(state);
  } else if (state === 'low_balance') {
    where.push("w.status = 'active' AND w.billing_state = 'active' AND COALESCE(wl.balance_idr, 0) < ?");
    params.push(LOW_BALANCE_IDR);
  } else if (account.STATES.includes(state)) {
    where.push("w.billing_state = ? AND w.status <> 'closed'");
    params.push(state);
  }
  const q = String(filters.q || '').trim().slice(0, 80);
  if (q) {
    const like = `%${q}%`;
    const digits = q.replace(/\D/g, '');
    where.push(`(w.name ILIKE ? OR w.id = ?
      OR EXISTS (SELECT 1 FROM users u WHERE u.workspace_id = w.id AND u.email ILIKE ?)
      OR EXISTS (SELECT 1 FROM devices d WHERE d.workspace_id = w.id AND (
        d.phone_number_id = ? OR d.waba_id = ? OR d.page_id = ? OR d.ig_user_id = ? OR d.name ILIKE ?
        ${digits.length >= 5 ? "OR regexp_replace(COALESCE(d.phone_info_json, ''), '[^0-9]', '', 'g') LIKE ?" : ''}
        OR COALESCE(d.channel_info_json, '') ILIKE ?)))`);
    params.push(like, q, like, q, q, q, q, like);
    if (digits.length >= 5) params.push(`%${digits}%`);
    params.push(like);
  }
  const sort = SORTS[filters.sort] || SORTS.created;
  const limit = Math.min(200, Math.max(1, Number(filters.limit) || 50));
  const offset = Math.max(0, Number(filters.offset) || 0);
  const rows = await many(`
    SELECT w.id, w.name, w.status, w.billing_state, w.created_at, w.trial_ends_at, w.grace_until,
      COALESCE(wl.balance_idr, 0) AS balance_idr,
      (SELECT u.email FROM users u WHERE u.workspace_id = w.id AND u.role = 'admin' ORDER BY u.created_at ASC LIMIT 1) AS admin_email,
      (SELECT COUNT(*) FROM users u WHERE u.workspace_id = w.id) AS users,
      (SELECT COUNT(*) FROM devices d WHERE d.workspace_id = w.id AND d.connected_at IS NOT NULL) AS channels,
      (SELECT COALESCE(SUM(b.amount_idr), 0) FROM billing_usage_daily b WHERE b.workspace_id = w.id AND b.day >= ?) AS usage_30d
    FROM workspaces w LEFT JOIN wallets wl ON wl.workspace_id = w.id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY ${sort}, w.id ASC LIMIT ? OFFSET ?`, [...params, limit + 1, offset]);
  return {
    workspaces: rows.slice(0, limit).map((r) => ({
      id: r.id,
      name: r.name,
      status: r.status,
      state: r.billing_state,
      createdAt: r.created_at,
      trialEndsAt: r.trial_ends_at || null,
      graceUntil: r.grace_until || null,
      balance: Number(r.balance_idr) || 0,
      adminEmail: r.admin_email || null,
      users: Number(r.users) || 0,
      channels: Number(r.channels) || 0,
      usage30d: Number(r.usage_30d) || 0
    })),
    hasMore: rows.length > limit,
    offset,
    limit
  };
}

function channelSummary(row) {
  const info = row.channel === 'whatsapp' ? jsonParse(row.phone_info_json, {}) || {} : jsonParse(row.channel_info_json, {}) || {};
  return {
    id: row.id,
    name: row.name,
    channel: row.channel,
    connected: Boolean(row.connected_at),
    connectedAt: row.connected_at || null,
    connectionType: row.connection_type || null,
    wabaId: row.waba_id || null,
    phoneNumberId: row.phone_number_id || null,
    pageId: row.page_id || null,
    igUserId: row.ig_user_id || null,
    displayName: info.verified_name || info.name || info.username || null,
    phone: info.display_phone_number || null,
    qualityRating: row.channel === 'whatsapp' ? info.quality_rating || null : null,
    messagingLimit: row.channel === 'whatsapp' ? messagingLimitOf(info) : null,
    // The Cloud API does not tell us whether the WABA has a payment method:
    // "unknown" unless the team ticked it in the onboarding checklist.
    metaPaymentMethod: 'unknown',
    tokenExpiresAt: row.token_expires_at || null
  };
}

async function onboardingFor(workspaceId, acc, channels) {
  const ws = await one('SELECT onboarding_json, created_at FROM workspaces WHERE id = ?', [workspaceId]);
  const manual = jsonParse(ws?.onboarding_json, {}) || {};
  const knowledge = await one("SELECT COUNT(*) AS n FROM knowledge_entries WHERE workspace_id = ? AND status = 'active'", [workspaceId]);
  const agents = await one('SELECT COUNT(*) AS n FROM ai_chatbots a JOIN devices d ON d.id = a.device_id WHERE d.workspace_id = ? AND a.enabled = 1', [workspaceId]);
  const items = [
    { key: 'channelConnected', label: 'Channel connected', done: channels.some((c) => c.connected), manual: false },
    { key: 'metaPaymentMethod', label: 'Meta payment method added', done: manual.metaPaymentMethod === true, manual: true },
    { key: 'knowledge', label: 'Knowledge has entries', done: Number(knowledge?.n) > 0, manual: false, count: Number(knowledge?.n) || 0 },
    { key: 'aiAgent', label: 'AI agent enabled', done: Number(agents?.n) > 0, manual: false },
    { key: 'firstDeposit', label: 'First deposit', done: Boolean(acc?.hasDeposited), manual: false }
  ];
  const doneCount = items.filter((i) => i.done).length;
  // Stuck: not finished more than 48 hours after sign-up (plan P9 reminder).
  const stalled = doneCount < items.length && Date.now() - (Number(ws?.created_at) || 0) > 2 * DAY_MS;
  return { items, done: doneCount, total: items.length, stalled };
}

async function usageByMeter(workspaceId, days = 30) {
  const from = dayKey(Date.now() - (days - 1) * DAY_MS);
  const rows = await many(`
    SELECT meter, SUM(quantity) AS quantity, SUM(trial_quantity) AS trial_quantity, SUM(amount_idr) AS amount
    FROM billing_usage_daily WHERE workspace_id = ? AND day >= ? GROUP BY meter ORDER BY meter`, [workspaceId, from]);
  const ai = await one('SELECT COALESCE(SUM(runs), 0) AS runs, COALESCE(SUM(tokens_in), 0) AS tokens_in, COALESCE(SUM(tokens_out), 0) AS tokens_out FROM ai_usage_daily WHERE workspace_id = ? AND day >= ?', [workspaceId, from]);
  return {
    from,
    days,
    meters: rows.map((r) => ({ meter: r.meter, quantity: Number(r.quantity) || 0, trialQuantity: Number(r.trial_quantity) || 0, amount: Number(r.amount) || 0 })),
    ai: { runs: Number(ai?.runs) || 0, tokensIn: Number(ai?.tokens_in) || 0, tokensOut: Number(ai?.tokens_out) || 0 }
  };
}

async function listNotes(workspaceId) {
  return (await many('SELECT * FROM workspace_notes WHERE workspace_id = ? ORDER BY created_at DESC, id DESC LIMIT 200', [workspaceId]))
    .map((r) => ({ id: Number(r.id), body: r.body, authorEmail: r.author_email, createdAt: r.created_at }));
}

async function getWorkspaceDetail(workspaceId) {
  const acc = await account.getFreshAccount(workspaceId);
  if (!acc) return null;
  const ws = await one('SELECT id, name, status, created_at, updated_at, closed_at FROM workspaces WHERE id = ?', [workspaceId]);
  const users = (await many('SELECT id, email, name, role, platform_role, created_at FROM users WHERE workspace_id = ? ORDER BY role ASC, created_at ASC', [workspaceId]))
    .map((u) => ({ id: u.id, email: u.email, name: u.name || null, role: u.role || 'agent', platformRole: u.platform_role || null, createdAt: u.created_at }));
  const channels = (await many(`SELECT id, name, channel, connected_at, connection_type, waba_id, phone_number_id, page_id, ig_user_id,
      phone_info_json, channel_info_json, token_expires_at FROM devices WHERE workspace_id = ? ORDER BY created_at ASC`, [workspaceId])).map(channelSummary);
  const onboarding = await onboardingFor(workspaceId, acc, channels);
  const metaPayment = onboarding.items.find((i) => i.key === 'metaPaymentMethod')?.done;
  for (const c of channels) if (c.channel === 'whatsapp' && metaPayment) c.metaPaymentMethod = 'added (checked by the team)';
  const counts = await one(`
    SELECT (SELECT COUNT(*) FROM chats c JOIN devices d ON d.id = c.device_id WHERE d.workspace_id = ?) AS chats,
      (SELECT COUNT(*) FROM messages m JOIN devices d ON d.id = m.device_id WHERE d.workspace_id = ?) AS messages,
      (SELECT COUNT(*) FROM knowledge_entries WHERE workspace_id = ?) AS knowledge_entries,
      (SELECT COUNT(*) FROM broadcasts b JOIN devices d ON d.id = b.device_id WHERE d.workspace_id = ?) AS broadcasts`,
  [workspaceId, workspaceId, workspaceId, workspaceId]);
  return {
    workspace: {
      id: ws.id, name: ws.name, status: ws.status, createdAt: ws.created_at, updatedAt: ws.updated_at, closedAt: ws.closed_at || null
    },
    billing: {
      state: acc.state,
      balance: acc.balance,
      hasDeposited: acc.hasDeposited,
      trial: {
        startedAt: acc.trialStartedAt,
        endsAt: acc.trialEndsAt,
        quota: acc.quota,
        used: acc.trialUsed,
        deniedReason: acc.trialDeniedReason
      },
      graceUntil: acc.graceUntil
    },
    users,
    channels,
    onboarding,
    counts: {
      chats: Number(counts?.chats) || 0,
      messages: Number(counts?.messages) || 0,
      knowledgeEntries: Number(counts?.knowledge_entries) || 0,
      broadcasts: Number(counts?.broadcasts) || 0
    },
    flags: await listFlagRows(workspaceId),
    ledger: await listLedger(workspaceId, { limit: 50 }),
    usage: await usageByMeter(workspaceId, 30),
    notes: await listNotes(workspaceId)
  };
}

// ---------- Actions ----------

function emitBillingChange(workspaceId, state) {
  realtime.toWorkspace(workspaceId, 'wallet_updated', { workspaceId, state });
  realtime.toWorkspace(workspaceId, 'entitlements_updated', { workspaceId, state });
}

// Adds `days` to the trial. A workspace whose trial ran out (grace / read-only,
// or active without a deposit) is put back on a trial from now.
async function extendTrial(workspaceId, days) {
  const n = Number(days);
  if (!Number.isInteger(n) || n < 1 || n > 60) throw new WorkspaceOpsError('Days must be a whole number from 1 to 60');
  const result = await account.withAccount(workspaceId, async (t, acc, effects) => {
    if (['suspended'].includes(acc.state) || acc.status !== 'active') throw new WorkspaceOpsError('Unsuspend or reopen the workspace first', 409, 'WORKSPACE_NOT_ACTIVE');
    const now = Date.now();
    const before = { state: acc.state, trialEndsAt: acc.trialEndsAt };
    if (acc.state === 'active' && acc.hasDeposited) throw new WorkspaceOpsError('This workspace has deposited and is past its trial', 409, 'TRIAL_NOT_EXTENDABLE');
    if (acc.state === 'pending' || !acc.trialStartedAt) {
      // Start the trial now (with the default quotas) and add the extra days.
      const rules = await require('../billing/rules').getRules();
      acc.trialStartedAt = now;
      acc.quota = { ...rules.trialQuota, ...acc.quota };
      acc.trialEndsAt = now + (rules.trialDays + n) * DAY_MS;
    } else {
      acc.trialEndsAt = Math.max(now, Number(acc.trialEndsAt) || now) + n * DAY_MS;
    }
    acc.state = 'trial';
    acc.graceUntil = null;
    await t.run(`UPDATE workspaces SET billing_state = 'trial', billing_state_at = ?, trial_started_at = ?, trial_ends_at = ?, trial_quota_json = ?,
      grace_until = NULL, trial_denied_reason = NULL, updated_at = ? WHERE id = ?`,
    [now, acc.trialStartedAt, acc.trialEndsAt, jsonStringify(acc.quota), now, acc.id]);
    await account.queueNotice(t, acc, effects, {
      kind: 'trial_extended', level: 'success', title: 'Your trial was extended',
      body: `The trial now runs until ${new Date(acc.trialEndsAt).toLocaleDateString('en-GB', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric' })}.`,
      link: '/billing', dedupeKey: `trial_extended:${acc.trialEndsAt}`
    });
    effects.changed = true;
    return { before, after: { state: 'trial', trialEndsAt: acc.trialEndsAt } };
  });
  if (!result) throw new WorkspaceOpsError('Workspace not found', 404, 'NOT_FOUND');
  return result;
}

async function setTrialQuota(workspaceId, quotaInput = {}) {
  const ws = await one('SELECT trial_quota_json FROM workspaces WHERE id = ?', [workspaceId]);
  if (!ws) throw new WorkspaceOpsError('Workspace not found', 404, 'NOT_FOUND');
  const current = { ...account.DEFAULT_TRIAL_QUOTA, ...(jsonParse(ws.trial_quota_json, {}) || {}) };
  const next = { ...current };
  for (const key of QUOTA_KEYS) {
    if (quotaInput[key] === undefined || quotaInput[key] === '' || quotaInput[key] === null) continue;
    const n = Number(quotaInput[key]);
    if (!Number.isInteger(n) || n < 0 || n > 1000000) throw new WorkspaceOpsError(`Quota ${key} must be a whole number from 0 to 1000000`);
    next[key] = n;
  }
  await run('UPDATE workspaces SET trial_quota_json = ?, updated_at = ? WHERE id = ?', [jsonStringify(next), Date.now(), workspaceId]);
  emitBillingChange(workspaceId, null);
  return { before: current, after: next };
}

// status: active | suspended | closed
async function setWorkspaceStatus(workspaceId, status) {
  if (!['active', 'suspended', 'closed'].includes(status)) throw new WorkspaceOpsError('Unknown status');
  const ws = await one('SELECT id, status FROM workspaces WHERE id = ?', [workspaceId]);
  if (!ws) throw new WorkspaceOpsError('Workspace not found', 404, 'NOT_FOUND');
  const now = Date.now();
  await run('UPDATE workspaces SET status = ?, closed_at = ?, updated_at = ? WHERE id = ?',
    [status, status === 'closed' ? now : null, now, workspaceId]);
  emitBillingChange(workspaceId, null);
  return { before: ws.status, after: status };
}

async function addNote(workspaceId, body, author) {
  const text = String(body || '').trim().slice(0, 4000);
  if (!text) throw new WorkspaceOpsError('Write a note first');
  const row = await one('INSERT INTO workspace_notes (workspace_id, author_id, author_email, body, created_at) VALUES (?, ?, ?, ?, ?) RETURNING *',
    [workspaceId, author?.id || null, author?.email || null, text, Date.now()]);
  return { id: Number(row.id), body: row.body, authorEmail: row.author_email, createdAt: row.created_at };
}

async function setOnboardingItem(workspaceId, key, done) {
  if (key !== 'metaPaymentMethod') throw new WorkspaceOpsError('Only the Meta payment method item is set by hand');
  const ws = await one('SELECT onboarding_json FROM workspaces WHERE id = ?', [workspaceId]);
  if (!ws) throw new WorkspaceOpsError('Workspace not found', 404, 'NOT_FOUND');
  const next = { ...(jsonParse(ws.onboarding_json, {}) || {}), [key]: Boolean(done) };
  await run('UPDATE workspaces SET onboarding_json = ? WHERE id = ?', [jsonStringify(next), workspaceId]);
  return next;
}

// ---------- Export (JSON files in a zip; secrets and password hashes left out) ----------

const OMIT_COLUMNS = {
  users: ['password_hash', 'totp_secret', 'totp_pending_secret', 'totp_last_step', 'ops_epoch'],
  devices: ['access_token'],
  mcp_servers: ['secret', 'oauth_json', 'oauth_state'],
  knowledge_entries: ['search_tsv']
};

const EXPORT_QUERIES = [
  ['workspaces', 'SELECT * FROM workspaces WHERE id = $1'],
  ['users', 'SELECT * FROM users WHERE workspace_id = $1'],
  ['devices', 'SELECT * FROM devices WHERE workspace_id = $1'],
  ['chats', 'SELECT c.* FROM chats c JOIN devices d ON d.id = c.device_id WHERE d.workspace_id = $1'],
  ['messages', 'SELECT m.* FROM messages m JOIN devices d ON d.id = m.device_id WHERE d.workspace_id = $1 ORDER BY m.row_seq'],
  ['broadcasts', 'SELECT b.* FROM broadcasts b JOIN devices d ON d.id = b.device_id WHERE d.workspace_id = $1'],
  ['auto_responders', 'SELECT a.* FROM auto_responders a JOIN devices d ON d.id = a.device_id WHERE d.workspace_id = $1'],
  ['auto_responder_logs', 'SELECT l.* FROM auto_responder_logs l JOIN devices d ON d.id = l.device_id WHERE d.workspace_id = $1'],
  ['ai_chatbots', 'SELECT a.* FROM ai_chatbots a JOIN devices d ON d.id = a.device_id WHERE d.workspace_id = $1'],
  ['pipelines', 'SELECT p.* FROM pipelines p JOIN devices d ON d.id = p.device_id WHERE d.workspace_id = $1'],
  ['ai_knowledge_bases', 'SELECT * FROM ai_knowledge_bases WHERE workspace_id = $1'],
  ['chat_templates', 'SELECT * FROM chat_templates WHERE workspace_id = $1'],
  ['knowledge_collections', 'SELECT * FROM knowledge_collections WHERE workspace_id = $1'],
  ['knowledge_entries', 'SELECT * FROM knowledge_entries WHERE workspace_id = $1'],
  ['knowledge_entry_versions', 'SELECT v.* FROM knowledge_entry_versions v JOIN knowledge_entries e ON e.id = v.entry_id WHERE e.workspace_id = $1'],
  ['knowledge_sources', 'SELECT * FROM knowledge_sources WHERE workspace_id = $1'],
  ['import_jobs', 'SELECT * FROM import_jobs WHERE workspace_id = $1'],
  ['import_items', 'SELECT * FROM import_items WHERE workspace_id = $1'],
  ['knowledge_questions', 'SELECT * FROM knowledge_questions WHERE workspace_id = $1'],
  ['agent_runs', 'SELECT * FROM agent_runs WHERE workspace_id = $1'],
  ['agent_steps', 'SELECT s.* FROM agent_steps s JOIN agent_runs r ON r.id = s.run_id WHERE r.workspace_id = $1'],
  ['tool_approvals', 'SELECT * FROM tool_approvals WHERE workspace_id = $1'],
  ['mcp_servers', 'SELECT * FROM mcp_servers WHERE workspace_id = $1'],
  ['mcp_tool_policies', 'SELECT p.* FROM mcp_tool_policies p JOIN mcp_servers s ON s.id = p.server_id WHERE s.workspace_id = $1'],
  ['ai_usage_daily', 'SELECT * FROM ai_usage_daily WHERE workspace_id = $1'],
  ['wallets', 'SELECT * FROM wallets WHERE workspace_id = $1'],
  ['wallet_ledger', 'SELECT * FROM wallet_ledger WHERE workspace_id = $1 ORDER BY id'],
  ['billing_usage_daily', 'SELECT * FROM billing_usage_daily WHERE workspace_id = $1'],
  ['topups', 'SELECT * FROM topups WHERE workspace_id = $1'],
  ['payment_events', 'SELECT e.* FROM payment_events e JOIN topups t ON t.id = e.topup_id WHERE t.workspace_id = $1 ORDER BY e.id'],
  ['notifications', 'SELECT * FROM notifications WHERE workspace_id = $1'],
  ['feature_flags', 'SELECT * FROM feature_flags WHERE workspace_id = $1']
];

// -> { buffer, filename, counts }
async function exportWorkspace(workspaceId) {
  const ws = await one('SELECT id, name FROM workspaces WHERE id = ?', [workspaceId]);
  if (!ws) throw new WorkspaceOpsError('Workspace not found', 404, 'NOT_FOUND');
  const zip = new JSZip();
  const counts = {};
  await tx(async (t) => {
    await t.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    for (const [table, sql] of EXPORT_QUERIES) {
      const omit = OMIT_COLUMNS[table] || [];
      const rows = (await t.many(sql, [workspaceId])).map((row) => {
        const out = {};
        for (const [key, value] of Object.entries(row)) if (!omit.includes(key)) out[key] = value;
        return out;
      });
      counts[table] = rows.length;
      zip.file(`${table}.json`, JSON.stringify(rows, null, 2));
    }
  });
  zip.file('manifest.json', JSON.stringify({ workspaceId: ws.id, workspaceName: ws.name, exportedAt: new Date().toISOString(), counts, omitted: OMIT_COLUMNS }, null, 2));
  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const safeName = ws.name.replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'workspace';
  return { buffer, filename: `${safeName}-${new Date().toISOString().slice(0, 10)}.zip`, counts };
}

module.exports = {
  WorkspaceOpsError,
  listWorkspacesForOps,
  getWorkspaceDetail,
  usageByMeter,
  extendTrial,
  setTrialQuota,
  setWorkspaceStatus,
  addNote,
  listNotes,
  setOnboardingItem,
  exportWorkspace,
  EXPORT_QUERIES
};
