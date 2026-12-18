// One-time import of a legacy SQLite database (server/data/app.db, from the
// versions before PostgreSQL) into an empty PostgreSQL schema.
//
// At boot (index.js) it runs when app.db exists and PostgreSQL holds no data;
// server/scripts/sqlite-to-pg.js runs the same import by hand (--dry-run).
//
//   * every table, parents before children, in ONE transaction;
//   * columns are matched by name (an older SQLite file may lack newer columns:
//     they get their PostgreSQL default); a SQLite column PostgreSQL does not
//     know aborts the import (it would be data loss);
//   * rows are read in rowid order, so messages keep their order (row_seq);
//   * values are coerced to the PostgreSQL column type; anything that cannot
//     be converted aborts the import;
//   * rows whose parent row is missing (possible only if SQLite foreign keys
//     were ever off) are skipped and reported, as ON DELETE CASCADE would have
//     removed them; knowledge_sources.collection_id is set NULL instead;
//   * row counts are compared per table (source - skipped = imported) and any
//     mismatch rolls everything back;
//   * identity sequences continue after the highest imported value;
//   * only after COMMIT is app.db renamed to app.db.migrated-to-pg (plus its
//     -wal / -shm files), so the import never runs twice.
const fs = require('fs');
const { tx, one, LEGACY_SQLITE_FILE } = require('./db');

// Parents before children.
const IMPORT_TABLES = [
  'workspaces',
  'users',
  'devices',
  'wa_platform_settings',
  'ai_settings',
  'backup_settings',
  'ai_knowledge_bases',
  'ai_chatbots',
  'chat_templates',
  'auto_responders',
  'auto_responder_logs',
  'pipelines',
  'chats',
  'messages',
  'broadcasts',
  'knowledge_collections',
  'knowledge_entries',
  'knowledge_entry_versions',
  'knowledge_sources',
  'import_jobs',
  'import_items',
  'knowledge_questions',
  'mcp_servers',
  'mcp_tool_policies',
  'agent_runs',
  'agent_steps',
  'tool_approvals',
  'ai_usage_daily'
];

// Every foreign key of the schema (parent key column is always `id`).
const FOREIGN_KEYS = {
  auto_responders: [{ column: 'device_id', parent: 'devices' }],
  ai_chatbots: [{ column: 'device_id', parent: 'devices' }],
  pipelines: [{ column: 'device_id', parent: 'devices' }],
  chats: [{ column: 'device_id', parent: 'devices' }],
  messages: [{ column: 'device_id', parent: 'devices' }],
  agent_runs: [{ column: 'device_id', parent: 'devices' }],
  agent_steps: [{ column: 'run_id', parent: 'agent_runs' }],
  mcp_tool_policies: [{ column: 'server_id', parent: 'mcp_servers' }],
  tool_approvals: [{ column: 'device_id', parent: 'devices' }],
  knowledge_entries: [{ column: 'collection_id', parent: 'knowledge_collections' }],
  knowledge_entry_versions: [{ column: 'entry_id', parent: 'knowledge_entries' }],
  knowledge_sources: [{ column: 'collection_id', parent: 'knowledge_collections', setNull: true }],
  import_jobs: [{ column: 'source_id', parent: 'knowledge_sources' }],
  import_items: [{ column: 'job_id', parent: 'import_jobs' }]
};
const PARENT_TABLES = new Set(Object.values(FOREIGN_KEYS).flat().map((fk) => fk.parent));

// Identity columns: table -> column.
const IDENTITY_COLUMNS = { auto_responder_logs: 'id', agent_steps: 'id', messages: 'row_seq' };
// SQLite objects that are not data to import
// (FTS5 indexes and their shadow tables, SQLite internals).
const IGNORED_SQLITE_TABLES = /^(knowledge_fts(_\w+)?|message_search(_\w+)?|sqlite_\w+)$/;

const BATCH_ROWS = 500;
const MIGRATED_SUFFIX = '.migrated-to-pg';

class ImportAbort extends Error {}
class DryRunRollback extends Error {}

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function coerce(value, dataType, where) {
  if (value === null || value === undefined) return null;
  if (dataType === 'bigint' || dataType === 'integer' || dataType === 'smallint') {
    if (typeof value === 'bigint') return value.toString();
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw new ImportAbort(`${where}: ${value} is not a valid integer`);
      return String(Math.round(value));
    }
    if (typeof value === 'boolean') return value ? '1' : '0';
    const text = String(value).trim();
    if (text === '') return null;
    if (/^-?\d+$/.test(text)) return text;
    if (/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(text)) return String(Math.round(Number(text)));
    throw new ImportAbort(`${where}: "${text.slice(0, 40)}" is not an integer`);
  }
  if (dataType === 'double precision' || dataType === 'real' || dataType === 'numeric') {
    if (typeof value === 'bigint') return Number(value);
    if (typeof value === 'number') return value;
    const text = String(value).trim();
    if (text === '') return null;
    const n = Number(text);
    if (!Number.isFinite(n)) throw new ImportAbort(`${where}: "${text.slice(0, 40)}" is not a number`);
    return n;
  }
  // text: PostgreSQL text cannot hold NUL characters.
  if (Buffer.isBuffer(value)) return value.toString('utf8').replace(/\u0000/g, '');
  return String(value).replace(/\u0000/g, '');
}

async function postgresColumns(t, table) {
  return t.many(`
    SELECT column_name, data_type FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = ? AND is_generated = 'NEVER'
    ORDER BY ordinal_position`, [table]);
}

async function insertBatch(t, table, columns, rows) {
  if (!rows.length) return;
  const params = [];
  const tuples = rows.map((values) => `(${values.map((value) => { params.push(value); return `$${params.length}`; }).join(', ')})`);
  await t.run(`INSERT INTO ${quoteIdent(table)} (${columns.map(quoteIdent).join(', ')}) VALUES ${tuples.join(', ')}`, params);
}

// True when none of the application tables holds a row.
async function postgresIsEmpty() {
  for (const table of IMPORT_TABLES) {
    if (await one(`SELECT 1 AS present FROM ${quoteIdent(table)} LIMIT 1`)) return false;
  }
  return true;
}

// Merges the WAL into the main file so the renamed file is self-contained.
function checkpoint(file) {
  const Database = require('better-sqlite3');
  try {
    const writable = new Database(file, { fileMustExist: true });
    try { writable.pragma('wal_checkpoint(TRUNCATE)'); } finally { writable.close(); }
  } catch (error) {
    console.warn(`[sqlite-import] could not checkpoint ${file} (${error.message}); reading it as is`);
  }
}

// Imports `file` into PostgreSQL. Returns { tables: [{ table, source, imported,
// skipped, nulled }], ignoredSqliteTables, dryRun }. Throws (and rolls back) on
// any problem. dryRun: everything runs and is verified, then rolled back.
async function importSqlite(file = LEGACY_SQLITE_FILE, { dryRun = false } = {}) {
  if (!fs.existsSync(file)) throw new Error(`SQLite file not found: ${file}`);
  if (!dryRun) checkpoint(file);
  const Database = require('better-sqlite3');
  const sqlite = new Database(file, { readonly: true, fileMustExist: true });
  sqlite.defaultSafeIntegers(true);
  const report = { tables: [], ignoredSqliteTables: [], dryRun };
  try {
    const sqliteTables = new Set(sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
    // Tables this version never reads (left over from other versions): reported, not imported.
    for (const name of Array.from(sqliteTables).filter((n) => !IMPORT_TABLES.includes(n) && !IGNORED_SQLITE_TABLES.test(n))) {
      const rows = Number(sqlite.prepare(`SELECT COUNT(*) AS c FROM ${quoteIdent(name)}`).get().c);
      report.ignoredSqliteTables.push({ table: name, rows });
      console.warn(`[sqlite-import] table ${name} (${rows} row(s)) is not used by this version and is not imported`);
    }

    await tx(async (t) => {
      const keys = new Map(); // parent table -> Set of ids imported
      for (const table of IMPORT_TABLES) {
        const entry = { table, source: 0, imported: 0, skipped: 0, nulled: 0 };
        report.tables.push(entry);
        if (PARENT_TABLES.has(table)) keys.set(table, new Set());
        if (!sqliteTables.has(table)) {
          entry.note = 'not in the SQLite file';
          continue;
        }

        const pgColumns = await postgresColumns(t, table);
        const pgTypes = new Map(pgColumns.map((c) => [c.column_name, c.data_type]));
        const sqliteColumns = sqlite.prepare(`PRAGMA table_info(${quoteIdent(table)})`).all().map((c) => c.name);
        const unknown = sqliteColumns.filter((name) => !pgTypes.has(name));
        if (unknown.length) throw new ImportAbort(`${table}: SQLite columns missing in PostgreSQL: ${unknown.join(', ')}`);
        const columns = sqliteColumns.filter((name) => pgTypes.has(name));
        const fks = (FOREIGN_KEYS[table] || []).filter((fk) => columns.includes(fk.column));

        entry.source = Number(sqlite.prepare(`SELECT COUNT(*) AS c FROM ${quoteIdent(table)}`).get().c);
        const select = sqlite.prepare(`SELECT ${columns.map(quoteIdent).join(', ')} FROM ${quoteIdent(table)} ORDER BY rowid`);
        let batch = [];
        let rowNumber = 0;
        for (const row of select.iterate()) {
          rowNumber += 1;
          let skip = false;
          for (const fk of fks) {
            const value = row[fk.column];
            if (value === null || value === undefined) continue;
            if (!keys.get(fk.parent).has(String(value))) {
              if (fk.setNull) {
                row[fk.column] = null;
                entry.nulled += 1;
              } else {
                skip = true;
              }
            }
          }
          if (skip) {
            entry.skipped += 1;
            continue;
          }
          const values = columns.map((column) => coerce(row[column], pgTypes.get(column), `${table} row ${rowNumber} column ${column}`));
          if (keys.has(table) && row.id !== null && row.id !== undefined) keys.get(table).add(String(row.id));
          batch.push(values);
          if (batch.length >= BATCH_ROWS) {
            await insertBatch(t, table, columns, batch);
            batch = [];
          }
        }
        await insertBatch(t, table, columns, batch);

        entry.imported = Number((await t.one(`SELECT COUNT(*) AS c FROM ${quoteIdent(table)}`)).c);
        if (entry.imported !== entry.source - entry.skipped) {
          throw new ImportAbort(`${table}: ${entry.source} row(s) in SQLite, ${entry.skipped} skipped, but ${entry.imported} in PostgreSQL`);
        }
      }

      for (const [table, column] of Object.entries(IDENTITY_COLUMNS)) {
        await t.one(`SELECT setval(pg_get_serial_sequence('${table}', '${column}'), COALESCE((SELECT MAX(${column}) FROM ${table}), 0) + 1, false)`);
      }
      if (dryRun) throw new DryRunRollback();
    });
  } catch (error) {
    if (!(error instanceof DryRunRollback)) throw error;
  } finally {
    sqlite.close();
  }
  return report;
}

function renameMigrated(file = LEGACY_SQLITE_FILE) {
  const renamed = [];
  for (const suffix of ['', '-wal', '-shm']) {
    const source = `${file}${suffix}`;
    if (!fs.existsSync(source)) continue;
    const target = `${source}${MIGRATED_SUFFIX}`;
    if (fs.existsSync(target)) fs.rmSync(target, { force: true });
    fs.renameSync(source, target);
    renamed.push(target);
  }
  return renamed;
}

function logReport(report, log = console.log) {
  for (const t of report.tables) {
    const extra = [t.skipped ? `${t.skipped} orphan row(s) skipped` : '', t.nulled ? `${t.nulled} reference(s) set NULL` : '', t.note || ''].filter(Boolean).join('; ');
    log(`[sqlite-import]   ${t.table.padEnd(26)} ${String(t.source).padStart(8)} -> ${String(t.imported).padStart(8)}${extra ? `  (${extra})` : ''}`);
  }
}

// Boot hook: import app.db once when PostgreSQL is still empty.
async function importLegacySqliteIfNeeded({ file = LEGACY_SQLITE_FILE, log = console.log } = {}) {
  if (!fs.existsSync(file)) return null;
  if (!(await postgresIsEmpty())) {
    console.warn(`[sqlite-import] ${file} exists but PostgreSQL already has data: not importing it. Move the file away, or run scripts/sqlite-to-pg.js against an empty database.`);
    return null;
  }
  log(`[sqlite-import] importing ${file} into PostgreSQL...`);
  const started = Date.now();
  const report = await importSqlite(file);
  logReport(report, log);
  const renamed = renameMigrated(file);
  log(`[sqlite-import] done in ${Date.now() - started} ms; renamed ${renamed.join(', ')}`);
  return report;
}

module.exports = {
  IMPORT_TABLES,
  MIGRATED_SUFFIX,
  importSqlite,
  importLegacySqliteIfNeeded,
  postgresIsEmpty,
  renameMigrated,
  logReport
};
