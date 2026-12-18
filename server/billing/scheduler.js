// Billing jobs (one timer, like the backup scheduler):
//   - sweep, every 15 min: time-based state changes (trial end, grace end),
//     pending workspaces whose trial is due, trial day 5/6/7, grace and
//     low-balance reminders;
//   - daily channel meter at billing_settings.meter_time (default 00:00
//     Asia/Jakarta): Rp3.000 per connected channel for workspaces past trial;
//   - hourly reconciliation of pending Duitku invoices.
// Every step is idempotent (ledger/notification unique keys, row locks), so
// several app instances may run it.
const { many, one } = require('../db');
const clock = require('./clock');
const account = require('./account');
const topups = require('./topups');
const { getBillingSettings, setLastMeterDay, dayKey, timeOfDay } = require('./settings');
const { averageDailySpend } = require('./status');
const { getRules } = require('./rules');

const TICK_MS = 60 * 1000;
const SWEEP_EVERY_MS = 15 * 60 * 1000;
const RECONCILE_EVERY_MS = 60 * 60 * 1000;

let timer = null;
let lastSweepAt = 0;
let lastReconcileAt = 0;
let running = false;
// For Ops → System.
const jobState = { lastTickAt: null, lastSweepAt: null, lastMeterAt: null, lastMeterDay: null, lastReconcileAt: null, lastReconcile: null, lastError: null, lastErrorAt: null };

async function workspaceIdentities(workspaceId) {
  const rows = await many('SELECT channel, phone_number_id, waba_id, page_id, ig_user_id, phone_info_json FROM devices WHERE workspace_id = ? AND connected_at IS NOT NULL', [workspaceId]);
  return rows.map((r) => {
    let phone = null;
    try { phone = JSON.parse(r.phone_info_json || 'null')?.display_phone_number || null; } catch { phone = null; }
    return { channel: r.channel, phoneNumberId: r.phone_number_id, wabaId: r.waba_id, pageId: r.page_id, igUserId: r.ig_user_id, phone };
  });
}

// Pending workspaces: start the trial once a channel is connected (e.g. data
// imported from an old install) or 7 days after sign-up at the latest.
async function startDueTrials() {
  const now = clock.now();
  const rows = await many("SELECT id, created_at FROM workspaces WHERE billing_state = 'pending' AND status <> 'closed'");
  let started = 0;
  for (const row of rows) {
    const identities = await workspaceIdentities(row.id);
    if (identities.length) {
      for (const identity of identities) await account.claimTrial(row.id, identity, { reason: 'channel_connected' });
      started += 1;
    } else if ((Number(row.created_at) || 0) + account.PENDING_TRIAL_DEADLINE_DAYS * account.DAY_MS <= now) {
      await account.claimTrial(row.id, {}, { reason: 'deadline' });
      started += 1;
    }
  }
  return started;
}

async function remindersFor(workspaceId) {
  const now = clock.now();
  await account.withAccount(workspaceId, async (t, acc, effects) => {
    if (acc.state === 'trial' && acc.trialEndsAt) {
      const daysLeft = Math.ceil((acc.trialEndsAt - now) / account.DAY_MS);
      if (daysLeft >= 1 && daysLeft <= 3) {
        await account.queueNotice(t, acc, effects, {
          kind: 'trial_reminder', level: daysLeft === 1 ? 'warning' : 'info',
          title: `Trial: ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left`,
          body: acc.balance > 0
            ? 'Your balance takes over when the trial ends.'
            : 'After the trial, AI replies, automations and broadcasts pause until you top up. Deposits start at Rp100.000.',
          link: '/billing', dedupeKey: `trial_left:${acc.trialStartedAt}:${daysLeft}`
        });
      }
    }
    if (acc.state === 'grace' && acc.graceUntil) {
      const graceStart = acc.graceUntil - (await getRules()).graceDays * account.DAY_MS;
      const day = Math.floor((now - graceStart) / account.DAY_MS) + 1;
      for (const mark of [7, 13]) {
        if (day >= mark) {
          await account.queueNotice(t, acc, effects, {
            kind: 'grace_reminder', level: 'warning',
            title: `Grace period: ${Math.max(0, Math.ceil((acc.graceUntil - now) / account.DAY_MS))} days left`,
            body: 'After the grace period the inbox becomes read-only. Top up to keep replying and turn the AI back on.',
            link: '/billing', dedupeKey: `grace:${acc.graceUntil}:day${mark}`
          });
        }
      }
    }
  });
  const acc = await account.getAccount(workspaceId);
  if (acc?.state === 'active' && acc.balance > 0) {
    const avg = await averageDailySpend(workspaceId, 7);
    if (avg > 0) {
      const days = acc.balance / avg;
      const lastTopup = await one("SELECT MAX(id) AS id FROM wallet_ledger WHERE workspace_id = ? AND type IN ('topup', 'bonus', 'adjustment')", [workspaceId]);
      const marker = lastTopup?.id || 0;
      const fire = async (limit, level) => account.withAccount(workspaceId, async (t, fresh, effects) => {
        await account.queueNotice(t, fresh, effects, {
          kind: 'low_balance', level, adminOnly: false,
          title: `Balance is enough for about ${Math.max(0, Math.floor(days))} ${Math.floor(days) === 1 ? 'day' : 'days'}`,
          body: `Balance ${account.rupiah(acc.balance)}, average use ${account.rupiah(avg)} a day. Top up so the AI does not stop.`,
          link: '/billing', dedupeKey: `low${limit}:${marker}`
        });
      });
      if (days < 2) await fire(2, 'danger');
      else if (days < 7) await fire(7, 'warning');
    }
  }
}

async function runSweep() {
  const started = await startDueTrials();
  let reminded = 0;
  for (const row of await many("SELECT id FROM workspaces WHERE status <> 'closed'")) {
    try {
      await remindersFor(row.id);
      reminded += 1;
    } catch (error) {
      console.error(`[billing] sweep failed for ${row.id}: ${error.message}`);
    }
  }
  return { trialsStarted: started, workspaces: reminded };
}

// Charges the channel meter for `day` (default: today in the billing time zone).
async function runDailyMeter({ day = null } = {}) {
  const settings = await getBillingSettings();
  const key = day || dayKey(clock.now(), settings.timezone);
  const results = {};
  for (const row of await many("SELECT id FROM workspaces WHERE status <> 'closed' ORDER BY created_at ASC")) {
    try {
      results[row.id] = await account.chargeChannelDay(row.id, key);
    } catch (error) {
      console.error(`[billing] channel meter failed for ${row.id}: ${error.message}`);
      results[row.id] = { error: error.message };
    }
  }
  await setLastMeterDay(key);
  return { day: key, results };
}

async function tick() {
  if (running) return;
  running = true;
  try {
    const now = clock.now();
    const settings = await getBillingSettings();
    const today = dayKey(now, settings.timezone);
    if (settings.lastMeterDay !== today && timeOfDay(now, settings.timezone) >= settings.meterTime) {
      const result = await runDailyMeter({ day: today });
      const charged = Object.values(result.results).filter((r) => r?.charged).length;
      jobState.lastMeterAt = Date.now();
      jobState.lastMeterDay = today;
      console.log(`[billing] channel meter ${today}: charged ${charged} workspace(s)`);
      await runSweep();
      lastSweepAt = now;
      jobState.lastSweepAt = Date.now();
    } else if (now - lastSweepAt >= SWEEP_EVERY_MS) {
      await runSweep();
      lastSweepAt = now;
      jobState.lastSweepAt = Date.now();
    }
    if (now - lastReconcileAt >= RECONCILE_EVERY_MS) {
      lastReconcileAt = now;
      const summary = await topups.reconcilePendingTopups();
      jobState.lastReconcileAt = Date.now();
      jobState.lastReconcile = summary;
      if (summary.checked || summary.expired) console.log('[billing] reconciliation:', summary);
    }
  } catch (error) {
    console.error('[billing] scheduler tick failed:', error.message);
    jobState.lastError = error.message;
    jobState.lastErrorAt = Date.now();
  } finally {
    running = false;
    jobState.lastTickAt = Date.now();
  }
}

function startBillingScheduler() {
  if (timer) return;
  timer = setInterval(tick, TICK_MS);
  timer.unref();
  // First run shortly after boot (not during it).
  setTimeout(tick, 10 * 1000).unref();
}

function stopBillingScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
}

function getSchedulerStatus() {
  return { running: Boolean(timer), busy: running, tickMs: TICK_MS, sweepEveryMs: SWEEP_EVERY_MS, reconcileEveryMs: RECONCILE_EVERY_MS, ...jobState };
}

module.exports = { startBillingScheduler, stopBillingScheduler, runSweep, runDailyMeter, startDueTrials, tick, getSchedulerStatus };
