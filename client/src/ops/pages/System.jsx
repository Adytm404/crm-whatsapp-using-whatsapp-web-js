// Ops P13 (owner): versions, scheduled jobs, recent processing errors, and the
// whole-database backups that used to live in the customer Settings page.
import React, { useState } from 'react';
import { BsDownload, BsUpload, BsArrowRepeat } from 'react-icons/bs';
import opsApi, { errorText } from '../opsApi';
import { useOpsData, formatDate, formatNumber, sentence, downloadBlob, filenameFrom } from '../opsUtils';
import { PageHeader, Tabs, Table, Badge, Notice, Loading, ActionDialog } from '../ui';

function formatBytes(bytes) {
  const size = Number(bytes) || 0;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function duration(seconds) {
  const s = Number(seconds) || 0;
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`;
}

function Status({ data, reload }) {
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const billing = data.jobs.billing;
  const pipeline = data.jobs.pipeline;
  const backup = data.jobs.backup;
  const reconcile = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await opsApi.post('/system/jobs/reconcile');
      setNotice({ tone: 'info', text: `Checked ${res.data.checked}, credited ${res.data.credited}, expired ${res.data.expired}.` });
      reload();
    } catch (err) {
      setNotice({ tone: 'danger', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Notice tone={notice?.tone}>{notice?.text}</Notice>
      <div className="ops-grid ops-grid--2">
        <div className="z-card ops-card">
          <h3>Server</h3>
          <dl className="ops-kv">
            <dt>Version</dt><dd>{data.version || '—'}{data.commit ? ` (${String(data.commit).slice(0, 8)})` : ''}</dd>
            <dt>Node.js</dt><dd>{data.node}</dd>
            <dt>Up for</dt><dd>{duration(data.uptimeSeconds)} (since {formatDate(data.startedAt)})</dd>
            <dt>Memory</dt><dd>{formatNumber(data.memoryMb)} MB</dd>
            <dt>Schema</dt><dd>{data.migrations.map((m) => m.name).join(', ')}</dd>
          </dl>
        </div>
        <div className="z-card ops-card">
          <h3>Billing jobs</h3>
          <dl className="ops-kv">
            <dt>Scheduler</dt><dd>{billing.running ? <Badge tone="accent">Running</Badge> : <Badge tone="warm">Off</Badge>}</dd>
            <dt>Last sweep</dt><dd>{formatDate(billing.lastSweepAt)}</dd>
            <dt>Channel meter</dt><dd>{billing.lastMeterDay ? `${billing.lastMeterDay}, at ${formatDate(billing.lastMeterAt)}` : '—'}</dd>
            <dt>Duitku reconciliation</dt><dd>{formatDate(billing.lastReconcileAt)}{billing.lastReconcile ? ` · checked ${billing.lastReconcile.checked}` : ''}</dd>
            {billing.lastError && <><dt>Last error</dt><dd className="text-danger">{billing.lastError} ({formatDate(billing.lastErrorAt)})</dd></>}
          </dl>
          <button type="button" className="btn btn-secondary btn-sm" style={{ marginTop: 12 }} onClick={reconcile} disabled={busy}><BsArrowRepeat aria-hidden="true" /> {busy ? 'Checking…' : 'Reconcile pending top-ups now'}</button>
        </div>
        <div className="z-card ops-card">
          <h3>Pipeline sorting</h3>
          <dl className="ops-kv">
            <dt>Scheduler</dt><dd>{pipeline.running ? <Badge tone="accent">Running</Badge> : <Badge tone="warm">Off</Badge>}{pipeline.isRunning ? <> <Badge tone="cool">Working now</Badge></> : null}</dd>
            <dt>Last run</dt><dd>{formatDate(pipeline.lastRunAt)}</dd>
            <dt>Next run</dt><dd>{formatDate(pipeline.nextRunAt)}</dd>
          </dl>
        </div>
        <div className="z-card ops-card">
          <h3>Backups</h3>
          <dl className="ops-kv">
            <dt>Daily backup</dt><dd>{backup.enabled ? `On, ${backup.scheduleTime} ${backup.timezone}` : 'Off'}</dd>
            <dt>Last backup</dt><dd>{formatDate(backup.lastRunAt)}</dd>
            <dt>Files kept</dt><dd>{formatNumber(backup.files)}</dd>
          </dl>
        </div>
      </div>
    </>
  );
}

function Errors() {
  const [source, setSource] = useState('');
  const [open, setOpen] = useState(null);
  const { data, error, loaded } = useOpsData('/system', { source, limit: 200 });
  return (
    <>
      <div className="kn-toolbar">
        <div className="seg" role="group" aria-label="Source">
          {['', 'webhook', 'meta', 'duitku', 'notifier'].map((s) => (
            <button key={s || 'all'} type="button" className="seg-btn" aria-pressed={source === s} onClick={() => setSource(s)}>{s ? sentence(s) : 'All'}</button>
          ))}
        </div>
      </div>
      <Notice tone="danger">{error}</Notice>
      {!loaded ? <Loading /> : (
        <Table rows={data?.errors || []} rowKey={(e) => e.id} empty="No errors recorded" onRowClick={(e) => setOpen(open === e.id ? null : e.id)} columns={[
          { key: 'when', label: 'When', render: (e) => <span className="kn-nowrap">{formatDate(e.createdAt)}</span> },
          { key: 'source', label: 'Source', render: (e) => <Badge tone={e.level === 'error' ? 'danger' : 'warm'}>{sentence(e.source)}</Badge> },
          { key: 'message', label: 'Message', render: (e) => <>{e.message}{open === e.id && e.detail ? <pre className="ops-pre" style={{ marginTop: 6 }}>{e.detail}</pre> : null}</> },
          { key: 'ws', label: 'Workspace', render: (e) => e.workspaceName || '—' }
        ]} />
      )}
    </>
  );
}

function Backups() {
  const files = useOpsData('/system/backups/files');
  const settings = useOpsData('/system/backups/settings');
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState('');
  const [dialog, setDialog] = useState(null);
  const [restoreFile, setRestoreFile] = useState(null);

  const run = async (label, fn, okText) => {
    setBusy(label);
    setNotice(null);
    try {
      await fn();
      if (okText) setNotice({ tone: 'info', text: okText });
      files.reload();
      settings.reload();
    } catch (err) {
      setNotice({ tone: 'danger', text: errorText(err) });
    } finally {
      setBusy('');
    }
  };
  const download = (filename) => run(`dl:${filename}`, async () => {
    const res = await opsApi.get(`/system/backups/files/${encodeURIComponent(filename)}`, { responseType: 'blob' });
    downloadBlob(res.data, filename);
  });
  const exportNow = () => run('export', async () => {
    const res = await opsApi.get('/system/backups/export', { responseType: 'blob' });
    downloadBlob(res.data, filenameFrom(res, `crm-backup-${Date.now()}.sql`));
  });

  return (
    <>
      <Notice tone={notice?.tone}>{notice?.text}</Notice>
      <div className="ops-grid ops-grid--2">
        <div className="z-card ops-card">
          <h3>Whole-database backup</h3>
          <p className="kn-muted" style={{ marginTop: 0 }}>A SQL dump of every workspace (secrets stay encrypted). The audit log is not part of it and is never replaced by a restore.</p>
          <div className="ops-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={exportNow} disabled={busy === 'export'}><BsDownload aria-hidden="true" /> {busy === 'export' ? 'Exporting…' : 'Download SQL backup'}</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => run('local', () => opsApi.post('/system/backups/local-run'), 'Backup file created.')} disabled={busy === 'local'}><BsArrowRepeat aria-hidden="true" /> {busy === 'local' ? 'Creating…' : 'Run backup now'}</button>
          </div>
          <div className="input-group" style={{ marginTop: 16 }}>
            <label className="input-label" htmlFor="ops-restore">Restore from a SQL backup</label>
            <input id="ops-restore" type="file" accept=".sql" className="input-field" onChange={(e) => setRestoreFile(e.target.files?.[0] || null)} />
          </div>
          <button type="button" className="btn btn-danger btn-sm" disabled={!restoreFile || busy === 'restore'} onClick={() => setDialog('restore')}><BsUpload aria-hidden="true" /> Restore</button>
        </div>
        <div className="z-card ops-card">
          <h3>Daily backup</h3>
          {!settings.loaded ? <Loading /> : settings.data && (
            <>
              <dl className="ops-kv">
                <dt>Scheduler</dt><dd>{settings.data.localEnabled ? <Badge tone="accent">On</Badge> : <Badge>Off</Badge>}</dd>
                <dt>Time</dt><dd>{settings.data.scheduleTime} ({settings.data.timezone})</dd>
                <dt>Keep</dt><dd>{settings.data.retentionCount} files</dd>
                <dt>Last backup</dt><dd>{formatDate(settings.data.lastLocalBackupAt)}</dd>
              </dl>
              <button type="button" className="btn btn-secondary btn-sm" style={{ marginTop: 12 }} onClick={() => setDialog('schedule')}>Change schedule</button>
            </>
          )}
        </div>
      </div>
      <h3 style={{ fontSize: 15, margin: '0 0 8px' }}>Backup files</h3>
      <Notice tone="danger">{files.error}</Notice>
      {!files.loaded ? <Loading /> : (
        <Table rows={files.data || []} rowKey={(f) => f.filename} empty="No backup files yet" columns={[
          { key: 'name', label: 'File', strong: true, render: (f) => f.filename },
          { key: 'when', label: 'Created', render: (f) => formatDate(f.updatedAt) },
          { key: 'size', label: 'Size', num: true, render: (f) => formatBytes(f.size) },
          { key: 'dl', label: '', render: (f) => <button type="button" className="btn btn-ghost btn-sm" onClick={() => download(f.filename)} disabled={busy === `dl:${f.filename}`}><BsDownload aria-hidden="true" /> Download</button> }
        ]} />
      )}
      {dialog === 'restore' && (
        <ActionDialog title="Restore the whole database" danger confirmLabel="Restore"
          message={`This replaces the data of every workspace with ${restoreFile?.name}. Make a backup first. It cannot be undone.`}
          onSubmit={async (v) => {
            const form = new FormData();
            form.append('file', restoreFile);
            form.append('reason', v.reason);
            await opsApi.post('/system/backups/restore', form, { headers: { 'Content-Type': 'multipart/form-data' } });
            setRestoreFile(null);
            setNotice({ tone: 'info', text: 'Restore complete.' });
            files.reload();
          }}
          onClose={() => setDialog(null)} />
      )}
      {dialog === 'schedule' && settings.data && (
        <ActionDialog title="Daily backup schedule" reason={false} confirmLabel="Save"
          fields={[
            { name: 'localEnabled', label: 'Daily backup', type: 'select', initial: settings.data.localEnabled ? 'on' : 'off', options: [{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }] },
            { name: 'scheduleTime', label: 'Time', type: 'time', initial: settings.data.scheduleTime },
            { name: 'retentionCount', label: 'Files to keep', inputMode: 'numeric', initial: String(settings.data.retentionCount) }
          ]}
          onSubmit={async (v) => {
            await opsApi.put('/system/backups/settings', { localEnabled: v.localEnabled === 'on', scheduleTime: v.scheduleTime, retentionCount: Number(v.retentionCount) });
            settings.reload();
          }}
          onClose={() => setDialog(null)} />
      )}
    </>
  );
}

const TABS = [{ value: 'status', label: 'Status' }, { value: 'errors', label: 'Recent errors' }, { value: 'backups', label: 'Backups' }];

const System = () => {
  const [tab, setTab] = useState('status');
  const { data, error, loaded, reload } = useOpsData('/system', { limit: 20 });
  return (
    <>
      <PageHeader title="System" subtitle="Jobs, processing errors and backups. Owners only." />
      <div className="page-content">
        <Tabs tabs={TABS} value={tab} onChange={setTab} label="System sections" />
        {tab === 'status' && (!loaded ? <Loading /> : <><Notice tone="danger">{error}</Notice>{data && <Status data={data} reload={reload} />}</>)}
        {tab === 'errors' && <Errors />}
        {tab === 'backups' && <Backups />}
      </div>
    </>
  );
};

export default System;
