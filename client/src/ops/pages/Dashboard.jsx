import React from 'react';
import { Link } from 'react-router-dom';
import { BsExclamationTriangle, BsChevronRight } from 'react-icons/bs';
import { useOpsData, formatRupiah, formatNumber } from '../opsUtils';
import { PageHeader, Stat, Notice, Loading, Badge } from '../ui';

const STATE_ORDER = [
  ['pending', 'Trial not started'], ['trial', 'Trial'], ['active', 'Active'], ['grace', 'Grace period'],
  ['readonly', 'Read-only'], ['suspended', 'Suspended'], ['closed', 'Closed']
];
const CHANNEL_LABEL = { whatsapp: 'WhatsApp', messenger: 'Messenger', instagram: 'Instagram' };

const Dashboard = () => {
  const { data, error, loaded } = useOpsData('/dashboard');

  return (
    <>
      <PageHeader title="Dashboard" subtitle="Every workspace on the platform at a glance." />
      <div className="page-content">
        <Notice tone="danger">{error}</Notice>
        {!loaded ? <Loading /> : data && (
          <>
            <section className="ops-section" aria-labelledby="ops-alerts-title">
              <h2 id="ops-alerts-title" style={{ fontSize: 15, margin: '0 0 8px' }}>Alerts</h2>
              {data.alerts.length === 0 ? (
                <div className="kn-muted">No alerts. Webhooks, Meta and Duitku look healthy.</div>
              ) : (
                <div className="ops-alerts">
                  {data.alerts.map((alert) => (
                    <Link key={alert.title} to={alert.link} className={`ops-alert ops-alert--${alert.level}`}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <BsExclamationTriangle aria-hidden="true" style={{ color: alert.level === 'danger' ? 'var(--z-danger)' : alert.level === 'warning' ? 'var(--z-warm)' : 'var(--z-cool)' }} />
                        {alert.title}
                      </span>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Badge tone={alert.level === 'danger' ? 'danger' : alert.level === 'warning' ? 'warm' : 'cool'}>{formatNumber(alert.count)}</Badge>
                        <BsChevronRight aria-hidden="true" />
                      </span>
                    </Link>
                  ))}
                </div>
              )}
            </section>

            <div className="ops-grid">
              <Stat label="Workspaces" value={formatNumber(data.workspaces.total)} meta={`${formatNumber(data.workspaces.byState.trial || 0)} in trial · ${formatNumber(data.workspaces.byState.active || 0)} active`} />
              <Stat
                label="Trial to deposit (30 days)"
                value={data.conversion.rate === null ? '—' : `${Math.round(data.conversion.rate * 100)}%`}
                meta={`${formatNumber(data.conversion.converted)} of ${formatNumber(data.conversion.trials)} trials deposited`}
              />
              <Stat label="Top-ups today" value={formatRupiah(data.topups.today.amount)} meta={`${formatNumber(data.topups.today.count)} paid`} />
              <Stat label="Top-ups, 30 days" value={formatRupiah(data.topups.last30d.amount)} meta={`${formatNumber(data.topups.last30d.count)} paid`} />
              <Stat label="Customer balances" value={formatRupiah(data.liability.total)} meta={`Money we owe in service · ${formatNumber(data.liability.wallets)} wallets`} />
              <Stat
                label="AI cost vs AI revenue (30 days)"
                value={`${formatRupiah(data.ai.cost)} / ${formatRupiah(data.ai.revenue)}`}
                meta={data.ai.costConfigured ? `${formatNumber(data.ai.tokens)} tokens at ${formatRupiah(data.ai.costPer1kTokens)} per 1K` : 'Set the cost per 1K tokens in Pricing to estimate the cost'}
              />
            </div>

            <div className="ops-grid ops-grid--2">
              <div className="z-card ops-card">
                <h3>Workspaces by state</h3>
                <dl className="ops-kv">
                  {STATE_ORDER.map(([key, label]) => (
                    <React.Fragment key={key}>
                      <dt>{label}</dt>
                      <dd><Link to={`/ops/workspaces?state=${key}`} className="kn-link" style={{ fontSize: 13 }}>{formatNumber(data.workspaces.byState[key] || 0)}</Link></dd>
                    </React.Fragment>
                  ))}
                </dl>
              </div>
              <div className="z-card ops-card">
                <h3>Connected channels</h3>
                <dl className="ops-kv">
                  {Object.keys(CHANNEL_LABEL).map((key) => (
                    <React.Fragment key={key}>
                      <dt>{CHANNEL_LABEL[key]}</dt>
                      <dd>{formatNumber(data.channels[key] || 0)}</dd>
                    </React.Fragment>
                  ))}
                </dl>
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
};

export default Dashboard;
