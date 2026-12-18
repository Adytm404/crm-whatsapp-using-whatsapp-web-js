import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { BsClipboard } from 'react-icons/bs';
import opsApi from '../opsApi';
import { useOps, useOpsData, can, formatDate, sentence } from '../opsUtils';
import { PageHeader, Table, Badge, Notice, Loading, ActionDialog } from '../ui';

const STATUSES = ['new', 'contacted', 'trial', 'converted', 'lost'];
const STATUS_TONE = { new: 'cool', contacted: 'warm', trial: 'accent', converted: 'accent', lost: '' };

const Leads = () => {
  const { role } = useOps();
  const canEdit = can(role, 'leadsWrite');
  const [status, setStatus] = useState('');
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState(null);
  const [invite, setInvite] = useState(null);
  const { data, error, loaded, reload } = useOpsData('/leads', { status });

  return (
    <>
      <PageHeader
        title="Leads"
        subtitle={'Requests from the landing page ("Minta akses") and leads the team adds.'}
        actions={canEdit ? <button type="button" className="btn btn-primary btn-sm" onClick={() => setDialog({ mode: 'add' })}>Add lead</button> : null}
      />
      <div className="page-content">
        <div className="kn-toolbar">
          <div className="seg" role="group" aria-label="Lead status">
            {['', ...STATUSES].map((s) => (
              <button key={s || 'all'} type="button" className="seg-btn" aria-pressed={status === s} onClick={() => setStatus(s)}>{s ? sentence(s) : 'All'}</button>
            ))}
          </div>
        </div>
        <Notice tone="danger">{error}</Notice>
        <Notice tone={notice?.tone}>{notice?.text}</Notice>
        {invite && (
          <div className="z-card ops-card ops-section">
            <h3>Workspace created for {invite.email}</h3>
            <p className="kn-muted" style={{ marginTop: 0 }}>Send this one-time link so the admin sets their password (valid 7 days). No e-mail sender is set up.</p>
            <div className="ops-pre" style={{ marginBottom: 8 }}>{invite.link}</div>
            <div className="ops-actions">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => navigator.clipboard?.writeText(invite.link)}><BsClipboard aria-hidden="true" /> Copy link</button>
              <Link to={`/ops/workspaces/${invite.workspaceId}`} className="btn btn-ghost btn-sm">Open workspace</Link>
            </div>
          </div>
        )}
        {!loaded ? <Loading /> : (
          <Table
            rows={data || []}
            rowKey={(l) => l.id}
            empty="No leads"
            columns={[
              { key: 'when', label: 'Received', render: (l) => <span className="kn-nowrap">{formatDate(l.createdAt)}</span> },
              { key: 'who', label: 'Lead', strong: true, render: (l) => <>{l.business || l.name}<div className="kn-small">{[l.name && l.business ? l.name : null, l.phone, l.email].filter(Boolean).join(' · ')}</div></> },
              { key: 'source', label: 'Source', render: (l) => sentence(l.source || '—') },
              { key: 'message', label: 'Message and notes', render: (l) => <>{l.message || '—'}{l.notes ? <div className="kn-small">Note: {l.notes}</div> : null}</> },
              { key: 'status', label: 'Status', render: (l) => <Badge tone={STATUS_TONE[l.status]}>{sentence(l.status)}</Badge> },
              {
                key: 'actions', label: '', render: (l) => (l.workspaceId ? (
                  <Link to={`/ops/workspaces/${l.workspaceId}`} className="kn-link" style={{ fontSize: 13 }}>{l.workspaceName || 'Workspace'}</Link>
                ) : canEdit ? (
                  <div className="ops-actions" style={{ flexWrap: 'nowrap' }}>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDialog({ mode: 'edit', lead: l })}>Update</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDialog({ mode: 'convert', lead: l })}>Create workspace</button>
                  </div>
                ) : null)
              }
            ]}
          />
        )}
      </div>
      {dialog?.mode === 'add' && (
        <ActionDialog title="Add a lead" reason={false} confirmLabel="Add lead"
          fields={[
            { name: 'name', label: 'Name' }, { name: 'business', label: 'Business' }, { name: 'phone', label: 'WhatsApp number', inputMode: 'tel' },
            { name: 'email', label: 'E-mail', type: 'email' }, { name: 'source', label: 'Source', initial: 'team', placeholder: 'whatsapp, referral, event…' },
            { name: 'notes', label: 'Notes', type: 'textarea' }
          ]}
          onSubmit={async (v) => { await opsApi.post('/leads', v); setNotice({ tone: 'info', text: 'Lead added.' }); reload(); }}
          onClose={() => setDialog(null)} />
      )}
      {dialog?.mode === 'edit' && (
        <ActionDialog title={`Update ${dialog.lead.business || dialog.lead.name}`} reason={false} confirmLabel="Save"
          fields={[
            { name: 'status', label: 'Status', type: 'select', initial: dialog.lead.status, options: STATUSES.filter((s) => s !== 'converted').map((s) => ({ value: s, label: sentence(s) })) },
            { name: 'notes', label: 'Notes', type: 'textarea', initial: dialog.lead.notes }
          ]}
          onSubmit={async (v) => { await opsApi.put(`/leads/${dialog.lead.id}`, v); reload(); }}
          onClose={() => setDialog(null)} />
      )}
      {dialog?.mode === 'convert' && (
        <ActionDialog title="Create a workspace from this lead" reason={false} confirmLabel="Create workspace"
          message="Creates the workspace and an admin account, and gives you a one-time link for the admin to set a password."
          fields={[
            { name: 'businessName', label: 'Business name', initial: dialog.lead.business || dialog.lead.name },
            { name: 'name', label: 'Admin name', initial: dialog.lead.name },
            { name: 'email', label: 'Admin e-mail', type: 'email', initial: dialog.lead.email }
          ]}
          onSubmit={async (v) => {
            const res = await opsApi.post(`/leads/${dialog.lead.id}/convert`, v);
            setInvite({ email: res.data.user.email, link: res.data.link.link, workspaceId: res.data.workspace.id });
            reload();
          }}
          onClose={() => setDialog(null)} />
      )}
    </>
  );
};

export default Leads;
