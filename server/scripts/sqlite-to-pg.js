#!/usr/bin/env node
// Imports a legacy SQLite database (the app.db of versions before PostgreSQL)
// into the PostgreSQL database at DATABASE_URL — the same import the server
// runs by itself at first boot (sqliteImport.js).
//
//   node scripts/sqlite-to-pg.js --dry-run            read, import, verify, roll back
//   node scripts/sqlite-to-pg.js                      import and rename app.db
//   node scripts/sqlite-to-pg.js --file /path/app.db  another file
//   node scripts/sqlite-to-pg.js --keep-file          import, do not rename the file
//
// The schema is created/migrated first. The target must hold no application
// data (the import refuses otherwise). Exit code 0 = success.
const path = require('path');

function parseArgs(argv) {
  const args = { dryRun: false, keepFile: false, file: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--keep-file') args.keepFile = true;
    else if (arg === '--file') args.file = argv[++i];
    else if (arg.startsWith('--file=')) args.file = arg.slice('--file='.length);
    else if (arg === '--help' || arg === '-h') args.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Usage: node scripts/sqlite-to-pg.js [--dry-run] [--keep-file] [--file path/to/app.db]');
    return 0;
  }
  const db = require('../db');
  const { importSqlite, postgresIsEmpty, renameMigrated, logReport } = require('../sqliteImport');
  const file = path.resolve(args.file || db.LEGACY_SQLITE_FILE);
  try {
    await db.initSchema();
    if (!(await postgresIsEmpty())) {
      console.error('[sqlite-to-pg] the PostgreSQL database already holds data: refusing to import into it.');
      return 1;
    }
    console.log(`[sqlite-to-pg] ${args.dryRun ? 'DRY RUN: ' : ''}importing ${file}`);
    const report = await importSqlite(file, { dryRun: args.dryRun });
    logReport(report);
    const total = report.tables.reduce((sum, t) => sum + t.imported, 0);
    const skipped = report.tables.reduce((sum, t) => sum + t.skipped, 0);
    if (args.dryRun) {
      console.log(`[sqlite-to-pg] dry run OK: ${total} row(s) would be imported (${skipped} orphan row(s) skipped); nothing was written.`);
    } else {
      console.log(`[sqlite-to-pg] imported ${total} row(s) (${skipped} orphan row(s) skipped).`);
      if (!args.keepFile) console.log(`[sqlite-to-pg] renamed ${renameMigrated(file).join(', ')}`);
    }
    return 0;
  } finally {
    await db.close();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(`[sqlite-to-pg] FAILED: ${error.message}`);
    process.exit(1);
  });
