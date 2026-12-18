import React, { useState } from 'react';
import opsApi from '../opsApi';
import { useOps, useOpsData, can, formatDate, sentence } from '../opsUtils';
import { PageHeader, Table, Badge, Notice, Loading, ActionDialog } from '../ui';

const LEVEL_TONE = { info: 'cool', success: 'accent', warning: 'warm', danger: 'danger' };

function toInput(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const Announcements = () => {
  const { role } = useOps();
  const canEdit = can(role, 'announcementsWrite');
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState(null);
  const { data, error, loaded, reload } = useOpsData('/announcements');
  const workspaces = useOpsData(canEdit ? '/workspaces' : null, { limit: 200, sort: 'name' });

  const save = async (v, existing) => {
    const ids = v.workspaceIds.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
    const body = {
      title: v.title,
      body: v.body,
      level: v.level,
      audience: ids.length ? 'workspaces' : 'all',
      workspaceIds: ids,
      startsAt: v.startsAt ? new Date(v.startsAt).getTime() : null,
      endsAt: v.endsAt ? new Date(v.endsAt).getTime() : null
    };
    if (existing) await opsApi.put(`/announcements/${existing.id}`, body);
    else await opsApi.post('/announcements', body);
    setNotice({ tone: 'info', text: 'Announcement saved.' });
    reload();
  };

  const remove = async (a) => {
    try {
      await opsApi.delete(`/announcements/${a.id}`);
      reload();
    } catch (err) {
      setNotice({ tone: 'danger', text: err?.response?.data?.error || 'Could not delete' });
    }
  };

  const fields = (a) => [
    { name: 'title', label: 'Title', initial: a?.title || '' },
    { name: 'body', label: 'Text', type: 'textarea', initial: a?.body || '' },
    { name: 'level', label: 'Style', type: 'select', initial: a?.level || 'info', options: ['info', 'success', 'warning', 'danger'].map((l) => ({ value: l, label: sentence(l) })) },
    {
      name: 'workspaceIds', label: 'Only these workspace ids (empty = everyone)', type: 'textarea', initial: (a?.workspaceIds || []).join('\n'),
      help: workspaces.data?.workspaces?.length ? `For example ${workspaces.data.workspaces.slice(0, 2).map((w) => `${w.id} (${w.name})`).join(', ')}` : undefined
    },
    { name: 'startsAt', label: 'Show from', type: 'datetime-local', initial: toInput(a?.startsAt) },
    { name: 'endsAt', label: 'Show until', type: 'datetime-local', initial: toInput(a?.endsAt) }
  ];

  return (
    <>
      <PageHeader
        title="Announcements"
        subtitle="A banner at the top of the CRM for every workspace or chosen ones: maintenance, new features, Meta price changes."
        actions={canEdit ? <button type="button" className="btn btn-primary btn-sm" onClick={() => setDialog({})}>New announcement</button> : null}
      />
      <div className="page-content">
        <Notice tone="danger">{error}</Notice>
        <Notice tone={notice?.tone}>{notice?.text}</Notice>
        {!loaded ? <Loading /> : (
          <Table rows={data || []} rowKey={(a) => a.id} empty="No announcements" columns={[
            { key: 'title', label: 'Announcement', strong: true, render: (a) => <>{a.title}{a.body ? <div className="kn-small">{a.body}</div> : null}</> },
            { key: 'level', label: 'Style', render: (a) => <Badge tone={LEVEL_TONE[a.level]}>{sentence(a.level)}</Badge> },
            { key: 'audience', label: 'Who sees it', render: (a) => (a.audience === 'all' ? 'Everyone' : `${a.workspaceIds.length} workspace(s)`) },
            { key: 'window', label: 'When', render: (a) => <span className="kn-nowrap">{a.startsAt ? formatDate(a.startsAt) : 'Now'} → {a.endsAt ? formatDate(a.endsAt) : 'until removed'}</span> },
            { key: 'by', label: 'By', render: (a) => a.createdBy || '—' },
            { key: 'actions', label: '', render: (a) => (canEdit ? (
              <div className="ops-actions" style={{ flexWrap: 'nowrap' }}>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDialog({ existing: a })}>Edit</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => remove(a)}>Delete</button>
              </div>
            ) : null) }
          ]} />
        )}
      </div>
      {dialog && (
        <ActionDialog
          title={dialog.existing ? 'Edit announcement' : 'New announcement'}
          reason={false}
          confirmLabel="Save"
          fields={fields(dialog.existing)}
          onSubmit={(v) => save(v, dialog.existing)}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
};

export default Announcements;
