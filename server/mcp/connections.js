// Workspace connections (M1–M5, H4): remote MCP servers over Streamable HTTP
// (SSE fallback) and the built-in RajaOngkir provider. stdio is not supported:
// we never run customer-supplied processes on the server.
//
// A connection row (mcp_servers) carries its secret sealed with secretBox:
//   auth_type 'none' | 'bearer' | 'headers' | 'oauth' | 'api_key'
//   secret    JSON { bearer } | { headers: {name: value} } | { apiKey }
//   oauth_json JSON { clientInformation, tokens, codeVerifier, redirectUrl, discovery }
// Tool discovery (tools/list) is cached on the row; each tool has a policy in
// mcp_tool_policies: off | auto | approval.
const crypto = require('crypto');
const { statement, tx, jsonStringify, jsonParse, toInt, fromInt } = require('../db');
const { sealOnce, openSafe } = require('../secretBox');
const rajaongkir = require('../agent/rajaongkir');

const CALL_TIMEOUT_MS = 8000;
const IDLE_SESSION_MS = 5 * 60 * 1000;
const MAX_SERVERS_PER_WORKSPACE = 20;
const AUTH_TYPES = ['none', 'bearer', 'headers', 'oauth', 'api_key'];
const POLICY_MODES = ['off', 'auto', 'approval'];
// Write verbs: such tools (or calls whose `action` argument is one) need an admin's approval.
const WRITE_RE = /(^|[_\-.\s])(create|update|delete|remove|send|order|pay|payment_create|set_status|status_set|cancel|refund|charge|transfer|edit|add|insert|write|post|publish)([_\-.\s]|$)|^(create|update|delete|send|pay|cancel|refund)/i;

const PRESETS = {
  mayar: {
    id: 'mayar',
    name: 'Mayar',
    kind: 'mcp',
    url: 'https://mcp.mayar.id/mcp',
    authType: 'headers',
    description: 'Invoices, payment links, QRIS and transactions. Paste the API key from Mayar Dashboard → Integration → API keys.',
    fields: [
      { key: 'apiKey', label: 'API key', secret: true, header: 'Authorization' },
      { key: 'environment', label: 'Environment', options: ['sandbox', 'production'], default: 'sandbox', header: 'Environment' }
    ],
    // Merchant balance is never read out to customers.
    customerBlockedTools: ['account']
  },
  scalev: {
    id: 'scalev',
    name: 'Scalev',
    kind: 'mcp',
    url: 'https://mcp.scalev.com/mcp',
    authType: 'oauth',
    description: 'Orders, products, bundles and customers. Sign in with your Scalev account (OAuth).',
    fields: []
  },
  rajaongkir: {
    id: 'rajaongkir',
    name: 'RajaOngkir',
    kind: 'rajaongkir',
    url: null,
    authType: 'api_key',
    description: 'Shipping cost and waybill tracking with your own Komerce API key.',
    fields: [{ key: 'apiKey', label: 'Komerce API key', secret: true }]
  },
  custom: {
    id: 'custom',
    name: 'Custom MCP server',
    kind: 'mcp',
    url: '',
    authType: 'none',
    description: 'Any remote MCP server (Streamable HTTP or SSE).',
    fields: []
  }
};

class ConnectionError extends Error {
  constructor(message, status = 400, code = 'VALIDATION') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const stmts = {
  list: statement('SELECT * FROM mcp_servers WHERE workspace_id = ? ORDER BY created_at ASC'),
  get: statement('SELECT * FROM mcp_servers WHERE id = ?'),
  byState: statement('SELECT * FROM mcp_servers WHERE oauth_state = ?'),
  count: statement('SELECT COUNT(*) AS c FROM mcp_servers WHERE workspace_id = ?'),
  insert: statement(`
    INSERT INTO mcp_servers (id, workspace_id, name, kind, preset, url, transport, auth_type, secret, options_json, enabled, device_ids_json, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'untested', ?, ?)`),
  update: statement(`
    UPDATE mcp_servers SET name = ?, url = ?, transport = ?, auth_type = ?, secret = ?, options_json = ?, enabled = ?, device_ids_json = ?, updated_at = ?
    WHERE id = ?`),
  delete: statement('DELETE FROM mcp_servers WHERE id = ?'),
  setStatus: statement('UPDATE mcp_servers SET status = ?, last_error = ?, last_ok_at = COALESCE(?, last_ok_at) WHERE id = ?'),
  setTools: statement('UPDATE mcp_servers SET tools_cache_json = ?, tools_cached_at = ? WHERE id = ?'),
  setOauth: statement('UPDATE mcp_servers SET oauth_json = ? WHERE id = ?'),
  setOauthState: statement('UPDATE mcp_servers SET oauth_state = ? WHERE id = ?'),
  clearSecrets: statement("UPDATE mcp_servers SET oauth_json = NULL, oauth_state = NULL, secret = NULL, status = 'needs_auth', updated_at = ? WHERE id = ?"),
  policies: statement('SELECT * FROM mcp_tool_policies WHERE server_id = ?'),
  upsertPolicy: statement(`
    INSERT INTO mcp_tool_policies (server_id, tool, mode, agent_ids_json, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(server_id, tool) DO UPDATE SET mode = excluded.mode, agent_ids_json = excluded.agent_ids_json, updated_at = excluded.updated_at`),
  insertPolicyIfMissing: statement('INSERT INTO mcp_tool_policies (server_id, tool, mode, agent_ids_json, updated_at) VALUES (?, ?, ?, NULL, ?) ON CONFLICT(server_id, tool) DO NOTHING'),
  allWithDevices: statement("SELECT id, device_ids_json FROM mcp_servers WHERE device_ids_json IS NOT NULL AND device_ids_json != '[]'"),
  setDeviceIds: statement('UPDATE mcp_servers SET device_ids_json = ? WHERE id = ?'),
  cancelPendingApprovals: statement("UPDATE tool_approvals SET status = 'cancelled', decided_at = ? WHERE server_id = ? AND status = 'pending'")
};

// ---------- Row mapping ----------

function readSecret(row) {
  if (!row?.secret) return {};
  return jsonParse(openSafe(row.secret), {}) || {};
}

function readOauth(row) {
  if (!row?.oauth_json) return {};
  return jsonParse(openSafe(row.oauth_json), {}) || {};
}

function rowToServer(row) {
  if (!row) return null;
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    kind: row.kind || 'mcp',
    preset: row.preset || 'custom',
    url: row.url || null,
    transport: row.transport || 'auto',
    authType: row.auth_type || 'none',
    options: jsonParse(row.options_json, {}) || {},
    enabled: fromInt(row.enabled),
    deviceIds: jsonParse(row.device_ids_json, []) || [],
    status: row.status || 'untested',
    lastOkAt: row.last_ok_at || null,
    lastError: row.last_error || null,
    tools: jsonParse(row.tools_cache_json, []) || [],
    toolsCachedAt: row.tools_cached_at || null,
    updatedAt: row.updated_at,
    createdAt: row.created_at
  };
}

async function getPolicies(serverId) {
  const map = new Map();
  for (const row of await stmts.policies.all(serverId)) {
    map.set(row.tool, { mode: POLICY_MODES.includes(row.mode) ? row.mode : 'off', agentIds: jsonParse(row.agent_ids_json, null) });
  }
  return map;
}

// What the UI may see: never secret values, only which secret parts exist.
async function publicServer(server) {
  const row = await stmts.get.get(server.id);
  const secret = readSecret(row);
  const oauth = readOauth(row);
  const policies = await getPolicies(server.id);
  return {
    ...server,
    hasSecret: Boolean(secret.bearer || secret.apiKey || Object.keys(secret.headers || {}).length),
    headerNames: Object.keys(secret.headers || {}),
    oauthConnected: Boolean(oauth.tokens?.access_token),
    tools: server.tools.map((tool) => ({
      name: tool.name,
      description: tool.description || '',
      inputSchema: tool.inputSchema || null,
      policy: policies.get(tool.name)?.mode || 'off',
      agentIds: policies.get(tool.name)?.agentIds || null,
      write: isWriteTool(tool.name),
      customerBlocked: isCustomerBlocked(server, tool.name)
    }))
  };
}

function isWriteTool(name) {
  return WRITE_RE.test(String(name || ''));
}

function isWriteCall(name, args) {
  if (isWriteTool(name)) return true;
  for (const key of ['action', 'operation', 'method', 'op']) {
    const value = args?.[key];
    if (typeof value === 'string' && isWriteTool(value)) return true;
  }
  return false;
}

function isCustomerBlocked(server, toolName) {
  return Boolean(PRESETS[server.preset]?.customerBlockedTools?.includes(toolName));
}

// ---------- CRUD ----------

async function listServers(workspaceId) {
  return (await stmts.list.all(workspaceId)).map(rowToServer);
}

async function getServer(id, workspaceId) {
  const server = rowToServer(await stmts.get.get(String(id || '')));
  if (!server || (workspaceId && server.workspaceId !== workspaceId)) return null;
  return server;
}

async function requireServer(id, workspaceId) {
  const server = await getServer(id, workspaceId);
  if (!server) throw new ConnectionError('Connection not found', 404, 'NOT_FOUND');
  return server;
}

const PRIVATE_HOST_RE = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?$|\[?f[cd][0-9a-f]{2}:)/i;

// Remote servers only: https, no private / loopback hosts (SSRF). Tests and
// self-hosted setups can allow plain http + local hosts with MCP_ALLOW_INSECURE_HTTP=true.
function validateServerUrl(value) {
  let url;
  try {
    url = new URL(String(value || '').trim());
  } catch {
    throw new ConnectionError('Enter a valid server URL');
  }
  const insecureAllowed = process.env.MCP_ALLOW_INSECURE_HTTP === 'true';
  if (url.protocol !== 'https:' && !(insecureAllowed && url.protocol === 'http:')) {
    throw new ConnectionError('The server URL must start with https://');
  }
  if (!insecureAllowed && PRIVATE_HOST_RE.test(url.hostname)) {
    throw new ConnectionError('Local and private network addresses are not allowed');
  }
  if (url.username || url.password) throw new ConnectionError('Put credentials in the auth settings, not in the URL');
  return url.toString();
}

function cleanHeaders(input) {
  const headers = {};
  const entries = Array.isArray(input) ? input.map((h) => [h?.name, h?.value]) : Object.entries(input || {});
  for (const [rawName, rawValue] of entries) {
    const name = String(rawName || '').trim();
    if (!name || !/^[A-Za-z0-9-]{1,64}$/.test(name)) continue;
    if (/^(host|content-length|connection|transfer-encoding|mcp-session-id)$/i.test(name)) continue;
    const value = String(rawValue ?? '').replace(/[\r\n]/g, '').trim().slice(0, 4000);
    if (value) headers[name] = value;
  }
  return headers;
}

// Builds { authType, secret, options } from the request body for a preset.
// Missing secret parts keep the stored values (the UI never receives them).
function buildAuth(preset, input, existingRow = null) {
  const existing = readSecret(existingRow);
  const options = { ...(jsonParse(existingRow?.options_json, {}) || {}) };
  if (preset === 'mayar') {
    const apiKey = String(input.apiKey || '').trim() || existing.headers?.Authorization || '';
    const environment = ['sandbox', 'production'].includes(input.environment) ? input.environment : (options.environment || 'sandbox');
    options.environment = environment;
    return { authType: 'headers', secret: apiKey ? { headers: { Authorization: apiKey } } : {}, options };
  }
  if (preset === 'rajaongkir') {
    const apiKey = String(input.apiKey || '').trim() || existing.apiKey || '';
    return { authType: 'api_key', secret: apiKey ? { apiKey } : {}, options };
  }
  if (preset === 'scalev') return { authType: 'oauth', secret: {}, options };
  const authType = AUTH_TYPES.includes(input.authType) ? input.authType : (existingRow?.auth_type || 'none');
  if (authType === 'bearer') {
    const bearer = String(input.bearerToken || '').trim() || existing.bearer || '';
    return { authType, secret: bearer ? { bearer } : {}, options };
  }
  if (authType === 'headers') {
    const incoming = cleanHeaders(input.headers);
    // A header sent with an empty value keeps its stored value.
    const names = Array.isArray(input.headers) ? input.headers.map((h) => String(h?.name || '').trim()).filter(Boolean) : Object.keys(incoming);
    const headers = {};
    for (const name of names) {
      if (incoming[name]) headers[name] = incoming[name];
      else if (existing.headers?.[name]) headers[name] = existing.headers[name];
    }
    return { authType, secret: Object.keys(headers).length ? { headers } : {}, options };
  }
  return { authType: authType === 'api_key' ? 'none' : authType, secret: {}, options };
}

function sealSecretObject(secret) {
  return secret && Object.keys(secret).length ? sealOnce(JSON.stringify(secret)) : null;
}

function normalizeDeviceIds(input, workspaceDeviceIds) {
  if (!Array.isArray(input)) return [];
  return Array.from(new Set(input.map(String))).filter((id) => workspaceDeviceIds.includes(id));
}

async function createServer(workspaceId, input = {}, { workspaceDeviceIds = [] } = {}) {
  if ((await stmts.count.get(workspaceId)).c >= MAX_SERVERS_PER_WORKSPACE) throw new ConnectionError(`A workspace can have up to ${MAX_SERVERS_PER_WORKSPACE} connections`);
  const preset = PRESETS[input.preset] ? input.preset : 'custom';
  const def = PRESETS[preset];
  const name = String(input.name || def.name || '').trim().slice(0, 80);
  if (!name) throw new ConnectionError('Connection name is required');
  const url = def.kind === 'rajaongkir' ? null : validateServerUrl(input.url || def.url);
  const transport = ['streamable_http', 'sse', 'auto'].includes(input.transport) ? input.transport : 'auto';
  const { authType, secret, options } = buildAuth(preset, input);
  const id = `mcp_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const now = Date.now();
  await stmts.insert.run(
    id, workspaceId, name, def.kind, preset, url, transport, authType, sealSecretObject(secret), jsonStringify(options),
    toInt(input.enabled !== false), jsonStringify(normalizeDeviceIds(input.deviceIds, workspaceDeviceIds)), now, now
  );
  if (def.kind === 'rajaongkir') {
    // Built-in tools are known up front; both are read-only and default to automatic.
    await cacheTools(id, rajaongkir.TOOLS, { defaultMode: () => 'auto' });
  }
  return await getServer(id, workspaceId);
}

async function updateServer(id, workspaceId, input = {}, { workspaceDeviceIds = [] } = {}) {
  const row = await stmts.get.get(String(id));
  if (!row || row.workspace_id !== workspaceId) throw new ConnectionError('Connection not found', 404, 'NOT_FOUND');
  const preset = row.preset || 'custom';
  const name = input.name === undefined ? row.name : String(input.name || '').trim().slice(0, 80);
  if (!name) throw new ConnectionError('Connection name is required');
  const url = row.kind === 'rajaongkir' ? null : (input.url === undefined ? row.url : validateServerUrl(input.url));
  const transport = ['streamable_http', 'sse', 'auto'].includes(input.transport) ? input.transport : (row.transport || 'auto');
  const { authType, secret, options } = buildAuth(preset, { ...input, authType: input.authType ?? row.auth_type }, row);
  const enabled = input.enabled === undefined ? fromInt(row.enabled) : input.enabled !== false;
  const deviceIds = input.deviceIds === undefined ? (jsonParse(row.device_ids_json, []) || []) : normalizeDeviceIds(input.deviceIds, workspaceDeviceIds);
  await stmts.update.run(name, url, transport, authType, sealSecretObject(secret), jsonStringify(options), toInt(enabled), jsonStringify(deviceIds), Date.now(), id);
  if (url !== row.url || authType !== row.auth_type) await stmts.setOauth.run(null, id);
  closeSession(id);
  return await getServer(id, workspaceId);
}

async function deleteServer(id, workspaceId) {
  await requireServer(id, workspaceId);
  closeSession(id);
  await tx(async () => {
    await stmts.cancelPendingApprovals.run(Date.now(), id);
    await stmts.delete.run(id);
  });
}

// M5: revoke — drops tokens / keys; the agent stops using the connection at once.
async function revokeServer(id, workspaceId) {
  await requireServer(id, workspaceId);
  closeSession(id);
  await stmts.clearSecrets.run(Date.now(), id);
  return await getServer(id, workspaceId);
}

async function setToolPolicy(serverId, workspaceId, tool, { mode, agentIds } = {}) {
  const server = await requireServer(serverId, workspaceId);
  if (!server.tools.some((t) => t.name === tool)) throw new ConnectionError('Tool not found on this connection', 404, 'NOT_FOUND');
  if (!POLICY_MODES.includes(mode)) throw new ConnectionError('Mode must be off, auto or approval');
  const agents = Array.isArray(agentIds) && agentIds.length ? agentIds.map(String).slice(0, 50) : null;
  await stmts.upsertPolicy.run(serverId, tool, mode, jsonStringify(agents), Date.now());
  return await publicServer(await getServer(serverId, workspaceId));
}

// Discovered tools are cached; a newly seen tool gets its default policy.
function defaultPolicyFor(name) {
  return isWriteTool(name) ? 'approval' : 'off';
}

async function cacheTools(serverId, tools, { defaultMode = defaultPolicyFor } = {}) {
  const clean = (tools || []).slice(0, 200).map((tool) => ({
    name: String(tool.name),
    description: String(tool.description || '').slice(0, 1000),
    inputSchema: tool.inputSchema && typeof tool.inputSchema === 'object' ? tool.inputSchema : { type: 'object', properties: {} }
  }));
  const now = Date.now();
  await tx(async () => {
    await stmts.setTools.run(jsonStringify(clean), now, serverId);
    for (const tool of clean) await stmts.insertPolicyIfMissing.run(serverId, tool.name, defaultMode(tool.name), now);
  });
  return clean;
}

// Device deletion: drop the number from every connection's device filter.
async function removeDeviceFromServers(deviceId) {
  for (const row of await stmts.allWithDevices.all()) {
    const ids = jsonParse(row.device_ids_json, []) || [];
    if (ids.includes(deviceId)) await stmts.setDeviceIds.run(jsonStringify(ids.filter((id) => id !== deviceId)), row.id);
  }
}

// ---------- OAuth 2.1 (H4) ----------

let sdkAuth = null;
function loadAuthSdk() {
  if (!sdkAuth) sdkAuth = require('@modelcontextprotocol/sdk/client/auth.js');
  return sdkAuth;
}

class NeedsAuthorizationError extends ConnectionError {
  constructor(message = 'This connection needs to be signed in again') {
    super(message, 409, 'NEEDS_AUTH');
  }
}

// OAuthClientProvider backed by the (sealed) oauth_json column. In interactive
// mode the authorization URL is captured for the admin's browser; otherwise a
// needed re-authorization marks the connection 'needs_auth'. Every provider
// method the SDK calls may be async (the SDK awaits them); build one with
// DbOAuthProvider.create() so the stored redirect URL is loaded first.
class DbOAuthProvider {
  constructor(serverId, { redirectUrl = null, interactive = false } = {}, stored = {}) {
    this.serverId = serverId;
    this.interactive = interactive;
    this.capturedUrl = null;
    this._redirectUrl = redirectUrl || stored.redirectUrl || null;
  }

  static async create(serverId, options = {}) {
    return new DbOAuthProvider(serverId, options, readOauth(await stmts.get.get(serverId)));
  }

  async load() {
    return readOauth(await stmts.get.get(this.serverId));
  }

  async save(patch) {
    const next = { ...await this.load(), ...patch };
    await stmts.setOauth.run(sealOnce(JSON.stringify(next)), this.serverId);
  }

  get redirectUrl() {
    return this._redirectUrl || undefined;
  }

  get clientMetadata() {
    return {
      client_name: 'Zenhosta CRM',
      redirect_uris: this._redirectUrl ? [this._redirectUrl] : [],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none'
    };
  }

  async state() {
    const state = crypto.randomBytes(24).toString('hex');
    await stmts.setOauthState.run(state, this.serverId);
    return state;
  }

  async clientInformation() { return (await this.load()).clientInformation || undefined; }
  async saveClientInformation(info) { await this.save({ clientInformation: info }); }
  async tokens() { return (await this.load()).tokens || undefined; }
  async saveTokens(tokens) {
    await this.save({ tokens, tokensSavedAt: Date.now(), redirectUrl: this._redirectUrl });
    await stmts.setStatus.run('ok', null, Date.now(), this.serverId);
  }
  async saveCodeVerifier(codeVerifier) { await this.save({ codeVerifier, redirectUrl: this._redirectUrl }); }
  async codeVerifier() {
    const verifier = (await this.load()).codeVerifier;
    if (!verifier) throw new Error('No PKCE code verifier saved');
    return verifier;
  }
  async discoveryState() { return (await this.load()).discovery || undefined; }
  async saveDiscoveryState(discovery) { await this.save({ discovery }); }
  async invalidateCredentials(scope) {
    const current = await this.load();
    if (scope === 'all') await this.save({ clientInformation: undefined, tokens: undefined, codeVerifier: undefined, discovery: undefined });
    else if (scope === 'client') await this.save({ clientInformation: undefined });
    else if (scope === 'tokens') await this.save({ tokens: undefined });
    else if (scope === 'verifier') await this.save({ codeVerifier: undefined });
    else if (scope === 'discovery') await this.save({ discovery: undefined });
    return current && undefined;
  }

  async redirectToAuthorization(url) {
    this.capturedUrl = url.toString();
    if (!this.interactive) {
      await stmts.setStatus.run('needs_auth', 'Sign in again to reconnect', null, this.serverId);
    }
  }
}

// Starts the OAuth flow. Returns { authorizationUrl } for the admin's browser, or
// { authorized: true } when stored tokens were refreshed without a prompt.
async function startOAuth(serverId, workspaceId, redirectUrl) {
  const server = await requireServer(serverId, workspaceId);
  if (server.authType !== 'oauth') throw new ConnectionError('This connection does not use OAuth');
  closeSession(serverId);
  const provider = await DbOAuthProvider.create(serverId, { redirectUrl, interactive: true });
  await provider.save({ redirectUrl });
  const result = await loadAuthSdk().auth(provider, { serverUrl: server.url });
  if (result === 'AUTHORIZED') {
    await stmts.setOauthState.run(null, serverId);
    return { authorized: true };
  }
  if (!provider.capturedUrl) throw new ConnectionError('The server did not return an authorization URL');
  await stmts.setStatus.run('needs_auth', null, null, serverId);
  return { authorizationUrl: provider.capturedUrl };
}

// Redirect target (/api/mcp/oauth/callback). The state ties it to one connection.
async function finishOAuth(state, code) {
  if (!state || !code) throw new ConnectionError('Missing state or code');
  const row = await stmts.byState.get(String(state));
  if (!row) throw new ConnectionError('This sign-in link has expired. Start again from Connections.', 400, 'BAD_STATE');
  await stmts.setOauthState.run(null, row.id);
  const provider = await DbOAuthProvider.create(row.id, { interactive: true });
  const result = await loadAuthSdk().auth(provider, { serverUrl: row.url, authorizationCode: String(code) });
  if (result !== 'AUTHORIZED') throw new ConnectionError('Authorization did not complete');
  closeSession(row.id);
  return await getServer(row.id);
}

// ---------- Sessions and calls ----------

const sessions = new Map(); // serverId -> { client, transport, lastUsed, version, connecting }

function closeSession(serverId) {
  const session = sessions.get(serverId);
  sessions.delete(serverId);
  if (session?.client) session.client.close().catch(() => {});
}

setInterval(() => {
  const now = Date.now();
  for (const [id, session] of sessions.entries()) {
    if (now - session.lastUsed > IDLE_SESSION_MS) closeSession(id);
  }
}, 60 * 1000).unref();

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new ConnectionError(`${label} timed out after ${Math.round(ms / 1000)} s`, 504, 'TIMEOUT')), ms);
    })
  ]).finally(() => clearTimeout(timer));
}

function requestHeaders(row) {
  const secret = readSecret(row);
  const options = jsonParse(row.options_json, {}) || {};
  const headers = { ...(secret.headers || {}) };
  if (secret.bearer) headers.Authorization = `Bearer ${secret.bearer}`;
  if (row.preset === 'mayar') headers.Environment = options.environment || 'sandbox';
  return headers;
}

async function openClient(row, transportKind) {
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
  const client = new Client({ name: 'zenhosta-crm', version: '1.0.0' });
  const url = new URL(row.url);
  const opts = { requestInit: { headers: requestHeaders(row) } };
  if (row.auth_type === 'oauth') opts.authProvider = await DbOAuthProvider.create(row.id, { interactive: false });
  let transport;
  if (transportKind === 'sse') {
    const { SSEClientTransport } = require('@modelcontextprotocol/sdk/client/sse.js');
    transport = new SSEClientTransport(url, opts);
  } else {
    const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
    transport = new StreamableHTTPClientTransport(url, opts);
  }
  await withTimeout(client.connect(transport), CALL_TIMEOUT_MS, 'Connecting');
  return { client, transport };
}

function isAuthError(error) {
  return error?.name === 'UnauthorizedError' || /unauthorized|401/i.test(String(error?.message || ''));
}

async function connect(row) {
  if (row.auth_type === 'oauth' && !readOauth(row).tokens?.access_token) {
    await stmts.setStatus.run('needs_auth', 'Not signed in yet', null, row.id);
    throw new NeedsAuthorizationError('Sign in to this connection first');
  }
  const kinds = row.transport === 'sse' ? ['sse'] : row.transport === 'streamable_http' ? ['streamable_http'] : ['streamable_http', 'sse'];
  let lastError = null;
  for (const kind of kinds) {
    try {
      return await openClient(row, kind);
    } catch (error) {
      lastError = error;
      if (isAuthError(error)) break; // a fallback transport will not fix credentials
    }
  }
  if (isAuthError(lastError) && row.auth_type === 'oauth') {
    await stmts.setStatus.run('needs_auth', 'Sign in again to reconnect', null, row.id);
    throw new NeedsAuthorizationError();
  }
  throw lastError;
}

async function getSession(row) {
  const existing = sessions.get(row.id);
  if (existing && existing.version === row.updated_at) {
    existing.lastUsed = Date.now();
    return existing.connecting ? existing.connecting : existing;
  }
  if (existing) closeSession(row.id);
  const entry = { client: null, transport: null, lastUsed: Date.now(), version: row.updated_at, connecting: null };
  entry.connecting = connect(row).then(({ client, transport }) => {
    entry.client = client;
    entry.transport = transport;
    entry.connecting = null;
    return entry;
  }).catch((error) => {
    sessions.delete(row.id);
    throw error;
  });
  sessions.set(row.id, entry);
  return entry.connecting;
}

async function recordFailure(row, error) {
  const status = error?.code === 'NEEDS_AUTH' ? 'needs_auth' : 'error';
  await stmts.setStatus.run(status, String(error?.message || error).slice(0, 300), null, row.id);
}

// M1/M4: connect, list tools, cache them, set default policies.
async function testConnection(serverId, workspaceId) {
  const server = await requireServer(serverId, workspaceId);
  const row = await stmts.get.get(serverId);
  if (server.kind === 'rajaongkir') {
    if (!readSecret(row).apiKey) {
      await stmts.setStatus.run('error', 'API key is missing', null, serverId);
      throw new ConnectionError('Add the Komerce API key first');
    }
    await cacheTools(serverId, rajaongkir.TOOLS, { defaultMode: () => 'auto' });
    await stmts.setStatus.run('ok', null, Date.now(), serverId);
    return await publicServer(await getServer(serverId, workspaceId));
  }
  closeSession(serverId);
  try {
    const session = await getSession(row);
    const listed = await withTimeout(session.client.listTools(), CALL_TIMEOUT_MS, 'Listing tools');
    await cacheTools(serverId, listed.tools || []);
    await stmts.setStatus.run('ok', null, Date.now(), serverId);
  } catch (error) {
    await recordFailure(row, error);
    throw error instanceof ConnectionError ? error : new ConnectionError(`Connection failed: ${error.message}`, 502, 'CONNECTION_FAILED');
  }
  return await publicServer(await getServer(serverId, workspaceId));
}

function toolResultToData(result) {
  const parts = [];
  for (const item of result?.content || []) {
    if (item.type === 'text') parts.push(item.text);
    else if (item.type === 'resource' && item.resource?.text) parts.push(item.resource.text);
    else parts.push(`[${item.type} omitted]`);
  }
  if (!parts.length && result?.structuredContent) parts.push(JSON.stringify(result.structuredContent));
  return parts.join('\n');
}

// Runs one tool. Returns { ok, text, isError }. Throws ConnectionError on
// transport / auth problems and timeouts.
async function callTool(serverId, workspaceId, toolName, args = {}, { timeoutMs = CALL_TIMEOUT_MS } = {}) {
  const server = await requireServer(serverId, workspaceId);
  if (!server.enabled) throw new ConnectionError('This connection is turned off', 409, 'DISABLED');
  const row = await stmts.get.get(serverId);
  if (server.kind === 'rajaongkir') {
    const data = await withTimeout(rajaongkir.callTool(readSecret(row).apiKey, toolName, args), timeoutMs, toolName);
    await stmts.setStatus.run('ok', null, Date.now(), serverId);
    return { ok: true, isError: false, text: JSON.stringify(data) };
  }
  let session;
  try {
    session = await getSession(row);
  } catch (error) {
    await recordFailure(row, error);
    throw error instanceof ConnectionError ? error : new ConnectionError(`Connection failed: ${error.message}`, 502, 'CONNECTION_FAILED');
  }
  try {
    const result = await withTimeout(
      session.client.callTool({ name: toolName, arguments: args || {} }, undefined, { timeout: timeoutMs }),
      timeoutMs + 500,
      toolName
    );
    await stmts.setStatus.run('ok', null, Date.now(), serverId);
    return { ok: !result?.isError, isError: Boolean(result?.isError), text: toolResultToData(result) };
  } catch (error) {
    // A dropped session is reopened on the next call.
    closeSession(serverId);
    if (isAuthError(error) && server.authType === 'oauth') {
      await recordFailure(row, new NeedsAuthorizationError());
      throw new NeedsAuthorizationError();
    }
    throw error instanceof ConnectionError ? error : new ConnectionError(error.message, 502, 'TOOL_FAILED');
  }
}

// Tools the agent may offer to the model on this number. mode 'customer'
// (inbound replies, drafts) or 'staff' (Tanya AI: only automatic tools).
// agent.tools.connections limits which connections an agent may use.
async function listAgentTools(workspaceId, { deviceId = null, agent = null, mode = 'customer' } = {}) {
  const allowedConnections = agent?.tools?.connections ?? 'all';
  const out = [];
  for (const server of await listServers(workspaceId)) {
    if (!server.enabled || server.status === 'needs_auth') continue;
    if (deviceId && server.deviceIds.length && !server.deviceIds.includes(deviceId)) continue;
    if (allowedConnections !== 'all' && !(Array.isArray(allowedConnections) && allowedConnections.includes(server.id))) continue;
    const policies = await getPolicies(server.id);
    for (const tool of server.tools) {
      const policy = policies.get(tool.name) || { mode: 'off', agentIds: null };
      if (policy.mode === 'off') continue;
      if (mode === 'staff' && policy.mode !== 'auto') continue;
      if (mode === 'customer' && isCustomerBlocked(server, tool.name)) continue;
      if (agent && Array.isArray(policy.agentIds) && policy.agentIds.length && !policy.agentIds.includes(agent.id)) continue;
      out.push({ server, tool, policy: policy.mode });
    }
  }
  return out;
}

module.exports = {
  PRESETS,
  POLICY_MODES,
  CALL_TIMEOUT_MS,
  ConnectionError,
  NeedsAuthorizationError,
  listServers,
  getServer,
  requireServer,
  publicServer,
  createServer,
  updateServer,
  deleteServer,
  revokeServer,
  setToolPolicy,
  getPolicies,
  testConnection,
  callTool,
  listAgentTools,
  isWriteTool,
  isWriteCall,
  removeDeviceFromServers,
  startOAuth,
  finishOAuth,
  closeSession,
  validateServerUrl
};
