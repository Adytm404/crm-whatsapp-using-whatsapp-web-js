// Billing core: the workspace's billing state machine, the wallet + ledger, the
// trial (quotas and one trial per business) and the meters.
//
// States (workspaces.billing_state):
//   pending   no trial yet. Starts when the first channel connects, or 7 days
//             after sign-up at the latest. Trial quotas already apply.
//   trial     7 days, every feature, within the trial quotas. A deposit made
//             during the trial lifts the quotas (the balance covers usage past
//             them); the daily channel meter starts after the trial.
//   active    after the trial. Paid features need balance > 0.
//   grace     no balance (trial ended without a deposit, or the balance ran
//             out): paid features locked, inbox still usable for 14 days. The
//             channel meter keeps charging (negative balance) only for a
//             workspace that has deposited before.
//   readonly  grace is over: the inbox is read-only. Data is kept.
//   suspended set by the platform operator (also workspaces.status).
//
// Every wallet change runs in one transaction that locks the workspace row and
// then the wallet row (SELECT ... FOR UPDATE, always in that order), appends a
// wallet_ledger row with balance_after and updates wallets.balance_idr.
const { one, many, tx, jsonParse, jsonStringify } = require('../db');
const realtime = require('../realtime');
const clock = require('./clock');
const { dayKey, DEFAULT_TIMEZONE } = require('./settings');
const { insertNotification, emitNotification } = require('./notifications');
const { getRules } = require('./rules');

const DAY_MS = 24 * 60 * 60 * 1000;
const TRIAL_DAYS = 7;
const GRACE_DAYS = 14;
// No channel connected this long after sign-up: the trial starts anyway.
const PENDING_TRIAL_DEADLINE_DAYS = 7;
const DEFAULT_TRIAL_QUOTA = Object.freeze({ channelsPerType: 1, aiReplies: 300, importPages: 30, broadcastRecipients: 100 });
const MIN_FIRST_TOPUP_IDR = 100000;
const MIN_TOPUP_IDR = 50000;
const MAX_TOPUP_IDR = 100000000;
const STATES = ['pending', 'trial', 'active', 'grace', 'readonly', 'suspended'];
const METERS = ['ai_reply', 'knowledge_import_page', 'broadcast_recipient', 'channel_day'];
// meter -> [workspaces column, quota key]
const TRIAL_COUNTERS = {
  ai_reply: ['trial_ai_used', 'aiReplies'],
  knowledge_import_page: ['trial_import_pages_used', 'importPages'],
  broadcast_recipient: ['trial_broadcast_used', 'broadcastRecipients']
};
const DEFAULT_PRICES = { channel_day: 3000, ai_reply: 150, knowledge_import_page: 500, broadcast_recipient: 0 };

class BillingError extends Error {
  constructor(message, status = 400, code = 'VALIDATION', extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    Object.assign(this, extra);
  }
}

// ---------- Prices ----------

let priceCache = { at: 0, rows: [] };
const PRICE_CACHE_MS = 60 * 1000;

async function priceRows() {
  if (Date.now() - priceCache.at < PRICE_CACHE_MS && priceCache.rows.length) return priceCache.rows;
  const rows = await many('SELECT meter, unit_price_idr, effective_from FROM prices ORDER BY effective_from DESC');
  priceCache = { at: Date.now(), rows };
  return rows;
}

function clearPriceCache() {
  priceCache = { at: 0, rows: [] };
}

async function unitPrice(meter, at = clock.now()) {
  const row = (await priceRows()).find((r) => r.meter === meter && r.effective_from <= at);
  return row ? Number(row.unit_price_idr) : (DEFAULT_PRICES[meter] ?? 0);
}

async function currentPrices() {
  const out = {};
  for (const meter of METERS) out[meter] = await unitPrice(meter);
  return out;
}

// ---------- Account (workspace billing row + wallet) ----------

const ACCOUNT_COLUMNS = `
  w.id, w.name, w.status, w.created_at, w.billing_state, w.billing_state_at, w.trial_started_at, w.trial_ends_at,
  w.trial_quota_json, w.trial_ai_used, w.trial_import_pages_used, w.trial_broadcast_used, w.trial_denied_reason, w.grace_until,
  COALESCE(wl.balance_idr, 0) AS balance_idr,
  EXISTS (SELECT 1 FROM wallet_ledger l WHERE l.workspace_id = w.id AND l.type = 'topup') AS has_deposited`;

function rowToAccount(row) {
  if (!row) return null;
  const quota = { ...DEFAULT_TRIAL_QUOTA, ...(jsonParse(row.trial_quota_json, null) || {}) };
  return {
    id: row.id,
    name: row.name,
    status: row.status || 'active',
    createdAt: Number(row.created_at) || 0,
    state: STATES.includes(row.billing_state) ? row.billing_state : 'pending',
    stateAt: row.billing_state_at || null,
    trialStartedAt: row.trial_started_at || null,
    trialEndsAt: row.trial_ends_at || null,
    quota,
    trialUsed: {
      aiReplies: Number(row.trial_ai_used) || 0,
      importPages: Number(row.trial_import_pages_used) || 0,
      broadcastRecipients: Number(row.trial_broadcast_used) || 0
    },
    trialDeniedReason: row.trial_denied_reason || null,
    graceUntil: row.grace_until || null,
    balance: Number(row.balance_idr) || 0,
    hasDeposited: row.has_deposited === true
  };
}

async function getAccount(workspaceId) {
  if (!workspaceId) return null;
  return rowToAccount(await one(`SELECT ${ACCOUNT_COLUMNS} FROM workspaces w LEFT JOIN wallets wl ON wl.workspace_id = w.id WHERE w.id = ?`, [String(workspaceId)]));
}

async function lockAccount(t, workspaceId) {
  return rowToAccount(await t.one(`SELECT ${ACCOUNT_COLUMNS} FROM workspaces w LEFT JOIN wallets wl ON wl.workspace_id = w.id WHERE w.id = ? FOR UPDATE OF w`, [String(workspaceId)]));
}

function snapshot(acc) {
  return JSON.stringify([acc.state, acc.balance, acc.trialUsed, acc.trialEndsAt, acc.graceUntil, acc.hasDeposited]);
}

// Runs fn(t, account, effects) in a transaction holding the workspace row lock,
// after applying the time-based transitions. Socket events and notifications
// queued in `effects` go out after the commit.
async function withAccount(workspaceId, fn) {
  const effects = { notifications: [], changed: false, topups: [] };
  let account = null;
  const result = await tx(async (t) => {
    account = await lockAccount(t, workspaceId);
    if (!account) return null;
    const before = snapshot(account);
    await applyTimeTransitions(t, account, clock.now(), effects);
    const out = await fn(t, account, effects);
    if (snapshot(account) !== before) effects.changed = true;
    return out;
  });
  if (account) await runEffects(account.id, effects, account);
  return result;
}

async function runEffects(workspaceId, effects, account) {
  for (const notification of effects.notifications) emitNotification(workspaceId, notification);
  for (const topup of effects.topups) realtime.toWorkspace(workspaceId, 'topup_updated', { workspaceId, topup });
  if (effects.changed) {
    // No amounts in the room (agents are in it too): clients refetch /billing/status.
    realtime.toWorkspace(workspaceId, 'wallet_updated', { workspaceId, state: account?.state || null });
    realtime.toWorkspace(workspaceId, 'entitlements_updated', { workspaceId, state: account?.state || null });
  }
}

async function setState(t, acc, state, now, { graceUntil } = {}) {
  acc.state = state;
  acc.stateAt = now;
  if (graceUntil !== undefined) acc.graceUntil = graceUntil;
  await t.run('UPDATE workspaces SET billing_state = ?, billing_state_at = ?, grace_until = ?, updated_at = ? WHERE id = ?',
    [state, now, acc.graceUntil, now, acc.id]);
}

async function queueNotice(t, acc, effects, input) {
  const notification = await insertNotification(t, acc.id, input);
  if (notification) effects.notifications.push(notification);
}

function rupiah(n) {
  const value = Math.round(Number(n) || 0);
  return `${value < 0 ? '-' : ''}Rp${Math.abs(value).toLocaleString('id-ID')}`;
}

// graceUntil defaults to now + the grace days in the pricing rules (14 by default).
async function enterGrace(t, acc, now, effects, graceUntilInput = undefined) {
  const graceUntil = graceUntilInput !== undefined ? graceUntilInput : now + (await getRules()).graceDays * DAY_MS;
  if (graceUntil <= now) {
    await setState(t, acc, 'readonly', now, { graceUntil });
    await queueNotice(t, acc, effects, {
      kind: 'readonly', level: 'danger', title: 'Inbox is read-only',
      body: 'The grace period has ended. Top up to reply to customers and turn the AI back on. Your data is kept.',
      link: '/billing', dedupeKey: `readonly:${graceUntil}`
    });
    return;
  }
  await setState(t, acc, 'grace', now, { graceUntil });
  await queueNotice(t, acc, effects, {
    kind: 'grace_started', level: 'warning', title: 'AI and automations are paused',
    body: `Top up to turn them back on. You can still reply by hand until ${new Date(graceUntil).toLocaleDateString('en-GB', { timeZone: DEFAULT_TIMEZONE, day: 'numeric', month: 'short', year: 'numeric' })}.`,
    link: '/billing', dedupeKey: `grace:${graceUntil}`
  });
}

// Transitions that only depend on the clock (trial end, grace end) plus
// grace/readonly -> active once the balance is positive again.
async function applyTimeTransitions(t, acc, now, effects) {
  if (acc.state === 'suspended') return;
  if (acc.state === 'trial' && acc.trialEndsAt && now >= acc.trialEndsAt) {
    if (acc.balance > 0) {
      await setState(t, acc, 'active', now, { graceUntil: null });
      await queueNotice(t, acc, effects, {
        kind: 'trial_ended', title: 'Your trial has ended',
        body: `Usage is now paid from your balance (${rupiah(acc.balance)}).`, link: '/billing', dedupeKey: `trial_end:${acc.trialStartedAt}`
      });
    } else {
      await enterGrace(t, acc, now, effects, acc.trialEndsAt + (await getRules()).graceDays * DAY_MS);
    }
    return;
  }
  if ((acc.state === 'grace' || acc.state === 'readonly') && acc.balance > 0) {
    await setState(t, acc, 'active', now, { graceUntil: null });
    return;
  }
  if (acc.state === 'grace' && acc.graceUntil && now >= acc.graceUntil) {
    await enterGrace(t, acc, now, effects, acc.graceUntil);
  }
}

function needsTimeTransition(acc, now) {
  if (acc.state === 'trial') return Boolean(acc.trialEndsAt && now >= acc.trialEndsAt);
  if (acc.state === 'grace') return acc.balance > 0 || Boolean(acc.graceUntil && now >= acc.graceUntil);
  if (acc.state === 'readonly') return acc.balance > 0;
  return false;
}

// Account with the time-based transitions applied (persisted when one is due).
async function getFreshAccount(workspaceId) {
  const acc = await getAccount(workspaceId);
  if (!acc) return null;
  if (!needsTimeTransition(acc, clock.now())) return acc;
  await withAccount(workspaceId, async () => {});
  return getAccount(workspaceId);
}

// ---------- Wallet ----------

async function lockWallet(t, workspaceId) {
  const now = clock.now();
  await t.run('INSERT INTO wallets (workspace_id, balance_idr, created_at, updated_at) VALUES (?, 0, ?, ?) ON CONFLICT (workspace_id) DO NOTHING',
    [workspaceId, now, now]);
  return t.one('SELECT workspace_id, balance_idr FROM wallets WHERE workspace_id = ? FOR UPDATE', [workspaceId]);
}

// amount: signed rupiah. Returns the ledger row.
async function postLedger(t, acc, { type, meter = null, quantity = null, unitPrice: price = null, amount, refType = null, refId = null, note = null, actor = null }) {
  const wallet = await lockWallet(t, acc.id);
  const balanceAfter = Number(wallet.balance_idr) + Math.round(amount);
  const now = clock.now();
  const row = await t.one(`
    INSERT INTO wallet_ledger (workspace_id, type, meter, quantity, unit_price_idr, amount_idr, balance_after, ref_type, ref_id, note, actor, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
  [acc.id, type, meter, quantity, price, Math.round(amount), balanceAfter, refType, refId, note, actor, now]);
  await t.run('UPDATE wallets SET balance_idr = ?, updated_at = ? WHERE workspace_id = ?', [balanceAfter, now, acc.id]);
  acc.balance = balanceAfter;
  if (type === 'topup') acc.hasDeposited = true;
  return row;
}

async function addUsageDaily(t, workspaceId, meter, { quantity = 0, trialQuantity = 0, amount = 0 }, at = clock.now()) {
  await t.run(`
    INSERT INTO billing_usage_daily (workspace_id, day, meter, quantity, trial_quantity, amount_idr) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (workspace_id, day, meter) DO UPDATE SET
      quantity = billing_usage_daily.quantity + EXCLUDED.quantity,
      trial_quantity = billing_usage_daily.trial_quantity + EXCLUDED.trial_quantity,
      amount_idr = billing_usage_daily.amount_idr + EXCLUDED.amount_idr`,
  [workspaceId, dayKey(at), meter, quantity, trialQuantity, amount]);
}

function trialRemaining(acc, quotaKey) {
  return Math.max(0, (Number(acc.quota[quotaKey]) || 0) - (acc.trialUsed[quotaKey] || 0));
}

function inTrialQuota(acc) {
  return acc.state === 'pending' || acc.state === 'trial';
}

// Usage of a metered feature. During pending/trial the trial quota covers it
// first; whatever the quota does not cover is paid from the balance, which is
// never taken below 0 here (the state flips to grace when it reaches 0).
async function recordMeteredUsage(workspaceId, meter, quantity = 1, meta = {}) {
  const qty = Math.max(0, Math.floor(Number(quantity) || 0));
  if (!workspaceId || !qty || !METERS.includes(meter) || meter === 'channel_day') return null;
  const price = await unitPrice(meter);
  return withAccount(workspaceId, async (t, acc, effects) => {
    const now = clock.now();
    let free = 0;
    const counter = TRIAL_COUNTERS[meter];
    if (counter && inTrialQuota(acc)) {
      const [column, quotaKey] = counter;
      free = Math.min(qty, trialRemaining(acc, quotaKey));
      if (free > 0) {
        await t.run(`UPDATE workspaces SET ${column} = ${column} + ? WHERE id = ?`, [free, acc.id]);
        acc.trialUsed[quotaKey] += free;
        if (trialRemaining(acc, quotaKey) === 0 && meter === 'ai_reply') {
          await queueNotice(t, acc, effects, {
            kind: 'trial_quota', level: 'warning', title: 'Trial AI replies used up',
            body: `All ${acc.quota.aiReplies} trial AI replies are used. Top up to keep the AI answering; the rest of your trial days still count.`,
            link: '/billing', dedupeKey: `trial_quota_ai:${acc.trialStartedAt || acc.createdAt}`
          });
        }
      }
    }
    const charged = qty - free;
    let amount = 0;
    if (charged > 0 && price > 0 && acc.balance > 0 && !['readonly', 'suspended'].includes(acc.state)) {
      amount = Math.min(charged * price, acc.balance);
      await postLedger(t, acc, {
        type: 'usage', meter, quantity: charged, unitPrice: price, amount: -amount,
        refType: meta.refType || meter, refId: meta.runId || meta.jobId || meta.broadcastId || null,
        note: meta.kind ? String(meta.kind).slice(0, 60) : null, actor: 'system'
      });
      if (acc.balance <= 0 && acc.state === 'active') await enterGrace(t, acc, now, effects);
    }
    await addUsageDaily(t, acc.id, meter, { quantity: qty, trialQuantity: free, amount }, now);
    return { free, charged, amount, balance: acc.balance, state: acc.state };
  });
}

async function connectedChannelCount(t, workspaceId) {
  const row = await (t || { one }).one('SELECT COUNT(*) AS n FROM devices WHERE workspace_id = ? AND connected_at IS NOT NULL', [workspaceId]);
  return Number(row?.n) || 0;
}

// Daily channel meter for one workspace and one day (idempotent per day).
async function chargeChannelDay(workspaceId, day) {
  const price = await unitPrice('channel_day');
  return withAccount(workspaceId, async (t, acc, effects) => {
    const now = clock.now();
    if (acc.status === 'suspended' || ['pending', 'trial', 'readonly', 'suspended'].includes(acc.state)) return { skipped: acc.state };
    if (acc.state === 'grace' && !acc.hasDeposited) return { skipped: 'grace_without_deposit' };
    const channels = await connectedChannelCount(t, acc.id);
    if (acc.state === 'active' && acc.balance <= 0) {
      // e.g. no trial (already claimed) and no deposit yet: nothing to charge from.
      await enterGrace(t, acc, now, effects);
      return { skipped: 'no_balance' };
    }
    if (!channels) return { skipped: 'no_channels' };
    if (await t.one("SELECT 1 AS done FROM wallet_ledger WHERE workspace_id = ? AND ref_type = 'channel_day' AND ref_id = ?", [acc.id, day])) {
      return { skipped: 'already_charged' };
    }
    const amount = channels * price;
    if (amount > 0) {
      await postLedger(t, acc, {
        type: 'usage', meter: 'channel_day', quantity: channels, unitPrice: price, amount: -amount,
        refType: 'channel_day', refId: day, note: `${channels} channel(s) on ${day}`, actor: 'system'
      });
    }
    await addUsageDaily(t, acc.id, 'channel_day', { quantity: channels, amount }, now);
    if (acc.state === 'active' && acc.balance <= 0) await enterGrace(t, acc, now, effects);
    return { charged: amount, channels, balance: acc.balance, state: acc.state };
  });
}

// ---------- Trial ----------

const CLAIM_KINDS = ['waba_id', 'phone_number_id', 'phone', 'page_id', 'ig_user_id', 'meta_business_id', 'email'];

function claimsFor(identity = {}) {
  const out = [];
  const add = (kind, value) => {
    const v = String(value || '').trim().toLowerCase();
    if (v && CLAIM_KINDS.includes(kind)) out.push({ kind, value: v });
  };
  add('waba_id', identity.wabaId);
  add('phone_number_id', identity.phoneNumberId);
  add('phone', String(identity.phone || '').replace(/\D/g, ''));
  add('page_id', identity.pageId);
  add('ig_user_id', identity.igUserId);
  add('meta_business_id', identity.businessId);
  for (const email of identity.emails || []) add('email', email);
  return out;
}

async function workspaceAdminEmails(t, workspaceId) {
  return (await t.many("SELECT email FROM users WHERE workspace_id = ? AND role = 'admin'", [workspaceId])).map((r) => r.email);
}

// Length and quotas come from the pricing rules (Ops → Pricing); a running
// trial keeps what it started with (trial_quota_json).
async function startTrial(t, acc, now, effects, quota = null) {
  const rules = await getRules();
  if (!quota) quota = rules.trialQuota;
  acc.trialStartedAt = now;
  acc.trialEndsAt = now + rules.trialDays * DAY_MS;
  acc.quota = { ...quota };
  acc.state = 'trial';
  acc.stateAt = now;
  await t.run(`UPDATE workspaces SET billing_state = 'trial', billing_state_at = ?, trial_started_at = ?, trial_ends_at = ?, trial_quota_json = ?, updated_at = ? WHERE id = ?`,
    [now, acc.trialStartedAt, acc.trialEndsAt, jsonStringify(acc.quota), now, acc.id]);
  await queueNotice(t, acc, effects, {
    kind: 'trial_started', title: `Your ${rules.trialDays}-day trial has started`,
    body: `Every feature is open until ${new Date(acc.trialEndsAt).toLocaleDateString('en-GB', { timeZone: DEFAULT_TIMEZONE, day: 'numeric', month: 'short', year: 'numeric' })}: ${acc.quota.aiReplies} AI replies, ${acc.quota.importPages} import pages, ${acc.quota.broadcastRecipients} broadcast recipients and one channel of each type. Meta still bills its own message fees to your business account.`,
    link: '/billing', dedupeKey: `trial_start:${now}`
  });
}

// Called after a channel connected (and by the sweep for pending workspaces).
// A pending workspace starts its trial unless one of these identifiers (or its
// admins' e-mail) already belongs to another workspace's trial: then no trial,
// state active with whatever balance it has (needs a deposit).
async function claimTrial(workspaceId, identity = {}, { reason = 'channel_connected' } = {}) {
  return withAccount(workspaceId, async (t, acc, effects) => {
    const now = clock.now();
    const emails = acc.state === 'pending' ? await workspaceAdminEmails(t, acc.id) : [];
    const claims = claimsFor({ ...identity, emails });
    let outcome = acc.state === 'pending' ? null : 'not_pending';
    if (acc.state === 'pending') {
      let conflict = null;
      if (claims.length) {
        const where = claims.map(() => '(kind = ? AND value = ?)').join(' OR ');
        conflict = await t.one(`SELECT kind, workspace_id FROM trial_claims WHERE workspace_id <> ? AND (${where}) LIMIT 1`,
          [acc.id, ...claims.flatMap((c) => [c.kind, c.value])]);
      }
      if (conflict) {
        acc.state = 'active';
        acc.trialDeniedReason = 'already_claimed';
        await t.run("UPDATE workspaces SET billing_state = 'active', billing_state_at = ?, trial_denied_reason = 'already_claimed', updated_at = ? WHERE id = ?",
          [now, now, acc.id]);
        await queueNotice(t, acc, effects, {
          kind: 'trial_denied', level: 'warning', title: 'No free trial for this business',
          body: 'This business has already used its free trial. Top up from Rp100.000 to turn on the AI, automations and broadcasts.',
          link: '/billing', dedupeKey: 'trial_denied'
        });
        outcome = 'denied';
      } else {
        await startTrial(t, acc, now, effects);
        outcome = reason === 'deadline' ? 'started_deadline' : 'started';
      }
    }
    for (const claim of claims) {
      await t.run('INSERT INTO trial_claims (kind, value, workspace_id, claimed_at) VALUES (?, ?, ?, ?) ON CONFLICT (kind, value) DO NOTHING',
        [claim.kind, claim.value, acc.id, now]);
    }
    return { outcome, state: acc.state, trialEndsAt: acc.trialEndsAt };
  });
}

// ---------- Credits ----------

// Adds money to the wallet (top-up, bonus, adjustment) and reopens a locked workspace.
async function creditInTx(t, acc, effects, { type = 'topup', amount, refType, refId, note, actor }) {
  const row = await postLedger(t, acc, { type, amount, refType, refId, note, actor });
  if (acc.balance > 0 && ['grace', 'readonly'].includes(acc.state)) await setState(t, acc, 'active', clock.now(), { graceUntil: null });
  else if (acc.balance > 0 && acc.state === 'active' && acc.graceUntil) await setState(t, acc, 'active', clock.now(), { graceUntil: null });
  effects.changed = true;
  return row;
}

module.exports = {
  DAY_MS,
  TRIAL_DAYS,
  GRACE_DAYS,
  PENDING_TRIAL_DEADLINE_DAYS,
  DEFAULT_TRIAL_QUOTA,
  MIN_FIRST_TOPUP_IDR,
  MIN_TOPUP_IDR,
  MAX_TOPUP_IDR,
  STATES,
  METERS,
  TRIAL_COUNTERS,
  BillingError,
  unitPrice,
  currentPrices,
  clearPriceCache,
  getAccount,
  getFreshAccount,
  withAccount,
  queueNotice,
  enterGrace,
  postLedger,
  creditInTx,
  recordMeteredUsage,
  chargeChannelDay,
  connectedChannelCount,
  claimTrial,
  claimsFor,
  trialRemaining,
  inTrialQuota,
  rupiah
};
