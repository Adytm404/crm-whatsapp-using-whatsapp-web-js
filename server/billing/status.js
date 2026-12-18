// Read models for the Billing page and the feature locks:
// GET /api/billing/status, usage per meter, ledger, the "enough for about N
// days" estimate (average of the last 7 days).
const { one, many } = require('../db');
const clock = require('./clock');
const account = require('./account');
const { entitlementMap } = require('./entitlements');
const { getBillingSettings, dayKey } = require('./settings');
const { getRules } = require('./rules');
const { getFlags } = require('../ops/flags');

async function averageDailySpend(workspaceId, days = 7) {
  const now = clock.now();
  const from = dayKey(now - (days - 1) * account.DAY_MS);
  const row = await one('SELECT COALESCE(SUM(amount_idr), 0) AS total FROM billing_usage_daily WHERE workspace_id = ? AND day >= ?', [workspaceId, from]);
  return Math.round((Number(row?.total) || 0) / days);
}

async function spendForecast(workspaceId, acc) {
  let avg = await averageDailySpend(workspaceId, 7);
  if (!avg && acc.state !== 'pending') {
    // No history yet: what the connected channels alone will cost per day.
    const channels = await account.connectedChannelCount(null, workspaceId);
    avg = channels * await account.unitPrice('channel_day');
  }
  const daysLeft = avg > 0 ? Math.max(0, Math.floor(acc.balance / avg)) : null;
  return { avgDailyIdr: avg, daysLeft };
}

function daysUntil(ts, now) {
  if (!ts) return null;
  return Math.max(0, Math.ceil((ts - now) / account.DAY_MS));
}

// role: 'admin' sees money; agents get only the state and the locks.
async function getBillingStatus(workspaceId, { isAdmin = false } = {}) {
  const acc = await account.getFreshAccount(workspaceId);
  if (!acc) return null;
  const now = clock.now();
  const settings = await getBillingSettings();
  const entitlements = await entitlementMap(workspaceId, acc);
  const channels = await account.connectedChannelCount(null, workspaceId);
  const quotas = {
    aiReplies: { used: acc.trialUsed.aiReplies, limit: acc.quota.aiReplies },
    importPages: { used: acc.trialUsed.importPages, limit: acc.quota.importPages },
    broadcastRecipients: { used: acc.trialUsed.broadcastRecipients, limit: acc.quota.broadcastRecipients },
    channelsPerType: acc.quota.channelsPerType
  };
  const status = {
    workspaceId,
    state: acc.state,
    workspaceStatus: acc.status,
    trial: {
      startedAt: acc.trialStartedAt,
      endsAt: acc.trialEndsAt,
      daysLeft: acc.state === 'trial' ? daysUntil(acc.trialEndsAt, now) : null,
      quotas,
      deniedReason: acc.trialDeniedReason,
      // Pending: the trial starts with the first channel, or on this date at the latest.
      startsBy: acc.state === 'pending' ? acc.createdAt + account.PENDING_TRIAL_DEADLINE_DAYS * account.DAY_MS : null
    },
    graceUntil: acc.graceUntil,
    graceDaysLeft: acc.state === 'grace' ? daysUntil(acc.graceUntil, now) : null,
    channels,
    entitlements,
    // Per-workspace feature flags (Ops): a flag that is false hides that feature.
    features: await getFlags(workspaceId),
    paymentsEnabled: settings.configured,
    paymentsEnvironment: settings.environment,
    now
  };
  if (isAdmin) {
    status.balance = acc.balance;
    status.hasDeposited = acc.hasDeposited;
    const rules = await getRules();
    status.minTopup = acc.hasDeposited ? rules.minTopup : rules.minFirstTopup;
    status.maxTopup = account.MAX_TOPUP_IDR;
    status.prices = await account.currentPrices();
    status.estimate = await spendForecast(workspaceId, acc);
  }
  return status;
}

async function usageByDay(workspaceId, days = 30) {
  const span = Math.min(90, Math.max(1, Number(days) || 30));
  const from = dayKey(clock.now() - (span - 1) * account.DAY_MS);
  const rows = await many(`
    SELECT day, meter, quantity, trial_quantity, amount_idr FROM billing_usage_daily
    WHERE workspace_id = ? AND day >= ? ORDER BY day ASC, meter ASC`, [workspaceId, from]);
  return {
    from,
    days: span,
    rows: rows.map((r) => ({ day: r.day, meter: r.meter, quantity: Number(r.quantity), trialQuantity: Number(r.trial_quantity), amount: Number(r.amount_idr) }))
  };
}

function rowToLedger(row) {
  return {
    id: Number(row.id),
    type: row.type,
    meter: row.meter || null,
    quantity: row.quantity === null ? null : Number(row.quantity),
    unitPrice: row.unit_price_idr === null ? null : Number(row.unit_price_idr),
    amount: Number(row.amount_idr),
    balanceAfter: Number(row.balance_after),
    refType: row.ref_type || null,
    refId: row.ref_id || null,
    note: row.note || null,
    actor: row.actor || null,
    createdAt: row.created_at
  };
}

async function listLedger(workspaceId, { limit = 50, before = null } = {}) {
  const size = Math.min(200, Math.max(1, Number(limit) || 50));
  const rows = before
    ? await many('SELECT * FROM wallet_ledger WHERE workspace_id = ? AND id < ? ORDER BY id DESC LIMIT ?', [workspaceId, Number(before), size])
    : await many('SELECT * FROM wallet_ledger WHERE workspace_id = ? ORDER BY id DESC LIMIT ?', [workspaceId, size]);
  return rows.map(rowToLedger);
}

// Platform owner: every workspace with its billing state and balance.
async function listWorkspaceBalances() {
  const rows = await many(`
    SELECT w.id, w.name, w.status, w.billing_state, w.trial_ends_at, w.grace_until, COALESCE(wl.balance_idr, 0) AS balance_idr
    FROM workspaces w LEFT JOIN wallets wl ON wl.workspace_id = w.id ORDER BY w.created_at ASC`);
  return rows.map((r) => ({
    id: r.id, name: r.name, status: r.status, state: r.billing_state, trialEndsAt: r.trial_ends_at || null,
    graceUntil: r.grace_until || null, balance: Number(r.balance_idr) || 0
  }));
}

module.exports = { getBillingStatus, usageByDay, listLedger, listWorkspaceBalances, averageDailySpend, rowToLedger };
