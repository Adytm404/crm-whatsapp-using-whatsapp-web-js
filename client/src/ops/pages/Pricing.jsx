import React, { useState } from 'react';
import opsApi from '../opsApi';
import { useOps, useOpsData, can, formatRupiah, formatDate, formatNumber } from '../opsUtils';
import { PageHeader, Tabs, Table, Badge, Notice, Loading, ActionDialog } from '../ui';

const METER_LABEL = { channel_day: 'Active channel, per day', ai_reply: 'AI reply', knowledge_import_page: 'Knowledge import, per page', broadcast_recipient: 'Broadcast recipient' };
const RULE_FIELDS = [
  ['trialDays', 'Trial length (days)'],
  ['graceDays', 'Grace period (days)'],
  ['minFirstTopup', 'Minimum first deposit (Rp)'],
  ['minTopup', 'Minimum top-up (Rp)'],
  ['approvalThreshold', 'Second-owner approval above (Rp)'],
  ['aiCostPer1kTokens', 'Our AI cost per 1K tokens (Rp)']
];
const QUOTA_FIELDS = [['aiReplies', 'Trial AI replies'], ['importPages', 'Trial import pages'], ['broadcastRecipients', 'Trial broadcast recipients'], ['channelsPerType', 'Trial channels per type']];

function toLocalInput(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function Prices({ data, owner, reload, setNotice }) {
  const [dialog, setDialog] = useState(null);
  // The row in force now for each meter: the latest one that has started.
  const current = {};
  for (const h of data.history) {
    if (h.effectiveFrom <= data.now && (!current[h.meter] || h.effectiveFrom > current[h.meter].effectiveFrom)) current[h.meter] = h;
  }
  return (
    <>
      <Table
        rows={data.meters.map((meter) => ({ meter, price: data.prices[meter] }))}
        rowKey={(r) => r.meter}
        columns={[
          { key: 'meter', label: 'Meter', strong: true, render: (r) => METER_LABEL[r.meter] || r.meter },
          { key: 'price', label: 'Price now', num: true, render: (r) => formatRupiah(r.price) },
          { key: 'actions', label: '', render: (r) => (owner ? <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDialog(r)}>Change price</button> : null) }
        ]}
      />
      <h3 style={{ fontSize: 15, margin: '16px 0 8px' }}>History</h3>
      <Table
        rows={data.history}
        rowKey={(h) => h.id}
        columns={[
          { key: 'meter', label: 'Meter', render: (h) => METER_LABEL[h.meter] || h.meter },
          { key: 'price', label: 'Price', num: true, render: (h) => formatRupiah(h.unitPrice) },
          { key: 'from', label: 'From', render: (h) => (h.effectiveFrom ? formatDate(h.effectiveFrom) : 'Launch') },
          { key: 'state', label: '', render: (h) => (current[h.meter]?.id === h.id ? <Badge tone="accent">Current</Badge> : h.effectiveFrom > data.now ? <Badge tone="cool">Scheduled</Badge> : null) }
        ]}
      />
      {dialog && (
        <ActionDialog
          title={`Change price: ${METER_LABEL[dialog.meter] || dialog.meter}`}
          message="The new price applies from the chosen moment on. Past usage keeps the price it was charged at."
          confirmLabel="Save price"
          fields={[
            { name: 'unitPrice', label: 'New price (Rp)', inputMode: 'numeric', initial: String(dialog.price) },
            { name: 'effectiveFrom', label: 'Starts at', type: 'datetime-local', initial: toLocalInput(data.now + 5 * 60 * 1000) }
          ]}
          onSubmit={async (v) => {
            await opsApi.post('/pricing/prices', { meter: dialog.meter, unitPrice: Number(v.unitPrice), effectiveFrom: v.effectiveFrom ? new Date(v.effectiveFrom).getTime() : undefined, reason: v.reason });
            setNotice({ tone: 'info', text: 'Price saved.' });
            reload();
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}

function Rules({ data, owner, reload, setNotice }) {
  const rules = data.rules;
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="z-card ops-card ops-section">
        <h3>Trial, deposits and approvals</h3>
        <dl className="ops-kv">
          {RULE_FIELDS.map(([key, label]) => (
            <React.Fragment key={key}>
              <dt>{label}</dt>
              <dd>{key === 'trialDays' || key === 'graceDays' ? formatNumber(rules[key]) : formatRupiah(rules[key])}</dd>
            </React.Fragment>
          ))}
          {QUOTA_FIELDS.map(([key, label]) => (
            <React.Fragment key={key}>
              <dt>{label}</dt>
              <dd>{formatNumber(rules.trialQuota[key])}</dd>
            </React.Fragment>
          ))}
          <dt>Team notifier webhook</dt><dd>{rules.notifierWebhookUrl || 'Not set'}</dd>
          <dt>Team e-mail</dt><dd>{rules.notifierEmail || 'Not set'}</dd>
        </dl>
        <p className="kn-small" style={{ margin: '12px 0 0' }}>New trial settings apply to trials that start from now on. {rules.updatedBy ? `Last changed by ${rules.updatedBy}, ${formatDate(rules.updatedAt)}.` : ''}</p>
        {owner && <button type="button" className="btn btn-secondary btn-sm" style={{ marginTop: 12 }} onClick={() => setOpen(true)}>Edit rules</button>}
      </div>
      {open && (
        <ActionDialog
          title="Edit pricing rules"
          confirmLabel="Save rules"
          fields={[
            ...RULE_FIELDS.map(([key, label]) => ({ name: key, label, inputMode: 'decimal', initial: String(rules[key]) })),
            ...QUOTA_FIELDS.map(([key, label]) => ({ name: `q_${key}`, label, inputMode: 'numeric', initial: String(rules.trialQuota[key]) })),
            { name: 'notifierWebhookUrl', label: 'Team notifier webhook (new leads, approvals, quality drops)', initial: rules.notifierWebhookUrl, placeholder: 'https://…' },
            { name: 'notifierEmail', label: 'Team e-mail (stored; no e-mail sender yet)', initial: rules.notifierEmail }
          ]}
          onSubmit={async (v) => {
            const body = { reason: v.reason, trialQuota: {} };
            for (const [key] of RULE_FIELDS) body[key] = v[key] === '' ? null : Number(v[key]);
            for (const [key] of QUOTA_FIELDS) body.trialQuota[key] = Number(v[`q_${key}`]);
            body.notifierWebhookUrl = v.notifierWebhookUrl.trim() || null;
            body.notifierEmail = v.notifierEmail.trim() || null;
            await opsApi.put('/pricing/rules', body);
            setNotice({ tone: 'info', text: 'Rules saved.' });
            reload();
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function Bonuses({ data, owner, reload, setNotice }) {
  const [dialog, setDialog] = useState(null);
  const save = async (path, method, body) => {
    await opsApi[method](path, body);
    setNotice({ tone: 'info', text: 'Saved.' });
    reload();
  };
  return (
    <>
      <h3 style={{ fontSize: 15, margin: '0 0 8px' }}>Top-up bonus rules</h3>
      <Table rows={data.bonusRules} rowKey={(r) => r.id} empty="No bonus rules" columns={[
        { key: 'min', label: 'Top-up from', strong: true, render: (r) => formatRupiah(r.minAmount) },
        { key: 'bonus', label: 'Bonus', render: (r) => [r.bonusPercent ? `${r.bonusPercent}%` : null, r.bonusAmount ? formatRupiah(r.bonusAmount) : null].filter(Boolean).join(' + ') },
        { key: 'active', label: 'State', render: (r) => (r.active ? <Badge tone="accent">Active</Badge> : <Badge>Off</Badge>) },
        { key: 'note', label: 'Note', render: (r) => r.note || '—' },
        { key: 'actions', label: '', render: (r) => (owner ? (
          <div className="ops-actions" style={{ flexWrap: 'nowrap' }}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => save(`/pricing/bonus-rules/${r.id}`, 'put', { ...r, active: !r.active })}>{r.active ? 'Turn off' : 'Turn on'}</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => save(`/pricing/bonus-rules/${r.id}`, 'delete')}>Remove</button>
          </div>
        ) : null) }
      ]} />
      {owner && <button type="button" className="btn btn-secondary btn-sm" style={{ margin: '12px 0 24px' }} onClick={() => setDialog('bonus')}>Add bonus rule</button>}

      <h3 style={{ fontSize: 15, margin: '0 0 8px' }}>Promo and referral codes</h3>
      <Table rows={data.promoCodes} rowKey={(p) => p.code} empty="No codes" columns={[
        { key: 'code', label: 'Code', strong: true, render: (p) => <code>{p.code}</code> },
        { key: 'value', label: 'Bonus', render: (p) => (p.kind === 'percent' ? `${p.value}% of the top-up` : formatRupiah(p.value)) },
        { key: 'uses', label: 'Used', num: true, render: (p) => `${formatNumber(p.usedCount)}${p.maxUses ? ` of ${formatNumber(p.maxUses)}` : ''}` },
        { key: 'expires', label: 'Expires', render: (p) => (p.expiresAt ? formatDate(p.expiresAt, false) : 'Never') },
        { key: 'active', label: 'State', render: (p) => (p.active ? <Badge tone="accent">Active</Badge> : <Badge>Off</Badge>) },
        { key: 'actions', label: '', render: (p) => (owner ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => save(`/pricing/promo-codes/${p.code}`, 'put', { ...p, active: !p.active })}>{p.active ? 'Turn off' : 'Turn on'}</button> : null) }
      ]} />
      {owner && <button type="button" className="btn btn-secondary btn-sm" style={{ marginTop: 12 }} onClick={() => setDialog('promo')}>Add code</button>}

      {dialog === 'bonus' && (
        <ActionDialog title="Add a top-up bonus rule" reason={false} confirmLabel="Add rule"
          fields={[
            { name: 'minAmount', label: 'For top-ups from (Rp)', inputMode: 'numeric', placeholder: '500000' },
            { name: 'bonusPercent', label: 'Bonus percent', inputMode: 'numeric', placeholder: '5' },
            { name: 'bonusAmount', label: 'Or a fixed bonus (Rp)', inputMode: 'numeric' },
            { name: 'note', label: 'Note' }
          ]}
          onSubmit={(v) => save('/pricing/bonus-rules', 'post', { minAmount: Number(v.minAmount), bonusPercent: v.bonusPercent === '' ? null : Number(v.bonusPercent), bonusAmount: v.bonusAmount === '' ? null : Number(v.bonusAmount), note: v.note })}
          onClose={() => setDialog(null)} />
      )}
      {dialog === 'promo' && (
        <ActionDialog title="Add a promo or referral code" reason={false} confirmLabel="Add code"
          fields={[
            { name: 'code', label: 'Code', placeholder: 'HEMAT10' },
            { name: 'kind', label: 'Bonus type', type: 'select', initial: 'amount', options: [{ value: 'amount', label: 'Fixed amount (Rp)' }, { value: 'percent', label: 'Percent of the top-up' }] },
            { name: 'value', label: 'Value', inputMode: 'numeric' },
            { name: 'maxUses', label: 'Max uses (empty = unlimited)', inputMode: 'numeric' },
            { name: 'expiresAt', label: 'Expires on', type: 'date' },
            { name: 'note', label: 'Note' }
          ]}
          onSubmit={(v) => save('/pricing/promo-codes', 'post', { code: v.code, kind: v.kind, value: Number(v.value), maxUses: v.maxUses === '' ? null : Number(v.maxUses), expiresAt: v.expiresAt ? new Date(`${v.expiresAt}T23:59:59+07:00`).getTime() : null, note: v.note })}
          onClose={() => setDialog(null)} />
      )}
    </>
  );
}

const TABS = [{ value: 'prices', label: 'Prices' }, { value: 'rules', label: 'Rules' }, { value: 'bonuses', label: 'Bonuses and codes' }];

const Pricing = () => {
  const { role } = useOps();
  const owner = can(role, 'pricingWrite');
  const [tab, setTab] = useState('prices');
  const [notice, setNotice] = useState(null);
  const { data, error, loaded, reload } = useOpsData('/pricing');

  return (
    <>
      <PageHeader title="Pricing" subtitle={owner ? 'Meter prices with history, trial and deposit rules, bonuses and promo codes.' : 'Read only. Only owners change prices.'} />
      <div className="page-content">
        <Tabs tabs={TABS} value={tab} onChange={setTab} label="Pricing sections" />
        <Notice tone="danger">{error}</Notice>
        <Notice tone={notice?.tone}>{notice?.text}</Notice>
        {!loaded ? <Loading /> : data && (
          <>
            {tab === 'prices' && <Prices data={data} owner={owner} reload={reload} setNotice={setNotice} />}
            {tab === 'rules' && <Rules data={data} owner={owner} reload={reload} setNotice={setNotice} />}
            {tab === 'bonuses' && <Bonuses data={data} owner={owner} reload={reload} setNotice={setNotice} />}
          </>
        )}
      </div>
    </>
  );
};

export default Pricing;
