import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import QRCode from 'qrcode';
import {
  BsList, BsWallet2, BsGraphUp, BsPlusCircle, BsReceipt, BsListUl, BsShieldLock, BsClipboard, BsBoxArrowUpRight, BsCheckCircle, BsHourglassSplit
} from 'react-icons/bs';
import api from '../services/api';
import socket from '../services/socket';
import { isAdmin } from '../services/currentUser';
import { useBilling, refreshBilling, formatRupiah, STATE_LABEL } from '../services/billing';
import BillingBanner from '../components/BillingBanner';
import '../styles/knowledge.css';
import '../styles/billing.css';

const PRESETS = [100000, 250000, 500000];
const METER_LABEL = {
  channel_day: 'Active channels',
  ai_reply: 'AI replies',
  knowledge_import_page: 'Import pages',
  broadcast_recipient: 'Broadcast recipients'
};
const METER_UNIT = {
  channel_day: 'channel-days',
  ai_reply: 'replies',
  knowledge_import_page: 'pages',
  broadcast_recipient: 'recipients'
};
const STATE_BADGE = { pending: 'cool', trial: 'accent', active: 'accent', grace: 'warm', readonly: 'danger', suspended: 'danger' };
const TOPUP_BADGE = { pending: 'warm', paid: 'accent', expired: '', failed: 'danger' };
const TOPUP_LABEL = { pending: 'Waiting for payment', paid: 'Paid', expired: 'Expired', failed: 'Failed' };

function errorText(error, fallback) {
  return error?.response?.data?.error || error?.message || fallback;
}

function formatDate(ts, withTime = true) {
  if (!ts) return '';
  return new Date(ts).toLocaleString('en-GB', withTime
    ? { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }
    : { day: 'numeric', month: 'short', year: 'numeric' });
}

function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + n));
  return date.toISOString().slice(0, 10);
}

function describeLedger(row) {
  if (row.type === 'topup') return row.note || 'Top-up';
  if (row.type === 'usage') {
    const label = METER_LABEL[row.meter] || row.meter || 'Usage';
    const qty = row.quantity ? `${row.quantity.toLocaleString('id-ID')} × ${formatRupiah(row.unitPrice)}` : '';
    return qty ? `${label} · ${qty}` : label;
  }
  const kind = { refund: 'Refund', adjustment: 'Adjustment', bonus: 'Bonus' }[row.type] || row.type;
  return row.note ? `${kind} · ${row.note}` : kind;
}

// ---------- Overview ----------

const Overview = ({ status }) => {
  const [usage, setUsage] = useState(null);
  const [series, setSeries] = useState('amount');

  useEffect(() => {
    let cancelled = false;
    api.get('/billing/usage', { params: { days: 30 } })
      .then((res) => { if (!cancelled) setUsage(res.data); })
      .catch(() => { if (!cancelled) setUsage({ rows: [], from: null, days: 30 }); });
    return () => { cancelled = true; };
  }, [status?.balance, status?.trial?.quotas?.aiReplies?.used]);

  const { bars, totals } = useMemo(() => {
    const rows = usage?.rows || [];
    const byDay = new Map();
    const sums = {};
    for (const r of rows) {
      const value = series === 'amount' ? r.amount : (r.meter === series ? r.quantity : 0);
      byDay.set(r.day, (byDay.get(r.day) || 0) + value);
      const t = sums[r.meter] || { quantity: 0, trialQuantity: 0, amount: 0 };
      t.quantity += r.quantity;
      t.trialQuantity += r.trialQuantity;
      t.amount += r.amount;
      sums[r.meter] = t;
    }
    const list = [];
    if (usage?.from) {
      for (let i = 0; i < (usage.days || 30); i += 1) {
        const day = addDays(usage.from, i);
        list.push({ day, value: byDay.get(day) || 0 });
      }
    }
    return { bars: list, totals: sums };
  }, [usage, series]);

  const max = Math.max(1, ...bars.map((b) => b.value));
  const quotas = status?.trial?.quotas;
  const showQuotas = status && ['pending', 'trial'].includes(status.state) && quotas;

  return (
    <>
      {showQuotas && (
        <div className="kn-card">
          <div className="kn-card__head">
            <h2 className="kn-card__title">Trial quota</h2>
            {status.state === 'trial' && <span className="kn-small">Until {formatDate(status.trial.endsAt, false)}</span>}
          </div>
          <div className="bl-quotas">
            {[
              ['AI replies', quotas.aiReplies],
              ['Knowledge import pages', quotas.importPages],
              ['Broadcast recipients', quotas.broadcastRecipients]
            ].map(([label, q]) => (
              <div key={label}>
                <div className="bl-quota__head"><span>{label}</span><b>{(q?.used || 0).toLocaleString('id-ID')} of {(q?.limit || 0).toLocaleString('id-ID')}</b></div>
                <div className="kn-progress"><span style={{ width: `${Math.min(100, ((q?.used || 0) / Math.max(1, q?.limit || 1)) * 100)}%` }} /></div>
              </div>
            ))}
            <div className="kn-small">The trial includes {quotas.channelsPerType} channel of each type. A deposit lifts the quotas; the balance pays for usage past them.</div>
          </div>
        </div>
      )}

      <div className="kn-card">
        <div className="kn-card__head">
          <h2 className="kn-card__title">Usage, last 30 days</h2>
          <div className="seg" role="group" aria-label="Chart series">
            {[['amount', 'Spend'], ['ai_reply', 'AI replies'], ['channel_day', 'Channels'], ['knowledge_import_page', 'Import pages']].map(([value, label]) => (
              <button key={value} type="button" className="seg-btn" aria-pressed={series === value} onClick={() => setSeries(value)}>{label}</button>
            ))}
          </div>
        </div>
        {!usage ? (
          <div className="kn-muted">Loading…</div>
        ) : (
          <>
            {bars.every((b) => !b.value) && <div className="kn-small" style={{ marginBottom: -20 }}>{series === 'amount' ? 'Nothing charged in this period.' : 'No usage in this period.'}</div>}
            <div className="bl-bars" role="img" aria-label={`Daily ${series === 'amount' ? 'spend' : METER_LABEL[series]?.toLowerCase()} for the last 30 days`}>
              {bars.map((b) => (
                <div
                  key={b.day}
                  className={`bl-bar${b.value ? '' : ' bl-bar--empty'}`}
                  style={{ height: `${b.value ? Math.max(4, (b.value / max) * 100) : 2}%` }}
                  title={`${b.day}: ${series === 'amount' ? formatRupiah(b.value) : `${b.value.toLocaleString('id-ID')} ${METER_UNIT[series]}`}`}
                />
              ))}
            </div>
            {bars.length > 0 && <div className="bl-bars__axis"><span>{bars[0].day}</span><span>{bars[bars.length - 1].day}</span></div>}
            <div className="kn-table-wrap" style={{ marginTop: 16 }}>
              <table className="kn-table">
                <thead><tr><th>Meter</th><th>Price</th><th className="bl-right">Used</th><th className="bl-right">Covered by trial</th><th className="bl-right">Charged</th></tr></thead>
                <tbody>
                  {['channel_day', 'ai_reply', 'knowledge_import_page', 'broadcast_recipient'].map((meter) => {
                    const t = totals[meter] || { quantity: 0, trialQuantity: 0, amount: 0 };
                    return (
                      <tr key={meter}>
                        <td className="kn-strong">{METER_LABEL[meter]}</td>
                        <td>{meter === 'broadcast_recipient' ? 'Free (Meta bills templates)' : `${formatRupiah(status?.prices?.[meter])} per ${meter === 'channel_day' ? 'channel per day' : meter === 'ai_reply' ? 'reply' : 'page'}`}</td>
                        <td className="bl-right">{t.quantity.toLocaleString('id-ID')}</td>
                        <td className="bl-right">{t.trialQuantity.toLocaleString('id-ID')}</td>
                        <td className="bl-right">{formatRupiah(t.amount)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="kn-small" style={{ marginTop: 12 }}>
              Not charged: users, contacts, manual replies, keyword auto-replies, templates, pipelines and backups. WhatsApp message fees are billed by Meta directly to your business account.
            </p>
          </>
        )}
      </div>
    </>
  );
};

// ---------- Top up ----------

const PaymentPanel = ({ topup, onDone }) => {
  const [qr, setQr] = useState({ key: null, url: null });
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!topup?.qrString) return undefined;
    let cancelled = false;
    QRCode.toDataURL(topup.qrString, { margin: 1, width: 440, errorCorrectionLevel: 'M' })
      .then((url) => { if (!cancelled) setQr({ key: topup.qrString, url }); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [topup?.qrString]);

  const qrUrl = qr.key === topup?.qrString ? qr.url : null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(topup.vaNumber);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard blocked */ }
  };

  if (topup.status === 'paid') {
    return (
      <div className="kn-alert kn-alert--info" role="status" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <BsCheckCircle aria-hidden="true" /> Payment received. {formatRupiah(topup.amount)} was added to your balance.
        <button type="button" className="kn-link" onClick={onDone} style={{ marginLeft: 'auto' }}>Top up again</button>
      </div>
    );
  }
  if (topup.status !== 'pending') {
    return (
      <div className="kn-alert kn-alert--warn" role="status">
        This invoice is {TOPUP_LABEL[topup.status]?.toLowerCase() || topup.status}. <button type="button" className="kn-link" onClick={onDone}>Create a new one</button>
      </div>
    );
  }
  return (
    <div className="bl-pay">
      {qrUrl ? <img className="bl-qr" src={qrUrl} alt={`QRIS code for ${formatRupiah(topup.amount)}`} /> : null}
      <div style={{ display: 'grid', gap: 12, minWidth: 0 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <BsHourglassSplit aria-hidden="true" style={{ color: 'var(--z-warm)' }} />
            <b style={{ fontWeight: 500 }}>Waiting for payment</b>
          </div>
          <div className="kn-small">This page updates by itself once Duitku confirms the payment.</div>
        </div>
        {topup.vaNumber && (
          <div>
            <div className="kn-small">Virtual account number ({topup.paymentName})</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="bl-va">{topup.vaNumber}</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={copy}><BsClipboard /> {copied ? 'Copied' : 'Copy'}</button>
            </div>
          </div>
        )}
        {qrUrl && <div className="kn-small">Scan with any banking or e-wallet app that supports QRIS.</div>}
        <dl className="bl-kv">
          <dt>Amount</dt><dd>{formatRupiah(topup.amount)}</dd>
          <dt>Method</dt><dd>{topup.paymentName || topup.paymentMethod}</dd>
          <dt>Order</dt><dd>{topup.merchantOrderId}</dd>
          {topup.expiresAt && <><dt>Pay before</dt><dd>{formatDate(topup.expiresAt)}</dd></>}
        </dl>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {topup.paymentUrl && (
            <a className="btn btn-primary" href={topup.paymentUrl} target="_blank" rel="noopener noreferrer"><BsBoxArrowUpRight /> Open the payment page</a>
          )}
          <button type="button" className="btn btn-secondary" onClick={onDone}>Choose another amount</button>
        </div>
      </div>
    </div>
  );
};

const TopUp = ({ status, activeTopup, setActiveTopup }) => {
  const minimum = status?.minTopup || 100000;
  const [preset, setPreset] = useState(PRESETS[0]);
  const [custom, setCustom] = useState('');
  const [methods, setMethods] = useState(null);
  const [method, setMethod] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const amount = preset === 'custom' ? Number(String(custom).replace(/\D/g, '')) || 0 : preset;
  const amountValid = amount >= minimum && amount <= (status?.maxTopup || 100000000);

  const resetMethods = () => { setMethods(null); setMethod(''); setError(''); };

  const loadMethods = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/billing/payment-methods', { params: { amount } });
      setMethods(res.data?.methods || []);
      setMethod('');
    } catch (err) {
      setError(errorText(err, 'Could not load payment methods'));
    } finally {
      setLoading(false);
    }
  };

  const pay = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.post('/billing/topups', { amount, paymentMethod: method });
      setActiveTopup(res.data);
    } catch (err) {
      setError(errorText(err, 'Could not create the invoice'));
    } finally {
      setLoading(false);
    }
  };

  if (!status?.paymentsEnabled) {
    return (
      <div className="kn-card">
        <h2 className="kn-card__title">Top up</h2>
        <p className="kn-muted" style={{ marginTop: 8 }}>Online payment is not set up yet. Contact support to top up by bank transfer; the operator confirms it and the balance appears here.</p>
      </div>
    );
  }

  if (activeTopup) {
    return (
      <div className="kn-card">
        <div className="kn-card__head"><h2 className="kn-card__title">Pay {formatRupiah(activeTopup.amount)}</h2></div>
        <PaymentPanel topup={activeTopup} onDone={() => { setActiveTopup(null); resetMethods(); }} />
      </div>
    );
  }

  return (
    <div className="kn-card">
      <div className="kn-card__head">
        <h2 className="kn-card__title">Top up</h2>
        {status?.paymentsEnvironment === 'sandbox' && <span className="kn-badge kn-badge--warm">Sandbox</span>}
      </div>
      {error && <div className="kn-alert kn-alert--danger" role="alert">{error}</div>}
      {status?.state === 'trial' && (
        <div className="kn-alert kn-alert--info">Your trial keeps running until {formatDate(status.trial?.endsAt, false)}. The balance is used after that, or for usage past the trial quota.</div>
      )}
      <div className="input-group">
        <span className="input-label" id="bl-amount-label">Amount</span>
        <div className="bl-amounts" role="radiogroup" aria-labelledby="bl-amount-label">
          <div className="seg">
            {PRESETS.map((value) => (
              <button key={value} type="button" role="radio" className="seg-btn" aria-checked={preset === value} aria-pressed={preset === value} disabled={value < minimum}
                onClick={() => { setPreset(value); resetMethods(); }}>
                {formatRupiah(value)}
              </button>
            ))}
            <button type="button" role="radio" className="seg-btn" aria-checked={preset === 'custom'} aria-pressed={preset === 'custom'} onClick={() => { setPreset('custom'); resetMethods(); }}>Custom</button>
          </div>
          {preset === 'custom' && (
            <input
              className="input-field"
              inputMode="numeric"
              aria-label="Custom amount in rupiah"
              placeholder={`At least ${formatRupiah(minimum)}`}
              value={custom ? Number(String(custom).replace(/\D/g, '') || 0).toLocaleString('id-ID') : ''}
              onChange={(e) => { setCustom(e.target.value.replace(/\D/g, '').slice(0, 9)); resetMethods(); }}
            />
          )}
        </div>
        <div className="kn-small" style={{ marginTop: 6 }}>
          {status?.hasDeposited ? 'Top-ups start at Rp50.000.' : 'The first deposit starts at Rp100.000.'} The balance does not expire while the account is active.
          {status?.estimate?.avgDailyIdr > 0 && amountValid && ` About ${Math.floor(amount / status.estimate.avgDailyIdr)} days at your recent usage.`}
        </div>
      </div>

      {!methods ? (
        <button type="button" className="btn btn-primary" disabled={!amountValid || loading} onClick={loadMethods}>
          {loading ? 'Loading…' : 'Choose a payment method'}
        </button>
      ) : (
        <>
          <span className="input-label" id="bl-method-label">Payment method</span>
          {methods.length === 0 ? (
            <div className="kn-muted">No payment method is available for this amount.</div>
          ) : (
            <div className="bl-methods" role="radiogroup" aria-labelledby="bl-method-label">
              {methods.map((m) => (
                <button key={m.paymentMethod} type="button" role="radio" aria-checked={method === m.paymentMethod} className="bl-method" onClick={() => setMethod(m.paymentMethod)}>
                  {m.paymentImage ? <img src={m.paymentImage} alt="" loading="lazy" /> : null}
                  <span style={{ minWidth: 0 }}>
                    <span className="bl-method__name" style={{ display: 'block' }}>{m.paymentName}</span>
                    <span className="bl-method__fee">{m.totalFee ? `Fee ${formatRupiah(m.totalFee)}` : 'No fee'}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary" disabled={!method || loading} onClick={pay}>
              {loading ? 'Creating invoice…' : `Pay ${formatRupiah(amount)}`}
            </button>
            <button type="button" className="btn btn-secondary" onClick={resetMethods}>Back</button>
          </div>
          <p className="kn-small" style={{ marginTop: 8 }}>Payments are processed by Duitku. The balance is added once Duitku confirms the payment.</p>
        </>
      )}
    </div>
  );
};

// ---------- Transactions ----------

const Transactions = ({ status }) => {
  const [rows, setRows] = useState(null);
  const [more, setMore] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.get('/billing/ledger', { params: { limit: 50 } })
      .then((res) => { if (!cancelled) { setRows(res.data || []); setMore((res.data || []).length === 50); } })
      .catch(() => { if (!cancelled) setRows([]); });
    return () => { cancelled = true; };
  }, [status?.balance]);

  const loadMore = async () => {
    const last = rows?.[rows.length - 1];
    if (!last) return;
    const res = await api.get('/billing/ledger', { params: { limit: 50, before: last.id } }).catch(() => null);
    const next = res?.data || [];
    setRows((prev) => [...(prev || []), ...next]);
    setMore(next.length === 50);
  };

  if (!rows) return <div className="kn-muted">Loading…</div>;
  if (rows.length === 0) return <div className="kn-empty"><BsListUl /><b>No transactions yet</b><span>Top-ups and charges show up here.</span></div>;
  return (
    <>
      <div className="kn-table-wrap">
        <table className="kn-table">
          <thead><tr><th>Date</th><th>Description</th><th className="bl-right">Amount</th><th className="bl-right">Balance</th></tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className="kn-nowrap">{formatDate(row.createdAt)}</td>
                <td>{describeLedger(row)}</td>
                <td className={`bl-right ${row.amount >= 0 ? 'bl-amount--pos' : 'bl-amount--neg'}`}>{row.amount >= 0 ? '+' : ''}{formatRupiah(row.amount)}</td>
                <td className="bl-right">{formatRupiah(row.balanceAfter)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {more && <button type="button" className="btn btn-secondary btn-sm" style={{ marginTop: 12 }} onClick={loadMore}>Load more</button>}
    </>
  );
};

// ---------- Invoices ----------

async function openInvoice(topupId) {
  const win = window.open('', '_blank');
  try {
    const res = await api.get(`/billing/invoices/${topupId}`, { responseType: 'text', transformResponse: (data) => data });
    const url = URL.createObjectURL(new Blob([res.data], { type: 'text/html' }));
    if (win) win.location.href = url;
    else window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60 * 1000);
  } catch {
    if (win) win.close();
  }
}

const Invoices = ({ topups, onOpenTopup }) => {
  if (!topups) return <div className="kn-muted">Loading…</div>;
  if (topups.length === 0) return <div className="kn-empty"><BsReceipt /><b>No top-ups yet</b><span>Every paid top-up gets an invoice.</span></div>;
  return (
    <div className="kn-table-wrap">
      <table className="kn-table">
        <thead><tr><th>Date</th><th>Order</th><th>Method</th><th>Status</th><th className="bl-right">Amount</th><th /></tr></thead>
        <tbody>
          {topups.map((t) => (
            <tr key={t.id}>
              <td className="kn-nowrap">{formatDate(t.paidAt || t.createdAt)}</td>
              <td className="kn-nowrap">{t.merchantOrderId}</td>
              <td>{t.paymentMethod === 'manual' ? 'Bank transfer' : (t.paymentName || t.paymentMethod)}</td>
              <td><span className={`kn-badge${TOPUP_BADGE[t.status] ? ` kn-badge--${TOPUP_BADGE[t.status]}` : ''}`}>{TOPUP_LABEL[t.status] || t.status}</span></td>
              <td className="bl-right">{formatRupiah(t.amount)}</td>
              <td className="kn-actions">
                {t.status === 'paid' && <button type="button" className="btn btn-secondary btn-sm" onClick={() => openInvoice(t.id)}><BsReceipt /> Invoice</button>}
                {t.status === 'pending' && <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpenTopup(t)}>Pay</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

// ---------- Page ----------

const TABS = ['overview', 'topup', 'transactions', 'invoices'];

const BillingPage = ({ isMobile, toggleSidebar }) => {
  const admin = isAdmin();
  const { status } = useBilling();
  const [params, setParams] = useSearchParams();
  const tab = TABS.includes(params.get('tab')) ? params.get('tab') : (params.get('merchantOrderId') ? 'topup' : 'overview');
  const [topups, setTopups] = useState(null);
  const [activeTopup, setActiveTopup] = useState(null);
  const [returned, setReturned] = useState(null);

  const setTab = (next) => {
    const nextParams = new URLSearchParams(params);
    nextParams.set('tab', next);
    nextParams.delete('merchantOrderId');
    nextParams.delete('resultCode');
    nextParams.delete('reference');
    setParams(nextParams, { replace: true });
  };

  const loadTopups = useCallback(() => {
    api.get('/billing/topups').then((res) => setTopups(res.data || [])).catch(() => setTopups([]));
  }, []);

  useEffect(() => {
    if (!admin) return undefined;
    loadTopups();
    const onTopup = ({ topup }) => {
      if (!topup) return;
      setTopups((prev) => (prev ? prev.map((t) => (t.id === topup.id ? { ...t, ...topup } : t)) : prev));
      setActiveTopup((prev) => (prev && prev.id === topup.id ? { ...prev, ...topup } : prev));
      setReturned((prev) => (prev && prev.id === topup.id ? { ...prev, ...topup } : prev));
      refreshBilling();
    };
    socket.on('topup_updated', onTopup);
    return () => socket.off('topup_updated', onTopup);
  }, [admin, loadTopups]);

  // Back from Duitku (?merchantOrderId=...): the status comes from our DB only.
  const returnedOrder = params.get('merchantOrderId');
  useEffect(() => {
    if (!admin || !returnedOrder) return undefined;
    let cancelled = false;
    api.get(`/billing/topups/by-order/${encodeURIComponent(returnedOrder)}`)
      .then((res) => { if (!cancelled) setReturned(res.data); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [admin, returnedOrder]);

  const shownTopup = activeTopup || (returned && returned.merchantOrderId === returnedOrder ? returned : null);

  return (
    <div className="bl-page">
      <div className="page-header">
        <div className="kn-head-left">
          {isMobile && (
            <button type="button" className="mobile-header-btn" onClick={toggleSidebar} aria-label="Open menu">
              <BsList size={28} />
            </button>
          )}
          <div>
            <h1 className="page-title">Billing</h1>
            <p className="page-subtitle">Prepaid balance for active channels and AI replies. No plans, every feature included.</p>
          </div>
        </div>
      </div>

      <div className="page-content">
        {!admin ? (
          <div className="kn-empty"><BsShieldLock /><b>Only admins can see billing</b><span>Ask an admin of this workspace to top up.</span></div>
        ) : !status ? (
          <div className="kn-muted">Loading…</div>
        ) : (
          <>
            <BillingBanner hideTopUp={tab === 'topup'} />

            <div className="bl-summary">
              <div className="z-card bl-stat">
                <div className="bl-stat__label"><BsWallet2 aria-hidden="true" /> Balance</div>
                <div className={`bl-stat__value${status.balance < 0 ? ' bl-stat__value--neg' : ''}`}>{formatRupiah(status.balance)}</div>
                <div className="bl-stat__meta">{status.hasDeposited ? 'Never expires while the account is active' : 'No deposit yet'}</div>
              </div>
              <div className="z-card bl-stat">
                <div className="bl-stat__label">Status</div>
                <div style={{ marginTop: 10 }}>
                  <span className={`kn-badge kn-badge--${STATE_BADGE[status.state] || 'cool'}`}>{STATE_LABEL[status.state] || status.state}</span>
                </div>
                <div className="bl-stat__meta">
                  {status.state === 'trial' && `${status.trial.daysLeft} ${status.trial.daysLeft === 1 ? 'day' : 'days'} left, until ${formatDate(status.trial.endsAt, false)}`}
                  {status.state === 'pending' && 'Starts when the first channel connects'}
                  {status.state === 'grace' && `Replying by hand works until ${formatDate(status.graceUntil, false)}`}
                  {status.state === 'readonly' && 'Inbox is read-only until you top up'}
                  {status.state === 'active' && `${status.channels} connected ${status.channels === 1 ? 'channel' : 'channels'}`}
                  {status.state === 'suspended' && 'Contact support'}
                </div>
              </div>
              <div className="z-card bl-stat">
                <div className="bl-stat__label"><BsGraphUp aria-hidden="true" /> Estimated days left</div>
                {['pending', 'trial'].includes(status.state) && status.balance <= 0 ? (
                  <>
                    <div className="bl-stat__value">–</div>
                    <div className="bl-stat__meta">Nothing is charged during the trial</div>
                  </>
                ) : (
                  <>
                    <div className="bl-stat__value">{status.estimate?.daysLeft ?? '–'}</div>
                    <div className="bl-stat__meta">
                      {status.estimate?.avgDailyIdr ? `About ${formatRupiah(status.estimate.avgDailyIdr)} a day (last 7 days, or your channels)` : 'No paid usage yet'}
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="tabs" role="tablist" aria-label="Billing sections">
              <button type="button" role="tab" className="tab" aria-selected={tab === 'overview'} onClick={() => setTab('overview')}><BsGraphUp /> Overview</button>
              <button type="button" role="tab" className="tab" aria-selected={tab === 'topup'} onClick={() => setTab('topup')}><BsPlusCircle /> Top up</button>
              <button type="button" role="tab" className="tab" aria-selected={tab === 'transactions'} onClick={() => setTab('transactions')}><BsListUl /> Transactions</button>
              <button type="button" role="tab" className="tab" aria-selected={tab === 'invoices'} onClick={() => setTab('invoices')}><BsReceipt /> Invoices</button>
            </div>

            {tab === 'overview' && <Overview status={status} />}
            {tab === 'topup' && (
              <TopUp
                status={status}
                activeTopup={shownTopup}
                setActiveTopup={(t) => {
                  setActiveTopup(t);
                  if (!t) setReturned(null);
                  loadTopups();
                }}
              />
            )}
            {tab === 'transactions' && <Transactions status={status} />}
            {tab === 'invoices' && (
              <Invoices
                topups={topups}
                onOpenTopup={(t) => {
                  setActiveTopup(t);
                  setTab('topup');
                }}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default BillingPage;
