// Billing seam used by every paid feature (plan 4A "Fitur per status"):
//
//   await checkEntitlement(workspaceId, feature, { quantity }?) -> { allowed, reason, detail? }
//   await recordUsage(workspaceId, meter, quantity, meta)
//
// Callers treat a denied entitlement as "pause gracefully" (the AI agent hands
// the chat to a person with reason 'needs_deposit', routes answer 402), never
// as a crash. Reasons: allowed -> 'trial' | 'balance' | 'ok';
// denied -> 'needs_deposit' | 'read_only' | 'suspended' | 'disabled' (a feature
// flag turned off for the workspace in Ops; detail = the flag).
const account = require('./account');
const { FEATURE_FLAG, getFlags } = require('../ops/flags');

const FEATURES = [
  'ai_reply', 'assistant', 'draft', 'knowledge_import', 'mcp',
  'auto_responder', 'broadcast', 'pipeline_ai', 'extra_channel', 'manual_send'
];
// Features that cost us money (AI tokens, sending capacity): locked without trial or balance.
const PAID_FEATURES = ['ai_reply', 'assistant', 'draft', 'knowledge_import', 'mcp', 'auto_responder', 'broadcast', 'pipeline_ai'];
// Trial quota that a feature draws from (quota key in account.DEFAULT_TRIAL_QUOTA).
const FEATURE_QUOTA = {
  ai_reply: 'aiReplies',
  assistant: 'aiReplies',
  draft: 'aiReplies',
  knowledge_import: 'importPages',
  broadcast: 'broadcastRecipients'
};
const METERS = ['ai_reply', 'knowledge_import_page', 'broadcast_recipient'];

// Test hook: lets scripts force a decision for one workspace (or '*').
const overrides = new Map(); // `${workspaceId}|${feature}` -> { allowed, reason }
const usageListeners = new Set();

const allow = (reason) => ({ allowed: true, reason });
const deny = (reason, detail = null) => (detail ? { allowed: false, reason, detail } : { allowed: false, reason });

// Pure decision for an account snapshot (see account.js for the states).
function evaluate(acc, feature, { quantity = 1 } = {}) {
  if (!acc) return deny('needs_deposit', 'no_workspace');
  if (acc.status === 'suspended' || acc.status === 'closed' || acc.state === 'suspended') return deny('suspended');

  if (feature === 'manual_send') {
    if (acc.state === 'readonly') return deny('read_only');
    return allow(acc.state === 'grace' ? 'grace' : 'ok');
  }

  const hasBalance = acc.balance > 0;
  if (feature === 'extra_channel') {
    // Asked only when the workspace already has a connected channel of that type.
    if (hasBalance && acc.state !== 'readonly') return allow('balance');
    return deny('needs_deposit', account.inTrialQuota(acc) ? 'trial_channel_limit' : 'no_balance');
  }

  if (!PAID_FEATURES.includes(feature)) return allow('ok');

  if (account.inTrialQuota(acc)) {
    const quotaKey = FEATURE_QUOTA[feature];
    if (!quotaKey) return allow('trial');
    const need = Math.max(1, Math.floor(Number(quantity) || 1));
    if (account.trialRemaining(acc, quotaKey) >= need) return allow('trial');
    // A deposit lifts the trial quota: the balance pays for usage past it.
    if (hasBalance) return allow('balance');
    return deny('needs_deposit', 'trial_quota');
  }
  if (acc.state === 'active' && hasBalance) return allow('balance');
  return deny('needs_deposit', acc.state === 'readonly' ? 'read_only' : acc.state === 'grace' ? 'grace' : 'no_balance');
}

async function flagDecision(workspaceId, feature, flags = null) {
  const flag = FEATURE_FLAG[feature];
  if (!flag || !workspaceId) return null;
  const current = flags || await getFlags(workspaceId);
  return current[flag] === false ? deny('disabled', flag) : null;
}

async function checkEntitlement(workspaceId, feature, options = {}) {
  const override = overrides.get(`${workspaceId}|${feature}`) || overrides.get(`*|${feature}`);
  if (override) return { ...override };
  const acc = await account.getFreshAccount(workspaceId);
  const decision = evaluate(acc, feature, options);
  if (!decision.allowed && decision.reason === 'suspended') return decision;
  return (await flagDecision(workspaceId, feature)) || decision;
}

// Every feature's decision at once (GET /api/billing/status).
async function entitlementMap(workspaceId, acc = null) {
  const snapshot = acc || await account.getFreshAccount(workspaceId);
  const flags = await getFlags(workspaceId);
  const out = {};
  for (const feature of FEATURES) {
    const override = overrides.get(`${workspaceId}|${feature}`) || overrides.get(`*|${feature}`);
    if (override) {
      out[feature] = { ...override };
      continue;
    }
    const decision = evaluate(snapshot, feature);
    out[feature] = (decision.reason !== 'suspended' && await flagDecision(workspaceId, feature, flags)) || decision;
  }
  return out;
}

async function recordUsage(workspaceId, meter, quantity = 1, meta = {}) {
  if (!workspaceId || !METERS.includes(meter)) return;
  const event = { workspaceId, meter, quantity: Number(quantity) || 0, meta: meta || {}, at: Date.now() };
  for (const listener of usageListeners) {
    try { listener(event); } catch { /* a listener must never break the caller */ }
  }
  try {
    await account.recordMeteredUsage(workspaceId, meter, quantity, meta || {});
  } catch (error) {
    // Usage was already delivered to the customer; never fail the caller over billing.
    console.error(`[billing] recordUsage ${meter} for ${workspaceId} failed: ${error.message}`);
  }
}

function onUsage(listener) {
  usageListeners.add(listener);
  return () => usageListeners.delete(listener);
}

function setEntitlementOverride(workspaceId, feature, value) {
  const key = `${workspaceId || '*'}|${feature}`;
  if (value) overrides.set(key, value);
  else overrides.delete(key);
}

// Express helper: 402 when the feature is locked. Manual sends in read-only
// state answer code READ_ONLY; everything else needs_deposit.
function requireEntitlement(feature, { message } = {}) {
  return async (req, res, next) => {
    try {
      const decision = await checkEntitlement(req.user?.workspaceId, feature);
      if (decision.allowed) return next();
      if (decision.reason === 'suspended') {
        return res.status(423).json({ error: 'This workspace is suspended. Contact support to reactivate it.', code: 'WORKSPACE_SUSPENDED' });
      }
      if (decision.reason === 'disabled') {
        return res.status(403).json({ error: 'This feature is turned off for this workspace. Contact support.', code: 'FEATURE_DISABLED', flag: decision.detail });
      }
      if (decision.reason === 'read_only') {
        return res.status(402).json({ error: message || 'The inbox is read-only until the balance is topped up.', code: 'READ_ONLY', reason: decision.reason });
      }
      return res.status(402).json({ error: message || 'This feature needs a deposit.', code: 'needs_deposit', reason: decision.reason, detail: decision.detail || null });
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = {
  FEATURES,
  PAID_FEATURES,
  METERS,
  evaluate,
  checkEntitlement,
  entitlementMap,
  recordUsage,
  onUsage,
  setEntitlementOverride,
  requireEntitlement
};
