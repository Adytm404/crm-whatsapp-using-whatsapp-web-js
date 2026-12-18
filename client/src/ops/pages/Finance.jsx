import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BsDownload, BsArrowRepeat } from 'react-icons/bs';
import opsApi, { errorText } from '../opsApi';
import { useOps, useOpsData, can, formatRupiah, formatDate, formatNumber, sentence, downloadBlob, filenameFrom } from '../opsUtils';
import { PageHeader, Tabs, Table, Badge, Notice, Loading, ActionDialog, Stat } from '../ui';

const TOPUP_TONE = { pending: 'warm', paid: 'accent', expired: '', failed: 'danger' };
const APPROVAL_TONE = { pending: 'warm', approved: 'accent', rejected: 'danger', cancelled: '', failed: 'danger' };
const METER_LABEL = { channel_day: 'Active channels', ai_reply: 'AI replies', knowledge_import_page: 'Import pages', broadcast_recipient: 'Broadcast recipients' };

function thisMonth() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
}

function Topups({ role }) {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') || '';
  const method = params.get('method') || '';
  const [notice, setNotice] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const { data, error, loaded, reload } = useOpsData('/finance/topups', { status, method });
  const set = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const recheck = async (topup) => {
    setBusyId(topup.id);
    setNotice(null);
    try {
      const res = await opsApi.post(`/finance/topups/${topup.id}/recheck`);
      setNotice({ tone: 'info', text: `Duitku says: ${sentence(res.data.result)}.` });
      reload();
    } catch (err) {
      setNotice({ tone: 'danger', text: errorText(err) });
    } finally {
      setBusyId(null);
    }
  };
  return (
    <>
      <div className="kn-toolbar">
        <select className="input-field" aria-label="Status" value={status} onChange={(e) => set('status', e.target.value)} style={{ width: 'auto' }}>
          <option value="">All statuses</option>
          {['pending', 'paid', 'expired', 'failed'].map((s) => <option key={s} value={s}>{sentence(s)}</option>)}
        </select>
        <select className="input-field" aria-label="Method" value={method} onChange={(e) => set('method', e.target.value)} style={{ width: 'auto' }}>
          <option value="">All methods</option>
          <option value="duitku">Duitku</option>
          <option value="manual">Manual transfer</option>
        </select>
      </div>
      <Notice tone="danger">{error}</Notice>
      <Notice tone={notice?.tone}>{notice?.text}</Notice>
      {!loaded ? <Loading /> : (
        <Table
          rows={data || []}
          rowKey={(t) => t.id}
          empty="No top-ups"
          columns={[
            { key: 'when', label: 'Created', render: (t) => <span className="kn-nowrap">{formatDate(t.createdAt)}</span> },
            { key: 'ws', label: 'Workspace', strong: true, render: (t) => <Link to={`/ops/workspaces/${t.workspaceId}`} className="kn-link" style={{ fontSize: 13 }}>{t.workspaceName || t.workspaceId}</Link> },
            { key: 'order', label: 'Order', render: (t) => <><code>{t.merchantOrderId}</code>{t.reference ? <div className="kn-small">{t.reference}</div> : null}</> },
            { key: 'method', label: 'Method', render: (t) => t.paymentName || t.paymentMethod },
            { key: 'status', label: 'Status', render: (t) => <Badge tone={TOPUP_TONE[t.status]}>{sentence(t.status)}</Badge> },
            { key: 'amount', label: 'Amount', num: true, render: (t) => formatRupiah(t.amount) },
            { key: 'fee', label: 'Fee', num: true, render: (t) => formatRupiah(t.fee) },
            {
              key: 'actions', label: '', render: (t) => (t.status === 'pending' && t.paymentMethod !== 'manual' && can(role, 'financeWrite') ? (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => recheck(t)} disabled={busyId === t.id}>
                  <BsArrowRepeat aria-hidden="true" /> {busyId === t.id ? 'Checking…' : 'Re-check'}
                </button>
              ) : <span className="kn-small">{t.events} events</span>)
            }
          ]}
        />
      )}
    </>
  );
}

function PaymentEvents() {
  const [problems, setProblems] = useState(false);
  const [open, setOpen] = useState(null);
  const { data, error, loaded } = useOpsData('/finance/payment-events', { problems: problems ? '1' : '' });
  return (
    <>
      <div className="kn-toolbar">
        <div className="seg" role="group" aria-label="Which events">
          <button type="button" className="seg-btn" aria-pressed={!problems} onClick={() => setProblems(false)}>All</button>
          <button type="button" className="seg-btn" aria-pressed={problems} onClick={() => setProblems(true)}>Failed verification</button>
        </div>
      </div>
      <Notice tone="danger">{error}</Notice>
      {!loaded ? <Loading /> : (
        <Table
          rows={data || []}
          rowKey={(e) => e.id}
          empty="No payment events"
          onRowClick={(e) => setOpen(open === e.id ? null : e.id)}
          columns={[
            { key: 'when', label: 'When', render: (e) => <span className="kn-nowrap">{formatDate(e.createdAt)}</span> },
            { key: 'source', label: 'Source', render: (e) => sentence(e.source) },
            { key: 'order', label: 'Order', render: (e) => <code>{e.merchantOrderId || '—'}</code> },
            { key: 'ws', label: 'Workspace', render: (e) => e.workspaceName || '—' },
            { key: 'verification', label: 'Result', render: (e) => <Badge tone={['credited', 'paid', 'ok', 'duplicate', 'received'].includes(e.verification) ? 'accent' : 'warm'}>{sentence(e.verification || 'unknown')}</Badge> },
            { key: 'detail', label: 'Details', render: (e) => (open === e.id ? <pre className="ops-pre">{JSON.stringify({ detail: e.detail, ip: e.remoteIp, payload: e.payload }, null, 2)}</pre> : <span className="kn-small">{e.detail || 'Show payload'}</span>) }
          ]}
        />
      )}
    </>
  );
}

function Adjustments({ role, user }) {
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState(null);
  const [status, setStatus] = useState('pending');
  const approvals = useOpsData('/finance/approvals', { status });
  const workspaces = useOpsData('/workspaces', { limit: 200, sort: 'name' });
  const rules = useOpsData('/pricing');
  const threshold = rules.data?.rules?.approvalThreshold;
  const wsOptions = (workspaces.data?.workspaces || []).map((w) => ({ value: w.id, label: `${w.name} (${formatRupiah(w.balance)})` }));

  const submitMoney = async (kind, v) => {
    const path = kind === 'manual' ? '/finance/topups/manual' : kind === 'refund' ? '/finance/refunds' : '/finance/adjustments';
    const amount = Number(String(v.amount).replace(kind === 'adjustment' ? /[^\d-]/g : /\D/g, ''));
    const res = await opsApi.post(path, kind === 'manual' ? { workspaceId: v.workspaceId, amount, note: v.note } : { workspaceId: v.workspaceId, amount, reason: v.reason });
    setNotice({ tone: 'info', text: res.status === 202 ? 'Above the threshold: it now waits for another owner to approve.' : 'Applied to the balance.' });
    approvals.reload();
    workspaces.reload();
  };
  const decide = async (approval, approve, v) => {
    await opsApi.post(`/finance/approvals/${approval.id}/${approve ? 'approve' : 'reject'}`, { note: v.reason });
    setNotice({ tone: 'info', text: approve ? 'Approved and applied.' : approval.requestedBy === user?.id ? 'Request withdrawn.' : 'Rejected.' });
    approvals.reload();
  };
  const fields = (kind) => [
    { name: 'workspaceId', label: 'Workspace', type: 'select', initial: wsOptions[0]?.value || '', options: wsOptions },
    { name: 'amount', label: 'Amount (Rp)', inputMode: 'numeric', placeholder: kind === 'adjustment' ? '50000 or -50000' : '50000' },
    ...(kind === 'manual' ? [{ name: 'note', label: 'Proof of payment', type: 'textarea', placeholder: 'Bank, sender name, transfer reference' }] : [])
  ];

  return (
    <>
      <Notice tone={notice?.tone}>{notice?.text}</Notice>
      {can(role, 'financeWrite') && (
        <div className="z-card ops-card ops-section">
          <h3>Change a balance</h3>
          <p className="kn-muted" style={{ marginTop: 0 }}>
            Every change is a ledger entry with a reason. {threshold !== undefined ? `Adjustments and refunds above ${formatRupiah(threshold)} wait for a second owner.` : ''}
          </p>
          <div className="ops-actions">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDialog('manual')} disabled={!wsOptions.length}>Record manual top-up</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDialog('adjustment')} disabled={!wsOptions.length}>Adjust balance</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDialog('refund')} disabled={!wsOptions.length}>Refund</button>
          </div>
        </div>
      )}
      <div className="kn-toolbar">
        <div className="seg" role="group" aria-label="Approval status">
          {['pending', 'approved', 'rejected', ''].map((s) => (
            <button key={s || 'all'} type="button" className="seg-btn" aria-pressed={status === s} onClick={() => setStatus(s)}>{s ? sentence(s) : 'All'}</button>
          ))}
        </div>
      </div>
      <Notice tone="danger">{approvals.error}</Notice>
      {!approvals.loaded ? <Loading /> : (
        <Table
          rows={approvals.data || []}
          rowKey={(a) => a.id}
          empty="No requests"
          columns={[
            { key: 'when', label: 'Requested', render: (a) => <span className="kn-nowrap">{formatDate(a.requestedAt)}</span> },
            { key: 'ws', label: 'Workspace', strong: true, render: (a) => a.workspaceName || a.workspaceId },
            { key: 'kind', label: 'Type', render: (a) => sentence(a.kind) },
            { key: 'amount', label: 'Amount', num: true, render: (a) => formatRupiah(a.kind === 'refund' ? -Math.abs(a.amount) : a.amount) },
            { key: 'reason', label: 'Reason', render: (a) => a.reason },
            { key: 'by', label: 'Requested by', render: (a) => a.requestedByEmail },
            { key: 'status', label: 'Status', render: (a) => <><Badge tone={APPROVAL_TONE[a.status]}>{sentence(a.status)}</Badge>{a.decidedByEmail ? <div className="kn-small">{a.decidedByEmail}</div> : null}</> },
            {
              key: 'actions', label: '', render: (a) => (a.status === 'pending' ? (
                <div className="ops-actions" style={{ flexWrap: 'nowrap' }}>
                  {can(role, 'approve') && a.requestedBy !== user?.id && <button type="button" className="btn btn-primary btn-sm" onClick={() => setDialog({ approval: a, approve: true })}>Approve</button>}
                  {(can(role, 'approve') || a.requestedBy === user?.id) && (
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDialog({ approval: a, approve: false })}>{a.requestedBy === user?.id ? 'Withdraw' : 'Reject'}</button>
                  )}
                  {a.requestedBy === user?.id && can(role, 'approve') && <span className="kn-small">Needs another owner</span>}
                </div>
              ) : null)
            }
          ]}
        />
      )}
      {['manual', 'adjustment', 'refund'].includes(dialog) && (
        <ActionDialog
          title={{ manual: 'Record a manual top-up', adjustment: 'Adjust balance', refund: 'Refund balance' }[dialog]}
          reason={dialog !== 'manual'}
          confirmLabel={{ manual: 'Credit the balance', adjustment: 'Adjust', refund: 'Refund' }[dialog]}
          fields={fields(dialog)}
          onSubmit={(v) => submitMoney(dialog, v)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.approval && (
        <ActionDialog
          title={dialog.approve ? 'Approve this change' : 'Reject this change'}
          message={`${sentence(dialog.approval.kind)} of ${formatRupiah(dialog.approval.amount)} for ${dialog.approval.workspaceName}. Requested by ${dialog.approval.requestedByEmail}: "${dialog.approval.reason}"`}
          confirmLabel={dialog.approve ? 'Approve and apply' : 'Reject'}
          danger={!dialog.approve}
          onSubmit={(v) => decide(dialog.approval, dialog.approve, v)}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}

function Reports() {
  const [month, setMonth] = useState(thisMonth);
  const [error, setError] = useState('');
  const { data, error: loadError, loaded } = useOpsData('/finance/report', { month });
  const exportCsv = async () => {
    setError('');
    try {
      const res = await opsApi.get('/finance/report.csv', { params: { month }, responseType: 'blob' });
      downloadBlob(res.data, filenameFrom(res, `report-${month}.csv`));
    } catch (err) {
      setError(errorText(err, 'Export failed'));
    }
  };
  return (
    <>
      <div className="kn-toolbar">
        <label className="input-label" htmlFor="ops-month" style={{ margin: 0 }}>Month</label>
        <input id="ops-month" type="month" className="input-field" value={month} onChange={(e) => setMonth(e.target.value || thisMonth())} style={{ width: 'auto' }} />
        <button type="button" className="btn btn-secondary btn-sm" onClick={exportCsv}><BsDownload aria-hidden="true" /> Export CSV</button>
      </div>
      <Notice tone="danger">{error || loadError}</Notice>
      {!loaded ? <Loading /> : data && (
        <>
          <div className="ops-grid">
            <Stat label="Revenue (usage)" value={formatRupiah(data.revenueTotal)} meta={`${data.month}, ${data.timezone}`} />
            <Stat label="Top-ups" value={formatRupiah(data.topupsTotal)} />
            <Stat label="Duitku fees" value={formatRupiah(data.duitkuFees)} />
            <Stat label="Refunds" value={formatRupiah(data.refunds.amount)} meta={`${formatNumber(data.refunds.count)} refunds`} />
            <Stat label="Adjustments (net)" value={formatRupiah(data.adjustments.amount)} meta={`${formatNumber(data.adjustments.count)} entries`} />
            <Stat label="Bonuses" value={formatRupiah(data.bonuses.amount)} meta={`${formatNumber(data.bonuses.count)} entries`} />
          </div>
          <div className="ops-grid ops-grid--2">
            <div>
              <h3 style={{ fontSize: 15, margin: '0 0 8px' }}>Revenue by meter</h3>
              <Table rows={data.revenueByMeter} rowKey={(r) => r.meter} empty="No usage this month" columns={[
                { key: 'meter', label: 'Meter', strong: true, render: (r) => METER_LABEL[r.meter] || r.meter },
                { key: 'quantity', label: 'Quantity', num: true, render: (r) => formatNumber(r.quantity) },
                { key: 'amount', label: 'Revenue', num: true, render: (r) => formatRupiah(r.amount) }
              ]} />
            </div>
            <div>
              <h3 style={{ fontSize: 15, margin: '0 0 8px' }}>Top-ups by method</h3>
              <Table rows={data.topupsByMethod} rowKey={(r) => r.method} empty="No top-ups this month" columns={[
                { key: 'method', label: 'Method', strong: true, render: (r) => r.name || r.method },
                { key: 'count', label: 'Count', num: true, render: (r) => formatNumber(r.count) },
                { key: 'amount', label: 'Amount', num: true, render: (r) => formatRupiah(r.amount) },
                { key: 'fees', label: 'Fees', num: true, render: (r) => formatRupiah(r.fees) }
              ]} />
            </div>
          </div>
        </>
      )}
    </>
  );
}

function Invoices() {
  const [month, setMonth] = useState(thisMonth);
  const { data, error, loaded } = useOpsData('/finance/invoices', { month });
  const [openError, setOpenError] = useState('');
  const open = async (invoice) => {
    setOpenError('');
    try {
      const res = await opsApi.get(`/finance/invoices/${invoice.id}`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([res.data], { type: 'text/html' }));
      window.open(url, '_blank', 'noopener');
      setTimeout(() => window.URL.revokeObjectURL(url), 60000);
    } catch (err) {
      setOpenError(errorText(err));
    }
  };
  return (
    <>
      <div className="kn-toolbar">
        <label className="input-label" htmlFor="ops-inv-month" style={{ margin: 0 }}>Month</label>
        <input id="ops-inv-month" type="month" className="input-field" value={month} onChange={(e) => setMonth(e.target.value || thisMonth())} style={{ width: 'auto' }} />
      </div>
      <Notice tone="danger">{error || openError}</Notice>
      {!loaded ? <Loading /> : (
        <Table rows={data || []} rowKey={(i) => i.id} empty="No invoices this month" columns={[
          { key: 'number', label: 'Invoice', strong: true, render: (i) => <code>{i.invoiceNumber}</code> },
          { key: 'paid', label: 'Paid', render: (i) => <span className="kn-nowrap">{formatDate(i.paidAt)}</span> },
          { key: 'ws', label: 'Workspace', render: (i) => i.workspaceName || i.workspaceId },
          { key: 'method', label: 'Method', render: (i) => i.paymentName || i.paymentMethod },
          { key: 'amount', label: 'Amount', num: true, render: (i) => formatRupiah(i.amount) },
          { key: 'open', label: '', render: (i) => <button type="button" className="btn btn-ghost btn-sm" onClick={() => open(i)}>Open</button> }
        ]} />
      )}
    </>
  );
}

const TABS = [
  { value: 'topups', label: 'Top-ups' },
  { value: 'events', label: 'Payment events' },
  { value: 'approvals', label: 'Adjustments and approvals' },
  { value: 'reports', label: 'Reports' },
  { value: 'invoices', label: 'Invoices' }
];

const Finance = () => {
  const { role, user } = useOps();
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((t) => t.value === params.get('tab')) ? params.get('tab') : 'topups';
  const setTab = (value) => setParams(value === 'topups' ? {} : { tab: value }, { replace: true });
  return (
    <>
      <PageHeader title="Finance" subtitle="Top-ups, Duitku events, balance changes, reports and invoices." />
      <div className="page-content">
        <Tabs tabs={TABS} value={tab} onChange={setTab} label="Finance sections" />
        {tab === 'topups' && <Topups role={role} />}
        {tab === 'events' && <PaymentEvents />}
        {tab === 'approvals' && <Adjustments role={role} user={user} />}
        {tab === 'reports' && <Reports />}
        {tab === 'invoices' && <Invoices />}
      </div>
    </>
  );
};

export default Finance;
