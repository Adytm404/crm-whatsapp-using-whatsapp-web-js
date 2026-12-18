// Full-text index of knowledge entries (K2). The ONLY place that knows the
// index is SQLite FTS5: swap this file for a Postgres tsvector/GIN version
// (same exported functions) when the data layer moves.
//
//   initSearchIndex()                       create the index if missing
//   indexEntry(entry)                       (re)index one entry; inactive entries are removed
//   removeEntry(entryId) / removeCollection(collectionId)
//   search(workspaceId, text, { limit })    -> [{ entryId, collectionId, score }] best first
//   clearIndex() / countIndexed()
const { db } = require('../db');
const { fieldsToText } = require('./normalize');

const STOPWORDS = new Set((
  'yang dan di ke dari ini itu ada apa kak ka kakak kk min mimin gan sis mas mbak bang bu pak ya yah dong deh sih nih kah lah gak ga '
  + 'nggak enggak tidak bisa mau saya aku kamu anda untuk dengan atau juga sudah udah masih berapa gimana bagaimana kapan mana '
  + 'tolong mohon halo hai hallo selamat pagi siang sore malam terima kasih makasih thanks oke ok '
  + 'the a an is are of to for and or in on what how do does can you i me my your'
).split(/\s+/));

let stmts = null;

function initSearchIndex() {
  db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts USING fts5(
    entry_id UNINDEXED, workspace_id UNINDEXED, collection_id UNINDEXED,
    title, body, fields_text,
    tokenize = 'unicode61 remove_diacritics 2'
  )`);
  stmts = {
    remove: db.prepare('DELETE FROM knowledge_fts WHERE entry_id = ?'),
    insert: db.prepare('INSERT INTO knowledge_fts (entry_id, workspace_id, collection_id, title, body, fields_text) VALUES (?, ?, ?, ?, ?, ?)'),
    removeCollection: db.prepare('DELETE FROM knowledge_fts WHERE collection_id = ?'),
    // bm25 weights follow the column order: title counts most, then fields, then body.
    search: db.prepare(`
      SELECT entry_id, collection_id, bm25(knowledge_fts, 0, 0, 0, 6.0, 1.0, 3.0) AS score
      FROM knowledge_fts WHERE knowledge_fts MATCH ? AND workspace_id = ?
      ORDER BY score LIMIT ?`),
    clear: db.prepare('DELETE FROM knowledge_fts'),
    count: db.prepare('SELECT COUNT(*) AS c FROM knowledge_fts')
  };
}

function ready() {
  if (!stmts) initSearchIndex();
  return stmts;
}

function tokenize(text) {
  return Array.from(new Set(String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter((token) => token.length >= 2 && !STOPWORDS.has(token))))
    .slice(0, 16);
}

// Any of the words, each as a prefix ("gamis" matches "gamisnya").
function buildQuery(text) {
  const tokens = tokenize(text);
  if (tokens.length === 0) return null;
  return tokens.map((token) => `"${token.replace(/"/g, '')}"*`).join(' OR ');
}

function indexEntry(entry) {
  const s = ready();
  s.remove.run(entry.id);
  if (entry.status !== 'active') return;
  s.insert.run(entry.id, entry.workspaceId, entry.collectionId, entry.title || '', entry.body || '', fieldsToText(entry.type, entry.fields));
}

function removeEntry(entryId) {
  ready().remove.run(entryId);
}

function removeCollection(collectionId) {
  ready().removeCollection.run(collectionId);
}

function search(workspaceId, text, { limit = 60 } = {}) {
  const query = buildQuery(text);
  if (!workspaceId || !query) return [];
  try {
    return ready().search.all(query, workspaceId, limit).map((row) => ({ entryId: row.entry_id, collectionId: row.collection_id, score: row.score }));
  } catch (error) {
    console.warn('[knowledge] search failed:', error.message);
    return [];
  }
}

function clearIndex() {
  ready().clear.run();
}

function countIndexed() {
  return ready().count.get().c;
}

module.exports = { initSearchIndex, indexEntry, removeEntry, removeCollection, search, clearIndex, countIndexed, tokenize, buildQuery };
