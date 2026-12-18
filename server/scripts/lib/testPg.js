// A throwaway PostgreSQL database for the smoke scripts.
//
//   const testPg = await startTestPg('tenancy');   // sets process.env.DATABASE_URL
//   ...
//   await testPg.stop();                            // drops / shuts it down
//   await testPg.exit(code);                        // stop + exit the process
//
// With DATABASE_URL already set (CI, a local server), a fresh database named
// crm_test_<label>_<random> is created on that server (the URL's role needs
// CREATEDB) and dropped again by stop(). Without it, an embedded PostgreSQL
// (devDependency `embedded-postgres`, downloads its binaries on npm install;
// works on Windows) is started on a free port in a temp dir and removed again.
const os = require('os');
const fs = require('fs');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const { Client } = require('pg');

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function withDatabase(url, database) {
  const u = new URL(url);
  u.pathname = `/${database}`;
  return u.toString();
}

async function closeAppPool() {
  try { await require('../../db').close(); } catch { /* not loaded */ }
}

async function startExternal(baseUrl, label) {
  const database = `crm_test_${label}_${crypto.randomBytes(4).toString('hex')}`.toLowerCase().replace(/[^a-z0-9_]/g, '_');
  const admin = new Client({ connectionString: baseUrl });
  await admin.connect();
  try {
    // UTF8 + C locale, like the Docker database (POSTGRES_INITDB_ARGS).
    await admin.query(`CREATE DATABASE "${database}" ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0`);
  } finally {
    await admin.end();
  }
  const url = withDatabase(baseUrl, database);
  let stopped = false;
  return {
    url,
    embedded: false,
    async stop() {
      if (stopped) return;
      stopped = true;
      await closeAppPool();
      const client = new Client({ connectionString: baseUrl });
      try {
        await client.connect();
        await client.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
      } catch (error) {
        console.warn(`[testPg] could not drop ${database}: ${error.message}`);
      } finally {
        await client.end().catch(() => {});
      }
    }
  };
}

async function startEmbedded() {
  let EmbeddedPostgres;
  try {
    const mod = await import('embedded-postgres');
    EmbeddedPostgres = mod.default || mod;
  } catch (error) {
    throw new Error(`No DATABASE_URL and embedded-postgres is not installed (npm install in server/): ${error.message}`);
  }
  const databaseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-pg-'));
  const port = await freePort();
  const password = crypto.randomBytes(12).toString('hex');
  const pg = new EmbeddedPostgres({
    databaseDir,
    user: 'postgres',
    password,
    port,
    persistent: false,
    // Same as the Docker database (POSTGRES_INITDB_ARGS); without it Windows
    // would create a WIN1252 cluster.
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => {},
    onError: () => {}
  });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase('crm');
  const url = `postgres://postgres:${password}@127.0.0.1:${port}/crm`;
  let stopped = false;
  return {
    url,
    embedded: true,
    async stop() {
      if (stopped) return;
      stopped = true;
      await closeAppPool();
      try { await pg.stop(); } catch (error) { console.warn(`[testPg] stop failed: ${error.message}`); }
      try { fs.rmSync(databaseDir, { recursive: true, force: true }); } catch { /* Windows may hold files briefly */ }
    }
  };
}

async function startTestPg(label = 'smoke') {
  const base = String(process.env.DATABASE_URL || '').trim();
  const handle = base ? await startExternal(base, label) : await startEmbedded();
  process.env.DATABASE_URL = handle.url;
  // Stops the database, then exits. embedded-postgres registers an async exit
  // hook (exit-hook): leave through gracefulExit so it does not complain.
  handle.exit = async (code = 0) => {
    await handle.stop().catch(() => {});
    if (handle.embedded) {
      try {
        const { gracefulExit } = await import('exit-hook');
        gracefulExit(code);
        return;
      } catch { /* fall through */ }
    }
    process.exit(code);
  };
  return handle;
}

module.exports = { startTestPg };
