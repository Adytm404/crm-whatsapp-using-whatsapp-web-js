// Versioned schema migrations: server/migrations/NNN_name.sql, applied in order
// at boot. Each file runs in its own transaction and is recorded in
// schema_migrations; a session advisory lock makes several app instances that
// boot together apply them once. Never edit an applied file: add a new one.
const fs = require('fs');
const path = require('path');
const { withAdvisoryLock } = require('./db');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');
// Arbitrary constant shared by every instance of this app ("crm" + 1).
const SCHEMA_LOCK_KEY = 0x63726d01;

function listMigrationFiles() {
  return fs.readdirSync(MIGRATIONS_DIR)
    .filter((file) => /^\d{3,}_[\w-]+\.sql$/.test(file))
    .sort()
    .map((file) => ({ version: file.split('_')[0], name: file.replace(/\.sql$/, ''), file: path.join(MIGRATIONS_DIR, file) }));
}

async function runSchemaMigrations() {
  return withAdvisoryLock(SCHEMA_LOCK_KEY, async (client) => {
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at BIGINT NOT NULL
    )`);
    const applied = new Set((await client.query('SELECT version FROM schema_migrations')).rows.map((r) => r.version));
    const ran = [];
    for (const migration of listMigrationFiles()) {
      if (applied.has(migration.version)) continue;
      const sql = fs.readFileSync(migration.file, 'utf8');
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version, name, applied_at) VALUES ($1, $2, $3)', [migration.version, migration.name, Date.now()]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        error.message = `migration ${migration.name} failed: ${error.message}`;
        throw error;
      }
      ran.push(migration.name);
      console.log(`[db] applied migration ${migration.name}`);
    }
    return ran;
  });
}

module.exports = { runSchemaMigrations, listMigrationFiles, SCHEMA_LOCK_KEY };
