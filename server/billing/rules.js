// Platform pricing rules edited in Ops → Pricing (one row, platform_rules):
// trial length and quotas for new trials, grace days, minimum deposits, the
// approval threshold for balance adjustments, the AI cost estimate and the
// team notifier. NULL columns fall back to the built-in defaults below, which
// are the values billing shipped with. Prices per meter live in `prices`.
const { one, run, jsonParse, jsonStringify } = require('../db');

const DEFAULT_RULES = Object.freeze({
  trialDays: 7,
  graceDays: 14,
  minFirstTopup: 100000,
  minTopup: 50000,
  trialQuota: Object.freeze({ channelsPerType: 1, aiReplies: 300, importPages: 30, broadcastRecipients: 100 }),
  // Balance adjustments and refunds above this need a second owner (decision A3).
  approvalThreshold: 100000,
  // Our own LLM cost per 1,000 tokens (in + out), for "AI cost vs AI revenue".
  aiCostPer1kTokens: 0,
  notifierWebhookUrl: '',
  notifierEmail: ''
});
const QUOTA_KEYS = Object.keys(DEFAULT_RULES.trialQuota);

const CACHE_MS = 30 * 1000;
let cache = { at: 0, rules: null };

class RulesError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
    this.code = 'VALIDATION';
  }
}

function rowToRules(row) {
  const r = row || {};
  const num = (value, fallback) => (value === null || value === undefined ? fallback : Number(value));
  return {
    trialDays: num(r.trial_days, DEFAULT_RULES.trialDays),
    graceDays: num(r.grace_days, DEFAULT_RULES.graceDays),
    minFirstTopup: num(r.min_first_topup_idr, DEFAULT_RULES.minFirstTopup),
    minTopup: num(r.min_topup_idr, DEFAULT_RULES.minTopup),
    trialQuota: { ...DEFAULT_RULES.trialQuota, ...(jsonParse(r.trial_quota_json, null) || {}) },
    approvalThreshold: num(r.approval_threshold_idr, DEFAULT_RULES.approvalThreshold),
    aiCostPer1kTokens: num(r.ai_cost_per_1k_tokens_idr, DEFAULT_RULES.aiCostPer1kTokens),
    notifierWebhookUrl: r.notifier_webhook_url || '',
    notifierEmail: r.notifier_email || '',
    updatedBy: r.updated_by || null,
    updatedAt: r.updated_at || null
  };
}

async function getRules() {
  if (cache.rules && Date.now() - cache.at < CACHE_MS) return cache.rules;
  const rules = rowToRules(await one('SELECT * FROM platform_rules WHERE id = 1'));
  cache = { at: Date.now(), rules };
  return rules;
}

function clearRulesCache() {
  cache = { at: 0, rules: null };
}

function intIn(value, min, max, label) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new RulesError(`${label} must be a whole number from ${min} to ${max}`);
  return n;
}

// body: any subset of the rules; null resets a value to its default.
async function saveRules(body = {}, actor = null) {
  const current = (await one('SELECT * FROM platform_rules WHERE id = 1')) || {};
  const next = { ...current };
  const pick = (key, column, parse) => {
    if (!(key in body)) return;
    next[column] = body[key] === null || body[key] === '' ? null : parse(body[key]);
  };
  pick('trialDays', 'trial_days', (v) => intIn(v, 1, 90, 'Trial length'));
  pick('graceDays', 'grace_days', (v) => intIn(v, 0, 90, 'Grace period'));
  pick('minFirstTopup', 'min_first_topup_idr', (v) => intIn(v, 10000, 100000000, 'Minimum first deposit'));
  pick('minTopup', 'min_topup_idr', (v) => intIn(v, 10000, 100000000, 'Minimum top-up'));
  pick('approvalThreshold', 'approval_threshold_idr', (v) => intIn(v, 0, 1000000000, 'Approval threshold'));
  pick('aiCostPer1kTokens', 'ai_cost_per_1k_tokens_idr', (v) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 100000) throw new RulesError('AI cost per 1K tokens must be between 0 and 100000');
    return n;
  });
  pick('trialQuota', 'trial_quota_json', (v) => {
    if (typeof v !== 'object') throw new RulesError('Trial quota must be an object');
    const quota = {};
    for (const key of QUOTA_KEYS) {
      if (v[key] === undefined || v[key] === null || v[key] === '') continue;
      quota[key] = intIn(v[key], 0, 1000000, `Trial quota ${key}`);
    }
    return jsonStringify(quota);
  });
  pick('notifierWebhookUrl', 'notifier_webhook_url', (v) => {
    const raw = String(v).trim();
    try {
      const url = new URL(raw);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('bad');
    } catch {
      throw new RulesError('Notifier webhook must be a full https:// URL');
    }
    return raw.slice(0, 500);
  });
  pick('notifierEmail', 'notifier_email', (v) => {
    const raw = String(v).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) throw new RulesError('Notifier e-mail is not valid');
    return raw;
  });
  await run(`
    INSERT INTO platform_rules (id, trial_days, grace_days, min_first_topup_idr, min_topup_idr, trial_quota_json, approval_threshold_idr,
      ai_cost_per_1k_tokens_idr, notifier_webhook_url, notifier_email, updated_by, updated_at)
    VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET trial_days = EXCLUDED.trial_days, grace_days = EXCLUDED.grace_days,
      min_first_topup_idr = EXCLUDED.min_first_topup_idr, min_topup_idr = EXCLUDED.min_topup_idr,
      trial_quota_json = EXCLUDED.trial_quota_json, approval_threshold_idr = EXCLUDED.approval_threshold_idr,
      ai_cost_per_1k_tokens_idr = EXCLUDED.ai_cost_per_1k_tokens_idr, notifier_webhook_url = EXCLUDED.notifier_webhook_url,
      notifier_email = EXCLUDED.notifier_email, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
  [next.trial_days ?? null, next.grace_days ?? null, next.min_first_topup_idr ?? null, next.min_topup_idr ?? null, next.trial_quota_json ?? null,
    next.approval_threshold_idr ?? null, next.ai_cost_per_1k_tokens_idr ?? null, next.notifier_webhook_url ?? null, next.notifier_email ?? null,
    actor, Date.now()]);
  clearRulesCache();
  return getRules();
}

module.exports = { DEFAULT_RULES, QUOTA_KEYS, RulesError, getRules, saveRules, clearRulesCache, rowToRules };
