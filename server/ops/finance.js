// Ops P5/P6/P7: top-ups across workspaces, payment events, Duitku re-checks
// (rate-limited), manual top-ups, balance adjustments and refunds (above the
// approval threshold they wait for a second owner), the monthly report with
// CSV export, and invoices. Every balance change is a ledger entry written by
// billing/account.js with the workspace and wallet rows locked (FOR UPDATE).
const crypto = require('crypto');
const { one, many, tx, jsonParse, jsonStringify } = require('../db');
const account = require('../billing/account');
const topups = require('../billing/topups');
const { getRules } = require('../billing/rules');
const { notifyTeam } = require('./notifier');

const MONTH_TZ = 'Asia/Jakarta';
// Duitku limits status checks; ours: one per invoice a minute, 20 a minute overall.
const RECHECK_PER_TOPUP_MS = 60 * 1000;
const RECHECK_GLOBAL_PER_MINUTE = 20;
const recheckLog = [];
const VERIFICATION_PROBLEMS = ['bad_signature', 'merchant_mismatch', 'amount_mismatch', 'status_mismatch', 'status_check_failed', 'error', 'failed', 'not_found', 'not_configured'];

class FinanceError extends Error {
  constructor(message, status = 400, code = 'VALIDATION', extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    Object.assign(this, extra);
  }
}

// ---------- Top-ups and payment events ----------

async function listAllTopups(filters = {}) {
  const where = [];
  const params = [];
  if (filters.status) { where.push('t.status = ?'); params.push(String(filters.status)); }
  if (filters.method === 'manual') where.push("t.payment_method = 'manual'");
  else if (filters.method === 'duitku') where.push("t.payment_method <> 'manual'");
  if (filters.workspaceId) { where.push('t.workspace_id = ?'); params.push(String(filters.workspaceId)); }
  if (filters.from) { where.push('t.created_at >= ?'); params.push(Number(filters.from)); }
  if (filters.to) { where.push('t.created_at <= ?'); params.push(Number(filters.to)); }
  if (filters.q) {
    const like = `%${String(filters.q).slice(0, 80)}%`;
    where.push('(t.merchant_order_id ILIKE ? OR t.duitku_reference ILIKE ? OR w.name ILIKE ?)');
    params.push(like, like, like);
  }
  const rows = await many(`
    SELECT t.*, w.name AS workspace_name,
      (SELECT COUNT(*) FROM payment_events e WHERE e.topup_id = t.id) AS events
    FROM topups t LEFT JOIN workspaces w ON w.id = t.workspace_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY t.created_at DESC LIMIT ?`, [...params, Math.min(500, Math.max(1, Number(filters.limit) || 100))]);
  return rows.map((r) => ({
    ...topups.rowToTopup(r, { includePaymentDetails: false }),
    workspaceName: r.workspace_name || null,
    createdBy: r.created_by || null,
    lastCheckedAt: r.last_checked_at || null,
    events: Number(r.events) || 0
  }));
}

async function listPaymentEvents(filters = {}) {
  const where = [];
  const params = [];
  if (filters.topupId) { where.push('e.topup_id = ?'); params.push(String(filters.topupId)); }
  if (filters.merchantOrderId) { where.push('e.merchant_order_id = ?'); params.push(String(filters.merchantOrderId)); }
  if (filters.problems) { where.push('e.verification = ANY(?::text[])'); params.push(VERIFICATION_PROBLEMS); }
  const rows = await many(`
    SELECT e.*, t.workspace_id, w.name AS workspace_name FROM payment_events e
    LEFT JOIN topups t ON t.id = e.topup_id LEFT JOIN workspaces w ON w.id = t.workspace_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY e.id DESC LIMIT ?`,
  [...params, Math.min(500, Math.max(1, Number(filters.limit) || 100))]);
  return rows.map((r) => ({
    id: Number(r.id),
    topupId: r.topup_id,
    merchantOrderId: r.merchant_order_id,
    workspaceId: r.workspace_id || null,
    workspaceName: r.workspace_name || null,
    source: r.source,
    verification: r.verification,
    detail: r.detail,
    remoteIp: r.remote_ip,
    payload: jsonParse(r.payload_json, null),
    createdAt: r.created_at
  }));
}

async function recheckTopupStatus(topupId) {
  const row = await one('SELECT id, last_checked_at FROM topups WHERE id = ?', [String(topupId)]);
  if (!row) throw new FinanceError('Top-up not found', 404, 'NOT_FOUND');
  const now = Date.now();
  if (row.last_checked_at && now - Number(row.last_checked_at) < RECHECK_PER_TOPUP_MS) {
    throw new FinanceError('This invoice was checked less than a minute ago. Try again shortly.', 429, 'RATE_LIMITED', { retryAfterMs: RECHECK_PER_TOPUP_MS - (now - Number(row.last_checked_at)) });
  }
  while (recheckLog.length && now - recheckLog[0] > 60 * 1000) recheckLog.shift();
  if (recheckLog.length >= RECHECK_GLOBAL_PER_MINUTE) throw new FinanceError('Too many Duitku checks this minute. Try again shortly.', 429, 'RATE_LIMITED');
  recheckLog.push(now);
  return topups.recheckTopup(row.id);
}

// ---------- Adjustments, refunds and approvals ----------

function parseSignedAmount(value) {
  const raw = String(value ?? '').trim().replace(/[.\s]/g, '').replace(/^Rp/i, '');
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : NaN;
}

// Applies one money action. kind: adjustment (signed amount) | refund (positive amount, taken out).
// Runs inside the caller's transaction when there is one.
async function applyMoneyAction({ kind, workspaceId, amount, reason, actor, approvalId = null }) {
  const result = await account.withAccount(workspaceId, async (t, acc, effects) => {
    const delta = kind === 'refund' ? -Math.abs(amount) : amount;
    if (delta < 0 && acc.balance + delta < 0) {
      throw new FinanceError(`The balance is ${account.rupiah(acc.balance)}; this would take it below zero`, 409, 'INSUFFICIENT_BALANCE');
    }
    const note = `${kind === 'refund' ? 'Refund' : 'Adjustment'}: ${reason}`.slice(0, 300);
    let row;
    if (delta > 0) {
      row = await account.creditInTx(t, acc, effects, { type: 'adjustment', amount: delta, refType: approvalId ? 'approval' : 'ops', refId: approvalId, note, actor });
    } else {
      row = await account.postLedger(t, acc, { type: kind === 'refund' ? 'refund' : 'adjustment', amount: delta, refType: approvalId ? 'approval' : 'ops', refId: approvalId, note, actor });
      effects.changed = true;
      if (acc.balance <= 0 && acc.state === 'active') await account.enterGrace(t, acc, Date.now(), effects);
    }
    return { ledgerId: Number(row.id), balance: acc.balance, state: acc.state, amount: delta };
  });
  if (!result) throw new FinanceError('Workspace not found', 404, 'NOT_FOUND');
  return result;
}

function rowToApproval(row) {
  if (!row) return null;
  return {
    id: row.id,
    kind: row.kind,
    workspaceId: row.workspace_id,
    workspaceName: row.workspace_name || null,
    amount: Number(row.amount_idr),
    reason: row.reason,
    payload: jsonParse(row.payload_json, null),
    status: row.status,
    requestedBy: row.requested_by,
    requestedByEmail: row.requested_by_email,
    requestedAt: row.requested_at,
    decidedBy: row.decided_by || null,
    decidedByEmail: row.decided_by_email || null,
    decidedAt: row.decided_at || null,
    decisionNote: row.decision_note || null,
    ledgerId: row.ledger_id === null ? null : Number(row.ledger_id),
    error: row.error || null
  };
}

// -> { applied: true, result } | { pending: true, approval }
async function requestMoneyAction({ kind, workspaceId, amount: amountInput, reason, user }) {
  if (!['adjustment', 'refund'].includes(kind)) throw new FinanceError('Unknown action');
  const amount = parseSignedAmount(amountInput);
  if (!Number.isFinite(amount) || amount === 0) throw new FinanceError('Amount must be a non-zero whole number of rupiah');
  if (kind === 'refund' && amount < 0) throw new FinanceError('Refund amount must be positive');
  if (Math.abs(amount) > account.MAX_TOPUP_IDR) throw new FinanceError(`The maximum is ${account.rupiah(account.MAX_TOPUP_IDR)} per action`);
  const cleanReason = String(reason || '').trim();
  if (cleanReason.length < 5) throw new FinanceError('A reason is required (at least 5 characters)');
  if (!await one('SELECT id FROM workspaces WHERE id = ?', [workspaceId])) throw new FinanceError('Workspace not found', 404, 'NOT_FOUND');
  const { approvalThreshold } = await getRules();
  if (Math.abs(amount) > approvalThreshold) {
    const id = `apr_${crypto.randomUUID()}`;
    await one(`INSERT INTO operator_approvals (id, kind, workspace_id, amount_idr, reason, payload_json, status, requested_by, requested_by_email, requested_at)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?) RETURNING id`,
    [id, kind, workspaceId, amount, cleanReason.slice(0, 1000), jsonStringify({ threshold: approvalThreshold }), user.id, user.email || null, Date.now()]);
    const approval = await getApproval(id);
    notifyTeam('approval.requested', { approvalId: id, kind, workspaceId, amount, requestedBy: user.email });
    return { pending: true, approval, threshold: approvalThreshold };
  }
  const result = await applyMoneyAction({ kind, workspaceId, amount, reason: cleanReason, actor: user.email || user.id });
  return { applied: true, result, threshold: approvalThreshold };
}

async function getApproval(id) {
  return rowToApproval(await one('SELECT a.*, w.name AS workspace_name FROM operator_approvals a LEFT JOIN workspaces w ON w.id = a.workspace_id WHERE a.id = ?', [String(id)]));
}

async function listApprovals({ status = null, limit = 100 } = {}) {
  const rows = await many(`SELECT a.*, w.name AS workspace_name FROM operator_approvals a LEFT JOIN workspaces w ON w.id = a.workspace_id
    ${status ? 'WHERE a.status = ?' : ''} ORDER BY a.requested_at DESC LIMIT ?`, status ? [status, Math.min(500, Number(limit) || 100)] : [Math.min(500, Number(limit) || 100)]);
  return rows.map(rowToApproval);
}

// approve = true applies the action; the requester can never decide their own request.
// onDecided(t, approval) runs inside the same transaction (the audit row).
async function decideApproval(id, { approve, user, note = null, onDecided = null }) {
  return tx(async (t) => {
    const row = await t.one('SELECT * FROM operator_approvals WHERE id = ? FOR UPDATE', [String(id)]);
    if (!row) throw new FinanceError('Approval not found', 404, 'NOT_FOUND');
    if (row.status !== 'pending') throw new FinanceError(`This request is already ${row.status}`, 409, 'ALREADY_DECIDED');
    if (row.requested_by === user.id) {
      if (!approve) {
        // The requester may withdraw it.
        await t.run("UPDATE operator_approvals SET status = 'cancelled', decided_by = ?, decided_by_email = ?, decided_at = ?, decision_note = ? WHERE id = ?",
          [user.id, user.email || null, Date.now(), note ? String(note).slice(0, 500) : null, row.id]);
        const cancelled = await getApproval(row.id);
        if (onDecided) await onDecided(t, cancelled);
        return cancelled;
      }
      throw new FinanceError('A second owner has to approve this. You cannot approve your own request.', 403, 'SELF_APPROVAL');
    }
    let ledgerId = null;
    let status = 'rejected';
    if (approve) {
      const result = await applyMoneyAction({
        kind: row.kind, workspaceId: row.workspace_id, amount: Number(row.amount_idr), reason: row.reason,
        actor: `${user.email || user.id} (approved ${row.requested_by_email || row.requested_by})`, approvalId: row.id
      });
      ledgerId = result.ledgerId;
      status = 'approved';
    }
    await t.run('UPDATE operator_approvals SET status = ?, decided_by = ?, decided_by_email = ?, decided_at = ?, decision_note = ?, ledger_id = ? WHERE id = ?',
      [status, user.id, user.email || null, Date.now(), note ? String(note).slice(0, 500) : null, ledgerId, row.id]);
    const decided = rowToApproval({ ...(await t.one('SELECT * FROM operator_approvals WHERE id = ?', [row.id])) });
    if (onDecided) await onDecided(t, decided);
    return decided;
  });
}

// ---------- Monthly report ----------

function monthBounds(month) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  if (!m) throw new FinanceError('Month must look like 2026-12');
  return { month: `${m[1]}-${m[2]}` };
}

const MONTH_EXPR = (column) => `to_char(to_timestamp(${column} / 1000.0) AT TIME ZONE '${MONTH_TZ}', 'YYYY-MM')`;

async function monthlyReport(monthInput) {
  const { month } = monthBounds(monthInput);
  const revenue = await many(`
    SELECT meter, COUNT(*) AS entries, COALESCE(SUM(quantity), 0) AS quantity, COALESCE(-SUM(amount_idr), 0) AS amount
    FROM wallet_ledger WHERE type = 'usage' AND ${MONTH_EXPR('created_at')} = ? GROUP BY meter ORDER BY meter`, [month]);
  const byMethod = await many(`
    SELECT payment_method, MAX(payment_name) AS payment_name, COUNT(*) AS count, COALESCE(SUM(amount_idr), 0) AS amount, COALESCE(SUM(fee_idr), 0) AS fees
    FROM topups WHERE status = 'paid' AND ${MONTH_EXPR('paid_at')} = ? GROUP BY payment_method ORDER BY amount DESC`, [month]);
  const ledgerTotals = await many(`
    SELECT type, COUNT(*) AS count, COALESCE(SUM(amount_idr), 0) AS amount
    FROM wallet_ledger WHERE type IN ('refund', 'adjustment', 'bonus') AND ${MONTH_EXPR('created_at')} = ? GROUP BY type`, [month]);
  const totals = Object.fromEntries(ledgerTotals.map((r) => [r.type, { count: Number(r.count), amount: Number(r.amount) }]));
  const topupMethods = byMethod.map((r) => ({
    method: r.payment_method, name: r.payment_name, count: Number(r.count), amount: Number(r.amount), fees: Number(r.fees)
  }));
  const meters = revenue.map((r) => ({ meter: r.meter, entries: Number(r.entries), quantity: Number(r.quantity), amount: Number(r.amount) }));
  return {
    month,
    timezone: MONTH_TZ,
    revenueByMeter: meters,
    revenueTotal: meters.reduce((s, r) => s + r.amount, 0),
    topupsByMethod: topupMethods,
    topupsTotal: topupMethods.reduce((s, r) => s + r.amount, 0),
    duitkuFees: topupMethods.filter((r) => r.method !== 'manual').reduce((s, r) => s + r.fees, 0),
    refunds: { count: totals.refund?.count || 0, amount: Math.abs(totals.refund?.amount || 0) },
    adjustments: { count: totals.adjustment?.count || 0, amount: totals.adjustment?.amount || 0 },
    bonuses: { count: totals.bonus?.count || 0, amount: totals.bonus?.amount || 0 }
  };
}

function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function reportCsv(report) {
  const lines = [['section', 'item', 'count', 'quantity', 'amount_idr', 'fees_idr']];
  for (const r of report.revenueByMeter) lines.push(['revenue', r.meter, r.entries, r.quantity, r.amount, '']);
  lines.push(['revenue', 'total', '', '', report.revenueTotal, '']);
  for (const r of report.topupsByMethod) lines.push(['topups', r.name || r.method, r.count, '', r.amount, r.fees]);
  lines.push(['topups', 'total', '', '', report.topupsTotal, report.duitkuFees]);
  lines.push(['duitku_fees', 'total', '', '', report.duitkuFees, '']);
  lines.push(['refunds', 'total', report.refunds.count, '', report.refunds.amount, '']);
  lines.push(['adjustments', 'net', report.adjustments.count, '', report.adjustments.amount, '']);
  lines.push(['bonuses', 'total', report.bonuses.count, '', report.bonuses.amount, '']);
  return `\ufeff${lines.map((line) => line.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

// ---------- Invoices (paid top-ups) ----------

function invoiceNumber(topup) {
  const day = new Date(topup.paidAt || topup.createdAt).toISOString().slice(0, 10).replace(/-/g, '');
  return `INV/${day}/${topup.merchantOrderId}`;
}

async function listInvoices({ month = null, limit = 200 } = {}) {
  const params = [];
  let where = "t.status = 'paid'";
  if (month) {
    monthBounds(month);
    where += ` AND ${MONTH_EXPR('t.paid_at')} = ?`;
    params.push(month);
  }
  const rows = await many(`SELECT t.*, w.name AS workspace_name FROM topups t LEFT JOIN workspaces w ON w.id = t.workspace_id
    WHERE ${where} ORDER BY t.paid_at DESC LIMIT ?`, [...params, Math.min(1000, Number(limit) || 200)]);
  return rows.map((r) => {
    const topup = topups.rowToTopup(r, { includePaymentDetails: false });
    return { ...topup, workspaceName: r.workspace_name || null, invoiceNumber: invoiceNumber(topup) };
  });
}

module.exports = {
  FinanceError,
  VERIFICATION_PROBLEMS,
  listAllTopups,
  listPaymentEvents,
  recheckTopupStatus,
  requestMoneyAction,
  applyMoneyAction,
  listApprovals,
  getApproval,
  decideApproval,
  monthlyReport,
  reportCsv,
  listInvoices,
  invoiceNumber
};
