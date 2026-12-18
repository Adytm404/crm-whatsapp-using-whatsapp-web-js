// Knowledge v2 (K1, K2): collections of typed entries with versions, plus a
// PostgreSQL full-text index (knowledge/search.js) used by the agent runtime to retrieve only the relevant
// entries. Every function is scoped by workspace id.
//
// The old ai_knowledge_bases table stays for compatibility: each knowledge base
// is mirrored into a collection with id `kc_<kbId>` whose entries are notes
// (syncLegacyKnowledgeBase), so chatbots that still point at knowledge_base_id
// keep working.
const crypto = require('crypto');
const { one, many, run, tx, jsonStringify, jsonParse } = require('../db');
const {
  ENTRY_TYPES, normalizeType, normalizeFields, titleFor, fieldsToText, cleanString
} = require('./normalize');
// Full-text search lives only in search.js.
const searchIndex = require('./search');

const ENTRY_STATUSES = ['active', 'archived'];

const INSERT_ENTRY_SQL = `
  INSERT INTO knowledge_entries (id, workspace_id, collection_id, type, title, fields_json, body, source, source_id, source_ref,
    status, valid_from, valid_to, version, approved_by, approved_at, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
const UPDATE_COLLECTION_SQL = 'UPDATE knowledge_collections SET name = ?, description = ?, updated_at = ? WHERE id = ?';
const LEGACY_ENTRY_IDS_SQL = "SELECT id FROM knowledge_entries WHERE collection_id = ? AND source = 'legacy_kb'";

class KnowledgeError extends Error {
  constructor(message, status = 400, code = 'VALIDATION') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function newId(prefix) {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

function rowToCollection(row) {
  if (!row) return null;
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    description: row.description || '',
    legacyKbId: row.legacy_kb_id || null,
    entryCount: Number(row.entry_count) || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function rowToEntry(row) {
  if (!row) return null;
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    collectionId: row.collection_id,
    type: row.type,
    title: row.title || '',
    fields: jsonParse(row.fields_json, {}) || {},
    body: row.body || '',
    source: row.source || null,
    sourceId: row.source_id || null,
    sourceRef: row.source_ref || null,
    status: row.status,
    validFrom: row.valid_from || null,
    validTo: row.valid_to || null,
    version: Number(row.version) || 1,
    approvedBy: row.approved_by || null,
    approvedAt: row.approved_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

// ---------- Collections ----------

async function listCollections(workspaceId) {
  return (await many(`
    SELECT c.*, (SELECT COUNT(*) FROM knowledge_entries e WHERE e.collection_id = c.id AND e.status = 'active') AS entry_count
    FROM knowledge_collections c WHERE c.workspace_id = ? ORDER BY c.created_at ASC`, [workspaceId])).map(rowToCollection);
}

async function getCollection(id, workspaceId) {
  const collection = rowToCollection(await one('SELECT * FROM knowledge_collections WHERE id = ?', [String(id || '')]));
  if (!collection || collection.workspaceId !== workspaceId) return null;
  return collection;
}

async function requireCollection(id, workspaceId) {
  const collection = await getCollection(id, workspaceId);
  if (!collection) throw new KnowledgeError('Collection not found', 404, 'NOT_FOUND');
  return collection;
}

async function createCollection(workspaceId, { name, description } = {}, { id = null, legacyKbId = null } = {}) {
  const clean = cleanString(name, 80);
  if (!clean) throw new KnowledgeError('Collection name is required');
  const now = Date.now();
  const collectionId = id || newId('kc');
  await run('INSERT INTO knowledge_collections (id, workspace_id, name, description, legacy_kb_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [collectionId, workspaceId, clean, cleanString(description, 500), legacyKbId, now, now]);
  return getCollection(collectionId, workspaceId);
}

async function updateCollection(id, workspaceId, { name, description } = {}) {
  const existing = await requireCollection(id, workspaceId);
  const clean = name === undefined ? existing.name : cleanString(name, 80);
  if (!clean) throw new KnowledgeError('Collection name is required');
  await run(UPDATE_COLLECTION_SQL, [clean, description === undefined ? existing.description : cleanString(description, 500), Date.now(), id]);
  return getCollection(id, workspaceId);
}

async function deleteCollection(id, workspaceId) {
  await requireCollection(id, workspaceId);
  await tx(async (t) => {
    await searchIndex.removeCollection(id);
    await t.run('DELETE FROM knowledge_collections WHERE id = ?', [id]);
  });
}

// Collections a set of ids resolves to inside a workspace (unknown ids dropped).
async function filterCollectionIds(workspaceId, ids) {
  if (!Array.isArray(ids)) return [];
  const unique = Array.from(new Set(ids.map(String)));
  if (unique.length === 0) return [];
  const found = new Set((await many('SELECT id FROM knowledge_collections WHERE workspace_id = ? AND id = ANY(?)', [workspaceId, unique])).map((r) => r.id));
  return unique.filter((id) => found.has(id));
}

// ---------- Entries ----------

async function indexEntry(entry) {
  await searchIndex.indexEntry(entry);
}

function toTimestamp(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(n) ? n : null;
}

function prepareEntryInput(input, existing = null) {
  const type = normalizeType(input.type ?? existing?.type);
  const { fields } = normalizeFields(type, input.fields ?? existing?.fields ?? {});
  const body = input.body === undefined ? (existing?.body || '') : cleanString(input.body, 20000);
  if (type === 'note' && !fields.content && body) fields.content = cleanString(body, 4000);
  const title = cleanString(input.title ?? existing?.title, 200) || titleFor(type, fields, body.slice(0, 80));
  if (!title && !body && Object.keys(fields).length === 0) throw new KnowledgeError('An entry needs a title, fields or text');
  const status = ENTRY_STATUSES.includes(input.status) ? input.status : (existing?.status || 'active');
  return {
    type,
    title: title || 'Untitled',
    fields,
    body,
    status,
    validFrom: input.validFrom === undefined ? (existing?.validFrom ?? null) : toTimestamp(input.validFrom),
    validTo: input.validTo === undefined ? (existing?.validTo ?? null) : toTimestamp(input.validTo)
  };
}

async function createEntry(workspaceId, input = {}, { userId = null, source = 'manual', sourceId = null, sourceRef = null } = {}) {
  const collection = await requireCollection(input.collectionId, workspaceId);
  const data = prepareEntryInput(input);
  const now = Date.now();
  const id = newId('ke');
  await tx(async (t) => {
    await t.run(INSERT_ENTRY_SQL, [
      id, workspaceId, collection.id, data.type, data.title, jsonStringify(data.fields), data.body,
      source, sourceId, sourceRef, data.status, data.validFrom, data.validTo, 1, userId, now, now, now
    ]);
    await indexEntry({ id, workspaceId, collectionId: collection.id, ...data });
  });
  return getEntry(id, workspaceId);
}

async function getEntry(id, workspaceId) {
  const entry = rowToEntry(await one('SELECT * FROM knowledge_entries WHERE id = ?', [String(id || '')]));
  if (!entry || entry.workspaceId !== workspaceId) return null;
  return entry;
}

// Updates bump the version and keep a snapshot of the previous one.
async function updateEntry(id, workspaceId, input = {}, { userId = null, source, sourceId, sourceRef } = {}) {
  const existing = await getEntry(id, workspaceId);
  if (!existing) throw new KnowledgeError('Entry not found', 404, 'NOT_FOUND');
  const collectionId = input.collectionId ? (await requireCollection(input.collectionId, workspaceId)).id : existing.collectionId;
  const data = prepareEntryInput(input, existing);
  const now = Date.now();
  await tx(async (t) => {
    await t.run(`
      INSERT INTO knowledge_entry_versions (entry_id, version, snapshot_json, changed_by, created_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(entry_id, version) DO UPDATE SET snapshot_json = excluded.snapshot_json, changed_by = excluded.changed_by, created_at = excluded.created_at`,
    [existing.id, existing.version, jsonStringify(existing), userId, now]);
    await t.run(`
      UPDATE knowledge_entries SET collection_id = ?, type = ?, title = ?, fields_json = ?, body = ?, source = ?, source_id = ?, source_ref = ?,
        status = ?, valid_from = ?, valid_to = ?, version = ?, approved_by = ?, approved_at = ?, updated_at = ?
      WHERE id = ?`, [
      collectionId, data.type, data.title, jsonStringify(data.fields), data.body,
      source === undefined ? existing.source : source,
      sourceId === undefined ? existing.sourceId : sourceId,
      sourceRef === undefined ? existing.sourceRef : sourceRef,
      data.status, data.validFrom, data.validTo, existing.version + 1, userId || existing.approvedBy, now, now, id
    ]);
    await indexEntry({ id, workspaceId, collectionId, ...data });
  });
  return getEntry(id, workspaceId);
}

async function deleteEntry(id, workspaceId) {
  if (!(await getEntry(id, workspaceId))) throw new KnowledgeError('Entry not found', 404, 'NOT_FOUND');
  await tx(async (t) => {
    await searchIndex.removeEntry(id);
    await t.run('DELETE FROM knowledge_entries WHERE id = ?', [id]);
  });
}

async function listEntryVersions(id, workspaceId) {
  if (!(await getEntry(id, workspaceId))) throw new KnowledgeError('Entry not found', 404, 'NOT_FOUND');
  return (await many('SELECT * FROM knowledge_entry_versions WHERE entry_id = ? ORDER BY version DESC', [id])).map((row) => ({ version: row.version, entry: jsonParse(row.snapshot_json, null), changedBy: row.changed_by, createdAt: row.created_at }));
}

async function listEntries(workspaceId, { collectionId, type, status = 'active', q, limit = 200, offset = 0 } = {}) {
  if (q && String(q).trim()) {
    const ids = collectionId ? [collectionId] : (await listCollections(workspaceId)).map((c) => c.id);
    return (await searchKnowledge(workspaceId, ids, q, { limit: Math.min(Number(limit) || 50, 200), includeArchived: status === 'all' })
      ).filter((entry) => !type || entry.type === type);
  }
  const where = ['workspace_id = ?'];
  const params = [workspaceId];
  if (collectionId) { where.push('collection_id = ?'); params.push(collectionId); }
  if (type && ENTRY_TYPES.includes(type)) { where.push('type = ?'); params.push(type); }
  if (status && status !== 'all') { where.push('status = ?'); params.push(status); }
  params.push(Math.min(Math.max(Number(limit) || 200, 1), 1000), Math.max(Number(offset) || 0, 0));
  return (await queryEntries(where, params)).map(rowToEntry);
}

// The one dynamic query: filters are fixed column names, values are bound.
function queryEntries(where, params) {
  return many(`SELECT * FROM knowledge_entries WHERE ${where.join(' AND ')} ORDER BY updated_at DESC LIMIT ? OFFSET ?`, params);
}

async function countEntries(workspaceId) {
  return (await many("SELECT type, COUNT(*) AS c FROM knowledge_entries WHERE workspace_id = ? AND status = 'active' GROUP BY type", [workspaceId]))
    .reduce((acc, row) => ({ ...acc, [row.type]: row.c }), {});
}

// ---------- Retrieval (K2) ----------

const { tokenize, buildQuery: buildFtsQuery } = searchIndex;

function isEntryValidNow(entry, now = Date.now()) {
  if (entry.status !== 'active') return false;
  if (entry.validFrom && entry.validFrom > now) return false;
  if (entry.validTo && entry.validTo < now) return false;
  return true;
}

// Top entries for a free-text query inside the given collections, best first.
async function searchKnowledge(workspaceId, collectionIds, text, { limit = 8, includeArchived = false } = {}) {
  const allowed = new Set((collectionIds || []).map(String));
  if (!workspaceId || allowed.size === 0) return [];
  const results = [];
  for (const row of await searchIndex.search(workspaceId, text, { limit: 60 })) {
    if (!allowed.has(row.collectionId)) continue;
    const entry = await getEntry(row.entryId, workspaceId);
    if (!entry || (!includeArchived && !isEntryValidNow(entry))) continue;
    results.push({ ...entry, score: row.score });
    if (results.length >= limit) break;
  }
  return results;
}

function entryToPromptText(entry) {
  const header = `[${entry.type}] ${entry.title}`;
  const fields = fieldsToText(entry.type, entry.fields);
  const body = entry.body && entry.body !== entry.fields?.content ? entry.body : '';
  return [header, fields, body].filter(Boolean).join('\n').slice(0, 1500);
}

async function rebuildFts() {
  await tx(async (t) => {
    await searchIndex.clearIndex();
    for (const row of await t.many("SELECT * FROM knowledge_entries WHERE status = 'active'")) await indexEntry(rowToEntry(row));
  });
}

// ---------- Legacy knowledge bases ----------

function legacyCollectionId(kbId) {
  return `kc_${kbId}`;
}

// Mirrors one ai_knowledge_bases row into its collection (notes). Idempotent.
async function syncLegacyKnowledgeBase(kb) {
  if (!kb?.id || !kb.workspaceId) return null;
  const collectionId = legacyCollectionId(kb.id);
  await tx(async (t) => {
    const collection = await getCollection(collectionId, kb.workspaceId);
    if (!collection) {
      await createCollection(kb.workspaceId, { name: kb.name || 'Knowledge base', description: 'Imported from the old knowledge base' }, { id: collectionId, legacyKbId: kb.id });
    } else if (collection.name !== kb.name && kb.name) {
      await t.run(UPDATE_COLLECTION_SQL, [cleanString(kb.name, 80), collection.description, Date.now(), collectionId]);
    }
    for (const { id } of await t.many(LEGACY_ENTRY_IDS_SQL, [collectionId])) {
      await searchIndex.removeEntry(id);
      await t.run('DELETE FROM knowledge_entries WHERE id = ?', [id]);
    }
    const now = Date.now();
    for (const [index, item] of (kb.items || []).entries()) {
      const title = cleanString(item.title, 200) || `Knowledge ${index + 1}`;
      const body = cleanString(item.content, 20000);
      const id = `ke_${kb.id}_${index}`.slice(0, 120);
      const fields = { content: body.slice(0, 4000) };
      await t.run(INSERT_ENTRY_SQL, [id, kb.workspaceId, collectionId, 'note', title, jsonStringify(fields), body, 'legacy_kb', kb.id, item.id || null, 'active', null, null, 1, null, now, kb.createdAt || now, now]);
      await indexEntry({ id, workspaceId: kb.workspaceId, collectionId, type: 'note', title, fields, body, status: 'active' });
    }
  });
  return getCollection(collectionId, kb.workspaceId);
}

async function removeLegacyKnowledgeBase(kbId, workspaceId) {
  const collection = await getCollection(legacyCollectionId(kbId), workspaceId);
  if (!collection) return;
  // Keep the collection when entries other than the mirrored notes were added to it.
  const others = (await one("SELECT COUNT(*) AS c FROM knowledge_entries WHERE collection_id = ? AND (source IS NULL OR source != 'legacy_kb')", [collection.id])).c;
  if (others > 0) {
    await tx(async (t) => {
      for (const { id } of await t.many(LEGACY_ENTRY_IDS_SQL, [collection.id])) {
        await searchIndex.removeEntry(id);
        await t.run('DELETE FROM knowledge_entries WHERE id = ?', [id]);
      }
    });
    return;
  }
  await deleteCollection(collection.id, workspaceId);
}

// Boot migration: every knowledge base without a collection gets one.
async function migrateLegacyKnowledgeBases() {
  let migrated = 0;
  const rows = await many(`
    SELECT kb.* FROM ai_knowledge_bases kb
    WHERE kb.workspace_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM knowledge_collections c WHERE c.legacy_kb_id = kb.id)`);
  for (const row of rows) {
    await syncLegacyKnowledgeBase({ id: row.id, workspaceId: row.workspace_id, name: row.name, items: jsonParse(row.items_json, []) || [], createdAt: row.created_at });
    migrated += 1;
  }
  // Entries imported from SQLite or restored from an old backup carry no
  // search text yet: index them.
  const indexed = await searchIndex.countIndexed();
  const entryCount = (await one("SELECT COUNT(*) AS c FROM knowledge_entries WHERE status = 'active'")).c;
  if (indexed < entryCount) await rebuildFts();
  return migrated;
}

module.exports = {
  KnowledgeError,
  ENTRY_STATUSES,
  newId,
  listCollections,
  getCollection,
  requireCollection,
  createCollection,
  updateCollection,
  deleteCollection,
  filterCollectionIds,
  createEntry,
  getEntry,
  updateEntry,
  deleteEntry,
  listEntries,
  listEntryVersions,
  countEntries,
  searchKnowledge,
  buildFtsQuery,
  tokenize,
  entryToPromptText,
  rebuildFts,
  legacyCollectionId,
  syncLegacyKnowledgeBase,
  removeLegacyKnowledgeBase,
  migrateLegacyKnowledgeBases
};
