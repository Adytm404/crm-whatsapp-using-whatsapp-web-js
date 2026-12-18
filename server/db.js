// PostgreSQL data layer (node-postgres Pool). Every call is async.
//
//   query(sql, params) / many(sql, params) -> rows
//   one(sql, params)                         -> first row | null
//   run(sql, params)                         -> { rowCount, rows }
//   exec(sql)                                -> runs a multi-statement script (no params)
//   tx(async (t) => ...)                     -> BEGIN / COMMIT / ROLLBACK; `t` has the same
//                                               helpers bound to the transaction client
//   statement(sql)                           -> { get, all, run }(...params), a reusable query
//
// SQL may use `?` placeholders (converted to $1..$n outside quoted strings and
// comments) so queries ported from SQLite change little. Inside tx(), the global
// helpers and nested tx() calls join the open transaction (AsyncLocalStorage),
// so module functions called from a transaction take part in it.
//
// The schema lives in server/migrations/NNN_name.sql and is applied by
// initSchema() at boot (see migrations.js).
const path = require('path');
const fs = require('fs');
const { AsyncLocalStorage } = require('async_hooks');
const { Pool, Client, types } = require('pg');

// BIGINT (epoch ms, COUNT(*)) and NUMERIC (SUM, AVG) come back as JS numbers,
// like they did from SQLite. Epoch milliseconds are far below 2^53.
types.setTypeParser(20, (value) => (value === null ? null : Number(value)));
types.setTypeParser(1700, (value) => (value === null ? null : Number(value)));

// CRM_DATA_DIR moves backups (and the legacy SQLite file) elsewhere (tests use a temp dir).
const DATA_DIR = process.env.CRM_DATA_DIR ? path.resolve(process.env.CRM_DATA_DIR) : path.join(__dirname, 'data');
// The SQLite database of installs from before PostgreSQL; imported once at boot (sqliteImport.js).
const LEGACY_SQLITE_FILE = path.join(DATA_DIR, 'app.db');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

class DatabaseConfigError extends Error {}

let pool = null;

function getPool() {
  if (pool) return pool;
  const connectionString = String(process.env.DATABASE_URL || '').trim();
  if (!connectionString) {
    throw new DatabaseConfigError(
      'DATABASE_URL is not set. Point it at PostgreSQL, e.g. postgres://crm:password@postgres:5432/crm (see .env.example).'
    );
  }
  pool = new Pool({
    connectionString,
    max: Math.max(1, Number(process.env.PG_POOL_MAX) || 10),
    application_name: 'crm-whatsapp'
  });
  // An idle client losing its connection must not crash the process.
  pool.on('error', (error) => console.error('[db] idle PostgreSQL client error:', error.message));
  return pool;
}

const txStorage = new AsyncLocalStorage();

// ---------- ? -> $n ----------

const placeholderCache = new Map();

function convertPlaceholders(sql) {
  if (!sql.includes('?')) return sql;
  const cached = placeholderCache.get(sql);
  if (cached) return cached;
  let out = '';
  let n = 0;
  let i = 0;
  const len = sql.length;
  while (i < len) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === "'" || ch === '"') {
      // Quoted string / identifier; a doubled quote is an escaped quote.
      let j = i + 1;
      while (j < len) {
        if (sql[j] === ch) {
          if (sql[j + 1] === ch) { j += 2; continue; }
          break;
        }
        j += 1;
      }
      out += sql.slice(i, j + 1);
      i = j + 1;
    } else if (ch === '-' && next === '-') {
      const j = sql.indexOf('\n', i);
      const end = j === -1 ? len : j;
      out += sql.slice(i, end);
      i = end;
    } else if (ch === '/' && next === '*') {
      const j = sql.indexOf('*/', i + 2);
      const end = j === -1 ? len : j + 2;
      out += sql.slice(i, end);
      i = end;
    } else if (ch === '?') {
      n += 1;
      out += `$${n}`;
      i += 1;
    } else {
      out += ch;
      i += 1;
    }
  }
  if (placeholderCache.size > 2000) placeholderCache.clear();
  placeholderCache.set(sql, out);
  return out;
}

// undefined -> NULL and booleans -> 0/1 (the schema keeps INTEGER flags, as in SQLite).
function normalizeParams(params) {
  if (params === undefined || params === null) return [];
  const list = Array.isArray(params) ? params : [params];
  return list.map((value) => {
    if (value === undefined) return null;
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (typeof value === 'bigint') return value.toString();
    return value;
  });
}

// ---------- Helpers ----------

function makeHelpers(getExecutor) {
  async function rawQuery(sql, params) {
    return getExecutor().query(convertPlaceholders(String(sql)), normalizeParams(params));
  }
  const helpers = {
    async query(sql, params) {
      return (await rawQuery(sql, params)).rows;
    },
    async many(sql, params) {
      return (await rawQuery(sql, params)).rows;
    },
    async one(sql, params) {
      return (await rawQuery(sql, params)).rows[0] || null;
    },
    async run(sql, params) {
      const result = await rawQuery(sql, params);
      return { rowCount: result.rowCount || 0, rows: result.rows };
    },
    // Multi-statement script, no parameters (simple query protocol).
    async exec(sql) {
      await getExecutor().query(String(sql));
    }
  };
  return helpers;
}

// Outside a transaction: the pool. Inside tx(): its client (until it finished).
function currentExecutor() {
  const store = txStorage.getStore();
  if (store && !store.done) return store.client;
  return getPool();
}

const globalHelpers = makeHelpers(currentExecutor);

async function tx(fn) {
  const outer = txStorage.getStore();
  if (outer && !outer.done) return fn(outer.helpers);
  const client = await getPool().connect();
  const store = { client, done: false, helpers: null };
  store.helpers = { ...makeHelpers(() => client), tx };
  try {
    await client.query('BEGIN');
    const result = await txStorage.run(store, () => fn(store.helpers));
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* connection already gone */ }
    throw error;
  } finally {
    // Promises started inside fn() that outlive it fall back to the pool.
    store.done = true;
    client.release();
  }
}

// Runs fn while holding a session-level advisory lock, so several app
// instances booting at once do the work one after the other. The lock lives on
// its own connection (not taken from the pool), so fn may use the pool freely
// even with PG_POOL_MAX=1. fn receives that connection.
async function withAdvisoryLock(key, fn) {
  getPool(); // same DATABASE_URL check
  const client = new Client({ connectionString: String(process.env.DATABASE_URL).trim(), application_name: 'crm-whatsapp-lock' });
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [key]);
    try {
      return await fn(client);
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [key]).catch(() => {});
    }
  } finally {
    await client.end().catch(() => {});
  }
}

// A named query reused by a module: statement(sql).get(...params) / .all(...) / .run(...)
// (all async). run() resolves to { rowCount, changes, rows }.
function statement(sql) {
  return {
    sql,
    get: (...params) => globalHelpers.one(sql, params),
    all: (...params) => globalHelpers.many(sql, params),
    run: async (...params) => {
      const result = await globalHelpers.run(sql, params);
      return { ...result, changes: result.rowCount };
    }
  };
}

async function close() {
  if (!pool) return;
  const current = pool;
  pool = null;
  await current.end();
}

// ---------- Schema ----------

async function initSchema() {
  return require('./migrations').runSchemaMigrations();
}

// ---------- Row value helpers (unchanged from the SQLite era) ----------

function jsonStringify(value) {
  if (value === null || value === undefined) return null;
  return JSON.stringify(value);
}

function jsonParse(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function toInt(value) {
  return value ? 1 : 0;
}

function fromInt(value) {
  return value === 1 || value === true;
}

module.exports = {
  query: globalHelpers.query,
  many: globalHelpers.many,
  one: globalHelpers.one,
  run: globalHelpers.run,
  exec: globalHelpers.exec,
  tx,
  statement,
  withAdvisoryLock,
  getPool,
  close,
  initSchema,
  convertPlaceholders,
  jsonStringify,
  jsonParse,
  toInt,
  fromInt,
  DatabaseConfigError,
  DATA_DIR,
  LEGACY_SQLITE_FILE
};
