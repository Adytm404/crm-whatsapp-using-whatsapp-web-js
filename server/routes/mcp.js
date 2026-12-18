// Connections (MCP servers + RajaOngkir): admin only. The OAuth callback is a
// separate public router because the provider redirects the browser to it.
const express = require('express');
const { listWorkspaceDeviceIds } = require('../tenancy');
const { requireAdmin, requireActiveWorkspace } = require('../middleware/auth');
const { checkEntitlement } = require('../billing/entitlements');
const connections = require('../mcp/connections');

function sendError(res, error) {
  const status = error.status || 400;
  if (status >= 500 && status !== 502 && status !== 504) console.error('[mcp route]', error);
  res.status(status).json({ error: error.message, code: error.code || null });
}

async function entitled(req, res) {
  const entitlement = await checkEntitlement(req.user.workspaceId, 'mcp');
  if (!entitlement.allowed && entitlement.reason === 'disabled') {
    res.status(403).json({ error: 'Connections are turned off for this workspace. Contact support.', code: 'FEATURE_DISABLED', flag: entitlement.detail });
    return false;
  }
  if (!entitlement.allowed) {
    res.status(402).json({ error: 'Connections are paused until the balance is topped up', code: 'needs_deposit', reason: entitlement.reason });
    return false;
  }
  return true;
}

// Where the provider sends the browser back. PUBLIC_BASE_URL wins (needed behind
// proxies that rewrite the host); otherwise the request's own origin.
function redirectUrl(req) {
  const base = String(process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '') || `${req.protocol}://${req.get('host')}`;
  return `${base}/api/mcp/oauth/callback`;
}

const router = express.Router();
router.use(requireAdmin);

router.get('/presets', (req, res) => {
  res.json(Object.values(connections.PRESETS).map(({ customerBlockedTools, ...preset }) => ({ ...preset, customerBlockedTools: customerBlockedTools || [] })));
});

router.get('/servers', async (req, res) => {
  res.json(await Promise.all((await connections.listServers(req.user.workspaceId)).map((server) => connections.publicServer(server))));
});

router.get('/servers/:id', async (req, res) => {
  try {
    res.json(await connections.publicServer(await connections.requireServer(req.params.id, req.user.workspaceId)));
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/servers', requireActiveWorkspace, async (req, res) => {
  try {
    if (!await entitled(req, res)) return;
    const server = await connections.createServer(req.user.workspaceId, req.body || {}, { workspaceDeviceIds: await listWorkspaceDeviceIds(req.user.workspaceId) });
    res.status(201).json(await connections.publicServer(server));
  } catch (error) {
    sendError(res, error);
  }
});

router.put('/servers/:id', async (req, res) => {
  try {
    const server = await connections.updateServer(req.params.id, req.user.workspaceId, req.body || {}, { workspaceDeviceIds: await listWorkspaceDeviceIds(req.user.workspaceId) });
    res.json(await connections.publicServer(server));
  } catch (error) {
    sendError(res, error);
  }
});

router.delete('/servers/:id', async (req, res) => {
  try {
    await connections.deleteServer(req.params.id, req.user.workspaceId);
    res.json({ success: true });
  } catch (error) {
    sendError(res, error);
  }
});

// M1: connect + tools/list (also "Reload tools").
router.post('/servers/:id/test', requireActiveWorkspace, async (req, res) => {
  try {
    if (!await entitled(req, res)) return;
    res.json(await connections.testConnection(req.params.id, req.user.workspaceId));
  } catch (error) {
    sendError(res, error);
  }
});

// M2: body { mode: 'off' | 'auto' | 'approval', agentIds?: string[] }
router.put('/servers/:id/tools/:tool', async (req, res) => {
  try {
    res.json(await connections.setToolPolicy(req.params.id, req.user.workspaceId, req.params.tool, req.body || {}));
  } catch (error) {
    sendError(res, error);
  }
});

// M4: run a tool with sample arguments. body { args }
router.post('/servers/:id/tools/:tool/run', requireActiveWorkspace, async (req, res) => {
  try {
    if (!await entitled(req, res)) return;
    const started = Date.now();
    const result = await connections.callTool(req.params.id, req.user.workspaceId, req.params.tool, req.body?.args || {});
    res.json({ ...result, text: String(result.text || '').slice(0, 20000), durationMs: Date.now() - started });
  } catch (error) {
    sendError(res, error);
  }
});

// H4: OAuth 2.1 (dynamic client registration + PKCE handled by the MCP SDK).
router.post('/servers/:id/oauth/start', requireActiveWorkspace, async (req, res) => {
  try {
    if (!await entitled(req, res)) return;
    res.json(await connections.startOAuth(req.params.id, req.user.workspaceId, redirectUrl(req)));
  } catch (error) {
    sendError(res, error);
  }
});

// M5: revoke tokens / keys.
router.post('/servers/:id/revoke', async (req, res) => {
  try {
    res.json(await connections.publicServer(await connections.revokeServer(req.params.id, req.user.workspaceId)));
  } catch (error) {
    sendError(res, error);
  }
});

// ----- Public: OAuth redirect target -----
const callbackRouter = express.Router();

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function callbackPage(ok, message) {
  const payload = JSON.stringify({ type: 'mcp_oauth', ok, message });
  return `<!doctype html><html><head><meta charset="utf-8"><title>Connection</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;color:#1f2937}main{max-width:420px;padding:24px;text-align:center}</style>
</head><body><main><h1 style="font-size:20px">${ok ? 'Connected' : 'Connection failed'}</h1><p>${escapeHtml(message)}</p><p>You can close this window.</p></main>
<script>try{if(window.opener){window.opener.postMessage(${payload.replace(/</g, '\\u003c')}, window.location.origin);setTimeout(function(){window.close()},800)}}catch(e){}</script>
</body></html>`;
}

callbackRouter.get('/callback', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (req.query.error) {
    return res.status(400).send(callbackPage(false, `The provider returned: ${String(req.query.error_description || req.query.error).slice(0, 200)}`));
  }
  try {
    const server = await connections.finishOAuth(req.query.state, req.query.code);
    connections.testConnection(server.id, server.workspaceId).catch(() => {});
    res.send(callbackPage(true, `${server.name} is connected. Choose which tools the AI may use in Connections.`));
  } catch (error) {
    res.status(error.status || 400).send(callbackPage(false, error.message));
  }
});

module.exports = { router, callbackRouter };
