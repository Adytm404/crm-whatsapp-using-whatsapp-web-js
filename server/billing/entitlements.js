// Billing seam. The deposit/balance system is built separately; until then
// every feature is allowed and usage is only logged. Callers must treat a
// denied entitlement as "pause gracefully" (the AI agent hands the chat to a
// person with reason 'needs_deposit'), never as a crash.
//
//   await checkEntitlement(workspaceId, feature) -> { allowed, reason }
//   await recordUsage(workspaceId, meter, quantity, meta)
// Both are async so a DB-backed implementation can replace the bodies without
// touching the callers.
const FEATURES = [
  'ai_reply', 'assistant', 'draft', 'knowledge_import', 'mcp',
  'auto_responder', 'broadcast', 'pipeline_ai', 'extra_channel'
];
const METERS = ['ai_reply', 'knowledge_import_page'];

// Test hook: lets scripts deny a feature without a billing backend.
const overrides = new Map(); // `${workspaceId}|${feature}` -> { allowed, reason }
const usageListeners = new Set();

async function checkEntitlement(workspaceId, feature) {
  const override = overrides.get(`${workspaceId}|${feature}`) || overrides.get(`*|${feature}`);
  if (override) return { ...override };
  return { allowed: true, reason: 'ok' };
}

async function recordUsage(workspaceId, meter, quantity = 1, meta = {}) {
  if (!workspaceId || !METERS.includes(meter)) return;
  const event = { workspaceId, meter, quantity: Number(quantity) || 0, meta: meta || {}, at: Date.now() };
  for (const listener of usageListeners) {
    try { listener(event); } catch { /* a listener must never break the caller */ }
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

module.exports = { FEATURES, METERS, checkEntitlement, recordUsage, onUsage, setEntitlementOverride };
