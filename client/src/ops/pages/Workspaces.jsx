import React, { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { BsSearch } from 'react-icons/bs';
import { useOpsData, formatRupiah, formatDate, formatNumber } from '../opsUtils';
import { PageHeader, Table, StateBadge, Notice, Loading } from '../ui';

const STATES = [
  ['', 'All states'], ['pending', 'Trial not started'], ['trial', 'Trial'], ['active', 'Active'], ['low_balance', 'Low balance'],
  ['grace', 'Grace period'], ['readonly', 'Read-only'], ['suspended', 'Suspended'], ['closed', 'Closed']
];
const SORTS = [['created', 'Newest'], ['name', 'Name'], ['balance', 'Balance'], ['usage', 'Usage, 30 days'], ['trial_end', 'Trial ends']];
const PAGE = 50;

const Workspaces = () => {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') || '';
  const state = params.get('state') || '';
  const sort = params.get('sort') || 'created';
  const offset = Number(params.get('offset')) || 0;
  const [draft, setDraft] = useState(q);
  const { data, error, loaded } = useOpsData('/workspaces', { q, state, sort, offset, limit: PAGE });

  const update = (patch) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (!('offset' in patch)) next.delete('offset');
    setParams(next, { replace: true });
  };

  const columns = [
    { key: 'name', label: 'Workspace', strong: true, render: (w) => <>{w.name}<div className="kn-small">{w.adminEmail || 'No admin'}</div></> },
    { key: 'state', label: 'State', render: (w) => <StateBadge state={w.state} status={w.status} /> },
    { key: 'channels', label: 'Channels', num: true, render: (w) => formatNumber(w.channels) },
    { key: 'users', label: 'Users', num: true, render: (w) => formatNumber(w.users) },
    { key: 'balance', label: 'Balance', num: true, render: (w) => formatRupiah(w.balance) },
    { key: 'usage', label: 'Usage, 30 days', num: true, render: (w) => formatRupiah(w.usage30d) },
    { key: 'trial', label: 'Trial ends', render: (w) => <span className="kn-nowrap">{w.trialEndsAt ? formatDate(w.trialEndsAt, false) : '—'}</span> },
    { key: 'created', label: 'Signed up', render: (w) => <span className="kn-nowrap">{formatDate(w.createdAt, false)}</span> }
  ];

  return (
    <>
      <PageHeader title="Workspaces" subtitle="Search by business, admin e-mail, phone number, Page, WABA or Instagram id." />
      <div className="page-content">
        <form className="kn-toolbar" onSubmit={(e) => { e.preventDefault(); update({ q: draft.trim() }); }} role="search">
          <input aria-label="Search workspaces" className="input-field kn-search" type="search" placeholder="Name, e-mail, phone, WABA…" value={draft} onChange={(e) => setDraft(e.target.value)} />
          <button type="submit" className="btn btn-secondary btn-sm"><BsSearch aria-hidden="true" /> Search</button>
          <select className="input-field" aria-label="Filter by state" value={state} onChange={(e) => update({ state: e.target.value })} style={{ width: 'auto' }}>
            {STATES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <select className="input-field" aria-label="Sort" value={sort} onChange={(e) => update({ sort: e.target.value })} style={{ width: 'auto' }}>
            {SORTS.map(([value, label]) => <option key={value} value={value}>Sort: {label}</option>)}
          </select>
        </form>
        <Notice tone="danger">{error}</Notice>
        {!loaded ? <Loading /> : (
          <>
            <Table columns={columns} rows={data?.workspaces || []} rowKey={(w) => w.id} onRowClick={(w) => navigate(`/ops/workspaces/${w.id}`)} empty="No workspaces match" />
            <div className="kn-toolbar kn-toolbar--between" style={{ marginTop: 12 }}>
              <span className="kn-muted">{offset + 1}–{offset + (data?.workspaces?.length || 0)}</span>
              <div className="ops-actions">
                <button type="button" className="btn btn-secondary btn-sm" disabled={offset === 0} onClick={() => update({ offset: String(Math.max(0, offset - PAGE)) })}>Previous</button>
                <button type="button" className="btn btn-secondary btn-sm" disabled={!data?.hasMore} onClick={() => update({ offset: String(offset + PAGE) })}>Next</button>
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
};

export default Workspaces;
