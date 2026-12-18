import React, { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { BsArrowLeft, BsCheckCircle, BsCircle, BsClipboard, BsDownload, BsEye } from 'react-icons/bs';
import opsApi, { errorText } from '../opsApi';
import { useOps, useOpsData, can, formatRupiah, formatDate, formatNumber, sentence, downloadBlob, filenameFrom } from '../opsUtils';
import { PageHeader, Tabs, Table, StateBadge, Badge, Notice, Loading, ActionDialog, Stat } from '../ui';
import { beginImpersonation } from '../../services/impersonation';

const METER_LABEL = { channel_day: 'Active channels', ai_reply: 'AI replies', knowledge_import_page: 'Import pages', broadcast_recipient: 'Broadcast recipients' };
const QUOTA_LABEL = { aiReplies: 'AI replies', importPages: 'Import pages', broadcastRecipients: 'Broadcast recipients', channelsPerType: 'Channels per type' };
const CHANNEL_LABEL = { whatsapp: 'WhatsApp', messenger: 'Messenger', instagram: 'Instagram' };

function Overview({ detail, role, onChanged, setNotice }) {
  const ws = detail.workspace;
  const toggleMeta = async (done) => {
    try {
      await opsApi.put(`/workspaces/${ws.id}/onboarding`, { key: 'metaPaymentMethod', done });
      onChanged();
    } catch (err) {
      setNotice({ tone: 'danger', text: errorText(err) });
    }
  };
  return (
    <>
      <div className="ops-grid ops-grid--2">
        <div className="z-card ops-card">
          <h3>Profile</h3>
          <dl className="ops-kv">
            <dt>Name</dt><dd>{ws.name}</dd>
            <dt>Workspace id</dt><dd><code>{ws.id}</code></dd>
            <dt>Status</dt><dd><StateBadge state={detail.billing.state} status={ws.status} /></dd>
            <dt>Signed up</dt><dd>{formatDate(ws.createdAt)}</dd>
            {ws.closedAt && <><dt>Closed</dt><dd>{formatDate(ws.closedAt)}</dd></>}
            <dt>Chats / messages</dt><dd>{formatNumber(detail.counts.chats)} / {formatNumber(detail.counts.messages)}</dd>
            <dt>Knowledge entries</dt><dd>{formatNumber(detail.counts.knowledgeEntries)}</dd>
            <dt>Broadcasts</dt><dd>{formatNumber(detail.counts.broadcasts)}</dd>
          </dl>
        </div>
        <div className="z-card ops-card">
          <h3>Onboarding {detail.onboarding.stalled && <Badge tone="warm">Stuck for more than 48 hours</Badge>}</h3>
          <ul className="ops-checklist">
            {detail.onboarding.items.map((item) => (
              <li key={item.key}>
                {!(item.manual && can(role, 'workspaceActions')) && (item.done
                  ? <BsCheckCircle color="var(--z-accent)" aria-label="Done" />
                  : <BsCircle color="var(--z-muted)" aria-label="Not done" />)}
                {item.manual && can(role, 'workspaceActions') ? (
                  <label style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer' }}>
                    <input type="checkbox" checked={item.done} onChange={(e) => toggleMeta(e.target.checked)} />
                    {item.label} <span className="kn-small">(ticked by the team)</span>
                  </label>
                ) : (
                  <span>{item.label}{item.count ? ` (${formatNumber(item.count)})` : ''}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      </div>
      <h3 style={{ fontSize: 15, margin: '0 0 8px' }}>People</h3>
      <Table
        rows={detail.users}
        rowKey={(u) => u.id}
        columns={[
          { key: 'email', label: 'E-mail', strong: true, render: (u) => <>{u.email}{u.name ? <div className="kn-small">{u.name}</div> : null}</> },
          { key: 'role', label: 'Role', render: (u) => <>{sentence(u.role)}{u.platformRole ? <> <Badge tone="extra">Platform {u.platformRole}</Badge></> : null}</> },
          { key: 'created', label: 'Added', render: (u) => formatDate(u.createdAt, false) }
        ]}
      />
      <h3 style={{ fontSize: 15, margin: '16px 0 8px' }}>Recent team actions</h3>
      <Table
        rows={detail.audit}
        rowKey={(a) => a.id}
        empty="No team actions on this workspace yet"
        columns={[
          { key: 'when', label: 'When', render: (a) => <span className="kn-nowrap">{formatDate(a.createdAt)}</span> },
          { key: 'action', label: 'Action', render: (a) => sentence(a.action.replace(/^workspace\./, '').replace(/\./g, ' ')) },
          { key: 'who', label: 'By', render: (a) => a.actorEmail },
          { key: 'reason', label: 'Reason', render: (a) => a.reason || '—' }
        ]}
      />
    </>
  );
}

function Channels({ detail }) {
  return (
    <Table
      rows={detail.channels}
      rowKey={(c) => c.id}
      empty="No channels yet"
      columns={[
        { key: 'name', label: 'Channel', strong: true, render: (c) => <>{c.name}<div className="kn-small">{CHANNEL_LABEL[c.channel] || c.channel}{c.displayName ? ` · ${c.displayName}` : ''}</div></> },
        { key: 'status', label: 'Connected', render: (c) => (c.connected ? <Badge tone="accent">Connected</Badge> : <Badge>Not connected</Badge>) },
        { key: 'id', label: 'Number / Page', render: (c) => c.phone || c.pageId || c.igUserId || '—' },
        { key: 'waba', label: 'WABA', render: (c) => c.wabaId || '—' },
        { key: 'quality', label: 'Quality', render: (c) => (c.qualityRating ? <Badge tone={c.qualityRating === 'GREEN' ? 'accent' : c.qualityRating === 'YELLOW' ? 'warm' : 'danger'}>{sentence(c.qualityRating.toLowerCase())}</Badge> : '—') },
        { key: 'limit', label: 'Messaging limit', render: (c) => (c.messagingLimit ? sentence(String(c.messagingLimit).toLowerCase()) : '—') },
        { key: 'pay', label: 'Meta payment method', render: (c) => (c.channel === 'whatsapp' ? sentence(c.metaPaymentMethod) : '—') }
      ]}
    />
  );
}

function Billing({ detail, role, onChanged }) {
  const [dialog, setDialog] = useState(null);
  const ws = detail.workspace;
  const b = detail.billing;
  const money = async (kind, values) => {
    const path = kind === 'manual' ? '/finance/topups/manual' : kind === 'refund' ? '/finance/refunds' : '/finance/adjustments';
    const body = kind === 'manual'
      ? { workspaceId: ws.id, amount: Number(String(values.amount).replace(/\D/g, '')), note: values.note }
      : { workspaceId: ws.id, amount: Number(String(values.amount).replace(/[^\d-]/g, '')), reason: values.reason };
    const res = await opsApi.post(path, body);
    onChanged(res.status === 202 ? 'Above the approval threshold: waiting for a second owner in Finance → Adjustments.' : 'Saved.');
  };
  return (
    <>
      <div className="ops-grid">
        <Stat label="Balance" value={formatRupiah(b.balance)} negative={b.balance < 0} meta={b.hasDeposited ? 'Has deposited before' : 'No deposit yet'} />
        <Stat label="State" value={<StateBadge state={b.state} status={ws.status} />} meta={b.graceUntil ? `Grace until ${formatDate(b.graceUntil, false)}` : null} />
        <Stat label="Trial" value={b.trial.endsAt ? formatDate(b.trial.endsAt, false) : 'Not started'} meta={b.trial.deniedReason ? `No trial: ${sentence(b.trial.deniedReason)}` : b.trial.startedAt ? `Started ${formatDate(b.trial.startedAt, false)}` : null} />
      </div>
      <div className="z-card ops-card ops-section">
        <h3>Trial quotas</h3>
        <dl className="ops-kv">
          {Object.keys(QUOTA_LABEL).map((key) => (
            <React.Fragment key={key}>
              <dt>{QUOTA_LABEL[key]}</dt>
              <dd>{key === 'channelsPerType' ? formatNumber(b.trial.quota[key]) : `${formatNumber(b.trial.used[key] || 0)} of ${formatNumber(b.trial.quota[key])}`}</dd>
            </React.Fragment>
          ))}
        </dl>
      </div>
      {can(role, 'financeWrite') && (
        <div className="ops-actions ops-section">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDialog('manual')}>Record manual top-up</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDialog('adjustment')}>Adjust balance</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDialog('refund')}>Refund</button>
        </div>
      )}
      <h3 style={{ fontSize: 15, margin: '0 0 8px' }}>Ledger</h3>
      <Table
        rows={detail.ledger}
        rowKey={(l) => l.id}
        empty="No ledger entries yet"
        columns={[
          { key: 'when', label: 'When', render: (l) => <span className="kn-nowrap">{formatDate(l.createdAt)}</span> },
          { key: 'type', label: 'Type', render: (l) => sentence(l.type) },
          { key: 'what', label: 'Details', render: (l) => l.note || METER_LABEL[l.meter] || '—' },
          { key: 'by', label: 'By', render: (l) => l.actor || '—' },
          { key: 'amount', label: 'Amount', num: true, render: (l) => <span className={l.amount < 0 ? 'bl-amount--neg' : 'bl-amount--pos'}>{formatRupiah(l.amount)}</span> },
          { key: 'after', label: 'Balance after', num: true, render: (l) => formatRupiah(l.balanceAfter) }
        ]}
      />
      {dialog === 'manual' && (
        <ActionDialog
          title="Record a manual top-up"
          message="For a bank transfer you have checked. It is credited at once and gets an invoice."
          reason={false}
          confirmLabel="Credit the balance"
          fields={[
            { name: 'amount', label: 'Amount (Rp)', inputMode: 'numeric', placeholder: '250000' },
            { name: 'note', label: 'Proof of payment', type: 'textarea', placeholder: 'Bank, sender name, transfer reference' }
          ]}
          onSubmit={(v) => money('manual', v)}
          onClose={() => setDialog(null)}
        />
      )}
      {(dialog === 'adjustment' || dialog === 'refund') && (
        <ActionDialog
          title={dialog === 'refund' ? 'Refund balance' : 'Adjust balance'}
          message={dialog === 'refund'
            ? 'Takes money out of the balance as a refund. Above the approval threshold a second owner must approve it.'
            : 'Use a negative amount to take money out. Above the approval threshold a second owner must approve it.'}
          confirmLabel={dialog === 'refund' ? 'Refund' : 'Adjust'}
          fields={[{ name: 'amount', label: 'Amount (Rp)', inputMode: 'numeric', placeholder: dialog === 'refund' ? '50000' : '50000 or -50000' }]}
          onSubmit={(v) => money(dialog, v)}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}

function Usage({ detail }) {
  const u = detail.usage;
  return (
    <>
      <p className="kn-muted" style={{ marginTop: 0 }}>Last {u.days} days, from {u.from}.</p>
      <Table
        rows={u.meters}
        rowKey={(m) => m.meter}
        empty="No metered usage in this period"
        columns={[
          { key: 'meter', label: 'Meter', strong: true, render: (m) => METER_LABEL[m.meter] || m.meter },
          { key: 'quantity', label: 'Quantity', num: true, render: (m) => formatNumber(m.quantity) },
          { key: 'trial', label: 'Covered by trial', num: true, render: (m) => formatNumber(m.trialQuantity) },
          { key: 'amount', label: 'Charged', num: true, render: (m) => formatRupiah(m.amount) }
        ]}
      />
      <div className="ops-grid" style={{ marginTop: 16 }}>
        <Stat label="AI runs" value={formatNumber(u.ai.runs)} />
        <Stat label="Tokens in / out" value={`${formatNumber(u.ai.tokensIn)} / ${formatNumber(u.ai.tokensOut)}`} />
      </div>
    </>
  );
}

function Notes({ detail, role, onChanged }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const add = async (event) => {
    event.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    setError('');
    try {
      await opsApi.post(`/workspaces/${detail.workspace.id}/notes`, { body: text });
      setText('');
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {can(role, 'workspaceActions') && (
        <form className="z-card ops-card ops-section" onSubmit={add}>
          <div className="input-group">
            <label className="input-label" htmlFor="ops-note">Internal note</label>
            <textarea id="ops-note" className="input-field" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Only the platform team sees this" />
          </div>
          <Notice tone="danger">{error}</Notice>
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !text.trim()}>{busy ? 'Saving…' : 'Add note'}</button>
        </form>
      )}
      {detail.notes.length === 0 ? <div className="kn-muted">No notes yet.</div> : detail.notes.map((n) => (
        <div key={n.id} className="z-card ops-card" style={{ marginBottom: 8 }}>
          <div style={{ whiteSpace: 'pre-wrap', fontSize: 14, lineHeight: '21px' }}>{n.body}</div>
          <div className="kn-small" style={{ marginTop: 6 }}>{n.authorEmail} · {formatDate(n.createdAt)}</div>
        </div>
      ))}
    </>
  );
}

function Actions({ detail, role, onChanged }) {
  const ws = detail.workspace;
  const [dialog, setDialog] = useState(null);
  const [link, setLink] = useState(null);
  const [notice, setNotice] = useState(null);
  const [exporting, setExporting] = useState(false);
  const canAct = can(role, 'workspaceActions');
  const owner = can(role, 'closeWorkspace');
  const post = (path, body) => opsApi.post(`/workspaces/${ws.id}${path}`, body);
  const admins = detail.users.filter((u) => !u.platformRole);

  const exportData = async () => {
    setExporting(true);
    setNotice(null);
    try {
      const res = await opsApi.get(`/workspaces/${ws.id}/export`, { responseType: 'blob' });
      downloadBlob(res.data, filenameFrom(res, `${ws.id}.zip`));
    } catch (err) {
      setNotice({ tone: 'danger', text: errorText(err, 'Export failed') });
    } finally {
      setExporting(false);
    }
  };

  const viewAs = async (values) => {
    const res = await post('/impersonate', { reason: values.reason });
    const { session, token } = res.data;
    beginImpersonation(token, { id: session.id, workspaceId: ws.id, workspaceName: ws.name, expiresAt: session.expiresAt });
    window.location.href = '/dashboard';
  };

  if (!canAct) return <Notice tone="info">Your role can view this workspace but not change it.</Notice>;

  return (
    <>
      <Notice tone={notice?.tone}>{notice?.text}</Notice>
      <div className="ops-grid ops-grid--2">
        <div className="z-card ops-card">
          <h3>Trial</h3>
          <p className="kn-muted" style={{ marginTop: 0 }}>Ends {detail.billing.trial.endsAt ? formatDate(detail.billing.trial.endsAt) : 'not started'}.</p>
          <div className="ops-actions">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDialog('extend')}>Extend trial</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDialog('quota')}>Change trial quotas</button>
          </div>
        </div>
        <div className="z-card ops-card">
          <h3>Access</h3>
          <p className="kn-muted" style={{ marginTop: 0 }}>
            Suspending pauses sending, AI, automations and broadcasts. Data and sign-in stay.
          </p>
          <div className="ops-actions">
            {ws.status === 'active' && <button type="button" className="btn btn-danger btn-sm" onClick={() => setDialog('suspend')}>Suspend</button>}
            {ws.status === 'suspended' && <button type="button" className="btn btn-primary btn-sm" onClick={() => setDialog('unsuspend')}>Unsuspend</button>}
            {owner && ws.status !== 'closed' && <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => setDialog('close')}>Close workspace</button>}
            {owner && ws.status === 'closed' && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDialog('reopen')}>Reopen</button>}
          </div>
        </div>
        <div className="z-card ops-card">
          <h3>Support</h3>
          <p className="kn-muted" style={{ marginTop: 0 }}>A read-only view for 30 minutes. The workspace admins are notified and the visit is logged.</p>
          <div className="ops-actions">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDialog('view')}><BsEye aria-hidden="true" /> View as this workspace</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDialog('reset')} disabled={!admins.length}>Send password link</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={exportData} disabled={exporting}><BsDownload aria-hidden="true" /> {exporting ? 'Exporting…' : 'Export data'}</button>
          </div>
        </div>
        <div className="z-card ops-card">
          <h3>Features</h3>
          <p className="kn-muted" style={{ marginTop: 0 }}>Everything is on unless turned off here.</p>
          <dl className="ops-kv">
            {detail.flags.map((f) => (
              <React.Fragment key={f.flag}>
                <dt>{f.label}</dt>
                <dd style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  {f.enabled ? <Badge tone="accent">On</Badge> : <Badge tone="danger">Off</Badge>}
                  <button type="button" className="kn-link" onClick={() => setDialog({ flag: f.flag, enabled: !f.enabled, label: f.label })}>
                    {f.enabled ? 'Turn off' : 'Turn on'}
                  </button>
                </dd>
              </React.Fragment>
            ))}
          </dl>
        </div>
      </div>

      {link && (
        <div className="z-card ops-card">
          <h3>Password link for {link.email}</h3>
          <p className="kn-muted" style={{ marginTop: 0 }}>No e-mail sender is set up, so send this link yourself (WhatsApp or e-mail). It works once and expires {formatDate(link.expiresAt)}.</p>
          <div className="ops-pre" style={{ marginBottom: 8 }}>{link.link}</div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => navigator.clipboard?.writeText(link.link)}><BsClipboard aria-hidden="true" /> Copy link</button>
        </div>
      )}

      {dialog === 'extend' && (
        <ActionDialog title="Extend trial" confirmLabel="Extend" fields={[{ name: 'days', label: 'Days to add', inputMode: 'numeric', initial: '7' }]}
          onSubmit={async (v) => { await post('/trial/extend', { days: Number(v.days), reason: v.reason }); onChanged('Trial extended.'); }}
          onClose={() => setDialog(null)} />
      )}
      {dialog === 'quota' && (
        <ActionDialog title="Change trial quotas" confirmLabel="Save quotas"
          fields={['aiReplies', 'importPages', 'broadcastRecipients', 'channelsPerType'].map((key) => ({ name: key, label: QUOTA_LABEL[key], inputMode: 'numeric', initial: String(detail.billing.trial.quota[key] ?? '') }))}
          onSubmit={async (v) => {
            const quota = {};
            for (const key of ['aiReplies', 'importPages', 'broadcastRecipients', 'channelsPerType']) quota[key] = Number(v[key]);
            await opsApi.put(`/workspaces/${ws.id}/trial/quota`, { quota, reason: v.reason });
            onChanged('Trial quotas saved.');
          }}
          onClose={() => setDialog(null)} />
      )}
      {['suspend', 'unsuspend', 'close', 'reopen'].includes(dialog) && (
        <ActionDialog
          title={{ suspend: 'Suspend workspace', unsuspend: 'Unsuspend workspace', close: 'Close workspace', reopen: 'Reopen workspace' }[dialog]}
          message={{
            suspend: 'Sending, AI replies, automations and broadcasts stop for this workspace only. Its people can still sign in and read their data.',
            unsuspend: 'Everything works again as before.',
            close: 'Everyone in this workspace is signed out and cannot sign in. Data is kept. Refund any remaining balance in Billing first.',
            reopen: 'The workspace becomes active again.'
          }[dialog]}
          danger={dialog === 'suspend' || dialog === 'close'}
          confirmLabel={sentence(dialog)}
          onSubmit={async (v) => { await post(`/${dialog}`, { reason: v.reason }); onChanged(`Workspace ${dialog === 'suspend' ? 'suspended' : dialog === 'close' ? 'closed' : 'is active again'}.`); }}
          onClose={() => setDialog(null)} />
      )}
      {dialog === 'view' && (
        <ActionDialog title="View as this workspace" message="Opens the CRM in this tab as this workspace, read-only, for 30 minutes. Chats are visible. The workspace admins get a notification." confirmLabel="Open read-only view"
          onSubmit={viewAs} onClose={() => setDialog(null)} />
      )}
      {dialog === 'reset' && (
        <ActionDialog title="Send a password link" message="Creates a one-time link (24 hours). You never see or set the password." confirmLabel="Create link" reason={false}
          fields={[{ name: 'userId', label: 'Account', type: 'select', initial: admins[0]?.id || '', options: admins.map((u) => ({ value: u.id, label: `${u.email} (${u.role})` })) }]}
          onSubmit={async (v) => { const res = await post('/password-reset', { userId: v.userId }); setLink(res.data); }}
          onClose={() => setDialog(null)} />
      )}
      {dialog?.flag && (
        <ActionDialog title={`${dialog.enabled ? 'Turn on' : 'Turn off'}: ${dialog.label}`} confirmLabel={dialog.enabled ? 'Turn on' : 'Turn off'} danger={!dialog.enabled}
          onSubmit={async (v) => { await opsApi.put(`/workspaces/${ws.id}/flags/${dialog.flag}`, { enabled: dialog.enabled, reason: v.reason }); onChanged('Feature updated.'); }}
          onClose={() => setDialog(null)} />
      )}
    </>
  );
}

const TABS = [
  { value: 'overview', label: 'Overview' },
  { value: 'channels', label: 'Channels' },
  { value: 'billing', label: 'Billing' },
  { value: 'usage', label: 'Usage' },
  { value: 'notes', label: 'Notes' },
  { value: 'actions', label: 'Actions' }
];

const WorkspaceDetail = () => {
  const { id } = useParams();
  const { role } = useOps();
  const [tab, setTab] = useState('overview');
  const [notice, setNotice] = useState(null);
  const { data, error, loaded, reload } = useOpsData(`/workspaces/${encodeURIComponent(id)}`);
  const changed = (text) => {
    if (typeof text === 'string') setNotice({ tone: 'info', text });
    reload();
  };

  return (
    <>
      <PageHeader
        title={data?.workspace?.name || 'Workspace'}
        subtitle={data ? <>{data.users.find((u) => u.role === 'admin')?.email || 'No admin'} · <StateBadge state={data.billing.state} status={data.workspace.status} /></> : null}
        actions={<Link to="/ops/workspaces" className="btn btn-ghost btn-sm"><BsArrowLeft aria-hidden="true" /> All workspaces</Link>}
      />
      <div className="page-content">
        <Notice tone="danger">{error}</Notice>
        <Notice tone={notice?.tone}>{notice?.text}</Notice>
        {!loaded ? <Loading /> : data && (
          <>
            <Tabs tabs={TABS.map((t) => (t.value === 'notes' ? { ...t, count: data.notes.length } : t))} value={tab} onChange={setTab} label="Workspace sections" />
            {tab === 'overview' && <Overview detail={data} role={role} onChanged={changed} setNotice={setNotice} />}
            {tab === 'channels' && <Channels detail={data} />}
            {tab === 'billing' && <Billing detail={data} role={role} onChanged={changed} />}
            {tab === 'usage' && <Usage detail={data} />}
            {tab === 'notes' && <Notes detail={data} role={role} onChanged={changed} />}
            {tab === 'actions' && <Actions detail={data} role={role} onChanged={changed} />}
          </>
        )}
      </div>
    </>
  );
};

export default WorkspaceDetail;
