// Ops P1: platform dashboard. Counts by billing state, trial -> deposit
// conversion, top-ups, customer balances (our liability), AI cost vs AI
// revenue, connected channels, and alerts.
const { one, many } = require('../db');
const { getRules } = require('../billing/rules');
const { dayKey } = require('../billing/settings');
const { countSince } = require('./systemLog');
const { VERIFICATION_PROBLEMS } = require('./finance');

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfTodayJakarta(now = Date.now()) {
  const day = dayKey(now);
  return Date.parse(`${day}T00:00:00+07:00`);
}

async function getDashboard() {
  const now = Date.now();
  const since30 = now - 30 * DAY_MS;
  const today = startOfTodayJakarta(now);
  const rules = await getRules();

  const states = await many(`
    SELECT CASE WHEN status = 'closed' THEN 'closed' WHEN status = 'suspended' THEN 'suspended' ELSE billing_state END AS state, COUNT(*) AS n
    FROM workspaces GROUP BY 1`);
  const byState = Object.fromEntries(states.map((r) => [r.state, Number(r.n)]));

  const conversion = await one(`
    SELECT COUNT(*) AS trials,
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM wallet_ledger l WHERE l.workspace_id = w.id AND l.type = 'topup')) AS converted
    FROM workspaces w WHERE w.trial_started_at >= ?`, [since30]);

  const topupsToday = await one("SELECT COUNT(*) AS n, COALESCE(SUM(amount_idr), 0) AS amount FROM topups WHERE status = 'paid' AND paid_at >= ?", [today]);
  const topups30 = await one("SELECT COUNT(*) AS n, COALESCE(SUM(amount_idr), 0) AS amount FROM topups WHERE status = 'paid' AND paid_at >= ?", [since30]);
  const liability = await one(`SELECT COALESCE(SUM(GREATEST(wl.balance_idr, 0)), 0) AS total, COUNT(*) FILTER (WHERE wl.balance_idr > 0) AS wallets
    FROM wallets wl JOIN workspaces w ON w.id = wl.workspace_id WHERE w.status <> 'closed'`);

  const day30 = dayKey(now - 29 * DAY_MS);
  const aiTokens = await one('SELECT COALESCE(SUM(tokens_in), 0) AS tin, COALESCE(SUM(tokens_out), 0) AS tout, COALESCE(SUM(runs), 0) AS runs FROM ai_usage_daily WHERE day >= ?', [day30]);
  const aiRevenue = await one("SELECT COALESCE(-SUM(amount_idr), 0) AS amount FROM wallet_ledger WHERE type = 'usage' AND meter = 'ai_reply' AND created_at >= ?", [since30]);
  const tokens = (Number(aiTokens?.tin) || 0) + (Number(aiTokens?.tout) || 0);
  const aiCost = Math.round((tokens / 1000) * (Number(rules.aiCostPer1kTokens) || 0));

  const channels = await many("SELECT channel, COUNT(*) AS n FROM devices d JOIN workspaces w ON w.id = d.workspace_id WHERE d.connected_at IS NOT NULL AND w.status <> 'closed' GROUP BY channel");

  // ---------- Alerts ----------
  const since7 = now - 7 * DAY_MS;
  const errors = await countSince(now - DAY_MS);
  const paymentProblems = await many(`
    SELECT verification, COUNT(*) AS n FROM payment_events WHERE created_at >= ? AND verification = ANY(?::text[]) GROUP BY verification`,
  [since7, VERIFICATION_PROBLEMS]);
  const stuckTopups = await one("SELECT COUNT(*) AS n FROM topups WHERE status = 'pending' AND payment_method <> 'manual' AND created_at <= ?", [now - 24 * 60 * 60 * 1000]);
  const pendingApprovals = await one("SELECT COUNT(*) AS n FROM operator_approvals WHERE status = 'pending'");
  const authFailures = await one(`SELECT COUNT(*) AS n FROM system_events WHERE source = 'meta' AND created_at >= ?`, [now - DAY_MS]);
  const newLeads = await one("SELECT COUNT(*) AS n FROM leads WHERE status = 'new'");
  const qualityDrops = await one("SELECT COUNT(*) AS n FROM channel_quality_events WHERE field = 'quality_rating' AND created_at >= ?", [since7]);

  const alerts = [];
  const problem = (count, level, title, link) => { if (count > 0) alerts.push({ level, count, title, link }); };
  problem(errors.webhook || 0, 'danger', 'Webhook processing errors in the last 24 hours', '/ops/system');
  problem(Number(authFailures?.n) || 0, 'warning', 'Meta API errors in the last 24 hours', '/ops/system');
  problem(errors.duitku || 0, 'warning', 'Duitku callback problems in the last 24 hours', '/ops/finance?tab=events');
  const mismatches = paymentProblems.filter((p) => p.verification === 'status_mismatch' || p.verification === 'amount_mismatch').reduce((s, p) => s + Number(p.n), 0);
  const failedVerification = paymentProblems.filter((p) => !['status_mismatch', 'amount_mismatch'].includes(p.verification)).reduce((s, p) => s + Number(p.n), 0);
  problem(failedVerification, 'warning', 'Duitku callbacks or status checks that failed verification (7 days)', '/ops/finance?tab=events');
  problem(mismatches, 'danger', 'Reconciliation mismatches with Duitku (7 days)', '/ops/finance?tab=events');
  problem(Number(stuckTopups?.n) || 0, 'info', 'Duitku invoices pending for more than 24 hours', '/ops/finance?status=pending');
  problem(Number(pendingApprovals?.n) || 0, 'info', 'Balance changes waiting for owner approval', '/ops/finance?tab=approvals');
  problem(Number(qualityDrops?.n) || 0, 'warning', 'WhatsApp numbers whose quality rating changed (7 days)', '/ops/quality');
  problem(Number(newLeads?.n) || 0, 'info', 'New leads to contact', '/ops/leads');

  return {
    generatedAt: now,
    workspaces: {
      total: Object.values(byState).reduce((s, n) => s + n, 0),
      byState
    },
    conversion: {
      windowDays: 30,
      trials: Number(conversion?.trials) || 0,
      converted: Number(conversion?.converted) || 0,
      rate: Number(conversion?.trials) ? Number(conversion.converted) / Number(conversion.trials) : null
    },
    topups: {
      today: { count: Number(topupsToday?.n) || 0, amount: Number(topupsToday?.amount) || 0 },
      last30d: { count: Number(topups30?.n) || 0, amount: Number(topups30?.amount) || 0 }
    },
    liability: { total: Number(liability?.total) || 0, wallets: Number(liability?.wallets) || 0 },
    ai: {
      windowDays: 30,
      runs: Number(aiTokens?.runs) || 0,
      tokens,
      costPer1kTokens: Number(rules.aiCostPer1kTokens) || 0,
      cost: aiCost,
      revenue: Number(aiRevenue?.amount) || 0,
      costConfigured: Number(rules.aiCostPer1kTokens) > 0
    },
    channels: Object.fromEntries(channels.map((r) => [r.channel, Number(r.n)])),
    alerts
  };
}

module.exports = { getDashboard };
