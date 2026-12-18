// Per-workspace feature flags (table feature_flags). Every flag is on unless a
// row turns it off explicitly, so existing workspaces keep everything.
//
//   instagram / messenger  connecting that channel type (device create + Page connect)
//   mcp                    Connections (MCP servers) and the agent's connection tools
//   importer               Knowledge import from files
//   broadcasts             sending broadcasts ("pause broadcasts" in Ops → Quality)
//
// Billing entitlements (billing/entitlements.js) deny a feature whose flag is
// off with reason 'disabled'; routes answer 403 FEATURE_DISABLED.
const { many, run } = require('../db');

const FLAGS = {
  instagram: 'Instagram channel',
  messenger: 'Messenger channel',
  mcp: 'Connections (MCP)',
  importer: 'Knowledge importer',
  broadcasts: 'Broadcasts'
};
const FLAG_NAMES = Object.keys(FLAGS);
// Billing feature -> flag that can switch it off.
const FEATURE_FLAG = { mcp: 'mcp', knowledge_import: 'importer', broadcast: 'broadcasts' };

const CACHE_MS = 15 * 1000;
const cache = new Map(); // workspaceId -> { at, flags }

async function getFlags(workspaceId) {
  const out = Object.fromEntries(FLAG_NAMES.map((flag) => [flag, true]));
  if (!workspaceId) return out;
  const hit = cache.get(workspaceId);
  if (hit && Date.now() - hit.at < CACHE_MS) return { ...hit.flags };
  for (const row of await many('SELECT flag, enabled FROM feature_flags WHERE workspace_id = ?', [String(workspaceId)])) {
    if (row.flag in out) out[row.flag] = row.enabled === 1;
  }
  cache.set(workspaceId, { at: Date.now(), flags: out });
  return { ...out };
}

async function isFeatureEnabled(workspaceId, flag) {
  if (!FLAG_NAMES.includes(flag)) return true;
  return (await getFlags(workspaceId))[flag] !== false;
}

// Rows as stored (null = default) for the Ops panel.
async function listFlagRows(workspaceId) {
  const rows = await many('SELECT flag, enabled, updated_by, updated_at FROM feature_flags WHERE workspace_id = ?', [String(workspaceId)]);
  return FLAG_NAMES.map((flag) => {
    const row = rows.find((r) => r.flag === flag);
    return { flag, label: FLAGS[flag], enabled: row ? row.enabled === 1 : true, explicit: Boolean(row), updatedBy: row?.updated_by || null, updatedAt: row?.updated_at || null };
  });
}

// enabled: true | false, or null to go back to the default (row removed).
async function setFlag(workspaceId, flag, enabled, actor = null) {
  if (!FLAG_NAMES.includes(flag)) {
    const error = new Error(`Unknown feature flag: ${flag}`);
    error.status = 400;
    error.code = 'VALIDATION';
    throw error;
  }
  if (enabled === null || enabled === undefined) {
    await run('DELETE FROM feature_flags WHERE workspace_id = ? AND flag = ?', [workspaceId, flag]);
  } else {
    await run(`
      INSERT INTO feature_flags (workspace_id, flag, enabled, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (workspace_id, flag) DO UPDATE SET enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
    [workspaceId, flag, enabled ? 1 : 0, actor, Date.now()]);
  }
  cache.delete(workspaceId);
  return listFlagRows(workspaceId);
}

async function workspacesWithFlagOff(flag) {
  return (await many('SELECT workspace_id FROM feature_flags WHERE flag = ? AND enabled = 0', [flag])).map((r) => r.workspace_id);
}

function clearFlagCache() {
  cache.clear();
}

// Express helper for routes outside billing: 403 FEATURE_DISABLED.
function featureDisabledBody(flag) {
  return { error: `${FLAGS[flag] || 'This feature'} is turned off for this workspace. Contact support.`, code: 'FEATURE_DISABLED', flag };
}

async function assertFeature(workspaceId, flag) {
  if (await isFeatureEnabled(workspaceId, flag)) return;
  const error = new Error(featureDisabledBody(flag).error);
  error.status = 403;
  error.code = 'FEATURE_DISABLED';
  error.flag = flag;
  throw error;
}

module.exports = {
  FLAGS,
  FLAG_NAMES,
  FEATURE_FLAG,
  getFlags,
  isFeatureEnabled,
  listFlagRows,
  setFlag,
  workspacesWithFlagOff,
  clearFlagCache,
  featureDisabledBody,
  assertFeature
};
