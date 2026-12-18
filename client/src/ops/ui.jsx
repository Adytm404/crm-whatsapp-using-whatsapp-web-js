// Small components shared by the Ops pages, on the app's own classes
// (.page-header, .btn, .tabs, .kn-*, .bl-*).
import React, { useEffect, useState } from 'react';
import { BsList, BsX } from 'react-icons/bs';
import { errorText } from './opsApi';
import { useOps, sentence } from './opsUtils';

export function PageHeader({ title, subtitle, actions }) {
  const { isMobile, openMenu } = useOps();
  return (
    <div className="page-header">
      <div className="ops-head-left">
        {isMobile && (
          <button type="button" className="mobile-header-btn" onClick={openMenu} aria-label="Open menu">
            <BsList size={28} />
          </button>
        )}
        <div style={{ minWidth: 0 }}>
          <h1 className="page-title">{title} <span className="ops-badge">Ops</span></h1>
          {subtitle && <p className="page-subtitle" style={{ margin: '4px 0 0' }}>{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="kn-head-actions">{actions}</div>}
    </div>
  );
}

export function Tabs({ tabs, value, onChange, label = 'Sections' }) {
  return (
    <div className="tabs" role="tablist" aria-label={label} style={{ marginBottom: 16 }}>
      {tabs.map((tab) => (
        <button key={tab.value} type="button" role="tab" className="tab" aria-selected={value === tab.value} onClick={() => onChange(tab.value)}>
          {tab.icon}{tab.label}{tab.count !== undefined && tab.count !== null ? <span className="tab-count">{tab.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Badge({ tone = '', children }) {
  return <span className={`kn-badge${tone ? ` kn-badge--${tone}` : ''}`}>{children}</span>;
}

const STATE_TONE = { pending: 'cool', trial: 'accent', active: 'accent', grace: 'warm', readonly: 'danger', suspended: 'danger', closed: '' };
const STATE_LABEL = { pending: 'Trial not started', trial: 'Trial', active: 'Active', grace: 'Grace period', readonly: 'Read-only', suspended: 'Suspended', closed: 'Closed' };

export function StateBadge({ state, status }) {
  const key = status === 'suspended' || status === 'closed' ? status : state;
  return <Badge tone={STATE_TONE[key] || ''}>{STATE_LABEL[key] || sentence(key)}</Badge>;
}

export function Notice({ tone = 'info', children }) {
  if (!children) return null;
  return <div className={`kn-alert kn-alert--${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>{children}</div>;
}

export function Stat({ label, value, meta, negative = false }) {
  return (
    <div className="z-card bl-stat">
      <div className="bl-stat__label">{label}</div>
      <div className={`bl-stat__value${negative ? ' bl-stat__value--neg' : ''}`}>{value}</div>
      {meta && <div className="bl-stat__meta">{meta}</div>}
    </div>
  );
}

export function Empty({ title, children }) {
  return <div className="kn-empty"><b>{title}</b>{children && <span>{children}</span>}</div>;
}

export function Loading() {
  return <div className="kn-muted" style={{ padding: '24px 0' }}>Loading…</div>;
}

export function Table({ columns, rows, rowKey, onRowClick, empty = 'Nothing here yet' }) {
  if (!rows?.length) return <div className="kn-table-wrap"><Empty title={empty} /></div>;
  return (
    <div className="kn-table-wrap">
      <table className="kn-table ops-table">
        <thead>
          <tr>{columns.map((c) => <th key={c.key} className={c.num ? 'ops-num' : undefined} scope="col">{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr
              key={rowKey ? rowKey(row) : index}
              className={onRowClick ? 'ops-row-link' : undefined}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              tabIndex={onRowClick ? 0 : undefined}
              onKeyDown={onRowClick ? (e) => { if (e.key === 'Enter') onRowClick(row); } : undefined}
            >
              {columns.map((c) => <td key={c.key} className={c.num ? 'ops-num' : c.strong ? 'kn-strong' : undefined}>{c.render ? c.render(row) : row[c.key]}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// A confirm dialog that collects a reason (and optional extra fields), then
// awaits onSubmit(values). Errors from the server stay in the dialog.
export function ActionDialog({ title, message, confirmLabel = 'Confirm', danger = false, fields = [], reason = true, onSubmit, onClose }) {
  const [values, setValues] = useState(() => Object.fromEntries(fields.map((f) => [f.name, f.initial ?? ''])));
  const [reasonText, setReasonText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = async (event) => {
    event.preventDefault();
    if (reason && reasonText.trim().length < 5) {
      setError('Write a reason (at least 5 characters). It goes into the audit log.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onSubmit({ ...values, reason: reason ? reasonText.trim() : undefined });
      onClose();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <div className="kn-overlay" role="dialog" aria-modal="true" aria-labelledby="ops-dialog-title" onClick={onClose}>
      <form className="kn-dialog" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="kn-dialog__head">
          <h2 id="ops-dialog-title">{title}</h2>
          <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={onClose} aria-label="Close"><BsX /></button>
        </div>
        <div className="kn-dialog__body">
          {message && <p style={{ margin: '0 0 12px', fontSize: 14, lineHeight: '21px' }}>{message}</p>}
          {fields.map((f) => (
            <div className="input-group" key={f.name}>
              <label className="input-label" htmlFor={`ops-field-${f.name}`}>{f.label}</label>
              {f.type === 'select' ? (
                <select id={`ops-field-${f.name}`} className="input-field" value={values[f.name]} onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}>
                  {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              ) : f.type === 'textarea' ? (
                <textarea id={`ops-field-${f.name}`} className="input-field" value={values[f.name]} onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))} />
              ) : (
                <input
                  id={`ops-field-${f.name}`}
                  className="input-field"
                  type={f.type || 'text'}
                  inputMode={f.inputMode}
                  value={values[f.name]}
                  placeholder={f.placeholder}
                  onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                />
              )}
              {f.help && <small className="kn-small">{f.help}</small>}
            </div>
          ))}
          {reason && (
            <div className="input-group">
              <label className="input-label" htmlFor="ops-reason">Reason</label>
              <textarea id="ops-reason" className="input-field" value={reasonText} onChange={(e) => setReasonText(e.target.value)} placeholder="Why, for the audit log" />
            </div>
          )}
          {error && <Notice tone="danger">{error}</Notice>}
        </div>
        <div className="kn-dialog__foot">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={busy}>{busy ? 'Working…' : confirmLabel}</button>
        </div>
      </form>
    </div>
  );
}

