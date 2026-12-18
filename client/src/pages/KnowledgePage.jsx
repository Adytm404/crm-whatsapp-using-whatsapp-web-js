import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BsList, BsPlusLg, BsPencilSquare, BsTrash, BsSearch, BsUpload, BsCheck2, BsX, BsBook, BsQuestionCircle,
  BsFileEarmarkText, BsCloudUpload
} from 'react-icons/bs';
import api from '../services/api';
import socket from '../services/socket';
import { isAdmin } from '../services/currentUser';
import Modal from '../components/Modal';
import { NeedsDepositTag } from '../components/BillingLock';
import { useFeatureGate } from '../services/billing';
import '../styles/knowledge.css';

const PRICE_FIELDS = new Set(['price', 'cost', 'free_shipping_min']);
const MAX_UPLOAD = 20 * 1024 * 1024;
const ACCEPT = '.pdf,.xlsx,.csv,.docx,.txt,.md';

const STATUS_LABEL = { new: 'New', changed: 'Changed', conflict: 'Conflict', incomplete: 'Needs info', duplicate: 'Already exists' };
const STATUS_TONE = { new: 'accent', changed: 'cool', conflict: 'danger', incomplete: 'warm', duplicate: '' };
const DECISION_LABEL = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', published: 'Published' };
const JOB_LABEL = { processing: 'Processing', needs_mapping: 'Confirm columns', review: 'Ready for review', published: 'Published', failed: 'Failed' };
const ORIGIN_LABEL = { import: 'From an import', conflict: 'Conflict', chat: 'From chats' };

function errorText(error, fallback) {
  return error?.response?.data?.error || error?.message || fallback;
}

function formatRp(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value ?? '');
  return `Rp${n.toLocaleString('id-ID')}`;
}

function formatValue(key, value) {
  if (value === null || value === undefined || value === '') return '';
  return PRICE_FIELDS.has(key) ? formatRp(value) : String(value);
}

function fieldsSummary(fields = {}, max = 4) {
  return Object.entries(fields || {})
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .slice(0, max)
    .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${formatValue(k, v)}`)
    .join(' · ');
}

function formatDate(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return '';
  }
}

function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function confidenceLabel(value) {
  const n = Number(value);
  if (n >= 0.8) return 'High';
  if (n >= 0.5) return 'Medium';
  return 'Low';
}

// Field list of a type: [{ key, required, oneOf }]
function typeFields(typeDef) {
  if (!typeDef) return [{ key: 'content', required: true }];
  const out = [];
  for (const requirement of typeDef.required || []) {
    if (Array.isArray(requirement)) requirement.forEach((key) => out.push({ key, required: true, oneOf: requirement }));
    else out.push({ key: requirement, required: true });
  }
  for (const key of typeDef.optional || []) out.push({ key, required: false });
  return out;
}

function humanField(key) {
  const text = String(key || '').replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// ---------- Entry / item editor ----------

const EntryEditor = ({ title, initial, types, collections, showCollection, onCancel, onSave }) => {
  const [form, setForm] = useState(() => ({
    collectionId: initial.collectionId || collections[0]?.id || '',
    type: initial.type || 'note',
    title: initial.title || '',
    fields: { ...(initial.fields || {}) },
    body: initial.body || ''
  }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const typeDef = types.find((t) => t.type === form.type);
  const fieldList = useMemo(() => {
    const list = typeFields(typeDef);
    const known = new Set(list.map((f) => f.key));
    Object.keys(form.fields).forEach((key) => { if (!known.has(key)) list.push({ key, required: false }); });
    return list;
  }, [typeDef, form.fields]);

  const setField = (key, value) => setForm((prev) => ({ ...prev, fields: { ...prev.fields, [key]: value } }));

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const fields = Object.fromEntries(Object.entries(form.fields).filter(([, v]) => String(v ?? '').trim() !== ''));
      await onSave({ ...form, fields });
    } catch (err) {
      setError(errorText(err, 'Could not save'));
      setSaving(false);
    }
  };

  return (
    <div className="kn-overlay" role="dialog" aria-modal="true" aria-label={title}>
      <form className="kn-dialog" onSubmit={submit}>
        <div className="kn-dialog__head">
          <h2>{title}</h2>
          <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={onCancel} aria-label="Close"><BsX /></button>
        </div>
        <div className="kn-dialog__body">
          {error && <div className="kn-alert kn-alert--danger">{error}</div>}
          <div className="kn-fieldgrid">
            {showCollection && (
              <div className="input-group">
                <label className="input-label" htmlFor="kn-ed-col">Collection</label>
                <select id="kn-ed-col" className="input-field" value={form.collectionId} onChange={(e) => setForm((p) => ({ ...p, collectionId: e.target.value }))}>
                  {collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
            )}
            <div className="input-group">
              <label className="input-label" htmlFor="kn-ed-type">Type</label>
              <select id="kn-ed-type" className="input-field" value={form.type} onChange={(e) => setForm((p) => ({ ...p, type: e.target.value }))}>
                {types.map((t) => <option key={t.type} value={t.type}>{t.label}</option>)}
              </select>
            </div>
          </div>
          <div className="input-group">
            <label className="input-label" htmlFor="kn-ed-title">Title</label>
            <input id="kn-ed-title" className="input-field" value={form.title} placeholder="Filled from the fields when empty" onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} />
          </div>
          <div className="kn-fieldgrid">
            {fieldList.map(({ key, required, oneOf }) => (
              <div className="input-group" key={key}>
                <label className="input-label" htmlFor={`kn-ed-f-${key}`}>
                  {humanField(key)}
                  {required && <span className="kn-req" title={oneOf ? `One of: ${oneOf.join(', ')}` : 'Required'}>*</span>}
                </label>
                <input
                  id={`kn-ed-f-${key}`}
                  className="input-field"
                  value={form.fields[key] ?? ''}
                  inputMode={PRICE_FIELDS.has(key) ? 'numeric' : undefined}
                  placeholder={PRICE_FIELDS.has(key) ? 'e.g. 150000 or 150rb' : ''}
                  onChange={(e) => setField(key, e.target.value)}
                />
              </div>
            ))}
          </div>
          <div className="input-group">
            <label className="input-label" htmlFor="kn-ed-body">Text</label>
            <textarea id="kn-ed-body" className="input-field" value={form.body} onChange={(e) => setForm((p) => ({ ...p, body: e.target.value }))} />
          </div>
          <p className="kn-small"><span className="kn-req">*</span> Required for this type.</p>
        </div>
        <div className="kn-dialog__foot">
          <button type="button" className="btn btn-secondary" onClick={onCancel}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </div>
  );
};

// ---------- Column mapping (spreadsheets) ----------

const MappingForm = ({ job, types, onSubmit }) => {
  const [sheets, setSheets] = useState(() => (job.mapping?.sheets || []).map((sheet) => ({
    name: sheet.name,
    type: sheet.proposal?.type || 'product',
    columns: { ...(sheet.proposal?.columns || {}) },
    skip: false
  })));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const update = (name, patch) => setSheets((prev) => prev.map((s) => (s.name === name ? { ...s, ...patch } : s)));

  const submit = async () => {
    setSaving(true);
    setError('');
    try {
      await onSubmit(sheets.map((s) => ({ ...s, columns: Object.fromEntries(Object.entries(s.columns).filter(([, h]) => h)) })));
    } catch (err) {
      setError(errorText(err, 'Could not import the rows'));
    }
    setSaving(false);
  };

  return (
    <div>
      <p className="kn-muted" style={{ marginBottom: 12 }}>
        The AI proposed which column holds which field. Check it, then import. Rows are imported exactly as they are in the file.
      </p>
      {error && <div className="kn-alert kn-alert--danger">{error}</div>}
      {(job.mapping?.sheets || []).map((sheet) => {
        const state = sheets.find((s) => s.name === sheet.name) || { type: 'product', columns: {} };
        const fields = typeFields(types.find((t) => t.type === state.type));
        return (
          <div className="kn-sheet" key={sheet.name}>
            <div className="kn-toolbar kn-toolbar--between">
              <div>
                <h3 className="kn-card__title">{sheet.name}</h3>
                <div className="kn-small">{sheet.rowCount} rows{sheet.truncated ? ' (cut to 5,000)' : ''}{sheet.proposal?.source === 'heuristic' ? ' · guessed from the headers' : ''}</div>
              </div>
              <label className="cn-toggle">
                <input type="checkbox" checked={state.skip} onChange={(e) => update(sheet.name, { skip: e.target.checked })} /> Skip this sheet
              </label>
            </div>
            {!state.skip && (
              <>
                <div className="input-group" style={{ maxWidth: 260 }}>
                  <label className="input-label" htmlFor={`kn-map-type-${sheet.name}`}>Each row is a</label>
                  <select id={`kn-map-type-${sheet.name}`} className="input-field" value={state.type} onChange={(e) => update(sheet.name, { type: e.target.value })}>
                    {types.map((t) => <option key={t.type} value={t.type}>{t.label}</option>)}
                  </select>
                </div>
                <div className="kn-mapgrid">
                  {fields.map(({ key, required }) => (
                    <label key={key}>
                      <span>{humanField(key)}{required && <span className="kn-req">*</span>}</span>
                      <select className="input-field" value={state.columns[key] || ''} onChange={(e) => update(sheet.name, { columns: { ...state.columns, [key]: e.target.value } })}>
                        <option value="">Not in this file</option>
                        {sheet.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                      </select>
                    </label>
                  ))}
                </div>
                {sheet.sample?.length > 0 && (
                  <div className="kn-table-wrap">
                    <table className="kn-table">
                      <thead><tr>{sheet.headers.map((h) => <th key={h}>{h}</th>)}</tr></thead>
                      <tbody>
                        {sheet.sample.map((row, i) => (
                          <tr key={i}>{sheet.headers.map((h) => <td key={h} className="kn-nowrap">{row[h] ?? ''}</td>)}</tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>
        );
      })}
      <div className="kn-toolbar" style={{ marginTop: 16, marginBottom: 0 }}>
        <button type="button" className="btn btn-primary" onClick={submit} disabled={saving}>{saving ? 'Importing…' : 'Import rows'}</button>
      </div>
    </div>
  );
};

// ---------- Review table ----------

const ReviewTable = ({ job, types, admin, onReload, onConfirm, onGoQuestions }) => {
  const [selected, setSelected] = useState(() => new Set());
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('');
  const [openExcerpt, setOpenExcerpt] = useState(null);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const items = useMemo(() => job.items || [], [job.items]);
  const visible = items.filter((i) => (statusFilter === 'all' || i.status === statusFilter) && (!typeFilter || i.type === typeFilter));
  const approvedCount = items.filter((i) => i.decision === 'approved').length;
  const counts = items.reduce((acc, i) => ({ ...acc, [i.status]: (acc[i.status] || 0) + 1 }), {});
  const openQuestions = (job.questions || []).length;
  const locked = (i) => i.decision === 'published';

  const run = async (fn, failMessage) => {
    setBusy(true);
    setNotice('');
    try {
      const result = await fn();
      await onReload();
      return result;
    } catch (err) {
      setNotice(errorText(err, failMessage));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const patchItem = (item, body) => api.patch(`/knowledge/import/${job.id}/items/${item.id}`, body);

  const approve = async (item) => {
    setBusy(true);
    setNotice('');
    try {
      await patchItem(item, { decision: 'approved' });
      await onReload();
    } catch (err) {
      if (err?.response?.status === 409 && item.status !== 'duplicate') {
        onConfirm({
          title: 'Approve as is?',
          message: `${errorText(err, 'This item has open questions.')} Approve "${item.title}" without answering?`,
          onConfirm: () => run(() => patchItem(item, { acceptAsIs: true, decision: 'approved' }), 'Could not approve')
        });
      } else setNotice(errorText(err, 'Could not approve'));
    } finally {
      setBusy(false);
    }
  };

  const toggle = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const selectable = visible.filter((i) => !locked(i));
  const allSelected = selectable.length > 0 && selectable.every((i) => selected.has(i.id));
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(selectable.map((i) => i.id)));

  const approveSelected = async () => {
    const result = await run(() => api.post(`/knowledge/import/${job.id}/approve`, { itemIds: Array.from(selected) }), 'Could not approve');
    if (result) {
      setSelected(new Set());
      setNotice(`${result.data.approved} approved${result.data.skipped ? `, ${result.data.skipped} need answers first` : ''}.`);
    }
  };
  const approveHigh = async () => {
    const result = await run(() => api.post(`/knowledge/import/${job.id}/approve`, { highConfidence: true }), 'Could not approve');
    if (result) setNotice(`${result.data.approved} high-confidence item(s) approved.`);
  };
  const publish = async () => {
    const result = await run(() => api.post(`/knowledge/import/${job.id}/publish`), 'Could not publish');
    if (result) setNotice(`Published: ${result.data.created} new, ${result.data.updated} updated.`);
  };

  return (
    <div>
      {job.stats?.warning === 'scanned' && <div className="kn-alert kn-alert--warn">This PDF looks scanned; text could not be read.</div>}
      {job.stats?.truncated && <div className="kn-alert kn-alert--warn">Only the first part of this file was read. Split bigger files.</div>}
      {openQuestions > 0 && (
        <div className="kn-alert kn-alert--info">
          {openQuestions} question{openQuestions === 1 ? '' : 's'} to answer for this file.{' '}
          <button type="button" className="kn-link" onClick={onGoQuestions}>Open Perlu dijawab</button>
        </div>
      )}
      {notice && <div className="kn-alert kn-alert--info" role="status">{notice}</div>}

      <div className="kn-toolbar kn-toolbar--between">
        <div className="kn-toolbar" style={{ marginBottom: 0 }}>
          <div className="seg" role="group" aria-label="Filter by status">
            {['all', 'new', 'changed', 'conflict', 'incomplete', 'duplicate'].map((s) => (
              <button key={s} type="button" className="seg-btn" aria-pressed={statusFilter === s} onClick={() => setStatusFilter(s)}>
                {s === 'all' ? 'All' : STATUS_LABEL[s]}
                <span className="tab-count">{s === 'all' ? items.length : counts[s] || 0}</span>
              </button>
            ))}
          </div>
          <select className="input-field" aria-label="Filter by type" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="">All types</option>
            {types.map((t) => <option key={t.type} value={t.type}>{t.label}</option>)}
          </select>
        </div>
        {admin && (
          <div className="kn-toolbar" style={{ marginBottom: 0 }}>
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy || selected.size === 0} onClick={approveSelected}>
              <BsCheck2 /> Approve selected{selected.size ? ` (${selected.size})` : ''}
            </button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={approveHigh}>Approve high-confidence</button>
            <button type="button" className="btn btn-primary btn-sm" disabled={busy || approvedCount === 0} onClick={publish}>
              Publish approved ({approvedCount})
            </button>
          </div>
        )}
      </div>

      {visible.length === 0 ? (
        <div className="kn-empty"><BsFileEarmarkText /><span>No items match these filters.</span></div>
      ) : (
        <div className="kn-table-wrap">
          <table className="kn-table">
            <thead>
              <tr>
                {admin && <th><input type="checkbox" aria-label="Select all" checked={allSelected} onChange={toggleAll} /></th>}
                <th>Type</th>
                <th>Title</th>
                <th>Fields</th>
                <th>Source</th>
                <th>Confidence</th>
                <th>Status</th>
                <th>Decision</th>
                {admin && <th className="kn-actions">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {visible.map((item) => (
                <tr key={item.id}>
                  {admin && (
                    <td><input type="checkbox" aria-label={`Select ${item.title}`} disabled={locked(item)} checked={selected.has(item.id)} onChange={() => toggle(item.id)} /></td>
                  )}
                  <td className="kn-nowrap">{types.find((t) => t.type === item.type)?.label || item.type}</td>
                  <td className="kn-strong">{item.title}</td>
                  <td className="kn-fields">
                    {fieldsSummary(item.fields, 6) || <span className="kn-muted">{String(item.body || '').slice(0, 120)}</span>}
                    {item.diff?.changes?.length > 0 && (
                      <div className="kn-small" style={{ marginTop: 4 }}>
                        Differs from current: {item.diff.changes.slice(0, 3).map((c) => (c.field === '__body' ? 'text' : c.field.replace(/_/g, ' '))).join(', ')}
                      </div>
                    )}
                  </td>
                  <td>
                    {item.sourceExcerpt ? (
                      <button type="button" className="kn-link" aria-expanded={openExcerpt === item.id} onClick={() => setOpenExcerpt(openExcerpt === item.id ? null : item.id)}>
                        {item.sourceRef || 'Show source'}
                      </button>
                    ) : <span className="kn-small">{item.sourceRef}</span>}
                    {openExcerpt === item.id && <div className="kn-excerpt">{item.sourceExcerpt}</div>}
                  </td>
                  <td className="kn-nowrap">{confidenceLabel(item.confidence)}</td>
                  <td>
                    <span className={`kn-badge ${STATUS_TONE[item.status] ? `kn-badge--${STATUS_TONE[item.status]}` : ''}`}>{STATUS_LABEL[item.status] || item.status}</span>
                    {item.acceptAsIs && <div className="kn-small">Approved as is</div>}
                  </td>
                  <td className="kn-nowrap">{DECISION_LABEL[item.decision] || item.decision}</td>
                  {admin && (
                    <td className="kn-actions">
                      {!locked(item) && (
                        <>
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(item)} disabled={busy}><BsPencilSquare /> Edit</button>
                          {item.decision !== 'approved' && item.status !== 'duplicate' && (
                            <button type="button" className="btn btn-secondary btn-sm" onClick={() => approve(item)} disabled={busy}>Approve</button>
                          )}
                          {item.decision !== 'rejected' && (
                            <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => run(() => patchItem(item, { decision: 'rejected' }), 'Could not reject')} disabled={busy}>Reject</button>
                          )}
                        </>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <EntryEditor
          title="Edit item"
          initial={editing}
          types={types}
          collections={[]}
          showCollection={false}
          onCancel={() => setEditing(null)}
          onSave={async (form) => {
            await patchItem(editing, { type: form.type, title: form.title, fields: form.fields, body: form.body });
            setEditing(null);
            await onReload();
          }}
        />
      )}
    </div>
  );
};

// ---------- Questions ----------

const QuestionCard = ({ question, collections, admin, onAnswered }) => {
  const [answer, setAnswer] = useState('');
  const [collectionId, setCollectionId] = useState(question.collectionId || collections[0]?.id || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const send = async (body) => {
    setBusy(true);
    setError('');
    try {
      await api.post(`/knowledge/questions/${question.id}/answer`, body);
      await onAnswered();
    } catch (err) {
      setError(errorText(err, 'Could not save the answer'));
      setBusy(false);
    }
  };

  const tone = question.origin === 'conflict' ? 'danger' : question.origin === 'chat' ? 'cool' : 'warm';
  return (
    <div className="kn-question">
      <div className="kn-question__top">
        <span className={`kn-badge kn-badge--${tone}`}>{ORIGIN_LABEL[question.origin] || question.origin}</span>
        {question.origin === 'chat' && <span className="kn-small">Asked {question.occurrences} time{question.occurrences === 1 ? '' : 's'}</span>}
        {question.field && <span className="kn-small">Field: {humanField(question.field)}</span>}
        <span className="kn-small">{formatDate(question.updatedAt || question.createdAt)}</span>
      </div>
      <div className="kn-question__text">{question.question}</div>
      {error && <div className="kn-alert kn-alert--danger" style={{ marginBottom: 0 }}>{error}</div>}
      {admin && (
        question.answerType === 'choice' && Array.isArray(question.options) ? (
          <div className="kn-question__answer">
            {question.options.map((option) => (
              <button key={option.value} type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => send({ answer: option.value })}>
                {option.label}
              </button>
            ))}
          </div>
        ) : (
          <form className="kn-question__answer" onSubmit={(e) => { e.preventDefault(); if (answer.trim()) send({ answer, collectionId: question.origin === 'chat' ? collectionId : undefined }); }}>
            <input
              className="input-field"
              aria-label="Answer"
              value={answer}
              inputMode={question.answerType === 'number' ? 'numeric' : undefined}
              placeholder={question.answerType === 'number' ? 'e.g. 150000 or 150rb' : 'Type the answer'}
              onChange={(e) => setAnswer(e.target.value)}
            />
            {question.origin === 'chat' && collections.length > 0 && (
              <select className="input-field" aria-label="Save to collection" value={collectionId} onChange={(e) => setCollectionId(e.target.value)} style={{ flex: '0 1 200px' }}>
                {collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            )}
            <button type="submit" className="btn btn-secondary btn-sm" disabled={busy || !answer.trim()}>Save answer</button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => send({ skip: true })}>
              {question.field ? 'Not applicable' : 'Skip'}
            </button>
          </form>
        )
      )}
    </div>
  );
};

// ---------- Page ----------

const KnowledgePage = ({ isMobile, toggleSidebar }) => {
  const admin = isAdmin();
  const [tab, setTab] = useState('entries');
  const [collections, setCollections] = useState([]);
  const [collectionId, setCollectionId] = useState('');
  const [types, setTypes] = useState([]);
  const [entries, setEntries] = useState(null);
  const [typeFilter, setTypeFilter] = useState('');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [jobs, setJobs] = useState([]);
  const [activeJobId, setActiveJobId] = useState(null);
  const [job, setJob] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [sources, setSources] = useState([]);
  const [entryEditor, setEntryEditor] = useState(null);
  const [collectionForm, setCollectionForm] = useState(null);
  const importGate = useFeatureGate('knowledge_import');
  const [uploadFile, setUploadFile] = useState(null);
  const [uploadCollection, setUploadCollection] = useState('');
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState('');
  const [modal, setModal] = useState({ isOpen: false });

  const selectedCollection = collectionId || collections[0]?.id || '';
  const closeModal = () => setModal({ isOpen: false });
  const confirm = ({ title, message, onConfirm, type = 'confirm' }) => setModal({
    isOpen: true, type, title, message, onConfirm: async () => { closeModal(); await onConfirm(); }
  });

  const loadCollections = useCallback(async () => {
    try {
      const res = await api.get('/knowledge/collections');
      setCollections(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      setNotice(errorText(err, 'Could not load collections'));
    }
  }, []);

  const loadEntries = useCallback(async () => {
    if (!selectedCollection) {
      setEntries([]);
      return;
    }
    try {
      const params = new URLSearchParams({ collectionId: selectedCollection });
      if (typeFilter) params.set('type', typeFilter);
      if (debouncedQuery.trim()) params.set('q', debouncedQuery.trim());
      const res = await api.get(`/knowledge/entries?${params.toString()}`);
      setEntries(res.data?.entries || []);
    } catch (err) {
      setNotice(errorText(err, 'Could not load entries'));
      setEntries([]);
    }
  }, [selectedCollection, typeFilter, debouncedQuery]);

  const loadJobs = useCallback(async () => {
    try {
      const res = await api.get('/knowledge/import');
      setJobs(Array.isArray(res.data) ? res.data : []);
    } catch { /* jobs list is secondary */ }
  }, []);

  const loadJob = useCallback(async (id) => {
    if (!id) return;
    try {
      const res = await api.get(`/knowledge/import/${id}`);
      setJob(res.data);
    } catch (err) {
      setNotice(errorText(err, 'Could not load the import'));
    }
  }, []);

  const loadQuestions = useCallback(async () => {
    try {
      const res = await api.get('/knowledge/questions');
      setQuestions(Array.isArray(res.data) ? res.data : []);
    } catch { /* shown as empty */ }
  }, []);

  const loadSources = useCallback(async () => {
    try {
      const res = await api.get('/knowledge/sources');
      setSources(Array.isArray(res.data) ? res.data : []);
    } catch { /* shown as empty */ }
  }, []);

  useEffect(() => {
    api.get('/knowledge/types').then((res) => setTypes(Array.isArray(res.data) ? res.data : [])).catch(() => {});
    loadCollections();
    loadJobs();
    loadQuestions();
    loadSources();
  }, [loadCollections, loadJobs, loadQuestions, loadSources]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), 300);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    loadEntries();
  }, [loadEntries]);

  useEffect(() => {
    loadJob(activeJobId);
  }, [activeJobId, loadJob]);

  useEffect(() => {
    const onProgress = (payload) => {
      if (!payload?.jobId) return;
      setJobs((prev) => prev.map((j) => (j.id === payload.jobId ? { ...j, status: payload.status, progress: payload.progress, stage: payload.stage, error: payload.error } : j)));
      setJob((prev) => (prev && prev.id === payload.jobId ? { ...prev, status: payload.status, progress: payload.progress, stage: payload.stage, error: payload.error } : prev));
    };
    const onReady = (payload) => {
      loadJobs();
      loadQuestions();
      if (payload?.jobId && payload.jobId === activeJobId) loadJob(payload.jobId);
    };
    const onUpdated = () => {
      loadEntries();
      loadCollections();
      loadSources();
      loadQuestions();
    };
    const onQuestion = () => loadQuestions();
    socket.on('knowledge_import_progress', onProgress);
    socket.on('knowledge_import_ready', onReady);
    socket.on('knowledge_updated', onUpdated);
    socket.on('knowledge_question_created', onQuestion);
    return () => {
      socket.off('knowledge_import_progress', onProgress);
      socket.off('knowledge_import_ready', onReady);
      socket.off('knowledge_updated', onUpdated);
      socket.off('knowledge_question_created', onQuestion);
    };
  }, [activeJobId, loadCollections, loadEntries, loadJob, loadJobs, loadQuestions, loadSources]);

  // ----- Collections -----
  const saveCollection = async (event) => {
    event.preventDefault();
    try {
      if (collectionForm.id) {
        await api.put(`/knowledge/collections/${collectionForm.id}`, { name: collectionForm.name });
      } else {
        const res = await api.post('/knowledge/collections', { name: collectionForm.name });
        setCollectionId(res.data.id);
      }
      setCollectionForm(null);
      await loadCollections();
    } catch (err) {
      setNotice(errorText(err, 'Could not save the collection'));
    }
  };

  const deleteCollection = () => {
    const current = collections.find((c) => c.id === selectedCollection);
    if (!current) return;
    confirm({
      type: 'danger',
      title: 'Delete collection',
      message: `Delete "${current.name}" and its ${current.entryCount} entries? Agents using it lose this knowledge.`,
      onConfirm: async () => {
        try {
          await api.delete(`/knowledge/collections/${current.id}`);
          setCollectionId('');
          await loadCollections();
        } catch (err) {
          setNotice(errorText(err, 'Could not delete the collection'));
        }
      }
    });
  };

  // ----- Entries -----
  const saveEntry = async (form) => {
    if (entryEditor.id) await api.put(`/knowledge/entries/${entryEditor.id}`, form);
    else await api.post('/knowledge/entries', form);
    setEntryEditor(null);
    await Promise.all([loadEntries(), loadCollections()]);
  };

  const deleteEntry = (entry) => confirm({
    type: 'danger',
    title: 'Delete entry',
    message: `Delete "${entry.title}"? The AI will stop using it.`,
    onConfirm: async () => {
      try {
        await api.delete(`/knowledge/entries/${entry.id}`);
        await Promise.all([loadEntries(), loadCollections()]);
      } catch (err) {
        setNotice(errorText(err, 'Could not delete the entry'));
      }
    }
  });

  // ----- Import -----
  const upload = async (event) => {
    event.preventDefault();
    if (!uploadFile) return;
    if (importGate.guard()) return;
    if (uploadFile.size > MAX_UPLOAD) {
      setNotice('Files can be up to 20 MB. Split bigger files.');
      return;
    }
    setUploading(true);
    setNotice('');
    try {
      const form = new FormData();
      form.append('file', uploadFile);
      form.append('collectionId', uploadCollection || selectedCollection);
      const res = await api.post('/knowledge/import', form, { headers: { 'Content-Type': 'multipart/form-data' } });
      setUploadFile(null);
      event.target.reset();
      await loadJobs();
      setActiveJobId(res.data.jobId);
      setJob(res.data.job);
      loadSources();
    } catch (err) {
      setNotice(err?.response?.data?.code === 'needs_deposit' ? 'Importing is paused until the balance is topped up.' : errorText(err, 'Upload failed'));
    } finally {
      setUploading(false);
    }
  };

  const reloadJob = async () => {
    await Promise.all([loadJob(activeJobId), loadQuestions(), loadJobs()]);
  };

  const submitMapping = async (sheets) => {
    const res = await api.post(`/knowledge/import/${activeJobId}/mapping`, { sheets });
    setJob(res.data);
    await Promise.all([loadQuestions(), loadJobs()]);
  };

  // ----- Sources -----
  const deleteSource = (source) => confirm({
    type: 'danger',
    title: 'Delete source file',
    message: `Delete "${source.filename}" and its imports? Entries already published stay in the knowledge.`,
    onConfirm: async () => {
      try {
        await api.delete(`/knowledge/sources/${source.id}`);
        if (source.jobId === activeJobId) {
          setActiveJobId(null);
          setJob(null);
        }
        await Promise.all([loadSources(), loadJobs(), loadQuestions()]);
      } catch (err) {
        setNotice(errorText(err, 'Could not delete the file'));
      }
    }
  });

  const openQuestions = questions.filter((q) => q.status === 'open');
  const collectionName = (id) => collections.find((c) => c.id === id)?.name || '';
  const entryTypes = types;

  return (
    <div className="kn-page">
      <div className="page-header">
        <div className="kn-head-left">
          {isMobile && (
            <button type="button" className="mobile-header-btn" onClick={toggleSidebar} aria-label="Open menu">
              <BsList size={28} />
            </button>
          )}
          <div>
            <h1 className="page-title">Knowledge</h1>
            <p className="page-subtitle">What the AI agents know: products, prices, policies and answers</p>
          </div>
        </div>
      </div>

      <div className="page-content">
        {notice && (
          <div className="kn-alert kn-alert--danger" role="alert">
            {notice}{' '}
            <button type="button" className="kn-link" onClick={() => setNotice('')}>Dismiss</button>
          </div>
        )}

        <div className="tabs" role="tablist" aria-label="Knowledge sections">
          <button type="button" role="tab" className="tab" aria-selected={tab === 'entries'} onClick={() => setTab('entries')}><BsBook /> Entries</button>
          {admin && <button type="button" role="tab" className="tab" aria-selected={tab === 'import'} onClick={() => setTab('import')}><BsCloudUpload /> Import</button>}
          <button type="button" role="tab" className="tab" aria-selected={tab === 'questions'} onClick={() => setTab('questions')}>
            <BsQuestionCircle /> Perlu dijawab <span className="tab-count">{openQuestions.length}</span>
          </button>
          <button type="button" role="tab" className="tab" aria-selected={tab === 'sources'} onClick={() => setTab('sources')}><BsFileEarmarkText /> Sources</button>
        </div>

        {tab === 'entries' && (
          <>
            <div className="kn-collections">
              <label className="input-label" htmlFor="kn-collection">Collection</label>
              <select id="kn-collection" className="input-field" value={selectedCollection} onChange={(e) => setCollectionId(e.target.value)}>
                {collections.length === 0 && <option value="">No collection yet</option>}
                {collections.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.entryCount})</option>)}
              </select>
              {admin && (
                <>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCollectionForm({ name: '' })}><BsPlusLg /> New collection</button>
                  {selectedCollection && (
                    <>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCollectionForm({ id: selectedCollection, name: collectionName(selectedCollection) })}>Rename</button>
                      <button type="button" className="btn btn-danger-ghost btn-sm" onClick={deleteCollection}>Delete</button>
                    </>
                  )}
                </>
              )}
            </div>

            {collectionForm && (
              <form className="kn-toolbar" onSubmit={saveCollection}>
                <input className="input-field kn-search" aria-label="Collection name" placeholder="Collection name" value={collectionForm.name} onChange={(e) => setCollectionForm((p) => ({ ...p, name: e.target.value }))} />
                <button type="submit" className="btn btn-secondary btn-sm" disabled={!collectionForm.name.trim()}>{collectionForm.id ? 'Save name' : 'Create'}</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCollectionForm(null)}>Cancel</button>
              </form>
            )}

            <div className="kn-toolbar kn-toolbar--between">
              <div className="kn-toolbar" style={{ marginBottom: 0, flex: '1 1 auto' }}>
                <div className="kn-search" style={{ position: 'relative' }}>
                  <BsSearch aria-hidden="true" style={{ position: 'absolute', left: 10, top: 11, color: 'var(--text-muted)' }} />
                  <input className="input-field" style={{ width: '100%', paddingLeft: 32 }} aria-label="Search entries" placeholder="Search like a customer would ask" value={query} onChange={(e) => setQuery(e.target.value)} />
                </div>
                <select className="input-field" aria-label="Filter by type" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                  <option value="">All types</option>
                  {entryTypes.map((t) => <option key={t.type} value={t.type}>{t.label}</option>)}
                </select>
              </div>
              {admin && selectedCollection && (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setEntryEditor({ collectionId: selectedCollection, type: 'product', fields: {} })}>
                  <BsPlusLg /> Add entry
                </button>
              )}
            </div>

            {entries === null ? (
              <div className="kn-empty"><span>Loading…</span></div>
            ) : entries.length === 0 ? (
              <div className="kn-empty">
                <BsBook />
                <b>{debouncedQuery ? 'Nothing matches this search' : 'No entries yet'}</b>
                <span>{admin ? 'Add entries by hand or import a catalog, price list or policy document.' : 'An admin can add knowledge here.'}</span>
              </div>
            ) : (
              <div className="kn-table-wrap">
                <table className="kn-table">
                  <thead>
                    <tr>
                      <th>Type</th>
                      <th>Title</th>
                      <th>Details</th>
                      <th>Source</th>
                      <th>Version</th>
                      <th>Updated</th>
                      {admin && <th className="kn-actions">Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {entries.map((entry) => (
                      <tr key={entry.id}>
                        <td className="kn-nowrap"><span className="kn-badge">{entryTypes.find((t) => t.type === entry.type)?.label || entry.type}</span></td>
                        <td className="kn-strong">{entry.title}</td>
                        <td className="kn-fields">{fieldsSummary(entry.fields) || <span className="kn-muted">{String(entry.body || '').slice(0, 140)}</span>}</td>
                        <td className="kn-nowrap kn-small">{entry.source === 'import' ? `Import${entry.sourceRef ? ` · ${entry.sourceRef}` : ''}` : entry.source === 'legacy_kb' ? 'Old knowledge base' : entry.source === 'chat_question' ? 'Answered question' : 'Manual'}</td>
                        <td className="kn-nowrap">v{entry.version}</td>
                        <td className="kn-nowrap kn-small">{formatDate(entry.updatedAt)}</td>
                        {admin && (
                          <td className="kn-actions">
                            <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label={`Edit ${entry.title}`} title="Edit" onClick={() => setEntryEditor(entry)}><BsPencilSquare /></button>
                            <button type="button" className="btn btn-danger-ghost btn-sm btn-icon" aria-label={`Delete ${entry.title}`} title="Delete" onClick={() => deleteEntry(entry)}><BsTrash /></button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        {tab === 'import' && admin && (
          <div className="kn-import">
            <div>
              <form className="kn-card kn-upload" onSubmit={upload}>
                <h2 className="kn-card__title" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>Import a file <NeedsDepositTag feature="knowledge_import" /></h2>
                <p className="kn-small">PDF, Excel (XLSX), CSV, Word (DOCX), TXT or Markdown, up to 20 MB. Nothing is published until you approve it.</p>
                <input type="file" accept={ACCEPT} aria-label="File to import" onChange={(e) => setUploadFile(e.target.files?.[0] || null)} />
                <div className="input-group" style={{ marginBottom: 0 }}>
                  <label className="input-label" htmlFor="kn-up-col">Add to collection</label>
                  <select id="kn-up-col" className="input-field" value={uploadCollection || selectedCollection} onChange={(e) => setUploadCollection(e.target.value)}>
                    {collections.length === 0 && <option value="">New collection "General"</option>}
                    {collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
                <button type="submit" className="btn btn-primary" disabled={!uploadFile || uploading}><BsUpload /> {uploading ? 'Uploading…' : 'Upload and read'}</button>
              </form>

              <div className="kn-card">
                <h2 className="kn-card__title" style={{ marginBottom: 8 }}>Recent imports</h2>
                {jobs.length === 0 ? <p className="kn-small">No imports yet.</p> : (
                  <ul className="kn-jobs">
                    {jobs.map((j) => (
                      <li key={j.id}>
                        <button type="button" className="kn-job" aria-current={activeJobId === j.id} onClick={() => setActiveJobId(j.id)}>
                          <span className="kn-job__name">{j.filename || 'File'}</span>
                          <span className="kn-job__meta">
                            <span className={`kn-badge ${j.status === 'failed' ? 'kn-badge--danger' : j.status === 'published' ? 'kn-badge--accent' : j.status === 'needs_mapping' || j.status === 'review' ? 'kn-badge--warm' : ''}`}>{JOB_LABEL[j.status] || j.status}</span>
                            {formatDate(j.createdAt)}
                          </span>
                          {j.status === 'processing' && <span className="kn-progress" aria-hidden="true"><span style={{ width: `${j.progress || 0}%` }} /></span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <div className="kn-card" style={{ marginTop: 0 }}>
              {!job ? (
                <div className="kn-empty"><BsCloudUpload /><b>Choose an import</b><span>Upload a file or open a recent import to review it.</span></div>
              ) : (
                <>
                  <div className="kn-card__head">
                    <div style={{ minWidth: 0 }}>
                      <h2 className="kn-card__title" style={{ overflowWrap: 'anywhere' }}>{job.filename || 'Import'}</h2>
                      <div className="kn-small">
                        {JOB_LABEL[job.status] || job.status}{job.stage ? ` · ${job.stage}` : ''}{job.collectionId ? ` · ${collectionName(job.collectionId)}` : ''}
                      </div>
                    </div>
                  </div>
                  {job.status === 'processing' && (
                    <div>
                      <div className="kn-progress" role="progressbar" aria-valuenow={job.progress || 0} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${job.progress || 0}%` }} /></div>
                      <p className="kn-small" style={{ marginTop: 8 }}>{job.stage || 'Reading…'}</p>
                    </div>
                  )}
                  {job.status === 'failed' && <div className="kn-alert kn-alert--danger">{job.error || 'The import failed.'}</div>}
                  {job.status === 'needs_mapping' && <MappingForm key={job.id} job={job} types={types} onSubmit={submitMapping} />}
                  {(job.status === 'review' || job.status === 'published') && (
                    <ReviewTable
                      key={job.id}
                      job={job}
                      types={types}
                      admin={admin}
                      onReload={reloadJob}
                      onConfirm={(opts) => confirm(opts)}
                      onGoQuestions={() => setTab('questions')}
                    />
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {tab === 'questions' && (
          openQuestions.length === 0 ? (
            <div className="kn-empty">
              <BsQuestionCircle />
              <b>Nothing to answer</b>
              <span>Questions appear here when an import misses information or a customer asks something the AI could not answer.</span>
            </div>
          ) : (
            <div className="kn-questions">
              {!admin && <p className="kn-small">Only admins can answer these questions.</p>}
              {openQuestions.map((q) => (
                <QuestionCard
                  key={q.id}
                  question={q}
                  collections={collections}
                  admin={admin}
                  onAnswered={async () => {
                    await Promise.all([loadQuestions(), loadEntries(), loadCollections()]);
                    if (activeJobId) await loadJob(activeJobId);
                  }}
                />
              ))}
            </div>
          )
        )}

        {tab === 'sources' && (
          sources.length === 0 ? (
            <div className="kn-empty"><BsFileEarmarkText /><b>No files yet</b><span>Imported files are listed here.</span></div>
          ) : (
            <div className="kn-table-wrap">
              <table className="kn-table">
                <thead>
                  <tr>
                    <th>File</th>
                    <th>Size</th>
                    <th>Uploaded</th>
                    <th>Import</th>
                    <th>Entries</th>
                    {admin && <th className="kn-actions">Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {sources.map((s) => (
                    <tr key={s.id}>
                      <td className="kn-strong" style={{ overflowWrap: 'anywhere' }}>{s.filename}</td>
                      <td className="kn-nowrap">{formatSize(s.size)}</td>
                      <td className="kn-nowrap kn-small">{formatDate(s.uploadedAt)}</td>
                      <td className="kn-nowrap">
                        {s.jobId && admin ? (
                          <button type="button" className="kn-link" onClick={() => { setActiveJobId(s.jobId); setTab('import'); }}>{JOB_LABEL[s.jobStatus] || s.jobStatus}</button>
                        ) : (JOB_LABEL[s.jobStatus] || s.jobStatus || '')}
                      </td>
                      <td className="kn-nowrap">{s.entryCount}</td>
                      {admin && (
                        <td className="kn-actions">
                          <button type="button" className="btn btn-danger-ghost btn-sm btn-icon" aria-label={`Delete ${s.filename}`} title="Delete" onClick={() => deleteSource(s)}><BsTrash /></button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>

      {entryEditor && (
        <EntryEditor
          title={entryEditor.id ? 'Edit entry' : 'Add entry'}
          initial={entryEditor}
          types={types}
          collections={collections}
          showCollection
          onCancel={() => setEntryEditor(null)}
          onSave={saveEntry}
        />
      )}

      <Modal
        isOpen={modal.isOpen}
        type={modal.type}
        title={modal.title}
        message={modal.message}
        onConfirm={modal.onConfirm}
        onCancel={closeModal}
      />
    </div>
  );
};

export default KnowledgePage;
