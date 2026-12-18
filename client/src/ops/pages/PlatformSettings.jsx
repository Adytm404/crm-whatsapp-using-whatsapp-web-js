// Platform-wide settings (owner only), moved here from the customer Settings
// page: the Meta app (webhook, Embedded Signup, Pages login, Human Agent), the
// default AI provider, Duitku, and the legal details read from the environment.
import React, { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BsClipboard } from 'react-icons/bs';
import opsApi, { errorText } from '../opsApi';
import { useOpsData } from '../opsUtils';
import { PageHeader, Tabs, Badge, Notice, Loading } from '../ui';

const TIMEZONES = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura', 'UTC'];

function Field({ id, label, help, children }) {
  return (
    <div className="input-group">
      <label className="input-label" htmlFor={id}>{label}</label>
      {children}
      {help && <small className="kn-small">{help}</small>}
    </div>
  );
}

function CopyRow({ label, value }) {
  return (
    <>
      <dt>{label}</dt>
      <dd style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <code style={{ wordBreak: 'break-all' }}>{value || '—'}</code>
        {value && <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={() => navigator.clipboard?.writeText(value)} aria-label={`Copy ${label}`}><BsClipboard /></button>}
      </dd>
    </>
  );
}

// Form state seeded once from the loaded settings.
function useForm(data, map) {
  const [form, setForm] = useState(() => map(data));
  return [form, (patch) => setForm((prev) => ({ ...prev, ...patch }))];
}

function Loader({ path, children }) {
  const { data, error, loaded } = useOpsData(path);
  if (!loaded || !data) return <><Notice tone="danger">{error}</Notice>{!error && <Loading />}</>;
  return children(data);
}

const mapMeta = (d) => ({ appId: d.appId || '', appSecret: '', webhookVerifyToken: d.webhookVerifyToken || '', embeddedSignupConfigId: d.embeddedSignupConfigId || '', graphApiVersion: d.graphApiVersion || 'v27.0', pagesLoginConfigId: d.pagesLoginConfigId || '', humanAgentEnabled: Boolean(d.humanAgentEnabled) });
const mapAi = (d) => ({ baseURL: d.baseURL || '', apiKey: d.apiKey || '', model: d.model || '', timezone: d.timezone || 'Asia/Jakarta' });
const mapPay = (d) => ({ merchantCode: d.merchantCode || '', apiKey: '', environment: d.environment || 'sandbox', callbackBaseUrl: d.callbackBaseUrl || '', meterTime: d.meterTime || '00:00' });

function SaveBar({ busy, label = 'Save' }) {
  return <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : label}</button>;
}

function MetaApp({ data: initial }) {
  const [data, setData] = useState(initial);
  const [form, set] = useForm(initial, mapMeta);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const webhookUrl = `${window.location.origin}/api/whatsapp/webhook`;
  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await opsApi.put('/settings/whatsapp', { ...form, appSecret: form.appSecret || undefined });
      setData(res.data);
      set({ appSecret: '', webhookVerifyToken: res.data.webhookVerifyToken || '' });
      setNotice({ tone: 'info', text: 'Meta app settings saved.' });
    } catch (err) {
      setNotice({ tone: 'danger', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="ops-grid ops-grid--2">
      <form className="z-card ops-card" onSubmit={save}>
        <h3>Meta app</h3>
        <Notice tone={notice?.tone}>{notice?.text}</Notice>
        <Field id="meta-app-id" label="App ID"><input id="meta-app-id" className="input-field" value={form.appId} onChange={(e) => set({ appId: e.target.value.trim() })} placeholder="App Dashboard → App settings → Basic" /></Field>
        <Field id="meta-secret" label="App secret" help="Checks the X-Hub-Signature-256 of every webhook and exchanges Embedded Signup codes. Stored encrypted.">
          <input id="meta-secret" type="password" className="input-field" value={form.appSecret} onChange={(e) => set({ appSecret: e.target.value })} placeholder={data.hasAppSecret ? 'Saved. Leave empty to keep it' : 'Required to verify webhooks'} autoComplete="new-password" />
        </Field>
        <Field id="meta-es" label="Embedded Signup configuration ID"><input id="meta-es" className="input-field" value={form.embeddedSignupConfigId} onChange={(e) => set({ embeddedSignupConfigId: e.target.value.trim() })} /></Field>
        <Field id="meta-pages" label="Pages login configuration ID" help="Facebook Login for Business configuration with Page and Instagram assets, used by the Instagram and Messenger channels.">
          <input id="meta-pages" className="input-field" value={form.pagesLoginConfigId} onChange={(e) => set({ pagesLoginConfigId: e.target.value.trim() })} />
        </Field>
        <label className="ops-check">
          <input type="checkbox" checked={form.humanAgentEnabled} onChange={(e) => set({ humanAgentEnabled: e.target.checked })} />
          Meta approved the Human Agent feature for this app (manual Instagram and Facebook replies up to 7 days)
        </label>
        <Field id="meta-ver" label="Graph API version"><input id="meta-ver" className="input-field" value={form.graphApiVersion} onChange={(e) => set({ graphApiVersion: e.target.value.trim() })} /></Field>
        <Field id="meta-verify" label="Webhook verify token" help="Generated when empty."><input id="meta-verify" className="input-field" value={form.webhookVerifyToken} onChange={(e) => set({ webhookVerifyToken: e.target.value.trim() })} /></Field>
        <SaveBar busy={busy} />
      </form>
      <div className="z-card ops-card">
        <h3>Webhook set-up</h3>
        <p className="kn-muted" style={{ marginTop: 0 }}>
          Use this URL and token for the WhatsApp Business Account, Page and Instagram webhooks in the App Dashboard. The URL must be public HTTPS.
        </p>
        <dl className="ops-kv">
          <CopyRow label="Callback URL" value={webhookUrl} />
          <CopyRow label="Verify token" value={data.webhookVerifyToken} />
          <dt>Embedded Signup</dt><dd>{data.embeddedSignupReady ? <Badge tone="accent">Ready</Badge> : <Badge tone="warm">Needs App ID, secret and configuration ID</Badge>}</dd>
          <dt>Facebook login for Pages</dt><dd>{data.pagesLoginReady ? <Badge tone="accent">Ready</Badge> : <Badge tone="warm">Needs a Pages login configuration ID</Badge>}</dd>
        </dl>
      </div>
    </div>
  );
}

function AiProvider({ data }) {
  const [form, set] = useForm(data, mapAi);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      await opsApi.put('/settings/ai', form);
      setNotice({ tone: 'info', text: 'AI provider saved.' });
    } catch (err) {
      setNotice({ tone: 'danger', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="z-card ops-card" onSubmit={save} style={{ maxWidth: 640 }}>
      <h3>Default AI provider</h3>
      <p className="kn-muted" style={{ marginTop: 0 }}>Any OpenAI-compatible endpoint. Used by AI agents, Tanya AI, the importer and pipeline sorting in every workspace.</p>
      <Notice tone={notice?.tone}>{notice?.text}</Notice>
      <Field id="ai-base" label="Base URL" help="Empty uses the OpenAI endpoint."><input id="ai-base" className="input-field" value={form.baseURL} onChange={(e) => set({ baseURL: e.target.value })} placeholder="https://api.openai.com/v1" /></Field>
      <Field id="ai-key" label="API key"><input id="ai-key" type="password" className="input-field" value={form.apiKey} onChange={(e) => set({ apiKey: e.target.value })} autoComplete="new-password" /></Field>
      <Field id="ai-model" label="Model"><input id="ai-model" className="input-field" value={form.model} onChange={(e) => set({ model: e.target.value })} placeholder="gpt-4o-mini" /></Field>
      <Field id="ai-tz" label="Time zone" help="Schedules of auto responders and AI agents follow this time zone.">
        <select id="ai-tz" className="input-field" value={form.timezone} onChange={(e) => set({ timezone: e.target.value })}>
          {TIMEZONES.map((tz) => <option key={tz} value={tz}>{tz}</option>)}
        </select>
      </Field>
      <SaveBar busy={busy} />
    </form>
  );
}

function Payments({ data: initial }) {
  const [data, setData] = useState(initial);
  const [form, set] = useForm(initial, mapPay);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const body = { merchantCode: form.merchantCode, environment: form.environment, callbackBaseUrl: form.callbackBaseUrl, meterTime: form.meterTime };
      if (form.apiKey.trim()) body.apiKey = form.apiKey.trim();
      const res = await opsApi.put('/settings/payments', body);
      setData(res.data);
      set({ apiKey: '' });
      setNotice({ tone: 'info', text: 'Payment settings saved.' });
    } catch (err) {
      setNotice({ tone: 'danger', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="z-card ops-card" onSubmit={save} style={{ maxWidth: 720 }}>
      <h3 style={{ display: 'flex', gap: 8, alignItems: 'center' }}>Duitku {data.configured ? <Badge tone="accent">Configured</Badge> : <Badge tone="warm">Not set up</Badge>}</h3>
      <p className="kn-muted" style={{ marginTop: 0 }}>Merchant code and API key from the Duitku project. The key is stored encrypted and never shown again. Manual top-ups are in Finance.</p>
      <Notice tone={notice?.tone}>{notice?.text}</Notice>
      <div className="ops-form-row">
        <Field id="dk-merchant" label="Merchant code"><input id="dk-merchant" className="input-field" value={form.merchantCode} onChange={(e) => set({ merchantCode: e.target.value })} autoComplete="off" /></Field>
        <Field id="dk-key" label="API key"><input id="dk-key" type="password" className="input-field" value={form.apiKey} onChange={(e) => set({ apiKey: e.target.value })} placeholder={data.hasApiKey ? 'Leave empty to keep the stored key' : 'Project API key'} autoComplete="new-password" /></Field>
      </div>
      <div className="input-group">
        <span className="input-label" id="dk-env">Environment</span>
        <div className="seg" role="radiogroup" aria-labelledby="dk-env" style={{ display: 'inline-flex', width: 'auto' }}>
          {['sandbox', 'production'].map((env) => (
            <button key={env} type="button" role="radio" className="seg-btn" aria-checked={form.environment === env} aria-pressed={form.environment === env} onClick={() => set({ environment: env })}>
              {env === 'sandbox' ? 'Sandbox' : 'Production'}
            </button>
          ))}
        </div>
      </div>
      <div className="ops-form-row">
        <Field id="dk-base" label="Public base URL"><input id="dk-base" className="input-field" value={form.callbackBaseUrl} onChange={(e) => set({ callbackBaseUrl: e.target.value })} placeholder="https://crm.zenhosta.com" /></Field>
        <Field id="dk-meter" label="Daily channel charge (Asia/Jakarta)"><input id="dk-meter" type="time" className="input-field" value={form.meterTime} onChange={(e) => set({ meterTime: e.target.value })} /></Field>
      </div>
      <dl className="ops-kv" style={{ margin: '4px 0 16px' }}>
        <CopyRow label="Callback URL" value={data.callbackUrl} />
        <CopyRow label="Return URL" value={data.returnUrl} />
      </dl>
      <SaveBar busy={busy} />
    </form>
  );
}

function Legal() {
  const { data, error, loaded } = useOpsData('/settings/legal');
  if (!loaded) return <><Notice tone="danger">{error}</Notice><Loading /></>;
  return (
    <div className="z-card ops-card" style={{ maxWidth: 640 }}>
      <h3>Company and legal details</h3>
      <p className="kn-muted" style={{ marginTop: 0 }}>Shown on invoices and the privacy and data-deletion pages. They come from the server environment (LEGAL_* variables); change them there and restart.</p>
      <dl className="ops-kv">
        <dt>Company</dt><dd>{data?.entityName || '—'}</dd>
        <dt>Service name</dt><dd>{data?.serviceName || '—'}</dd>
        <dt>Contact e-mail</dt><dd>{data?.contactEmail || '—'}</dd>
        <dt>Contact phone</dt><dd>{data?.contactPhone || '—'}</dd>
        <dt>Address</dt><dd>{data?.address || '—'}</dd>
      </dl>
      <p className="kn-small" style={{ margin: '12px 0 0' }}>The team notifier (webhook for new leads, approvals and quality drops) is in Pricing → Rules.</p>
    </div>
  );
}

const TABS = [
  { value: 'meta', label: 'Meta app' },
  { value: 'ai', label: 'AI provider' },
  { value: 'payments', label: 'Payments' },
  { value: 'legal', label: 'Legal' }
];
// Old customer Settings tab names still work (links from before Ops).
const ALIASES = { whatsapp: 'meta', backup: 'meta' };

const PlatformSettings = () => {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab') || 'meta';
  const tab = TABS.some((t) => t.value === raw) ? raw : (ALIASES[raw] || 'meta');
  return (
    <>
      <PageHeader title="Platform settings" subtitle="Credentials and defaults for the whole platform. Owners only; every save is audited." />
      <div className="page-content">
        {raw === 'backup' && <Notice tone="info">Backups moved to System.</Notice>}
        <Tabs tabs={TABS} value={tab} onChange={(value) => setParams({ tab: value }, { replace: true })} label="Platform settings" />
        {tab === 'meta' && <Loader path="/settings/whatsapp">{(data) => <MetaApp data={data} />}</Loader>}
        {tab === 'ai' && <Loader path="/settings/ai">{(data) => <AiProvider data={data} />}</Loader>}
        {tab === 'payments' && <Loader path="/settings/payments">{(data) => <Payments data={data} />}</Loader>}
        {tab === 'legal' && <Legal />}
      </div>
    </>
  );
};

export default PlatformSettings;
