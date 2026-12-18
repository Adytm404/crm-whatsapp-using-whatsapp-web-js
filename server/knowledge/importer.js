// AI Knowledge Importer (K3–K7), main-thread side: upload → worker → staging
// items (new / changed / conflict / incomplete / duplicate) + questions →
// review (edit, approve, reject, bulk approve) → publish into the collection.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Worker } = require('worker_threads');
const { statement, tx, jsonStringify, jsonParse, toInt, fromInt } = require('../db');
const { getAiSettings } = require('../aiSettings');
const { checkEntitlement, recordUsage } = require('../billing/entitlements');
const realtime = require('../realtime');
const store = require('./store');
const questions = require('./questions');
const parsers = require('./parsers');
const {
  normalizeType, normalizeFields, missingRequired, titleFor, entryKey, diffFields, cleanString, FIELD_QUESTIONS, PRICE_FIELDS, parsePrice
} = require('./normalize');

const UPLOAD_ROOT = path.join(__dirname, '..', 'uploads', 'knowledge');
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const WORKER_PATH = path.join(__dirname, 'importWorker.js');
const HIGH_CONFIDENCE = 0.8;
const APPROVABLE = new Set(['new', 'changed']);

class ImportError extends Error {
  constructor(message, status = 400, code = 'VALIDATION') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const stmts = {
  insertSource: statement('INSERT INTO knowledge_sources (id, workspace_id, collection_id, filename, mime, size, path, uploaded_by, uploaded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
  getSource: statement('SELECT * FROM knowledge_sources WHERE id = ?'),
  listSources: statement(`
    SELECT s.*, (SELECT j.id FROM import_jobs j WHERE j.source_id = s.id ORDER BY j.created_at DESC LIMIT 1) AS job_id,
      (SELECT j.status FROM import_jobs j WHERE j.source_id = s.id ORDER BY j.created_at DESC LIMIT 1) AS job_status,
      (SELECT COUNT(*) FROM knowledge_entries e WHERE e.source_id = s.id AND e.status = 'active') AS entry_count
    FROM knowledge_sources s WHERE s.workspace_id = ? ORDER BY s.uploaded_at DESC LIMIT 200`),
  deleteSource: statement('DELETE FROM knowledge_sources WHERE id = ?'),
  insertJob: statement(`INSERT INTO import_jobs (id, workspace_id, source_id, collection_id, kind, status, progress, stage, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'processing', 0, 'Queued', ?, ?, ?)`),
  getJob: statement('SELECT * FROM import_jobs WHERE id = ?'),
  listJobs: statement('SELECT j.*, s.filename FROM import_jobs j LEFT JOIN knowledge_sources s ON s.id = j.source_id WHERE j.workspace_id = ? ORDER BY j.created_at DESC LIMIT 50'),
  updateJob: statement('UPDATE import_jobs SET status = ?, progress = ?, stage = ?, error = ?, updated_at = ? WHERE id = ?'),
  setJobStats: statement('UPDATE import_jobs SET stats_json = ?, updated_at = ? WHERE id = ?'),
  setJobMapping: statement('UPDATE import_jobs SET mapping_json = ?, updated_at = ? WHERE id = ?'),
  insertItem: statement(`INSERT INTO import_items (id, job_id, workspace_id, type, title, fields_json, body, source_ref, source_excerpt, confidence, status,
    ambiguities_json, match_entry_id, diff_json, accept_as_is, decision, seq, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'pending', ?, ?)`),
  getItem: statement('SELECT * FROM import_items WHERE id = ?'),
  itemsForJob: statement('SELECT * FROM import_items WHERE job_id = ? ORDER BY seq ASC'),
  updateItem: statement(`UPDATE import_items SET type = ?, title = ?, fields_json = ?, body = ?, status = ?, ambiguities_json = ?, match_entry_id = ?,
    diff_json = ?, accept_as_is = ?, decision = ?, updated_at = ? WHERE id = ?`),
  setPublished: statement("UPDATE import_items SET published_entry_id = ?, decision = 'published', updated_at = ? WHERE id = ?"),
  deleteItemsForJob: statement('DELETE FROM import_items WHERE job_id = ?'),
  jobsForSource: statement('SELECT id FROM import_jobs WHERE source_id = ?')
};

function newId(prefix) {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

function rowToJob(row) {
  if (!row) return null;
  const mapping = jsonParse(row.mapping_json, null);
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    sourceId: row.source_id,
    collectionId: row.collection_id,
    filename: row.filename || null,
    kind: row.kind,
    status: row.status,
    progress: row.progress || 0,
    stage: row.stage || '',
    error: row.error || null,
    stats: jsonParse(row.stats_json, {}) || {},
    // Rows stay server-side; the UI gets headers, samples and the proposal.
    mapping: mapping ? { sheets: (mapping.sheets || []).map(({ rows, ...sheet }) => sheet) } : null,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function rowToItem(row) {
  if (!row) return null;
  return {
    id: row.id,
    jobId: row.job_id,
    type: row.type,
    title: row.title || '',
    fields: jsonParse(row.fields_json, {}) || {},
    body: row.body || '',
    sourceRef: row.source_ref || '',
    sourceExcerpt: row.source_excerpt || '',
    confidence: Number(row.confidence) || 0,
    status: row.status,
    ambiguities: jsonParse(row.ambiguities_json, []) || [],
    matchEntryId: row.match_entry_id || null,
    diff: jsonParse(row.diff_json, null),
    acceptAsIs: fromInt(row.accept_as_is),
    decision: row.decision,
    publishedEntryId: row.published_entry_id || null,
    seq: row.seq
  };
}

async function getJobRow(jobId, workspaceId) {
  const row = await stmts.getJob.get(String(jobId || ''));
  if (!row || row.workspace_id !== workspaceId) throw new ImportError('Import not found', 404, 'NOT_FOUND');
  return row;
}

function emitProgress(job) {
  realtime.toWorkspace(job.workspaceId, 'knowledge_import_progress', { jobId: job.id, status: job.status, progress: job.progress, stage: job.stage, error: job.error });
}

async function setJob(jobId, { status, progress, stage, error = null }) {
  const row = await stmts.getJob.get(jobId);
  if (!row) return null;
  await stmts.updateJob.run(status ?? row.status, progress ?? row.progress, stage ?? row.stage, error, Date.now(), jobId);
  const job = rowToJob({ ...await stmts.getJob.get(jobId), filename: null });
  emitProgress(job);
  return job;
}

// ---------- Upload + worker ----------

async function startImport({ workspaceId, userId, file, collectionId }) {
  if (!file) throw new ImportError('Choose a file to import');
  const cleanup = () => { try { fs.rmSync(file.path, { force: true }); } catch { /* temp file */ } };
  const entitlement = await checkEntitlement(workspaceId, 'knowledge_import');
  if (!entitlement.allowed && entitlement.reason === 'disabled') {
    cleanup();
    throw new ImportError('The knowledge importer is turned off for this workspace. Contact support.', 403, 'FEATURE_DISABLED');
  }
  if (!entitlement.allowed) {
    cleanup();
    throw new ImportError('Importing is paused until the balance is topped up', 402, 'needs_deposit');
  }
  const kind = parsers.fileKind(file.originalname);
  if (!kind) {
    cleanup();
    throw new ImportError('Unsupported file type. Use PDF, XLSX, CSV, DOCX, TXT or MD.');
  }
  if (file.size > MAX_FILE_BYTES) {
    cleanup();
    throw new ImportError('Files can be up to 20 MB. Split bigger files.');
  }
  let collection = collectionId ? await store.getCollection(collectionId, workspaceId) : null;
  if (collectionId && !collection) {
    cleanup();
    throw new ImportError('Collection not found', 404, 'NOT_FOUND');
  }
  if (!collection) collection = (await store.listCollections(workspaceId))[0] || await store.createCollection(workspaceId, { name: 'General' });

  const sourceId = newId('ks');
  const dir = path.join(UPLOAD_ROOT, workspaceId.replace(/[^\w-]/g, '_'));
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `${sourceId}${path.extname(file.originalname).toLowerCase()}`);
  fs.renameSync(file.path, target);
  const now = Date.now();
  const filename = cleanString(file.originalname, 200);
  await stmts.insertSource.run(sourceId, workspaceId, collection.id, filename, file.mimetype || null, file.size, target, userId, now);
  const jobId = newId('job');
  await stmts.insertJob.run(jobId, workspaceId, sourceId, collection.id, kind, userId, now, now);
  await runWorker(jobId, { filePath: target, filename });
  return await getJob(jobId, workspaceId);
}

// The worker only gets plain data (file path, AI settings); every DB write
// happens here on the main thread. Worker events are handled one after the
// other (a queue per job) so a late progress update never overwrites the result.
async function runWorker(jobId, { filePath, filename }) {
  const settings = await getAiSettings();
  const worker = new Worker(WORKER_PATH, { workerData: { jobId, filePath, filename, settings: { baseURL: settings.baseURL, apiKey: settings.apiKey, model: settings.model } } });
  let settled = false;
  let queue = Promise.resolve();
  const enqueue = (fn) => {
    queue = queue.then(fn).catch((error) => console.error(`[importer] job ${jobId}: ${error.message}`));
  };
  worker.on('message', (message) => {
    if (['mapping', 'items', 'error'].includes(message?.type)) settled = true;
    enqueue(async () => {
      try {
        await handleWorkerMessage(jobId, message);
      } catch (error) {
        console.error(`[importer] job ${jobId}: ${error.message}`);
        await setJob(jobId, { status: 'failed', stage: 'Failed', error: error.message });
      }
    });
  });
  worker.on('error', (error) => {
    settled = true;
    enqueue(async () => await setJob(jobId, { status: 'failed', stage: 'Failed', error: error.message }));
  });
  worker.on('exit', (code) => {
    if (!settled) enqueue(async () => await setJob(jobId, { status: 'failed', stage: 'Failed', error: `Worker stopped (${code})` }));
  });
}

async function handleWorkerMessage(jobId, message) {
  const row = await stmts.getJob.get(jobId);
  if (!row) return;
  if (message.type === 'progress') {
    await setJob(jobId, { status: 'processing', progress: message.progress, stage: message.stage });
  } else if (message.type === 'error') {
    await setJob(jobId, { status: 'failed', stage: 'Failed', error: message.error });
  } else if (message.type === 'mapping') {
    await recordUsage(row.workspace_id, 'knowledge_import_page', message.units || 1, { jobId, kind: 'spreadsheet' });
    await stmts.setJobMapping.run(jsonStringify({ sheets: message.sheets }), Date.now(), jobId);
    await stmts.setJobStats.run(jsonStringify({ units: message.units, rows: message.sheets.reduce((s, sh) => s + sh.rowCount, 0) }), Date.now(), jobId);
    await setJob(jobId, { status: 'needs_mapping', progress: 100, stage: 'Confirm the column mapping' });
    realtime.toWorkspace(row.workspace_id, 'knowledge_import_ready', { jobId, status: 'needs_mapping' });
  } else if (message.type === 'items') {
    await recordUsage(row.workspace_id, 'knowledge_import_page', message.units || 1, { jobId, kind: 'document' });
    const stats = await stageItems(rowToJob(row), message.items, { warning: message.warning, units: message.units, truncated: message.truncated });
    await setJob(jobId, { status: 'review', progress: 100, stage: `${stats.total} item(s) ready for review` });
    realtime.toWorkspace(row.workspace_id, 'knowledge_import_ready', { jobId, status: 'review', stats });
  }
}

// ---------- Staging ----------

async function sourceFilename(sourceId) {
  return sourceId ? (await stmts.getSource.get(sourceId))?.filename || null : null;
}

async function existingIndex(workspaceId, collectionId) {
  const index = new Map();
  for (const entry of await store.listEntries(workspaceId, { collectionId, limit: 1000 })) {
    index.set(entryKey(entry.type, entry.title, entry.fields), entry);
    if (entry.fields?.sku) index.set(entryKey(entry.type, '', { sku: entry.fields.sku }), entry);
  }
  return index;
}

// Decides the status of an item from its fields and the current knowledge.
async function evaluateItem(item, { workspaceId, collectionId, sourceName, index }) {
  const missing = missingRequired(item.type, item.fields, item.body);
  const match = index.get(entryKey(item.type, item.title, item.fields)) || (item.fields?.sku ? index.get(entryKey(item.type, '', { sku: item.fields.sku })) : null);
  let status = 'new';
  let diff = item.diff || null;
  if (match) {
    const changes = diffFields(match, item);
    if (!changes.length) status = 'duplicate';
    else {
      const sameSource = sourceName && await sourceFilename(match.sourceId) === sourceName;
      diff = { changes, matchTitle: match.title, resolved: item.diff?.resolved || null, sameSource: Boolean(sameSource) };
      status = sameSource || diff.resolved === 'new' ? 'changed' : 'conflict';
    }
  } else {
    diff = null;
  }
  if (missing.length && status !== 'duplicate') status = 'incomplete';
  return { status, missing, matchEntryId: match?.id || null, diff, workspaceId, collectionId };
}

function prepareRaw(raw) {
  const type = normalizeType(raw.type);
  const { fields, ambiguities } = normalizeFields(type, raw.fields || {});
  let body = cleanString(raw.body ?? raw.summary ?? '', 20000);
  if (type === 'note' && !fields.content && body) fields.content = body.slice(0, 4000);
  if (type === 'faq' && !fields.answer && body) fields.answer = body.slice(0, 4000);
  const title = cleanString(raw.title, 200) || titleFor(type, fields, body.slice(0, 80)) || 'Untitled';
  const confidence = Math.max(0, Math.min(1, Number(raw.confidence) || 0.6));
  const extra = (Array.isArray(raw.ambiguities) ? raw.ambiguities : []).map((a) => cleanString(a, 300)).filter(Boolean);
  if (body && body === fields.content) body = '';
  return { type, title, fields, body, confidence, ambiguities: Array.from(new Set([...ambiguities, ...extra])).slice(0, 10), sourceRef: cleanString(raw.sourceRef || raw.source, 120), excerpt: cleanString(raw.excerpt, 1000) };
}

// Merges duplicates inside one file (same key): fields combined, best confidence kept.
function mergeInFile(items) {
  const byKey = new Map();
  for (const item of items) {
    const key = entryKey(item.type, item.title, item.fields);
    const existing = byKey.get(key);
    if (!existing) { byKey.set(key, item); continue; }
    existing.fields = { ...item.fields, ...existing.fields };
    existing.confidence = Math.max(existing.confidence, item.confidence);
    existing.ambiguities = Array.from(new Set([...existing.ambiguities, ...item.ambiguities]));
    if (!existing.body && item.body) existing.body = item.body;
    if (item.sourceRef && !existing.sourceRef.includes(item.sourceRef)) existing.sourceRef = `${existing.sourceRef}, ${item.sourceRef}`.slice(0, 120);
  }
  return Array.from(byKey.values());
}

async function questionsFor(job, itemId, item, evaluation) {
  const created = [];
  for (const field of evaluation.missing) {
    const ask = FIELD_QUESTIONS[field] || ((t) => `"${t}" is missing ${field}. What is it?`);
    created.push(await questions.createQuestion({
      workspaceId: job.workspaceId, collectionId: job.collectionId, origin: 'import', jobId: job.id, importItemId: itemId,
      field, question: ask(item.title), answerType: PRICE_FIELDS.has(field) ? 'number' : 'text', key: `missing:${field}`
    }));
  }
  for (const ambiguity of item.ambiguities) {
    if (/^AI extraction failed/.test(ambiguity)) continue;
    created.push(await questions.createQuestion({
      workspaceId: job.workspaceId, collectionId: job.collectionId, origin: 'import', jobId: job.id, importItemId: itemId,
      field: /harga|price/i.test(ambiguity) ? 'price' : null,
      question: `${item.title}: ${ambiguity}. Apa yang benar?`, answerType: /harga|price/i.test(ambiguity) ? 'number' : 'text', key: 'ambiguity'
    }));
  }
  if (evaluation.status === 'conflict' || (evaluation.diff && evaluation.diff.changes?.length && !evaluation.diff.sameSource && evaluation.status === 'incomplete')) {
    const summary = evaluation.diff.changes.slice(0, 3).map((c) => `${c.field === '__body' ? 'isi' : c.field}: "${cleanString(c.from, 60)}" → "${cleanString(c.to, 60)}"`).join('; ');
    created.push(await questions.createQuestion({
      workspaceId: job.workspaceId, collectionId: job.collectionId, origin: 'conflict', jobId: job.id, importItemId: itemId, entryId: evaluation.matchEntryId,
      question: `"${item.title}" berbeda dengan knowledge yang ada (${summary}). Mana yang berlaku?`,
      answerType: 'choice', options: [{ value: 'new', label: 'Use the new value' }, { value: 'keep', label: 'Keep the current entry' }]
    }));
  }
  return created;
}

async function stageItems(job, rawItems, meta = {}) {
  const prepared = mergeInFile((rawItems || []).map(prepareRaw));
  const sourceName = await sourceFilename(job.sourceId);
  const index = await existingIndex(job.workspaceId, job.collectionId);
  const stats = { total: 0, new: 0, changed: 0, conflict: 0, incomplete: 0, duplicate: 0, questions: 0, warning: meta.warning || null, units: meta.units || null, truncated: Boolean(meta.truncated) };
  const now = Date.now();
  await tx(async () => {
    await stmts.deleteItemsForJob.run(job.id);
    await questions.dismissQuestionsForJob(job.id);
    for (const [seq, item] of prepared.entries()) {
      const evaluation = await evaluateItem(item, { workspaceId: job.workspaceId, collectionId: job.collectionId, sourceName, index });
      const id = newId('ii');
      await stmts.insertItem.run(
        id, job.id, job.workspaceId, item.type, item.title, jsonStringify(item.fields), item.body, item.sourceRef, item.excerpt,
        item.confidence, evaluation.status, jsonStringify(item.ambiguities), evaluation.matchEntryId, jsonStringify(evaluation.diff), seq, now
      );
      if (evaluation.status !== 'duplicate') stats.questions += (await questionsFor(job, id, item, evaluation)).length;
      stats.total += 1;
      stats[evaluation.status] = (stats[evaluation.status] || 0) + 1;
    }
    await stmts.setJobStats.run(jsonStringify(stats), Date.now(), job.id);
  });
  return stats;
}

async function recountStats(jobId) {
  const items = (await stmts.itemsForJob.all(jobId)).map(rowToItem);
  const job = await stmts.getJob.get(jobId);
  const stats = { ...(jsonParse(job?.stats_json, {}) || {}), total: items.length, new: 0, changed: 0, conflict: 0, incomplete: 0, duplicate: 0 };
  for (const item of items) stats[item.status] = (stats[item.status] || 0) + 1;
  stats.questions = (await questions.listQuestions(job.workspace_id, { jobId, status: 'open' })).length;
  stats.approved = items.filter((i) => i.decision === 'approved').length;
  stats.published = items.filter((i) => i.decision === 'published').length;
  await stmts.setJobStats.run(jsonStringify(stats), Date.now(), jobId);
  return stats;
}

// ---------- Spreadsheet mapping (K7) ----------

async function confirmMapping(jobId, workspaceId, { sheets = [] } = {}) {
  const row = await getJobRow(jobId, workspaceId);
  if (row.status !== 'needs_mapping' && row.status !== 'review') throw new ImportError('This import is not waiting for a column mapping', 409, 'BAD_STATE');
  const stored = jsonParse(row.mapping_json, {}) || {};
  const items = [];
  for (const sheet of stored.sheets || []) {
    const choice = sheets.find((s) => s.name === sheet.name) || { name: sheet.name, ...sheet.proposal };
    if (choice.skip) continue;
    const type = normalizeType(choice.type || sheet.proposal?.type);
    const columns = Object.fromEntries(Object.entries(choice.columns || sheet.proposal?.columns || {})
      .filter(([, header]) => sheet.headers.includes(header)));
    if (!Object.keys(columns).length) continue;
    sheet.rows.forEach((rowData, i) => {
      const fields = {};
      for (const [field, header] of Object.entries(columns)) {
        if (rowData[header] !== undefined) fields[field] = rowData[header];
      }
      if (!Object.values(fields).some((v) => String(v).trim())) return;
      items.push({ type, fields, confidence: 0.9, sourceRef: `${sheet.name} · row ${i + 2}`, excerpt: JSON.stringify(rowData).slice(0, 600) });
    });
    sheet.proposal = { ...(sheet.proposal || {}), type, columns, confirmed: true };
  }
  if (!items.length) throw new ImportError('No rows could be imported with this mapping');
  await stmts.setJobMapping.run(jsonStringify(stored), Date.now(), jobId);
  const stats = await stageItems(rowToJob(row), items, { units: (jsonParse(row.stats_json, {}) || {}).units });
  await setJob(jobId, { status: 'review', progress: 100, stage: `${stats.total} item(s) ready for review` });
  realtime.toWorkspace(workspaceId, 'knowledge_import_ready', { jobId, status: 'review', stats });
  return await getJob(jobId, workspaceId, { withItems: true });
}

// ---------- Review ----------

async function getJob(jobId, workspaceId, { withItems = false } = {}) {
  const row = await getJobRow(jobId, workspaceId);
  const job = rowToJob({ ...row, filename: await sourceFilename(row.source_id) });
  if (withItems) {
    job.items = (await stmts.itemsForJob.all(jobId)).map(rowToItem);
    job.questions = await questions.listQuestions(workspaceId, { jobId, status: 'open' });
  }
  return job;
}

async function listJobs(workspaceId) {
  return (await stmts.listJobs.all(workspaceId)).map(rowToJob);
}

async function saveItem(item) {
  await stmts.updateItem.run(item.type, item.title, jsonStringify(item.fields), item.body, item.status, jsonStringify(item.ambiguities), item.matchEntryId,
    jsonStringify(item.diff), toInt(item.acceptAsIs), item.decision, Date.now(), item.id);
}

// Re-evaluates an item after an edit or an answer; questions whose field is now
// filled are closed.
async function reevaluate(job, item) {
  const evaluation = await evaluateItem(item, { workspaceId: job.workspace_id, collectionId: job.collection_id, sourceName: await sourceFilename(job.source_id), index: await existingIndex(job.workspace_id, job.collection_id) });
  item.status = evaluation.status;
  item.matchEntryId = evaluation.matchEntryId;
  item.diff = evaluation.diff ? { ...evaluation.diff, resolved: item.diff?.resolved || evaluation.diff.resolved || null } : null;
  if (item.diff?.resolved === 'new' && item.status === 'conflict') item.status = 'changed';
  // A "missing field" question closes itself once the field is filled (by an edit or an answer).
  for (const q of await questions.openQuestionsForItem(item.id)) {
    if (q.questionKey === `missing:${q.field}` && q.field && !evaluation.missing.includes(q.field)) {
      await questions.setAnswered(q.id, { status: 'resolved', answer: String(item.fields[q.field] ?? '') });
    }
  }
  if (item.decision === 'approved' && !canApprove(item)) item.decision = 'pending';
  await saveItem(item);
  return item;
}

// Incomplete and conflicting items need answers first (or "approve as is");
// open ambiguity questions do not block a single approval.
function canApprove(item) {
  if (item.status === 'duplicate') return false;
  return APPROVABLE.has(item.status) || Boolean(item.acceptAsIs);
}

async function getItemFor(jobId, itemId, workspaceId) {
  const job = await getJobRow(jobId, workspaceId);
  const item = rowToItem(await stmts.getItem.get(String(itemId || '')));
  if (!item || item.jobId !== job.id) throw new ImportError('Item not found', 404, 'NOT_FOUND');
  return { job, item };
}

async function updateItem(jobId, itemId, workspaceId, patch = {}) {
  const { job, item } = await getItemFor(jobId, itemId, workspaceId);
  if (item.decision === 'published') throw new ImportError('This item is already published', 409, 'BAD_STATE');
  if (patch.type !== undefined || patch.fields !== undefined || patch.title !== undefined || patch.body !== undefined) {
    item.type = normalizeType(patch.type ?? item.type);
    if (patch.fields !== undefined) item.fields = normalizeFields(item.type, patch.fields).fields;
    if (patch.body !== undefined) item.body = cleanString(patch.body, 20000);
    item.title = cleanString(patch.title ?? item.title, 200) || titleFor(item.type, item.fields, item.body) || 'Untitled';
  }
  if (patch.acceptAsIs !== undefined) item.acceptAsIs = Boolean(patch.acceptAsIs);
  await reevaluate(job, item);
  if (patch.decision !== undefined) {
    if (patch.decision === 'approved') {
      if (!canApprove(item)) throw new ImportError(item.status === 'duplicate' ? 'This item already exists in the knowledge' : 'Answer the open questions first, or approve it as is', 409, 'NEEDS_ANSWERS');
      item.decision = 'approved';
    } else if (patch.decision === 'rejected') {
      item.decision = 'rejected';
      await questions.dismissQuestionsForItem(item.id);
    } else item.decision = 'pending';
    await saveItem(item);
  }
  await recountStats(job.id);
  return rowToItem(await stmts.getItem.get(item.id));
}

// Bulk approve: explicit ids, or every high-confidence item without problems.
async function approveItems(jobId, workspaceId, { itemIds = null, highConfidence = false } = {}) {
  const job = await getJobRow(jobId, workspaceId);
  const items = (await stmts.itemsForJob.all(job.id)).map(rowToItem).filter((i) => i.decision === 'pending');
  let approved = 0;
  let skipped = 0;
  await tx(async () => {
    for (const item of items) {
      if (Array.isArray(itemIds) && !itemIds.includes(item.id)) continue;
      if (highConfidence && (item.confidence < HIGH_CONFIDENCE || !APPROVABLE.has(item.status) || (await questions.openQuestionsForItem(item.id)).length > 0)) continue;
      if (!canApprove(item)) { skipped += 1; continue; }
      item.decision = 'approved';
      await saveItem(item);
      approved += 1;
    }
  });
  const stats = await recountStats(job.id);
  return { approved, skipped, stats };
}

// Publishes approved items into the collection: new entries, or a new version
// of the matched entry.
async function publishJob(jobId, workspaceId, userId) {
  const job = await getJobRow(jobId, workspaceId);
  if (!await store.getCollection(job.collection_id, workspaceId)) throw new ImportError('The target collection no longer exists', 409, 'BAD_STATE');
  const items = (await stmts.itemsForJob.all(job.id)).map(rowToItem).filter((i) => i.decision === 'approved');
  let created = 0;
  let updated = 0;
  for (const item of items) {
    const input = { collectionId: job.collection_id, type: item.type, title: item.title, fields: item.fields, body: item.body };
    let entry = item.matchEntryId ? await store.getEntry(item.matchEntryId, workspaceId) : null;
    if (entry) {
      entry = await store.updateEntry(entry.id, workspaceId, input, { userId, source: 'import', sourceId: job.source_id, sourceRef: item.sourceRef });
      updated += 1;
    } else {
      entry = await store.createEntry(workspaceId, input, { userId, source: 'import', sourceId: job.source_id, sourceRef: item.sourceRef });
      created += 1;
    }
    await stmts.setPublished.run(entry.id, Date.now(), item.id);
    await questions.dismissQuestionsForItem(item.id);
  }
  const stats = await recountStats(job.id);
  const remaining = (await stmts.itemsForJob.all(job.id)).map(rowToItem).filter((i) => i.decision === 'pending' && i.status !== 'duplicate').length;
  await setJob(job.id, { status: remaining ? 'review' : 'published', progress: 100, stage: `${stats.published || 0} published` });
  realtime.toWorkspace(workspaceId, 'knowledge_updated', { collectionId: job.collection_id, created, updated });
  return { created, updated, stats };
}

// ---------- Questions (K5, K6) ----------

async function answerQuestion(questionId, workspaceId, { answer, skip = false, collectionId = null } = {}, userId = null) {
  const question = await questions.getQuestion(questionId, workspaceId);
  if (!question) throw new ImportError('Question not found', 404, 'NOT_FOUND');
  if (question.status !== 'open') throw new ImportError('This question is already answered', 409, 'BAD_STATE');
  const text = String(answer ?? '').trim();
  if (!skip && !text) throw new ImportError('Type an answer or skip the question');

  // From a chat: the answer becomes an FAQ entry right away.
  if (question.origin === 'chat') {
    if (skip) return { question: await questions.setAnswered(question.id, { status: 'skipped', userId }) };
    let collection = await store.getCollection(collectionId || question.collectionId, workspaceId) || (await store.listCollections(workspaceId))[0];
    if (!collection) collection = await store.createCollection(workspaceId, { name: 'General' });
    const entry = await store.createEntry(workspaceId, { collectionId: collection.id, type: 'faq', title: question.question, fields: { question: question.question, answer: text } }, { userId, source: 'chat_question' });
    realtime.toWorkspace(workspaceId, 'knowledge_updated', { collectionId: collection.id, created: 1, updated: 0 });
    return { question: await questions.setAnswered(question.id, { answer: text, userId }), entry };
  }

  const itemRow = question.importItemId ? await stmts.getItem.get(question.importItemId) : null;
  const item = rowToItem(itemRow);
  const job = item ? await stmts.getJob.get(item.jobId) : null;
  if (!item || !job) return { question: await questions.setAnswered(question.id, { status: skip ? 'skipped' : 'answered', answer: text || null, userId }) };

  if (question.origin === 'conflict') {
    const choice = skip ? 'keep' : (text === 'new' ? 'new' : 'keep');
    if (choice === 'keep') {
      item.decision = 'rejected';
      await saveItem(item);
      await questions.dismissQuestionsForItem(item.id);
    } else {
      item.diff = { ...(item.diff || {}), resolved: 'new' };
      await reevaluate(job, item);
    }
    const answered = await questions.setAnswered(question.id, { answer: choice, userId, status: 'answered' });
    await recountStats(job.id);
    return { question: answered, item: rowToItem(await stmts.getItem.get(item.id)) };
  }

  // Missing field or ambiguity from the importer.
  let answered;
  if (skip) {
    // "Not applicable": the item may be approved without this field.
    item.acceptAsIs = item.acceptAsIs || Boolean(question.field);
    answered = await questions.setAnswered(question.id, { status: 'skipped', userId });
  } else {
    const value = question.field && PRICE_FIELDS.has(question.field) ? parsePrice(text) : text;
    if (question.field && PRICE_FIELDS.has(question.field) && value === null) {
      throw new ImportError('Enter the price as a number, for example 150000 or 150rb');
    }
    answered = await questions.setAnswered(question.id, { answer: text, userId });
    if (question.field) {
      item.fields = normalizeFields(item.type, { ...item.fields, [question.field]: value }).fields;
      if (item.type === 'product' && question.field === 'name') item.title = cleanString(text, 200);
    } else {
      item.body = `${item.body ? `${item.body}\n` : ''}${text}`.slice(0, 20000);
    }
    item.ambiguities = item.ambiguities.filter((a) => !question.question.includes(a));
  }
  await reevaluate(job, item);
  await recountStats(job.id);
  return { question: answered, item: rowToItem(await stmts.getItem.get(item.id)) };
}

// ---------- Sources ----------

async function listSources(workspaceId) {
  return (await stmts.listSources.all(workspaceId)).map((row) => ({
    id: row.id, collectionId: row.collection_id, filename: row.filename, mime: row.mime, size: row.size,
    uploadedBy: row.uploaded_by, uploadedAt: row.uploaded_at, jobId: row.job_id, jobStatus: row.job_status, entryCount: row.entry_count
  }));
}

// Deletes the file and its imports; published entries stay (they are knowledge now).
async function deleteSource(sourceId, workspaceId) {
  const row = await stmts.getSource.get(String(sourceId || ''));
  if (!row || row.workspace_id !== workspaceId) throw new ImportError('Source not found', 404, 'NOT_FOUND');
  for (const job of await stmts.jobsForSource.all(row.id)) await questions.dismissQuestionsForJob(job.id);
  await stmts.deleteSource.run(row.id);
  if (row.path && path.resolve(row.path).startsWith(path.resolve(UPLOAD_ROOT))) {
    try { fs.rmSync(row.path, { force: true }); } catch { /* already gone */ }
  }
}

module.exports = {
  ImportError,
  UPLOAD_ROOT,
  MAX_FILE_BYTES,
  startImport,
  getJob,
  listJobs,
  confirmMapping,
  updateItem,
  approveItems,
  publishJob,
  answerQuestion,
  listSources,
  deleteSource,
  stageItems
};
