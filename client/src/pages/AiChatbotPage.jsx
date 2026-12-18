import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BsList, BsPlusLg, BsRobot, BsTrash, BsBook, BsTools, BsPersonRaisedHand, BsClock, BsChatLeftText } from 'react-icons/bs';
import api from '../services/api';
import Modal from '../components/Modal';
import { isAdmin } from '../services/currentUser';
import { NeedsDepositTag } from '../components/BillingLock';
import { useEntitlements } from '../services/billing';
import '../styles/ai.css';

// AI agents (route /ai-chatbot kept). Each agent is an ai_chatbots row: the
// classic trigger/schedule/prompt fields plus knowledge collections, tools and
// hand-off rules. The agent runtime on the server does the rest.

const DAY_OPTIONS = [
  { value: 'mon', label: 'Mon' }, { value: 'tue', label: 'Tue' }, { value: 'wed', label: 'Wed' }, { value: 'thu', label: 'Thu' },
  { value: 'fri', label: 'Fri' }, { value: 'sat', label: 'Sat' }, { value: 'sun', label: 'Sun' }
];
const DEFAULT_TIMEZONE = 'Asia/Jakarta';
const TABS = [
  { id: 'instructions', label: 'Instructions', icon: <BsChatLeftText /> },
  { id: 'knowledge', label: 'Knowledge', icon: <BsBook /> },
  { id: 'tools', label: 'Tools', icon: <BsTools /> },
  { id: 'handoff', label: 'Handoff', icon: <BsPersonRaisedHand /> },
  { id: 'schedule', label: 'Schedule', icon: <BsClock /> }
];
const TOOL_HELP = {
  get_customer: 'Name, tags, notes, pipeline stage and 24-hour window of the customer.',
  search_knowledge: 'Searches the selected knowledge for more entries.',
  search_quick_replies: "Reads the team's quick replies.",
  set_pipeline_stage: 'Moves the customer to a pipeline stage during the chat.',
  add_tag: 'Adds a tag to the customer.',
  add_note: 'Writes an internal note for the team.',
  handoff_to_human: 'Hands the chat to a person and pauses the AI.',
  send_template: 'WhatsApp only. Always needs an admin\'s approval.'
};
const DEFAULT_TOOLS = ['get_customer', 'search_knowledge', 'search_quick_replies', 'set_pipeline_stage', 'add_tag', 'add_note', 'handoff_to_human'];
const DEFAULT_RULES = { human_request: true, angry: true, payment_issue: true, no_answer_twice: true, tool_failure: true, step_limit: true, window_closed: true };

function emptyForm(deviceId = '') {
  return {
    id: null,
    name: '',
    deviceId,
    enabled: true,
    enableTyping: true,
    systemPrompt: '',
    fallbackMessage: '',
    historyCount: 10,
    maxReplyChars: 1000,
    collectionIds: [],
    knowledgeBaseId: '',
    knowledgeItems: [],
    builtinTools: [...DEFAULT_TOOLS],
    connectionsMode: 'all',
    connectionIds: [],
    handoffEnabled: true,
    handoffRules: { ...DEFAULT_RULES },
    handoffKeywords: '',
    handoffMessage: '',
    pauseHours: 12,
    triggerType: 'all',
    keywordsText: '',
    scheduleType: 'always',
    days: [],
    startTime: '09:00',
    endTime: '17:00',
    legacy: false
  };
}

function formFromAgent(agent) {
  const legacyCollection = agent.knowledgeBaseId ? `kc_${agent.knowledgeBaseId}` : null;
  const collectionIds = Array.from(new Set([...(agent.collectionIds || []), ...(legacyCollection ? [legacyCollection] : [])]));
  return {
    ...emptyForm(agent.deviceId),
    id: agent.id,
    name: agent.name || '',
    enabled: agent.enabled !== false,
    enableTyping: agent.enableTyping !== false,
    systemPrompt: agent.systemPrompt || '',
    fallbackMessage: agent.fallbackMessage || '',
    historyCount: Number(agent.historyCount) || 0,
    maxReplyChars: agent.maxReplyChars || 1000,
    collectionIds,
    knowledgeBaseId: agent.knowledgeBaseId || '',
    knowledgeItems: agent.knowledgeItems || [],
    builtinTools: agent.tools?.builtin || [...DEFAULT_TOOLS],
    connectionsMode: agent.tools?.connections === 'all' ? 'all' : 'selected',
    connectionIds: Array.isArray(agent.tools?.connections) ? agent.tools.connections : [],
    handoffEnabled: agent.handoffRules?.enabled !== false,
    handoffRules: { ...DEFAULT_RULES, ...(agent.handoffRules?.rules || {}) },
    handoffKeywords: (agent.handoffRules?.keywords || []).join(', '),
    handoffMessage: agent.handoffRules?.message || '',
    pauseHours: agent.handoffRules?.pauseHours ?? 12,
    triggerType: agent.triggerType || 'all',
    keywordsText: (agent.keywords || []).join(', '),
    scheduleType: agent.scheduleType || 'always',
    days: agent.days || [],
    startTime: agent.startTime || '09:00',
    endTime: agent.endTime || '17:00',
    legacy: Boolean(agent.legacy)
  };
}

const AiChatbotPage = ({ devices, isMobile, toggleSidebar }) => {
  const admin = isAdmin();
  const { can } = useEntitlements();
  const aiLocked = !can('ai_reply');
  const [agents, setAgents] = useState([]);
  const [collections, setCollections] = useState([]);
  const [connections, setConnections] = useState([]);
  const [meta, setMeta] = useState({ builtinTools: [], handoffRules: [], defaultHandoffMessage: '' });
  const [timezone, setTimezone] = useState(DEFAULT_TIMEZONE);
  const [aiConfigured, setAiConfigured] = useState(true);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(null);
  const [tab, setTab] = useState('instructions');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [modal, setModal] = useState({ isOpen: false });

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      api.get('/ai-chatbots'),
      api.get('/knowledge/collections'),
      api.get('/agent-runs/meta'),
      api.get('/ai-settings/public'),
      admin ? api.get('/mcp/servers').catch(() => ({ data: [] })) : Promise.resolve({ data: [] })
    ]).then(([agentsRes, collectionsRes, metaRes, settingsRes, connectionsRes]) => {
      if (cancelled) return;
      const list = Array.isArray(agentsRes.data) ? agentsRes.data : [];
      setAgents(list);
      setCollections(Array.isArray(collectionsRes.data) ? collectionsRes.data : []);
      setMeta(metaRes.data || {});
      setTimezone(settingsRes.data?.timezone || DEFAULT_TIMEZONE);
      setAiConfigured(settingsRes.data?.configured !== false);
      setConnections(Array.isArray(connectionsRes.data) ? connectionsRes.data : []);
      if (list[0]) setForm(formFromAgent(list[0]));
    }).catch(() => {
      if (!cancelled) setError('Could not load AI agents.');
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [admin]);

  const deviceName = (id) => devices.find((d) => d.id === id)?.name || 'Unknown number';
  const set = (patch) => setForm((prev) => ({ ...prev, ...patch }));
  const toggleIn = (key, value) => setForm((prev) => ({
    ...prev,
    [key]: prev[key].includes(value) ? prev[key].filter((v) => v !== value) : [...prev[key], value]
  }));
  const selectedDevice = useMemo(() => devices.find((d) => d.id === form?.deviceId) || null, [devices, form?.deviceId]);
  const isWhatsApp = !selectedDevice || (selectedDevice.channel || 'whatsapp') === 'whatsapp';

  const startNew = () => {
    setError('');
    setTab('instructions');
    setForm(emptyForm(devices.length === 1 ? devices[0].id : ''));
  };

  const save = async (event) => {
    event.preventDefault();
    if (!form) return;
    setError('');
    const legacyCollection = form.knowledgeBaseId ? `kc_${form.knowledgeBaseId}` : null;
    const legacyMirrored = legacyCollection && collections.some((c) => c.id === legacyCollection);
    const collectionIds = form.collectionIds.filter((id) => collections.some((c) => c.id === id));
    const payload = {
      name: form.name,
      deviceId: form.deviceId,
      enabled: form.enabled,
      enableTyping: form.enableTyping,
      systemPrompt: form.systemPrompt,
      fallbackMessage: form.fallbackMessage,
      historyCount: form.historyCount,
      maxReplyChars: Number(form.maxReplyChars) || 1000,
      // The old knowledge base lives on as collection kc_<id>; keep the link only if it is not mirrored.
      knowledgeBaseId: legacyMirrored ? '' : form.knowledgeBaseId,
      knowledgeItems: form.knowledgeItems,
      collectionIds,
      tools: { builtin: form.builtinTools, connections: form.connectionsMode === 'all' ? 'all' : form.connectionIds },
      handoffRules: {
        enabled: form.handoffEnabled,
        rules: form.handoffRules,
        keywords: form.handoffKeywords.split(',').map((k) => k.trim()).filter(Boolean),
        message: form.handoffMessage || meta.defaultHandoffMessage || '',
        pauseHours: Number(form.pauseHours)
      },
      triggerType: form.triggerType,
      keywords: form.keywordsText.split(',').map((k) => k.trim()).filter(Boolean),
      scheduleType: form.scheduleType,
      days: form.days,
      startTime: form.startTime,
      endTime: form.endTime
    };
    if (!payload.deviceId) { setError('Choose the number this agent answers on.'); setTab('instructions'); return; }
    if (!collectionIds.length && !payload.knowledgeBaseId && !(payload.knowledgeItems || []).length) {
      setError('Choose at least one knowledge collection.');
      setTab('knowledge');
      return;
    }
    setSaving(true);
    try {
      const res = form.id ? await api.put(`/ai-chatbots/${form.id}`, payload) : await api.post('/ai-chatbots', payload);
      setAgents((prev) => [res.data, ...prev.filter((a) => a.id !== res.data.id)]);
      setForm(formFromAgent(res.data));
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save the agent.');
    } finally {
      setSaving(false);
    }
  };

  const remove = () => {
    if (!form?.id) return;
    setModal({
      isOpen: true,
      type: 'danger',
      title: 'Delete agent',
      message: `Delete "${form.name || 'this agent'}"? Its run history stays in the inbox.`,
      onConfirm: async () => {
        setModal({ isOpen: false });
        try {
          await api.delete(`/ai-chatbots/${form.id}`);
          const rest = agents.filter((a) => a.id !== form.id);
          setAgents(rest);
          setForm(rest[0] ? formFromAgent(rest[0]) : null);
        } catch (err) {
          setError(err.response?.data?.error || 'Could not delete the agent.');
        }
      },
      onCancel: () => setModal({ isOpen: false })
    });
  };

  const renderInstructions = () => (
    <>
      <div className="ag-grid">
        <div className="input-group">
          <label className="input-label" htmlFor="ag-name">Agent name</label>
          <input id="ag-name" className="input-field" value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="CS Toko" />
        </div>
        <div className="input-group">
          <label className="input-label" htmlFor="ag-device">Number or channel</label>
          <select id="ag-device" className="input-field" value={form.deviceId} onChange={(e) => set({ deviceId: e.target.value })}>
            <option value="">Choose a channel</option>
            {devices.map((d) => <option key={d.id} value={d.id}>{d.name}{d.status === 'connected' ? '' : ' (offline)'}</option>)}
          </select>
        </div>
      </div>
      <div className="input-group">
        <label className="input-label" htmlFor="ag-prompt">Instructions</label>
        <textarea id="ag-prompt" className="input-field" rows={7} value={form.systemPrompt} onChange={(e) => set({ systemPrompt: e.target.value })}
          placeholder="Kamu CS toko kami. Jawab singkat dan ramah, panggil pelanggan 'kak'. Kalau pelanggan menanyakan status pesanan, cek di Scalev." />
        <small className="ag-help">Persona, tone and business rules. The agent always answers from knowledge and tools only, never invents prices or stock, and stays on your business.</small>
      </div>
      <div className="ag-grid">
        <div className="input-group">
          <label className="input-label" htmlFor="ag-history">Conversation memory</label>
          <select id="ag-history" className="input-field" value={form.historyCount} onChange={(e) => set({ historyCount: Number(e.target.value) })}>
            <option value={0}>Last 6 messages (default)</option>
            <option value={5}>Last 5 messages</option>
            <option value={10}>Last 10 messages</option>
          </select>
        </div>
        <div className="input-group">
          <label className="input-label" htmlFor="ag-max">Longest reply (characters)</label>
          <input id="ag-max" type="number" min={200} max={4000} step={50} className="input-field" value={form.maxReplyChars} onChange={(e) => set({ maxReplyChars: e.target.value })} />
        </div>
      </div>
      <div className="input-group">
        <label className="input-label" htmlFor="ag-fallback">Fallback message</label>
        <input id="ag-fallback" className="input-field" value={form.fallbackMessage} onChange={(e) => set({ fallbackMessage: e.target.value })} placeholder="Maaf kak, sebentar ya, tim kami akan membalas." />
        <small className="ag-help">Sent when the AI fails or returns nothing. Leave empty to stay silent.</small>
      </div>
      <label className="ag-check">
        <input type="checkbox" checked={form.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
        <span className="ag-check__text">Agent is active<small>Paused agents never reply.</small></span>
      </label>
      {aiLocked && (
        <p className="ag-help" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', margin: '-4px 0 12px' }}>
          <NeedsDepositTag feature="ai_reply" label="Paused: needs deposit" /> New chats go to "Needs a reply" until the workspace has a balance.
        </p>
      )}
      <label className="ag-check">
        <input type="checkbox" checked={form.enableTyping} onChange={(e) => set({ enableTyping: e.target.checked })} />
        <span className="ag-check__text">Show "typing…" and mark messages read while the AI works</span>
      </label>
    </>
  );

  const renderKnowledge = () => (
    <>
      <p className="ag-help" style={{ marginBottom: 12 }}>
        For every message the agent searches these collections and gets only the most relevant entries. Manage entries and import files in <Link to="/knowledge">Knowledge</Link>.
      </p>
      {collections.length === 0 && <div className="ai-note ai-note--info">No knowledge yet. Create a collection or import a catalog in Knowledge first.</div>}
      {collections.map((c) => (
        <label key={c.id} className="ag-check">
          <input type="checkbox" checked={form.collectionIds.includes(c.id)} onChange={() => toggleIn('collectionIds', c.id)} />
          <span className="ag-check__text">{c.name}<small>{c.entryCount} active {c.entryCount === 1 ? 'entry' : 'entries'}{c.legacyKbId ? ' · from the old knowledge base' : ''}</small></span>
        </label>
      ))}
      {!form.knowledgeBaseId && form.knowledgeItems?.length > 0 && (
        <div className="ai-note ai-note--warm">This agent still has {form.knowledgeItems.length} inline knowledge item(s) from the old chatbot. They keep working; move them into a collection when you can.</div>
      )}
    </>
  );

  const renderTools = () => (
    <>
      <div className="ag-section-title">Built-in CRM tools</div>
      <div className="ag-tools">
        {(meta.builtinTools || []).map((tool) => {
          const unavailable = tool.whatsappOnly && !isWhatsApp;
          return (
            <label key={tool.name} className="ag-tool" style={unavailable ? { opacity: 0.6 } : undefined}>
              <input type="checkbox" checked={form.builtinTools.includes(tool.name)} disabled={unavailable} onChange={() => toggleIn('builtinTools', tool.name)} />
              <span className="ag-tool__name">{tool.label}<small>{TOOL_HELP[tool.name] || ''}</small></span>
              {tool.approval && <span className="ag-badge ag-badge--warm">Needs approval</span>}
              {tool.write && !tool.approval && <span className="ag-badge">Changes CRM data</span>}
            </label>
          );
        })}
      </div>
      <div className="ag-section-title">Connections</div>
      <p className="ag-help" style={{ marginBottom: 8 }}>
        Tools from connected systems (MCP, RajaOngkir). Each tool's own setting (off, automatic, needs approval) is managed in {admin ? <Link to="/connections">Connections</Link> : 'Connections'}.
      </p>
      <div className="seg" role="group" aria-label="Which connections">
        <button type="button" className="seg-btn" aria-pressed={form.connectionsMode === 'all'} onClick={() => set({ connectionsMode: 'all' })}>All connections</button>
        <button type="button" className="seg-btn" aria-pressed={form.connectionsMode === 'selected'} onClick={() => set({ connectionsMode: 'selected' })}>Only selected</button>
      </div>
      {form.connectionsMode === 'selected' && (
        <div className="ag-tools" style={{ marginTop: 8 }}>
          {connections.length === 0 && <div className="ag-help">No connections yet.</div>}
          {connections.map((c) => (
            <label key={c.id} className="ag-tool">
              <input type="checkbox" checked={form.connectionIds.includes(c.id)} onChange={() => toggleIn('connectionIds', c.id)} />
              <span className="ag-tool__name">{c.name}<small>{(c.tools || []).filter((t) => t.policy !== 'off').length} of {(c.tools || []).length} tools on</small></span>
              <span className={`ag-badge${c.status === 'ok' ? ' ag-badge--on' : c.status === 'needs_auth' || c.status === 'error' ? ' ag-badge--warm' : ''}`}>{c.status === 'ok' ? 'Connected' : c.status === 'needs_auth' ? 'Sign in needed' : c.status === 'error' ? 'Error' : 'Not tested'}</span>
            </label>
          ))}
        </div>
      )}
    </>
  );

  const renderHandoff = () => (
    <>
      <label className="ag-check">
        <input type="checkbox" checked={form.handoffEnabled} onChange={(e) => set({ handoffEnabled: e.target.checked })} />
        <span className="ag-check__text">Hand chats to the team automatically<small>The AI pauses, the chat shows the reason in the inbox and in "Needs a reply".</small></span>
      </label>
      <div className="ag-section-title">Hand off when</div>
      {(meta.handoffRules || []).map((rule) => (
        <label key={rule.key} className="ag-check">
          <input type="checkbox" disabled={!form.handoffEnabled} checked={Boolean(form.handoffRules[rule.key])} onChange={(e) => set({ handoffRules: { ...form.handoffRules, [rule.key]: e.target.checked } })} />
          <span className="ag-check__text">{rule.label}</span>
        </label>
      ))}
      <div className="input-group" style={{ marginTop: 12 }}>
        <label className="input-label" htmlFor="ag-hk">Extra hand-off words</label>
        <input id="ag-hk" className="input-field" disabled={!form.handoffEnabled} value={form.handoffKeywords} onChange={(e) => set({ handoffKeywords: e.target.value })} placeholder="grosir, kerja sama, reseller" />
        <small className="ag-help">Separate with commas. A message containing one goes straight to the team.</small>
      </div>
      <div className="input-group">
        <label className="input-label" htmlFor="ag-hm">Message to the customer</label>
        <textarea id="ag-hm" className="input-field" rows={2} disabled={!form.handoffEnabled} value={form.handoffMessage} onChange={(e) => set({ handoffMessage: e.target.value })} placeholder={meta.defaultHandoffMessage} />
      </div>
      <div className="input-group">
        <label className="input-label" htmlFor="ag-ph">Keep the AI paused for</label>
        <select id="ag-ph" className="input-field" value={form.pauseHours} onChange={(e) => set({ pauseHours: Number(e.target.value) })}>
          <option value={4}>4 hours</option>
          <option value={12}>12 hours</option>
          <option value={24}>24 hours</option>
          <option value={0}>Until someone resumes it</option>
        </select>
      </div>
    </>
  );

  const renderSchedule = () => (
    <>
      <div className="ag-grid">
        <div className="input-group">
          <label className="input-label" htmlFor="ag-trigger">Reply to</label>
          <select id="ag-trigger" className="input-field" value={form.triggerType} onChange={(e) => set({ triggerType: e.target.value })}>
            <option value="all">Every incoming message</option>
            <option value="keyword">Messages with a keyword</option>
          </select>
        </div>
        <div className="input-group">
          <label className="input-label" htmlFor="ag-sched">Active</label>
          <select id="ag-sched" className="input-field" value={form.scheduleType} onChange={(e) => set({ scheduleType: e.target.value })}>
            <option value="always">Always</option>
            <option value="time">Between two times</option>
            <option value="days">On selected days</option>
            <option value="days_time">On selected days, between two times</option>
          </select>
        </div>
      </div>
      {form.triggerType === 'keyword' && (
        <div className="input-group">
          <label className="input-label" htmlFor="ag-kw">Keywords</label>
          <input id="ag-kw" className="input-field" value={form.keywordsText} onChange={(e) => set({ keywordsText: e.target.value })} placeholder="harga, katalog, ongkir" />
        </div>
      )}
      {(form.scheduleType === 'days' || form.scheduleType === 'days_time') && (
        <div className="input-group">
          <span className="input-label">Days</span>
          <div className="ag-days seg" role="group" aria-label="Active days">
            {DAY_OPTIONS.map((d) => (
              <button key={d.value} type="button" className="seg-btn" aria-pressed={form.days.includes(d.value)} onClick={() => toggleIn('days', d.value)}>{d.label}</button>
            ))}
          </div>
        </div>
      )}
      {(form.scheduleType === 'time' || form.scheduleType === 'days_time') && (
        <div className="ag-grid">
          <div className="input-group">
            <label className="input-label" htmlFor="ag-start">From</label>
            <input id="ag-start" type="time" className="input-field" value={form.startTime} onChange={(e) => set({ startTime: e.target.value })} />
          </div>
          <div className="input-group">
            <label className="input-label" htmlFor="ag-end">Until</label>
            <input id="ag-end" type="time" className="input-field" value={form.endTime} onChange={(e) => set({ endTime: e.target.value })} />
          </div>
        </div>
      )}
      <small className="ag-help">Times use the workspace timezone ({timezone}). Auto responder keyword rules always run before the agent.</small>
    </>
  );

  return (
    <div className="ag-page">
      <div className="page-header">
        <div style={{ display: 'flex', alignItems: 'center', minWidth: 0 }}>
          {isMobile && (
            <button className="mobile-header-btn" onClick={toggleSidebar} aria-label="Open menu"><BsList size={28} /></button>
          )}
          <div style={{ minWidth: 0 }}>
            <h1 className="page-title">AI agents</h1>
            <p className="page-subtitle">Agents answer customers from your knowledge, use tools, and hand chats to the team when needed.</p>
          </div>
        </div>
        {admin && (
          <button type="button" className="btn btn-primary" onClick={startNew} disabled={devices.length === 0}>
            <BsPlusLg /> <span className="hide-on-mobile">New agent</span>
          </button>
        )}
      </div>

      <div className="page-content">
        {!aiConfigured && <div className="ai-note ai-note--warm">The AI provider is not configured yet. The platform owner sets it in Settings → AI.</div>}
        {devices.length === 0 && !loading && <div className="ai-note ai-note--info">Connect a WhatsApp number, Instagram or Facebook Page in Settings first.</div>}
        <div className="ag-layout">
          <div className="ag-list" aria-label="Agents">
            {loading && <div className="ag-empty">Loading agents…</div>}
            {!loading && agents.length === 0 && (
              <div className="ag-empty z-card">
                <BsRobot aria-hidden="true" />
                <b>No agents yet</b>
                <span>{admin ? 'Create one, pick its knowledge and tools.' : 'An admin can create one.'}</span>
              </div>
            )}
            {agents.map((agent) => (
              <button key={agent.id} type="button" className="ag-item" aria-current={form?.id === agent.id} onClick={() => { setError(''); setForm(formFromAgent(agent)); }}>
                <span className="ag-item__top">
                  <span className="ag-item__name">{agent.name}</span>
                  {agent.enabled && aiLocked
                    ? <span className="ag-badge" title="Needs deposit">Paused: needs deposit</span>
                    : <span className={`ag-badge${agent.enabled ? ' ag-badge--on' : ''}`}>{agent.enabled ? 'Active' : 'Paused'}</span>}
                </span>
                <span className="ag-item__meta">{deviceName(agent.deviceId)} · {agent.triggerType === 'keyword' ? 'Keyword messages' : 'Every message'}</span>
                <span className="ag-item__meta">
                  {(agent.collectionIds?.length || (agent.knowledgeBaseId ? 1 : 0))} collection(s) · {(agent.tools?.builtin || []).length} built-in tools{agent.legacy ? ' · old chatbot settings' : ''}
                </span>
              </button>
            ))}
          </div>

          <div className="z-card ag-editor">
            {!form ? (
              <div className="ag-empty">
                <BsRobot aria-hidden="true" />
                <b>Select an agent</b>
                <span>{admin ? 'Or create a new one.' : 'Pick one to see how it is set up.'}</span>
              </div>
            ) : (
              <form onSubmit={save}>
                <div className="ag-editor__head">
                  <div className="ag-editor__title">{form.id ? form.name || 'Agent' : 'New agent'}</div>
                  {form.legacy && <span className="ag-badge ag-badge--warm">Saved before agents: legacy defaults apply until you save</span>}
                </div>
                <div className="tabs" role="tablist" aria-label="Agent settings">
                  {TABS.map((t) => (
                    <button key={t.id} type="button" role="tab" className="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>
                      {t.icon} {t.label}
                    </button>
                  ))}
                </div>
                <fieldset disabled={!admin} style={{ border: 0, minWidth: 0 }}>
                  {tab === 'instructions' && renderInstructions()}
                  {tab === 'knowledge' && renderKnowledge()}
                  {tab === 'tools' && renderTools()}
                  {tab === 'handoff' && renderHandoff()}
                  {tab === 'schedule' && renderSchedule()}
                </fieldset>
                {error && <div className="ai-note ai-note--danger">{error}</div>}
                {admin && (
                  <div className="ag-footer">
                    {form.id && <button type="button" className="btn btn-danger-ghost" onClick={remove} style={{ marginRight: 'auto' }}><BsTrash /> Delete</button>}
                    <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : form.id ? 'Save agent' : 'Create agent'}</button>
                  </div>
                )}
              </form>
            )}
          </div>
        </div>
      </div>
      <Modal {...modal} />
    </div>
  );
};

export default AiChatbotPage;
