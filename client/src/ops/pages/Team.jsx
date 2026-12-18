// Ops P15 (owner): the platform team (operators = users with a platform role)
// and the searchable audit log.
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import opsApi from '../opsApi';
import { useOps, useOpsData, ROLE_LABEL, formatDate, sentence } from '../opsUtils';
import { PageHeader, Tabs, Table, Badge, Notice, Loading, ActionDialog } from '../ui';

const ROLE_OPTIONS = ['owner', 'support', 'finance', 'viewer'].map((r) => ({ value: r, label: ROLE_LABEL[r] }));

function TeamList() {
  const { user } = useOps();
  const { data, error, loaded, reload } = useOpsData('/team');
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState(null);
  return (
    <>
      <div className="kn-toolbar kn-toolbar--between">
        <span className="kn-muted">Operators sign in with their normal account and need two-factor authentication for Ops.</span>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setDialog({ mode: 'add' })}>Add operator</button>
      </div>
      <Notice tone="danger">{error}</Notice>
      <Notice tone={notice?.tone}>{notice?.text}</Notice>
      {!loaded ? <Loading /> : (
        <Table rows={data || []} rowKey={(m) => m.id} empty="No operators" columns={[
          { key: 'who', label: 'Operator', strong: true, render: (m) => <>{m.name || m.email}<div className="kn-small">{m.email}{m.id === user?.id ? ' · you' : ''}</div></> },
          { key: 'role', label: 'Role', render: (m) => <Badge tone="extra">{ROLE_LABEL[m.platformRole] || m.platformRole}</Badge> },
          { key: 'mfa', label: 'Two-factor', render: (m) => (m.mfaEnrolled ? <Badge tone="accent">Set up {formatDate(m.mfaEnrolledAt, false)}</Badge> : <Badge tone="warm">Not set up</Badge>) },
          { key: 'ws', label: 'Own workspace', render: (m) => (m.workspaceId ? <Link to={`/ops/workspaces/${m.workspaceId}`} className="kn-link" style={{ fontSize: 13 }}>{m.workspaceName || m.workspaceId}</Link> : '—') },
          { key: 'actions', label: '', render: (m) => (
            <div className="ops-actions" style={{ flexWrap: 'nowrap' }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDialog({ mode: 'role', member: m })}>Change role</button>
              {m.mfaEnrolled && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDialog({ mode: 'mfa', member: m })}>Reset two-factor</button>}
            </div>
          ) }
        ]} />
      )}
      {dialog?.mode === 'add' && (
        <ActionDialog title="Add an operator" confirmLabel="Add"
          message="The person needs an account first (any workspace). They keep their workspace and get access to Ops with this role."
          fields={[{ name: 'email', label: 'E-mail of the account', type: 'email' }, { name: 'platformRole', label: 'Role', type: 'select', initial: 'support', options: ROLE_OPTIONS }]}
          onSubmit={async (v) => { await opsApi.put('/team/role', { email: v.email.trim().toLowerCase(), platformRole: v.platformRole, reason: v.reason }); setNotice({ tone: 'info', text: 'Operator added.' }); reload(); }}
          onClose={() => setDialog(null)} />
      )}
      {dialog?.mode === 'role' && (
        <ActionDialog title={`Role of ${dialog.member.email}`} confirmLabel="Save"
          message="Changing the role ends their open Ops session."
          fields={[{ name: 'platformRole', label: 'Role', type: 'select', initial: dialog.member.platformRole, options: [...ROLE_OPTIONS, { value: '', label: 'Remove from the team' }] }]}
          onSubmit={async (v) => { await opsApi.put('/team/role', { userId: dialog.member.id, platformRole: v.platformRole || null, reason: v.reason }); setNotice({ tone: 'info', text: 'Role saved.' }); reload(); }}
          onClose={() => setDialog(null)} />
      )}
      {dialog?.mode === 'mfa' && (
        <ActionDialog title={`Reset two-factor for ${dialog.member.email}`} danger confirmLabel="Reset"
          message="Their authenticator stops working for Ops and their open session ends. They set it up again on their next visit."
          onSubmit={async (v) => { await opsApi.post(`/team/${dialog.member.id}/reset-mfa`, { reason: v.reason }); setNotice({ tone: 'info', text: 'Two-factor reset.' }); reload(); }}
          onClose={() => setDialog(null)} />
      )}
    </>
  );
}

function AuditLog() {
  const [filters, setFilters] = useState({ q: '', action: '', actor: '' });
  const [draft, setDraft] = useState(filters);
  const [open, setOpen] = useState(null);
  const { data, error, loaded } = useOpsData('/audit', { ...filters, limit: 200 });
  const apply = (event) => {
    event.preventDefault();
    setFilters(draft);
  };
  return (
    <>
      <form className="kn-toolbar" onSubmit={apply} role="search">
        <input className="input-field kn-search" type="search" aria-label="Search the audit log" placeholder="Search reason, workspace, target…" value={draft.q} onChange={(e) => setDraft((d) => ({ ...d, q: e.target.value }))} />
        <input className="input-field" style={{ width: 180 }} aria-label="Action starts with" placeholder="Action, e.g. finance" value={draft.action} onChange={(e) => setDraft((d) => ({ ...d, action: e.target.value }))} />
        <input className="input-field" style={{ width: 180 }} aria-label="Operator e-mail" placeholder="Operator e-mail" value={draft.actor} onChange={(e) => setDraft((d) => ({ ...d, actor: e.target.value }))} />
        <button type="submit" className="btn btn-secondary btn-sm">Search</button>
      </form>
      <p className="kn-small" style={{ marginTop: 0 }}>Kept for at least two years. Entries cannot be edited or deleted.</p>
      <Notice tone="danger">{error}</Notice>
      {!loaded ? <Loading /> : (
        <Table rows={data || []} rowKey={(a) => a.id} empty="No entries" onRowClick={(a) => setOpen(open === a.id ? null : a.id)} columns={[
          { key: 'when', label: 'When', render: (a) => <span className="kn-nowrap">{formatDate(a.createdAt)}</span> },
          { key: 'who', label: 'Operator', render: (a) => <>{a.actorEmail || '—'}<div className="kn-small">{ROLE_LABEL[a.actorRole] || a.actorRole || ''}{a.ip ? ` · ${a.ip}` : ''}</div></> },
          { key: 'action', label: 'Action', strong: true, render: (a) => sentence(a.action.replace(/\./g, ' · ').replace(/_/g, ' ')) },
          { key: 'ws', label: 'Workspace', render: (a) => (a.workspaceId ? <Link to={`/ops/workspaces/${a.workspaceId}`} className="kn-link" style={{ fontSize: 13 }} onClick={(e) => e.stopPropagation()}>{a.workspaceName || a.workspaceId}</Link> : '—') },
          { key: 'reason', label: 'Reason and details', render: (a) => <>{a.reason || (a.target ? a.target : '—')}{open === a.id && a.payload ? <pre className="ops-pre" style={{ marginTop: 6 }}>{JSON.stringify(a.payload, null, 2)}</pre> : null}</> }
        ]} />
      )}
    </>
  );
}

const TABS = [{ value: 'team', label: 'Team' }, { value: 'audit', label: 'Audit log' }];

const Team = () => {
  const [tab, setTab] = useState('team');
  return (
    <>
      <PageHeader title="Team and audit" subtitle="Who can use the platform panel, with which role, and everything they did." />
      <div className="page-content">
        <Tabs tabs={TABS} value={tab} onChange={setTab} label="Team sections" />
        {tab === 'team' ? <TeamList /> : <AuditLog />}
      </div>
    </>
  );
};

export default Team;
