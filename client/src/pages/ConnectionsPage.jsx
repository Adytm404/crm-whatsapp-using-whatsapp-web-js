import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BsList, BsPlusLg, BsTrash, BsArrowRepeat, BsChevronDown, BsChevronUp, BsX, BsPlug, BsShieldLock, BsPencilSquare
} from 'react-icons/bs';
import api from '../services/api';
import { isAdmin } from '../services/currentUser';
import Modal from '../components/Modal';
import { NeedsDepositTag } from '../components/BillingLock';
import { useFeatureGate } from '../services/billing';
import '../styles/knowledge.css';

const STATUS_LABEL = { ok: 'Connected', error: 'Error', needs_auth: 'Needs sign-in', untested: 'Not tested yet' };
const POLICY_OPTIONS = [
  { value: 'off', label: 'Off' },
  { value: 'auto', label: 'Auto' },
  { value: 'approval', label: 'Needs approval' }
];
const TRANSPORTS = [
  { value: 'auto', label: 'Auto' },
  { value: 'streamable_http', label: 'Streamable HTTP' },
  { value: 'sse', label: 'SSE' }
];
const AUTH_TYPES = [
  { value: 'none', label: 'None' },
  { value: 'bearer', label: 'Bearer token' },
  { value: 'headers', label: 'Headers' },
  { value: 'oauth', label: 'OAuth' }
];
const PRESET_LABEL = { mayar: 'Mayar', scalev: 'Scalev', rajaongkir: 'RajaOngkir', custom: 'MCP' };
const OAUTH_POLL_MS = 2000;
const OAUTH_POLL_LIMIT_MS = 2 * 60 * 1000;

function errorText(error, fallback) {
  if (error?.response?.data?.code === 'needs_deposit') return 'Connections are paused until the balance is topped up.';
  return error?.response?.data?.error || error?.message || fallback;
}

function formatDate(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return '';
  }
}

// Sample arguments from a JSON schema: empty values of the right shape.
function sampleArgs(schema) {
  const out = {};
  for (const [key, prop] of Object.entries(schema?.properties || {})) {
    if (prop?.default !== undefined) out[key] = prop.default;
    else if (Array.isArray(prop?.enum) && prop.enum.length) out[key] = prop.enum[0];
    else if (prop?.type === 'number' || prop?.type === 'integer') out[key] = 0;
    else if (prop?.type === 'boolean') out[key] = false;
    else if (prop?.type === 'array') out[key] = [];
    else if (prop?.type === 'object') out[key] = {};
    else out[key] = '';
  }
  return JSON.stringify(out, null, 2);
}

// ---------- Add / edit form ----------

const ConnectionForm = ({ preset, server, onCancel, onSaved }) => {
  const kind = preset.id;
  const [form, setForm] = useState(() => ({
    name: server?.name || (kind === 'custom' ? '' : preset.name),
    url: server?.url || preset.url || '',
    transport: server?.transport || 'auto',
    authType: server?.authType || (kind === 'custom' ? 'none' : preset.authType),
    apiKey: '',
    environment: server?.options?.environment || 'sandbox',
    bearerToken: '',
    headers: server?.headerNames?.length ? server.headerNames.map((name) => ({ name, value: '' })) : [{ name: '', value: '' }]
  }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (patch) => setForm((prev) => ({ ...prev, ...patch }));
  const editing = Boolean(server);
  const keepHint = editing ? 'Leave empty to keep the stored value' : '';

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    const body = { preset: kind, name: form.name };
    if (kind === 'mayar') Object.assign(body, { apiKey: form.apiKey, environment: form.environment });
    else if (kind === 'rajaongkir') Object.assign(body, { apiKey: form.apiKey });
    else if (kind === 'custom') {
      Object.assign(body, { url: form.url, transport: form.transport, authType: form.authType });
      if (form.authType === 'bearer') body.bearerToken = form.bearerToken;
      if (form.authType === 'headers') body.headers = form.headers.filter((h) => h.name.trim());
    }
    try {
      const res = editing ? await api.put(`/mcp/servers/${server.id}`, body) : await api.post('/mcp/servers', body);
      await onSaved(res.data, { created: !editing });
    } catch (err) {
      setError(errorText(err, 'Could not save the connection'));
      setSaving(false);
    }
  };

  return (
    <div className="kn-overlay" role="dialog" aria-modal="true" aria-label={editing ? `Edit ${server.name}` : `Connect ${preset.name}`}>
      <form className="kn-dialog" onSubmit={submit}>
        <div className="kn-dialog__head">
          <h2>{editing ? `Edit ${server.name}` : `Connect ${preset.name}`}</h2>
          <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={onCancel} aria-label="Close"><BsX /></button>
        </div>
        <div className="kn-dialog__body">
          {error && <div className="kn-alert kn-alert--danger">{error}</div>}
          {preset.description && <p className="kn-small" style={{ marginBottom: 12 }}>{preset.description}</p>}
          <div className="input-group">
            <label className="input-label" htmlFor="cn-name">Name</label>
            <input id="cn-name" className="input-field" value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Gudang utama" required={kind === 'custom'} />
          </div>

          {kind === 'mayar' && (
            <>
              <div className="input-group">
                <label className="input-label" htmlFor="cn-key">API key</label>
                <input id="cn-key" type="password" autoComplete="off" className="input-field" value={form.apiKey} onChange={(e) => set({ apiKey: e.target.value })} placeholder={keepHint || 'From Mayar Dashboard → Integration → API keys'} />
              </div>
              <div className="input-group">
                <span className="input-label">Environment</span>
                <div className="seg" role="group" aria-label="Environment">
                  {['sandbox', 'production'].map((env) => (
                    <button key={env} type="button" className="seg-btn" aria-pressed={form.environment === env} onClick={() => set({ environment: env })}>
                      {env === 'sandbox' ? 'Sandbox' : 'Production'}
                    </button>
                  ))}
                </div>
                <small className="kn-small">Start with sandbox. The merchant balance tool is never offered to customers.</small>
              </div>
            </>
          )}

          {kind === 'rajaongkir' && (
            <div className="input-group">
              <label className="input-label" htmlFor="cn-key">Komerce API key</label>
              <input id="cn-key" type="password" autoComplete="off" className="input-field" value={form.apiKey} onChange={(e) => set({ apiKey: e.target.value })} placeholder={keepHint || 'Your own RajaOngkir (Komerce) key'} />
              <small className="kn-small">Shipping cost and waybill tracking. RajaOngkir bills its API use to your Komerce account.</small>
            </div>
          )}

          {kind === 'scalev' && (
            <p className="kn-small">You will sign in with your Scalev account in a new window. No key is pasted here.</p>
          )}

          {kind === 'custom' && (
            <>
              <div className="input-group">
                <label className="input-label" htmlFor="cn-url">Server URL</label>
                <input id="cn-url" className="input-field" value={form.url} onChange={(e) => set({ url: e.target.value })} placeholder="https://example.com/mcp" required />
              </div>
              <div className="input-group">
                <span className="input-label">Transport</span>
                <div className="seg" role="group" aria-label="Transport">
                  {TRANSPORTS.map((t) => (
                    <button key={t.value} type="button" className="seg-btn" aria-pressed={form.transport === t.value} onClick={() => set({ transport: t.value })}>{t.label}</button>
                  ))}
                </div>
              </div>
              <div className="input-group">
                <span className="input-label">Authentication</span>
                <div className="seg" role="group" aria-label="Authentication" style={{ flexWrap: 'wrap' }}>
                  {AUTH_TYPES.map((t) => (
                    <button key={t.value} type="button" className="seg-btn" aria-pressed={form.authType === t.value} onClick={() => set({ authType: t.value })}>{t.label}</button>
                  ))}
                </div>
              </div>
              {form.authType === 'bearer' && (
                <div className="input-group">
                  <label className="input-label" htmlFor="cn-bearer">Bearer token</label>
                  <input id="cn-bearer" type="password" autoComplete="off" className="input-field" value={form.bearerToken} onChange={(e) => set({ bearerToken: e.target.value })} placeholder={keepHint} />
                </div>
              )}
              {form.authType === 'headers' && (
                <div className="input-group">
                  <span className="input-label">Headers</span>
                  <div className="cn-headers">
                    {form.headers.map((header, index) => (
                      <div className="cn-header-row" key={index}>
                        <input className="input-field" aria-label="Header name" placeholder="Name" value={header.name} onChange={(e) => set({ headers: form.headers.map((h, i) => (i === index ? { ...h, name: e.target.value } : h)) })} />
                        <input className="input-field" type="password" autoComplete="off" aria-label="Header value" placeholder={keepHint || 'Value'} value={header.value} onChange={(e) => set({ headers: form.headers.map((h, i) => (i === index ? { ...h, value: e.target.value } : h)) })} />
                        <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label="Remove header" onClick={() => set({ headers: form.headers.filter((_, i) => i !== index) })}><BsX /></button>
                      </div>
                    ))}
                    <button type="button" className="btn btn-ghost btn-sm" style={{ justifySelf: 'start' }} onClick={() => set({ headers: [...form.headers, { name: '', value: '' }] })}><BsPlusLg /> Add header</button>
                  </div>
                </div>
              )}
              {form.authType === 'oauth' && <p className="kn-small">After saving you sign in with the provider in a new window.</p>}
            </>
          )}
        </div>
        <div className="kn-dialog__foot">
          <button type="button" className="btn btn-secondary" onClick={onCancel}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Saving…' : editing ? 'Save' : (kind === 'scalev' || form.authType === 'oauth') ? 'Continue to sign in' : 'Connect'}
          </button>
        </div>
      </form>
    </div>
  );
};

// ---------- Tool row ----------

const ToolRow = ({ server, tool, onServer, onError }) => {
  const [testOpen, setTestOpen] = useState(false);
  const [args, setArgs] = useState(() => sampleArgs(tool.inputSchema));
  const [result, setResult] = useState(null);
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);

  const setPolicy = async (mode) => {
    setSaving(true);
    try {
      const res = await api.put(`/mcp/servers/${server.id}/tools/${encodeURIComponent(tool.name)}`, { mode });
      onServer(res.data);
    } catch (err) {
      onError(errorText(err, 'Could not change the policy'));
    }
    setSaving(false);
  };

  const runTest = async () => {
    let parsed;
    try {
      parsed = args.trim() ? JSON.parse(args) : {};
    } catch {
      setResult({ error: 'The arguments are not valid JSON.' });
      return;
    }
    setRunning(true);
    setResult(null);
    try {
      const res = await api.post(`/mcp/servers/${server.id}/tools/${encodeURIComponent(tool.name)}/run`, { args: parsed });
      setResult({ text: res.data.text, isError: res.data.isError, durationMs: res.data.durationMs });
    } catch (err) {
      setResult({ error: errorText(err, 'The tool call failed') });
    }
    setRunning(false);
  };

  return (
    <div className="cn-tool">
      <div className="cn-tool__head">
        <div style={{ minWidth: 0 }}>
          <div className="cn-tool__name">
            {tool.name}
            {tool.write && <span className="kn-badge kn-badge--warm">Write</span>}
            {tool.customerBlocked && <span className="kn-badge">Hidden from customers</span>}
          </div>
          {tool.description && <div className="cn-tool__desc">{tool.description}</div>}
        </div>
        <div className="kn-toolbar" style={{ marginBottom: 0 }}>
          <div className="seg" role="group" aria-label={`Policy for ${tool.name}`}>
            {POLICY_OPTIONS.map((option) => (
              <button key={option.value} type="button" className="seg-btn" disabled={saving} aria-pressed={tool.policy === option.value} onClick={() => tool.policy !== option.value && setPolicy(option.value)}>
                {option.label}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-ghost btn-sm" aria-expanded={testOpen} onClick={() => setTestOpen((v) => !v)}>Test tool</button>
        </div>
      </div>
      {testOpen && (
        <div className="cn-test">
          <label className="input-label" htmlFor={`cn-args-${server.id}-${tool.name}`}>Sample arguments (JSON)</label>
          <textarea id={`cn-args-${server.id}-${tool.name}`} className="input-field" value={args} onChange={(e) => setArgs(e.target.value)} spellCheck={false} />
          <div className="kn-toolbar" style={{ marginBottom: 0 }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={runTest} disabled={running}>{running ? 'Running…' : 'Run'}</button>
            {result?.durationMs !== undefined && <span className="kn-small">{result.durationMs} ms</span>}
          </div>
          {result && (
            <pre className={`cn-result ${result.error || result.isError ? 'cn-result--error' : ''}`}>{result.error || result.text || '(empty result)'}</pre>
          )}
        </div>
      )}
    </div>
  );
};

// ---------- Connection card ----------

const ServerCard = ({ server, devices, onServer, onRemove, onError, onConfirm, onEdit, onSignIn }) => {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const act = async (fn, fail) => {
    setBusy(true);
    try {
      const res = await fn();
      if (res?.data?.id) onServer(res.data);
    } catch (err) {
      onError(errorText(err, fail));
    }
    setBusy(false);
  };

  const test = () => act(() => api.post(`/mcp/servers/${server.id}/test`), 'The connection test failed');
  const setEnabled = (enabled) => act(() => api.put(`/mcp/servers/${server.id}`, { enabled }), 'Could not update the connection');
  const toggleDevice = (deviceId) => {
    const next = server.deviceIds.includes(deviceId) ? server.deviceIds.filter((id) => id !== deviceId) : [...server.deviceIds, deviceId];
    act(() => api.put(`/mcp/servers/${server.id}`, { deviceIds: next }), 'Could not update the numbers');
  };
  const revoke = () => onConfirm({
    title: 'Revoke access',
    message: `Delete the stored ${server.authType === 'oauth' ? 'sign-in tokens' : 'keys'} of "${server.name}"? The AI stops using it at once; you need to sign in or paste a key again to reconnect.`,
    onConfirm: () => act(() => api.post(`/mcp/servers/${server.id}/revoke`), 'Could not revoke')
  });
  const remove = () => onConfirm({
    title: 'Delete connection',
    message: `Delete "${server.name}"? Its tool settings and pending approvals are removed.`,
    onConfirm: async () => {
      try {
        await api.delete(`/mcp/servers/${server.id}`);
        onRemove(server.id);
      } catch (err) {
        onError(errorText(err, 'Could not delete'));
      }
    }
  });

  const enabledTools = server.tools.filter((t) => t.policy !== 'off').length;

  return (
    <div className="cn-server">
      <div className="cn-server__head">
        <div style={{ minWidth: 0, flex: '1 1 260px' }}>
          <div className="cn-server__name">
            <span className={`cn-dot cn-dot--${server.status}`} aria-hidden="true" />
            {server.name}
            <span className="kn-badge">{PRESET_LABEL[server.preset] || 'MCP'}</span>
            {server.preset === 'mayar' && <span className="kn-badge kn-badge--cool">{server.options?.environment === 'production' ? 'Production' : 'Sandbox'}</span>}
            {!server.enabled && <span className="kn-badge">Off</span>}
          </div>
          <div className="cn-server__meta">
            <span>{STATUS_LABEL[server.status] || server.status}</span>
            {server.lastOkAt && <span>Last OK {formatDate(server.lastOkAt)}</span>}
            <span>{server.tools.length} tool{server.tools.length === 1 ? '' : 's'}, {enabledTools} in use</span>
            {server.url && <span style={{ overflowWrap: 'anywhere' }}>{server.url}</span>}
          </div>
          {server.lastError && server.status !== 'ok' && <div className="cn-server__error">{server.lastError}</div>}
        </div>
        <div className="cn-server__actions">
          <label className="cn-toggle">
            <input type="checkbox" checked={server.enabled} disabled={busy} onChange={(e) => setEnabled(e.target.checked)} /> On
          </label>
          {server.authType === 'oauth' && (
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => onSignIn(server.id)}>
              <BsShieldLock /> {server.oauthConnected ? 'Sign in again' : 'Sign in'}
            </button>
          )}
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={test}>
            <BsArrowRepeat /> {server.tools.length ? 'Reload tools' : 'Test'}
          </button>
          <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label={`Edit ${server.name}`} title="Edit" onClick={() => onEdit(server)}><BsPencilSquare /></button>
          {(server.hasSecret || server.oauthConnected) && (
            <button type="button" className="btn btn-danger-ghost btn-sm" disabled={busy} onClick={revoke}>Revoke</button>
          )}
          <button type="button" className="btn btn-danger-ghost btn-sm btn-icon" aria-label={`Delete ${server.name}`} title="Delete" onClick={remove}><BsTrash /></button>
          <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-expanded={open} aria-label={open ? 'Hide tools' : 'Show tools'} onClick={() => setOpen((v) => !v)}>
            {open ? <BsChevronUp /> : <BsChevronDown />}
          </button>
        </div>
      </div>
      {open && (
        <div className="cn-server__body">
          {devices.length > 1 && (
            <>
              <div className="input-label">Numbers that may use it {server.deviceIds.length === 0 && <span className="kn-small">(all numbers)</span>}</div>
              <div className="cn-devices">
                {devices.map((device) => (
                  <label key={device.id}>
                    <input type="checkbox" disabled={busy} checked={server.deviceIds.includes(device.id)} onChange={() => toggleDevice(device.id)} />
                    {device.name}
                  </label>
                ))}
              </div>
            </>
          )}
          {server.tools.length === 0 ? (
            <p className="kn-small">No tools yet. Use Test to connect and list the tools.</p>
          ) : (
            <div className="cn-tools">
              <p className="kn-small">Off: never used. Auto: the AI may call it. Needs approval: an admin approves each call in the inbox.</p>
              {server.tools.map((tool) => (
                <ToolRow key={tool.name} server={server} tool={tool} onServer={onServer} onError={onError} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// ---------- Page ----------

const ConnectionsPage = ({ devices = [], isMobile, toggleSidebar }) => {
  const admin = isAdmin();
  const mcpGate = useFeatureGate('mcp');
  const [presets, setPresets] = useState([]);
  const [servers, setServers] = useState(null);
  const [form, setForm] = useState(null); // { preset, server? }
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [modal, setModal] = useState({ isOpen: false });
  const pollRef = useRef(null);

  const closeModal = () => setModal({ isOpen: false });
  const confirm = ({ title, message, onConfirm }) => setModal({
    isOpen: true, type: 'danger', title, message, onConfirm: async () => { closeModal(); await onConfirm(); }
  });

  const loadServers = useCallback(async () => {
    try {
      const res = await api.get('/mcp/servers');
      setServers(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      setError(errorText(err, 'Could not load connections'));
      setServers([]);
    }
  }, []);

  useEffect(() => {
    if (!admin) return undefined;
    api.get('/mcp/presets').then((res) => setPresets(Array.isArray(res.data) ? res.data : [])).catch(() => {});
    api.get('/mcp/servers')
      .then((res) => setServers(Array.isArray(res.data) ? res.data : []))
      .catch((err) => {
        setError(errorText(err, 'Could not load connections'));
        setServers([]);
      });
    const onMessage = (event) => {
      if (event.origin !== window.location.origin || event.data?.type !== 'mcp_oauth') return;
      if (event.data.ok) setInfo('Signed in. Choose which tools the AI may use.');
      else setError(event.data.message || 'Sign-in failed');
      loadServers();
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [admin, loadServers]);

  const upsert = useCallback((server) => {
    setServers((prev) => {
      const list = prev || [];
      return list.some((s) => s.id === server.id) ? list.map((s) => (s.id === server.id ? server : s)) : [...list, server];
    });
  }, []);

  const startOAuth = async (serverId) => {
    setError('');
    setInfo('');
    try {
      const res = await api.post(`/mcp/servers/${serverId}/oauth/start`);
      if (res.data?.authorized) {
        setInfo('Signed in.');
        await loadServers();
        return;
      }
      const popup = window.open(res.data.authorizationUrl, 'mcp_oauth', 'width=520,height=720');
      if (!popup) setInfo('Allow pop-ups for this site, then press Sign in again.');
      if (pollRef.current) clearInterval(pollRef.current);
      const started = Date.now();
      pollRef.current = setInterval(async () => {
        if (Date.now() - started > OAUTH_POLL_LIMIT_MS) {
          clearInterval(pollRef.current);
          pollRef.current = null;
          return;
        }
        try {
          const check = await api.get(`/mcp/servers/${serverId}`);
          upsert(check.data);
          if (check.data?.oauthConnected) {
            clearInterval(pollRef.current);
            pollRef.current = null;
            setInfo(`${check.data.name} is connected. Choose which tools the AI may use.`);
          }
        } catch { /* keep polling */ }
      }, OAUTH_POLL_MS);
    } catch (err) {
      setError(errorText(err, 'Could not start the sign-in'));
    }
  };

  const onSaved = async (server, { created }) => {
    setForm(null);
    upsert(server);
    if (server.authType === 'oauth' && (created || !server.oauthConnected)) {
      await startOAuth(server.id);
      return;
    }
    if (created) {
      try {
        const res = await api.post(`/mcp/servers/${server.id}/test`);
        upsert(res.data);
        setInfo(`${server.name} is connected. Turn on the tools the AI may use.`);
      } catch (err) {
        setError(errorText(err, 'Saved, but the connection test failed'));
        loadServers();
      }
    }
  };

  const presetFor = (server) => presets.find((p) => p.id === server.preset) || presets.find((p) => p.id === 'custom') || { id: 'custom', name: 'Custom MCP server' };

  return (
    <div className="kn-page">
      <div className="page-header">
        <div className="kn-head-left">
          {isMobile && (
            <button type="button" className="mobile-header-btn" onClick={toggleSidebar} aria-label="Open menu">
              <BsList size={28} />
            </button>
          )}
          <div>
            <h1 className="page-title">Connections</h1>
            <p className="page-subtitle">Let the AI check stock, orders, payments and shipping in your own systems</p>
          </div>
        </div>
      </div>

      <div className="page-content">
        {!admin ? (
          <div className="kn-empty"><BsShieldLock /><b>Only admins can manage connections</b><span>Ask an admin of this workspace.</span></div>
        ) : (
          <>
            {error && (
              <div className="kn-alert kn-alert--danger" role="alert">
                {error} <button type="button" className="kn-link" onClick={() => setError('')}>Dismiss</button>
              </div>
            )}
            {info && (
              <div className="kn-alert kn-alert--info" role="status">
                {info} <button type="button" className="kn-link" onClick={() => setInfo('')}>Dismiss</button>
              </div>
            )}

            <h2 className="cn-section-title" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>Add a connection <NeedsDepositTag feature="mcp" /></h2>
            <div className="cn-presets">
              {presets.map((preset) => (
                <div className="cn-preset" key={preset.id}>
                  <h3>{preset.name}</h3>
                  <p>{preset.description}</p>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => { if (!mcpGate.guard()) setForm({ preset }); }}>
                    {preset.id === 'scalev' ? <><BsShieldLock /> Sign in with Scalev</> : <><BsPlusLg /> Connect</>}
                  </button>
                </div>
              ))}
            </div>

            <h2 className="cn-section-title">Your connections</h2>
            {servers === null ? (
              <div className="kn-empty"><span>Loading…</span></div>
            ) : servers.length === 0 ? (
              <div className="kn-empty"><BsPlug /><b>No connections yet</b><span>Connect a system above. Every tool starts off until you turn it on.</span></div>
            ) : (
              <div className="cn-list">
                {servers.map((server) => (
                  <ServerCard
                    key={server.id}
                    server={server}
                    devices={devices}
                    onServer={upsert}
                    onRemove={(id) => setServers((prev) => (prev || []).filter((s) => s.id !== id))}
                    onError={setError}
                    onConfirm={confirm}
                    onEdit={(s) => setForm({ preset: presetFor(s), server: s })}
                    onSignIn={startOAuth}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {form && (
        <ConnectionForm
          key={form.server?.id || form.preset.id}
          preset={form.preset}
          server={form.server}
          onCancel={() => setForm(null)}
          onSaved={onSaved}
        />
      )}

      <Modal isOpen={modal.isOpen} type={modal.type} title={modal.title} message={modal.message} onConfirm={modal.onConfirm} onCancel={closeModal} />
    </div>
  );
};

export default ConnectionsPage;
