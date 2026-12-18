// Whole-database backups as a plain SQL script generated in JS (no pg_dump
// needed): one INSERT per row, tables in FK order, secret columns sealed with
// secretBox. Daily schedule (AI-settings timezone) with retention, manual runs,
// download and restore. Restore runs only the INSERTs of the file inside one
// transaction (TRUNCATE ... CASCADE first), so dumps made by the SQLite
// versions of this app restore too.
const fs = require('fs');
const path = require('path');
const { one, many, run, tx, toInt, fromInt, DATA_DIR } = require('./db');
const { getActiveTimezone, getTimePartsInTimezone } = require('./aiSettings');
const { refreshDevicesFromDatabase } = require('./whatsapp');
const { seal, open, PREFIX } = require('./secretBox');
const { assignDefaultWorkspace, sealSecretsAtRest, backfillUserRoles, migrateKnowledgeV2 } = require('./migrate');

const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const BACKUP_MARKER = '-- CRM WA Backup v1';
const DEFAULT_SCHEDULE_TIME = '02:00';
const DEFAULT_RETENTION_COUNT = 7;
const MIN_RETENTION_COUNT = 1;
const MAX_RETENTION_COUNT = 90;
const SCHEDULER_INTERVAL_MS = 60 * 1000;

// Parents before children (the restore inserts in file order).
const BACKUP_TABLES = [
  'workspaces',
  'users',
  'devices',
  'wa_platform_settings',
  'ai_settings',
  'ai_knowledge_bases',
  'ai_chatbots',
  'chat_templates',
  'auto_responders',
  'auto_responder_logs',
  'pipelines',
  'chats',
  'messages',
  'broadcasts',
  'backup_settings',
  // AI agents, connections and Knowledge v2. The full-text column is generated
  // by PostgreSQL, never dumped. MCP / connection secrets stay encrypted inside
  // the dump exactly as they are at rest.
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
  'ai_usage_daily',
  // Billing: wallet + append-only ledger, prices, trial claims, top-ups and
  // their payment events, reminders, and the platform Duitku settings (API
  // key sealed in the dump).
  'wallets',
  'wallet_ledger',
  'prices',
  'billing_usage_daily',
  'trial_claims',
  'topups',
  'payment_events',
  'notifications',
  'billing_settings',
  // Ops panel data. Not dumped: the audit log (append-only, kept two years and
  // never replaced by a restore), system_events, password links and
  // impersonation sessions (short-lived security records).
  'platform_rules',
  'topup_bonus_rules',
  'promo_codes',
  'operator_approvals',
  'workspace_notes',
  'feature_flags',
  'announcements',
  'leads',
  'channel_quality_events'
];

// Columns written encrypted (see secretBox.js) and decrypted again on restore
// (then sealed again at rest by sealSecretsAtRest). Values already sealed at
// rest are sealed a second time inside the file.
const SECRET_COLUMNS = {
  devices: ['access_token'],
  wa_platform_settings: ['app_secret'],
  ai_settings: ['api_key'],
  billing_settings: ['duitku_api_key']
};

// Identity columns whose sequences continue after the highest restored value.
const IDENTITY_COLUMNS = {
  auto_responder_logs: 'id', agent_steps: 'id', messages: 'row_seq', wallet_ledger: 'id', prices: 'id', payment_events: 'id',
  topup_bonus_rules: 'id', workspace_notes: 'id', channel_quality_events: 'id'
};
// Stable dump order (messages keep their order within the same second).
const DUMP_ORDER = { messages: 'row_seq', auto_responder_logs: 'id', agent_steps: 'id', wallet_ledger: 'id', payment_events: 'id' };
const INSERT_CHUNK = 500;

if (!fs.existsSync(BACKUP_DIR)) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
}

const SELECT_SETTINGS_SQL = `
  SELECT local_enabled, schedule_time, retention_count, last_local_backup_at, last_run_day_stamp
  FROM backup_settings
  WHERE id = 1
`;

const UPSERT_SETTINGS_SQL = `
  INSERT INTO backup_settings (id, local_enabled, schedule_time, retention_count, last_local_backup_at, last_run_day_stamp)
  VALUES (1, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    local_enabled = excluded.local_enabled,
    schedule_time = excluded.schedule_time,
    retention_count = excluded.retention_count,
    last_local_backup_at = excluded.last_local_backup_at,
    last_run_day_stamp = excluded.last_run_day_stamp
`;

let intervalHandle = null;

function normalizeScheduleTime(value) {
  const normalized = String(value || '').trim();
  if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(normalized)) {
    return DEFAULT_SCHEDULE_TIME;
  }
  return normalized;
}

function normalizeRetentionCount(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_RETENTION_COUNT;
  return Math.min(MAX_RETENTION_COUNT, Math.max(MIN_RETENTION_COUNT, Math.floor(parsed)));
}

async function getBackupSettings() {
  const row = await one(SELECT_SETTINGS_SQL);
  return {
    localEnabled: fromInt(row?.local_enabled),
    scheduleTime: normalizeScheduleTime(row?.schedule_time),
    retentionCount: normalizeRetentionCount(row?.retention_count),
    lastLocalBackupAt: Number(row?.last_local_backup_at) || null,
    lastRunDayStamp: String(row?.last_run_day_stamp || '').trim() || null,
    timezone: await getActiveTimezone()
  };
}

async function persistBackupSettings(nextSettings) {
  await run(UPSERT_SETTINGS_SQL, [
    toInt(nextSettings.localEnabled),
    nextSettings.scheduleTime,
    nextSettings.retentionCount,
    nextSettings.lastLocalBackupAt || null,
    nextSettings.lastRunDayStamp || null
  ]);
  return getBackupSettings();
}

async function updateBackupSettings(input = {}) {
  const current = await getBackupSettings();
  return persistBackupSettings({
    ...current,
    localEnabled: input.localEnabled === undefined ? current.localEnabled : Boolean(input.localEnabled),
    scheduleTime: input.scheduleTime === undefined ? current.scheduleTime : normalizeScheduleTime(input.scheduleTime),
    retentionCount: input.retentionCount === undefined ? current.retentionCount : normalizeRetentionCount(input.retentionCount)
  });
}

function sqlIdentifier(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

// standard_conforming_strings is on (PostgreSQL default): only quotes are escaped.
function sqlValue(value) {
  if (value === null || value === undefined) return 'NULL';
  if (Buffer.isBuffer(value)) return `'\\x${value.toString('hex')}'`;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  if (typeof value === 'boolean') return value ? '1' : '0';
  return `'${String(value).replace(/'/g, "''")}'`;
}

// Real columns only: the generated full-text column (knowledge_entries.search_tsv)
// is rebuilt by PostgreSQL on insert.
async function getTableColumns(tableName) {
  const rows = await many(`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = ? AND is_generated = 'NEVER'
    ORDER BY ordinal_position`, [tableName]);
  return rows.map((row) => row.column_name);
}

async function buildInsertStatements(tableName) {
  const columns = await getTableColumns(tableName);
  if (columns.length === 0) return [];

  const order = DUMP_ORDER[tableName] ? ` ORDER BY ${DUMP_ORDER[tableName]}` : '';
  const columnSql = columns.map(sqlIdentifier).join(', ');
  const rows = await many(`SELECT ${columnSql} FROM ${sqlIdentifier(tableName)}${order}`);

  const secrets = SECRET_COLUMNS[tableName] || [];
  return rows.map((row) => {
    const valuesSql = columns.map((column) => sqlValue(secrets.includes(column) ? seal(row[column]) : row[column])).join(', ');
    return `INSERT INTO ${sqlIdentifier(tableName)} (${columnSql}) VALUES (${valuesSql});`;
  });
}

// The BEGIN / TRUNCATE / COMMIT lines document the intent; restore runs only
// the INSERTs (see parseBackup).
async function createBackupSql() {
  const now = new Date();
  const lines = [
    BACKUP_MARKER,
    `-- Generated at ${now.toISOString()}`,
    '-- Format: postgresql',
    'BEGIN;',
    `TRUNCATE TABLE ${BACKUP_TABLES.map(sqlIdentifier).join(', ')} RESTART IDENTITY CASCADE;`
  ];

  // One consistent snapshot for the whole dump.
  await tx(async (t) => {
    await t.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    for (const tableName of BACKUP_TABLES) {
      lines.push(...await buildInsertStatements(tableName));
    }
  });

  lines.push('COMMIT;');
  lines.push('');

  return lines.join('\n');
}

function buildBackupFilename(prefix = 'crm-wa-backup') {
  const now = new Date();
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  return `${prefix}-${stamp}.sql`;
}

function listLocalBackups() {
  if (!fs.existsSync(BACKUP_DIR)) {
    return [];
  }

  return fs.readdirSync(BACKUP_DIR)
    .filter((file) => file.toLowerCase().endsWith('.sql'))
    .map((file) => {
      const filePath = path.join(BACKUP_DIR, file);
      const stat = fs.statSync(filePath);
      return {
        filename: file,
        size: stat.size,
        createdAt: stat.birthtimeMs || stat.mtimeMs,
        updatedAt: stat.mtimeMs
      };
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

function pruneLocalBackups(retentionCount) {
  const files = listLocalBackups();
  for (const file of files.slice(retentionCount)) {
    try {
      fs.rmSync(path.join(BACKUP_DIR, file.filename), { force: true });
    } catch (error) {
      console.warn(`[backup] failed to delete old backup ${file.filename}: ${error.message}`);
    }
  }
}

async function createLocalBackup() {
  const sql = await createBackupSql();
  const filename = buildBackupFilename('crm-wa-local-backup');
  const filePath = path.join(BACKUP_DIR, filename);
  fs.writeFileSync(filePath, sql, 'utf8');

  const settings = await persistBackupSettings({
    ...(await getBackupSettings()),
    lastLocalBackupAt: Date.now(),
    lastRunDayStamp: getTimePartsInTimezone(new Date(), await getActiveTimezone()).dayStamp
  });

  pruneLocalBackups(settings.retentionCount);
  return {
    filename,
    filePath,
    settings
  };
}

// Splits a SQL script into statements on `;` outside quoted strings and
// identifiers; `--` comments are dropped.
function splitStatements(sqlText) {
  const statements = [];
  let current = '';
  let i = 0;
  const len = sqlText.length;
  while (i < len) {
    const ch = sqlText[i];
    if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < len) {
        if (sqlText[j] === ch) {
          if (sqlText[j + 1] === ch) { j += 2; continue; }
          break;
        }
        j += 1;
      }
      current += sqlText.slice(i, j + 1);
      i = j + 1;
    } else if (ch === '-' && sqlText[i + 1] === '-') {
      const nl = sqlText.indexOf('\n', i);
      i = nl === -1 ? len : nl + 1;
    } else if (ch === ';') {
      if (current.trim()) statements.push(current.trim());
      current = '';
      i += 1;
    } else {
      current += ch;
      i += 1;
    }
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}

const INSERT_RE = /^INSERT\s+INTO\s+(?:"([^"]+)"|([A-Za-z_]\w*))\s*\(/i;
const CLEAR_RE = /^(?:DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?)\s+([\s\S]+)$/i;
const IGNORED_RE = /^(PRAGMA|BEGIN|COMMIT|END|ROLLBACK|SET)\b/i;

function tableNamesIn(list) {
  return list
    .replace(/\b(RESTART\s+IDENTITY|CONTINUE\s+IDENTITY|CASCADE|RESTRICT)\b/gi, '')
    .split(',')
    .map((part) => part.trim().split(/\s+/)[0].replace(/^"|"$/g, ''))
    .filter(Boolean);
}

// Accepts dumps made by this version (PostgreSQL) and by the SQLite versions
// (same marker, same INSERT shape; X'..' blobs never occur in these tables).
// Only INSERTs into known tables are run; any other statement makes the restore
// fail, so a backup file cannot carry arbitrary SQL.
function parseBackup(sqlText) {
  const inserts = [];
  const cleared = new Set();
  for (const statement of splitStatements(sqlText)) {
    const insert = statement.match(INSERT_RE);
    if (insert) {
      const table = insert[1] || insert[2];
      if (table === 'knowledge_fts') continue; // SQLite-era search index, rebuilt instead
      if (!BACKUP_TABLES.includes(table)) throw new Error(`Backup contains rows for an unknown table: ${table}`);
      cleared.add(table);
      inserts.push(statement);
      continue;
    }
    const clear = statement.match(CLEAR_RE);
    if (clear) {
      for (const table of tableNamesIn(clear[1])) {
        if (BACKUP_TABLES.includes(table)) cleared.add(table);
      }
      continue;
    }
    if (IGNORED_RE.test(statement)) continue;
    throw new Error(`Backup contains an unsupported statement: ${statement.slice(0, 60)}`);
  }
  // Tables the dump empties (DELETE/TRUNCATE lines) plus every table it fills.
  return { inserts, cleared: BACKUP_TABLES.filter((table) => cleared.has(table)) };
}

async function restoreBackupSql(sqlText) {
  const source = String(sqlText || '');
  if (!source.includes(BACKUP_MARKER)) {
    throw new Error('Invalid backup file');
  }
  const { inserts, cleared } = parseBackup(source);

  await tx(async (t) => {
    if (cleared.length) {
      await t.exec(`TRUNCATE TABLE ${cleared.map(sqlIdentifier).join(', ')} RESTART IDENTITY CASCADE`);
    }
    for (let i = 0; i < inserts.length; i += INSERT_CHUNK) {
      await t.exec(inserts.slice(i, i + INSERT_CHUNK).join(';\n'));
    }
    for (const [table, cols] of Object.entries(SECRET_COLUMNS)) {
      for (const col of cols) {
        const rows = await t.many(`SELECT id, ${col} AS v FROM ${table} WHERE ${col} LIKE ?`, [`${PREFIX}%`]);
        for (const r of rows) {
          let opened;
          try {
            opened = open(r.v);
          } catch {
            throw new Error(`Backup secrets could not be decrypted (${table}.${col}). Set BACKUP_SECRET/JWT_SECRET to the value used when the backup was made.`);
          }
          await t.run(`UPDATE ${table} SET ${col} = ? WHERE id = ?`, [opened, r.id]);
        }
      }
    }
    for (const [table, column] of Object.entries(IDENTITY_COLUMNS)) {
      await t.one(`SELECT setval(pg_get_serial_sequence('${table}', '${column}'), COALESCE((SELECT MAX(${column}) FROM ${table}), 0) + 1, false)`);
    }
    // Backups from before workspaces carry no workspace_id: put those rows in the default workspace.
    await backfillUserRoles();
    await assignDefaultWorkspace();
    await sealSecretsAtRest();
    await migrateKnowledgeV2();
    await require('./knowledge/store').rebuildFts();
  });
  await refreshDevicesFromDatabase();
  return {
    restoredAt: Date.now()
  };
}

function getLocalBackupPath(filename) {
  const safeName = path.basename(String(filename || ''));
  const filePath = path.join(BACKUP_DIR, safeName);
  if (!safeName || safeName !== filename || !fs.existsSync(filePath)) {
    throw new Error('Backup file not found');
  }
  return filePath;
}

async function tickLocalBackupScheduler() {
  const settings = await getBackupSettings();
  if (!settings.localEnabled) return;

  const now = getTimePartsInTimezone(new Date(), settings.timezone);
  const [hours, minutes] = settings.scheduleTime.split(':').map(Number);
  const scheduledMinutes = (hours * 60) + minutes;
  const alreadyRanToday = settings.lastRunDayStamp === now.dayStamp;

  if (alreadyRanToday || now.minutes < scheduledMinutes) {
    return;
  }

  try {
    await createLocalBackup();
  } catch (error) {
    console.error('[backup] scheduled local backup failed:', error.message);
  }
}

function startBackupScheduler() {
  if (intervalHandle) return;
  intervalHandle = setInterval(() => {
    tickLocalBackupScheduler().catch((error) => console.error('[backup] scheduler tick failed:', error.message));
  }, SCHEDULER_INTERVAL_MS);
}

module.exports = {
  BACKUP_DIR,
  BACKUP_TABLES,
  buildBackupFilename,
  createBackupSql,
  createLocalBackup,
  getBackupSettings,
  getLocalBackupPath,
  listLocalBackups,
  parseBackup,
  restoreBackupSql,
  startBackupScheduler,
  updateBackupSettings
};
