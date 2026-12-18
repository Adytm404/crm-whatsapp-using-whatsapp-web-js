// Ops → Quality (P10): numbers whose quality rating dropped or whose
// messaging limit changed, workspaces with a high opt-out rate, unusual
// broadcast volume and AI cost spikes. Read-only signals; the actions (pause
// broadcasts = feature flag 'broadcasts' off, suspend) live in the router.
const { many, run, jsonParse } = require('../db');
const { getRules } = require('../billing/rules');
const { dayKey } = require('../billing/settings');
const { notifyTeam } = require('./notifier');

const DAY_MS = 24 * 60 * 60 * 1000;
const RATING_RANK = { GREEN: 3, YELLOW: 2, RED: 1, UNKNOWN: 0 };

function messagingLimitOf(info) {
  const limit = info?.whatsapp_business_manager_messaging_limit ?? info?.messaging_limit_tier;
  if (!limit) return null;
  if (typeof limit === 'string') return limit;
  return limit.current_limit || limit.tier || limit.value || null;
}

// Called by whatsapp.verifyDevice with the stored and the fresh phone info.
async function recordChannelInfoChange(device, previous, next) {
  if (!device || !previous || !next) return;
  const changes = [];
  const oldRating = previous.quality_rating || null;
  const newRating = next.quality_rating || null;
  if (oldRating && newRating && oldRating !== newRating) changes.push(['quality_rating', oldRating, newRating]);
  const oldLimit = messagingLimitOf(previous);
  const newLimit = messagingLimitOf(next);
  if (oldLimit && newLimit && String(oldLimit) !== String(newLimit)) changes.push(['messaging_limit', String(oldLimit), String(newLimit)]);
  for (const [field, oldValue, newValue] of changes) {
    await run('INSERT INTO channel_quality_events (device_id, workspace_id, field, old_value, new_value, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [device.id, device.workspaceId || null, field, oldValue, newValue, Date.now()]);
    const dropped = field === 'quality_rating' && (RATING_RANK[newValue] || 0) < (RATING_RANK[oldValue] || 0);
    if (dropped) notifyTeam('channel.quality_dropped', { workspaceId: device.workspaceId, deviceId: device.id, from: oldValue, to: newValue });
  }
}

async function channelQuality() {
  const rows = await many(`
    SELECT d.id, d.name, d.workspace_id, d.phone_number_id, d.waba_id, d.phone_info_json, d.connected_at, w.name AS workspace_name
    FROM devices d LEFT JOIN workspaces w ON w.id = d.workspace_id
    WHERE d.channel = 'whatsapp' AND d.connected_at IS NOT NULL ORDER BY w.name, d.name`);
  const events = await many(`
    SELECT e.*, d.name AS device_name, w.name AS workspace_name FROM channel_quality_events e
    LEFT JOIN devices d ON d.id = e.device_id LEFT JOIN workspaces w ON w.id = e.workspace_id
    WHERE e.created_at >= ? ORDER BY e.created_at DESC LIMIT 200`, [Date.now() - 30 * DAY_MS]);
  const channels = rows.map((r) => {
    const info = jsonParse(r.phone_info_json, {}) || {};
    const recent = events.filter((e) => e.device_id === r.id);
    const rating = info.quality_rating || null;
    return {
      deviceId: r.id,
      name: r.name,
      workspaceId: r.workspace_id,
      workspaceName: r.workspace_name,
      phone: info.display_phone_number || null,
      wabaId: r.waba_id,
      qualityRating: rating,
      messagingLimit: messagingLimitOf(info),
      changes: recent.length,
      flagged: rating === 'YELLOW' || rating === 'RED' || recent.some((e) => e.field === 'quality_rating')
    };
  });
  return {
    channels,
    events: events.map((e) => ({
      id: Number(e.id), deviceId: e.device_id, deviceName: e.device_name, workspaceId: e.workspace_id, workspaceName: e.workspace_name,
      field: e.field, oldValue: e.old_value, newValue: e.new_value, createdAt: e.created_at
    }))
  };
}

// Opt-out rate per workspace: flagged at >= 5% with at least 20 chats.
async function optOutRates() {
  const rows = await many(`
    SELECT d.workspace_id, w.name AS workspace_name, COUNT(*) AS chats, COUNT(*) FILTER (WHERE c.opted_out = 1) AS opted_out,
      COUNT(*) FILTER (WHERE c.opted_out = 1 AND c.opted_out_at >= ?) AS opted_out_30d
    FROM chats c JOIN devices d ON d.id = c.device_id LEFT JOIN workspaces w ON w.id = d.workspace_id
    WHERE d.workspace_id IS NOT NULL GROUP BY d.workspace_id, w.name`, [Date.now() - 30 * DAY_MS]);
  return rows.map((r) => {
    const rate = r.chats ? r.opted_out / r.chats : 0;
    return { workspaceId: r.workspace_id, workspaceName: r.workspace_name, chats: r.chats, optedOut: r.opted_out, optedOut30d: r.opted_out_30d, rate, flagged: r.chats >= 20 && rate >= 0.05 };
  }).sort((a, b) => b.rate - a.rate);
}

// Recipients in the last 7 days vs. the weekly average of the 28 days before.
async function broadcastVolume() {
  const now = Date.now();
  const rows = await many(`
    SELECT d.workspace_id, w.name AS workspace_name,
      COALESCE(SUM(b.total) FILTER (WHERE b.created_at >= ?), 0) AS last7,
      COALESCE(SUM(b.total) FILTER (WHERE b.created_at < ? AND b.created_at >= ?), 0) AS prior28
    FROM broadcasts b JOIN devices d ON d.id = b.device_id LEFT JOIN workspaces w ON w.id = d.workspace_id
    WHERE b.created_at >= ? AND d.workspace_id IS NOT NULL GROUP BY d.workspace_id, w.name`,
  [now - 7 * DAY_MS, now - 7 * DAY_MS, now - 35 * DAY_MS, now - 35 * DAY_MS]);
  return rows.map((r) => {
    const baseline = r.prior28 / 4;
    const ratio = baseline > 0 ? r.last7 / baseline : null;
    return {
      workspaceId: r.workspace_id, workspaceName: r.workspace_name, last7: r.last7, weeklyBaseline: Math.round(baseline), ratio,
      flagged: (ratio !== null && ratio >= 3 && r.last7 >= 500) || (baseline === 0 && r.last7 >= 1000)
    };
  }).sort((a, b) => b.last7 - a.last7);
}

// Tokens yesterday+today vs. the daily average of the 7 days before.
async function aiSpikes() {
  const now = Date.now();
  const today = dayKey(now);
  const from = dayKey(now - 8 * DAY_MS);
  const rows = await many(`
    SELECT u.workspace_id, w.name AS workspace_name, u.day, u.tokens_in + u.tokens_out AS tokens
    FROM ai_usage_daily u LEFT JOIN workspaces w ON w.id = u.workspace_id WHERE u.day >= ?`, [from]);
  const { aiCostPer1kTokens } = await getRules();
  const byWs = new Map();
  for (const r of rows) {
    const entry = byWs.get(r.workspace_id) || { workspaceId: r.workspace_id, workspaceName: r.workspace_name, today: 0, history: 0, days: new Set() };
    if (r.day === today) entry.today += Number(r.tokens) || 0;
    else {
      entry.history += Number(r.tokens) || 0;
      entry.days.add(r.day);
    }
    byWs.set(r.workspace_id, entry);
  }
  return Array.from(byWs.values()).map((e) => {
    const avg = e.history / 7;
    const ratio = avg > 0 ? e.today / avg : null;
    return {
      workspaceId: e.workspaceId, workspaceName: e.workspaceName, tokensToday: e.today, dailyAverage: Math.round(avg), ratio,
      costToday: Math.round((e.today / 1000) * aiCostPer1kTokens),
      flagged: (ratio !== null && ratio >= 3 && e.today >= 50000) || (avg === 0 && e.today >= 200000)
    };
  }).sort((a, b) => b.tokensToday - a.tokensToday);
}

async function qualityReport() {
  const [channels, optOut, broadcasts, ai, paused] = await Promise.all([
    channelQuality(), optOutRates(), broadcastVolume(), aiSpikes(),
    many(`SELECT f.workspace_id, w.name, f.updated_by, f.updated_at FROM feature_flags f LEFT JOIN workspaces w ON w.id = f.workspace_id
      WHERE f.flag = 'broadcasts' AND f.enabled = 0 ORDER BY f.updated_at DESC`)
  ]);
  return {
    ...channels,
    optOut,
    broadcasts,
    ai,
    broadcastsPaused: paused.map((r) => ({ workspaceId: r.workspace_id, workspaceName: r.name, updatedBy: r.updated_by, updatedAt: r.updated_at }))
  };
}

async function flaggedCount() {
  const report = await qualityReport();
  return report.channels.filter((c) => c.flagged).length + report.optOut.filter((r) => r.flagged).length
    + report.broadcasts.filter((r) => r.flagged).length + report.ai.filter((r) => r.flagged).length;
}

module.exports = { recordChannelInfoChange, qualityReport, flaggedCount, messagingLimitOf };
