// Full-text search over knowledge entries (K2). The ONLY place that knows how
// the index works: PostgreSQL full-text search on knowledge_entries.search_tsv,
// a generated tsvector over title (weight A), fields_text (B) and body (C),
// with a GIN index (migrations/001_init.sql). fields_text is the typed fields
// as text (normalize.fieldsToText), written here by indexEntry().
//
//   initSearchIndex()                       nothing to create (the schema has it)
//   indexEntry(entry)                       (re)index one entry
//   removeEntry(entryId) / removeCollection(collectionId)
//   search(workspaceId, text, { limit })    -> [{ entryId, collectionId, score }] best first
//   clearIndex() / countIndexed()
//
// Matching keeps the SQLite FTS5 semantics: any of the query words, each as a
// prefix ("gamis" matches "gamisnya"), ranked by ts_rank. Only active entries
// are found. When that finds nothing, a substring (ILIKE) match on the words
// catches very short or partial words the tokenizer drops or splits.
const { many, one, run } = require('../db');
const { fieldsToText } = require('./normalize');

const STOPWORDS = new Set((
  'yang dan di ke dari ini itu ada apa kak ka kakak kk min mimin gan sis mas mbak bang bu pak ya yah dong deh sih nih kah lah gak ga '
  + 'nggak enggak tidak bisa mau saya aku kamu anda untuk dengan atau juga sudah udah masih berapa gimana bagaimana kapan mana '
  + 'tolong mohon halo hai hallo selamat pagi siang sore malam terima kasih makasih thanks oke ok '
  + 'the a an is are of to for and or in on what how do does can you i me my your'
).split(/\s+/));

async function initSearchIndex() {
  // The tsvector column and its GIN index are part of the schema.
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

// to_tsquery('simple', ...) text: any of the words, each as a prefix. Tokens
// hold only letters and digits, so nothing in them is tsquery syntax.
function buildQuery(text) {
  const tokens = tokenize(text);
  if (tokens.length === 0) return null;
  return tokens.map((token) => `${token}:*`).join(' | ');
}

function searchText(entry) {
  return fieldsToText(entry.type, entry.fields) || '';
}

async function indexEntry(entry) {
  if (!entry?.id) return;
  await run('UPDATE knowledge_entries SET fields_text = ? WHERE id = ?', [searchText(entry), entry.id]);
}

// Deleted rows leave the index with them; archived ones are filtered by status.
async function removeEntry() {}

async function removeCollection() {}

function escapeLike(token) {
  return token.replace(/[\\%_]/g, (c) => `\\${c}`);
}

async function search(workspaceId, text, { limit = 60 } = {}) {
  const query = buildQuery(text);
  if (!workspaceId || !query) return [];
  try {
    const rows = await many(`
      SELECT id AS entry_id, collection_id, ts_rank(search_tsv, q) AS rank
      FROM knowledge_entries, to_tsquery('simple', ?) AS q
      WHERE workspace_id = ? AND status = 'active' AND search_tsv @@ q
      ORDER BY rank DESC, updated_at DESC
      LIMIT ?`, [query, workspaceId, limit]);
    if (rows.length > 0) {
      // score: lower is better, like FTS5 bm25.
      return rows.map((row) => ({ entryId: row.entry_id, collectionId: row.collection_id, score: -Number(row.rank) }));
    }
    const tokens = tokenize(text);
    const likeClauses = tokens.map(() => "(coalesce(title, '') || ' ' || coalesce(fields_text, '') || ' ' || coalesce(body, '')) ILIKE ?");
    const fallback = await many(`
      SELECT id AS entry_id, collection_id
      FROM knowledge_entries
      WHERE workspace_id = ? AND status = 'active' AND (${likeClauses.join(' OR ')})
      ORDER BY updated_at DESC
      LIMIT ?`, [workspaceId, ...tokens.map((token) => `%${escapeLike(token)}%`), limit]);
    return fallback.map((row) => ({ entryId: row.entry_id, collectionId: row.collection_id, score: 0 }));
  } catch (error) {
    console.warn('[knowledge] search failed:', error.message);
    return [];
  }
}

async function clearIndex() {
  await run('UPDATE knowledge_entries SET fields_text = NULL WHERE fields_text IS NOT NULL');
}

// Active entries whose search text has been written (NULL = never indexed,
// e.g. rows imported from SQLite or restored from an old backup).
async function countIndexed() {
  return (await one("SELECT COUNT(*) AS c FROM knowledge_entries WHERE status = 'active' AND fields_text IS NOT NULL")).c;
}

module.exports = { initSearchIndex, indexEntry, removeEntry, removeCollection, search, clearIndex, countIndexed, tokenize, buildQuery };
