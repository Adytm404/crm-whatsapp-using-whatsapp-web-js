import React, { useCallback, useEffect, useState } from 'react';
import { BsCreditCard, BsCashCoin } from 'react-icons/bs';
import api from '../services/api';
import { formatRupiah, STATE_LABEL, refreshBilling } from '../services/billing';
import '../styles/knowledge.css';
import '../styles/billing.css';

function errorText(error, fallback) {
  return error?.response?.data?.error || error?.message || fallback;
}

// Settings → Payments (platform owner only): Duitku merchant account and
// manual top-ups confirmed by hand (bank transfers).
const BillingPlatformPanel = () => {
  const [settings, setSettings] = useState(null);
  const [form, setForm] = useState({ merchantCode: '', apiKey: '', environment: 'sandbox', callbackBaseUrl: '', meterTime: '00:00' });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);
  const [workspaces, setWorkspaces] = useState([]);
  const [manual, setManual] = useState({ workspaceId: '', amount: '', note: '' });
  const [manualBusy, setManualBusy] = useState(false);
  const [manualMessage, setManualMessage] = useState(null);

  const applySettings = (data) => {
    setSettings(data);
    setForm({
      merchantCode: data?.merchantCode || '',
      apiKey: '',
      environment: data?.environment || 'sandbox',
      callbackBaseUrl: data?.callbackBaseUrl || '',
      meterTime: data?.meterTime || '00:00'
    });
  };

  const loadWorkspaces = useCallback(() => {
    api.get('/billing/platform/workspaces').then((res) => setWorkspaces(res.data || [])).catch(() => {});
  }, []);

  useEffect(() => {
    api.get('/billing/platform-settings').then((res) => applySettings(res.data)).catch((err) => setMessage({ tone: 'danger', text: errorText(err, 'Could not load the payment settings') }));
    loadWorkspaces();
  }, [loadWorkspaces]);

  const set = (patch) => setForm((prev) => ({ ...prev, ...patch }));

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const body = { merchantCode: form.merchantCode, environment: form.environment, callbackBaseUrl: form.callbackBaseUrl, meterTime: form.meterTime };
      if (form.apiKey.trim()) body.apiKey = form.apiKey.trim();
      const res = await api.put('/billing/platform-settings', body);
      applySettings(res.data);
      setMessage({ tone: 'info', text: 'Payment settings saved.' });
      refreshBilling();
    } catch (err) {
      setMessage({ tone: 'danger', text: errorText(err, 'Could not save the payment settings') });
    } finally {
      setSaving(false);
    }
  };

  const submitManual = async (event) => {
    event.preventDefault();
    setManualBusy(true);
    setManualMessage(null);
    try {
      const amount = Number(String(manual.amount).replace(/\D/g, ''));
      const res = await api.post('/billing/topups/manual', { workspaceId: manual.workspaceId, amount, note: manual.note });
      const name = workspaces.find((w) => w.id === manual.workspaceId)?.name || 'the workspace';
      setManualMessage({ tone: 'info', text: `${formatRupiah(res.data?.amount)} added to ${name} (order ${res.data?.merchantOrderId}).` });
      setManual({ workspaceId: manual.workspaceId, amount: '', note: '' });
      loadWorkspaces();
      refreshBilling();
    } catch (err) {
      setManualMessage({ tone: 'danger', text: errorText(err, 'Could not record the top-up') });
    } finally {
      setManualBusy(false);
    }
  };

  const selected = workspaces.find((w) => w.id === manual.workspaceId);

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 760 }}>
      <form className="kn-card" onSubmit={save}>
        <div className="kn-card__head">
          <h3 className="kn-card__title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}><BsCreditCard aria-hidden="true" /> Duitku</h3>
          {settings && <span className={`kn-badge ${settings.configured ? 'kn-badge--accent' : 'kn-badge--warm'}`}>{settings.configured ? 'Configured' : 'Not set up'}</span>}
        </div>
        {message && <div className={`kn-alert kn-alert--${message.tone}`} role="status">{message.text}</div>}
        <p className="kn-small" style={{ marginBottom: 12 }}>
          Merchant code and API key come from the Duitku dashboard (Project). The API key is stored encrypted and never shown again. Start with sandbox.
        </p>
        <div className="kn-fieldgrid">
          <div className="input-group">
            <label className="input-label" htmlFor="dk-merchant">Merchant code</label>
            <input id="dk-merchant" className="input-field" value={form.merchantCode} onChange={(e) => set({ merchantCode: e.target.value })} placeholder="e.g. DS12345" autoComplete="off" />
          </div>
          <div className="input-group">
            <label className="input-label" htmlFor="dk-key">API key</label>
            <input id="dk-key" type="password" className="input-field" value={form.apiKey} onChange={(e) => set({ apiKey: e.target.value })} placeholder={settings?.hasApiKey ? 'Leave empty to keep the stored key' : 'Project API key'} autoComplete="new-password" />
          </div>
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
        <div className="kn-fieldgrid">
          <div className="input-group">
            <label className="input-label" htmlFor="dk-base">Public base URL</label>
            <input id="dk-base" className="input-field" value={form.callbackBaseUrl} onChange={(e) => set({ callbackBaseUrl: e.target.value })} placeholder="https://crm.zenhosta.com" />
          </div>
          <div className="input-group">
            <label className="input-label" htmlFor="dk-meter">Daily channel charge (Asia/Jakarta)</label>
            <input id="dk-meter" type="time" className="input-field" value={form.meterTime} onChange={(e) => set({ meterTime: e.target.value })} />
          </div>
        </div>
        {settings && (
          <dl className="bl-kv" style={{ margin: '4px 0 16px' }}>
            <dt>Callback URL</dt><dd><code>{settings.callbackUrl}</code></dd>
            <dt>Return URL</dt><dd><code>{settings.returnUrl}</code></dd>
          </dl>
        )}
        <p className="kn-small" style={{ marginBottom: 12 }}>Enter both URLs in the Duitku project settings.</p>
        <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
      </form>

      <form className="kn-card" onSubmit={submitManual}>
        <div className="kn-card__head">
          <h3 className="kn-card__title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}><BsCashCoin aria-hidden="true" /> Confirm a bank transfer</h3>
        </div>
        {manualMessage && <div className={`kn-alert kn-alert--${manualMessage.tone}`} role="status">{manualMessage.text}</div>}
        <div className="input-group">
          <label className="input-label" htmlFor="mt-ws">Workspace</label>
          <select id="mt-ws" className="input-field" value={manual.workspaceId} onChange={(e) => setManual((prev) => ({ ...prev, workspaceId: e.target.value }))} required>
            <option value="">Choose a workspace</option>
            {workspaces.map((w) => (
              <option key={w.id} value={w.id}>{w.name} · {STATE_LABEL[w.state] || w.state} · {formatRupiah(w.balance)}</option>
            ))}
          </select>
          {selected && <div className="kn-small" style={{ marginTop: 4 }}>Current balance {formatRupiah(selected.balance)}. A negative balance is paid off first.</div>}
        </div>
        <div className="kn-fieldgrid">
          <div className="input-group">
            <label className="input-label" htmlFor="mt-amount">Amount (Rp)</label>
            <input id="mt-amount" className="input-field" inputMode="numeric" value={manual.amount ? Number(manual.amount).toLocaleString('id-ID') : ''} onChange={(e) => setManual((prev) => ({ ...prev, amount: e.target.value.replace(/\D/g, '').slice(0, 9) }))} placeholder="100.000" required />
          </div>
          <div className="input-group">
            <label className="input-label" htmlFor="mt-note">Note</label>
            <input id="mt-note" className="input-field" value={manual.note} onChange={(e) => setManual((prev) => ({ ...prev, note: e.target.value }))} placeholder="e.g. BCA transfer 20 Dec" maxLength={200} />
          </div>
        </div>
        <p className="kn-small" style={{ marginBottom: 12 }}>Only confirm money that has arrived in the company account. It is recorded in the ledger with your name and gets an invoice.</p>
        <button type="submit" className="btn btn-primary" disabled={manualBusy || !manual.workspaceId || !Number(manual.amount)}>{manualBusy ? 'Saving…' : 'Add to balance'}</button>
      </form>
    </div>
  );
};

export default BillingPlatformPanel;
