import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import opsApi from '../opsApi';
import { useOps, useOpsData, can, formatDate, formatNumber, formatRupiah, sentence } from '../opsUtils';
import { PageHeader, Tabs, Table, Badge, Notice, Loading, ActionDialog } from '../ui';

const RATING_TONE = { GREEN: 'accent', YELLOW: 'warm', RED: 'danger' };

function WorkspaceLink({ id, name }) {
  return <Link to={`/ops/workspaces/${id}`} className="kn-link" style={{ fontSize: 13 }}>{name || id}</Link>;
}

function Flag({ on }) {
  return on ? <Badge tone="warm">Check</Badge> : null;
}

const Quality = () => {
  const { role } = useOps();
  const canAct = can(role, 'workspaceActions');
  const [tab, setTab] = useState('channels');
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState(null);
  const { data, error, loaded, reload } = useOpsData('/quality');
  const paused = new Set((data?.broadcastsPaused || []).map((p) => p.workspaceId));

  const actions = (workspaceId, name) => (canAct ? (
    <div className="ops-actions" style={{ flexWrap: 'nowrap' }}>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDialog({ kind: paused.has(workspaceId) ? 'resume' : 'pause', workspaceId, name })}>
        {paused.has(workspaceId) ? 'Resume broadcasts' : 'Pause broadcasts'}
      </button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDialog({ kind: 'suspend', workspaceId, name })}>Suspend</button>
    </div>
  ) : null);

  const tabs = data ? [
    { value: 'channels', label: 'Numbers', count: data.channels.filter((c) => c.flagged).length },
    { value: 'optout', label: 'Opt-outs', count: data.optOut.filter((r) => r.flagged).length },
    { value: 'broadcasts', label: 'Broadcast volume', count: data.broadcasts.filter((r) => r.flagged).length },
    { value: 'ai', label: 'AI cost', count: data.ai.filter((r) => r.flagged).length },
    { value: 'paused', label: 'Paused broadcasts', count: data.broadcastsPaused.length }
  ] : [];

  return (
    <>
      <PageHeader title="Quality" subtitle="Signals to act on before Meta does: quality ratings, limits, opt-outs, broadcast volume and AI spend." />
      <div className="page-content">
        <Notice tone="danger">{error}</Notice>
        <Notice tone={notice?.tone}>{notice?.text}</Notice>
        {!loaded ? <Loading /> : data && (
          <>
            <Tabs tabs={tabs} value={tab} onChange={setTab} label="Quality signals" />
            {tab === 'channels' && (
              <>
                <Table rows={data.channels} rowKey={(c) => c.deviceId} empty="No WhatsApp numbers connected" columns={[
                  { key: 'name', label: 'Number', strong: true, render: (c) => <>{c.name}<div className="kn-small">{c.phone || c.deviceId}</div></> },
                  { key: 'ws', label: 'Workspace', render: (c) => <WorkspaceLink id={c.workspaceId} name={c.workspaceName} /> },
                  { key: 'rating', label: 'Quality', render: (c) => (c.qualityRating ? <Badge tone={RATING_TONE[c.qualityRating] || ''}>{sentence(c.qualityRating.toLowerCase())}</Badge> : '—') },
                  { key: 'limit', label: 'Messaging limit', render: (c) => (c.messagingLimit ? sentence(String(c.messagingLimit).toLowerCase()) : '—') },
                  { key: 'changes', label: 'Changes, 30 days', num: true, render: (c) => formatNumber(c.changes) },
                  { key: 'flag', label: '', render: (c) => <Flag on={c.flagged} /> },
                  { key: 'actions', label: '', render: (c) => (c.flagged ? actions(c.workspaceId, c.workspaceName) : null) }
                ]} />
                <h3 style={{ fontSize: 15, margin: '16px 0 8px' }}>Recent changes</h3>
                <Table rows={data.events} rowKey={(e) => e.id} empty="No changes in the last 30 days" columns={[
                  { key: 'when', label: 'When', render: (e) => <span className="kn-nowrap">{formatDate(e.createdAt)}</span> },
                  { key: 'number', label: 'Number', render: (e) => e.deviceName || e.deviceId },
                  { key: 'ws', label: 'Workspace', render: (e) => <WorkspaceLink id={e.workspaceId} name={e.workspaceName} /> },
                  { key: 'field', label: 'What', render: (e) => sentence(e.field) },
                  { key: 'change', label: 'Change', render: (e) => `${e.oldValue} → ${e.newValue}` }
                ]} />
              </>
            )}
            {tab === 'optout' && (
              <Table rows={data.optOut} rowKey={(r) => r.workspaceId} empty="No chats yet" columns={[
                { key: 'ws', label: 'Workspace', strong: true, render: (r) => <WorkspaceLink id={r.workspaceId} name={r.workspaceName} /> },
                { key: 'chats', label: 'Chats', num: true, render: (r) => formatNumber(r.chats) },
                { key: 'out', label: 'Opted out', num: true, render: (r) => formatNumber(r.optedOut) },
                { key: 'out30', label: 'Last 30 days', num: true, render: (r) => formatNumber(r.optedOut30d) },
                { key: 'rate', label: 'Rate', num: true, render: (r) => `${(r.rate * 100).toFixed(1)}%` },
                { key: 'flag', label: '', render: (r) => <Flag on={r.flagged} /> },
                { key: 'actions', label: '', render: (r) => (r.flagged ? actions(r.workspaceId, r.workspaceName) : null) }
              ]} />
            )}
            {tab === 'broadcasts' && (
              <Table rows={data.broadcasts} rowKey={(r) => r.workspaceId} empty="No broadcasts in the last 5 weeks" columns={[
                { key: 'ws', label: 'Workspace', strong: true, render: (r) => <WorkspaceLink id={r.workspaceId} name={r.workspaceName} /> },
                { key: 'last7', label: 'Recipients, 7 days', num: true, render: (r) => formatNumber(r.last7) },
                { key: 'base', label: 'Usual week', num: true, render: (r) => formatNumber(r.weeklyBaseline) },
                { key: 'ratio', label: 'Ratio', num: true, render: (r) => (r.ratio === null ? '—' : `${r.ratio.toFixed(1)}×`) },
                { key: 'flag', label: '', render: (r) => <Flag on={r.flagged} /> },
                { key: 'actions', label: '', render: (r) => actions(r.workspaceId, r.workspaceName) }
              ]} />
            )}
            {tab === 'ai' && (
              <Table rows={data.ai} rowKey={(r) => r.workspaceId} empty="No AI usage in the last 8 days" columns={[
                { key: 'ws', label: 'Workspace', strong: true, render: (r) => <WorkspaceLink id={r.workspaceId} name={r.workspaceName} /> },
                { key: 'today', label: 'Tokens today', num: true, render: (r) => formatNumber(r.tokensToday) },
                { key: 'avg', label: 'Daily average', num: true, render: (r) => formatNumber(r.dailyAverage) },
                { key: 'ratio', label: 'Ratio', num: true, render: (r) => (r.ratio === null ? '—' : `${r.ratio.toFixed(1)}×`) },
                { key: 'cost', label: 'Our cost today', num: true, render: (r) => formatRupiah(r.costToday) },
                { key: 'flag', label: '', render: (r) => <Flag on={r.flagged} /> }
              ]} />
            )}
            {tab === 'paused' && (
              <Table rows={data.broadcastsPaused} rowKey={(r) => r.workspaceId} empty="No workspace has broadcasts paused" columns={[
                { key: 'ws', label: 'Workspace', strong: true, render: (r) => <WorkspaceLink id={r.workspaceId} name={r.workspaceName} /> },
                { key: 'by', label: 'Paused by', render: (r) => r.updatedBy || '—' },
                { key: 'when', label: 'Since', render: (r) => formatDate(r.updatedAt) },
                { key: 'actions', label: '', render: (r) => actions(r.workspaceId, r.workspaceName) }
              ]} />
            )}
          </>
        )}
      </div>
      {dialog && (
        <ActionDialog
          title={{ pause: 'Pause broadcasts', resume: 'Resume broadcasts', suspend: 'Suspend workspace' }[dialog.kind]}
          message={{
            pause: `${dialog.name}: new and scheduled broadcasts stop until resumed. The inbox and the AI keep working.`,
            resume: `${dialog.name}: broadcasts work again.`,
            suspend: `${dialog.name}: sending, AI, automations and broadcasts stop. Data and sign-in stay.`
          }[dialog.kind]}
          danger={dialog.kind !== 'resume'}
          confirmLabel={{ pause: 'Pause broadcasts', resume: 'Resume', suspend: 'Suspend' }[dialog.kind]}
          onSubmit={async (v) => {
            if (dialog.kind === 'suspend') await opsApi.post(`/workspaces/${dialog.workspaceId}/suspend`, { reason: v.reason });
            else await opsApi.put(`/workspaces/${dialog.workspaceId}/flags/broadcasts`, { enabled: dialog.kind === 'resume' ? null : false, reason: v.reason });
            setNotice({ tone: 'info', text: 'Done.' });
            reload();
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
};

export default Quality;
