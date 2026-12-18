const fs = require('fs');
const path = require('path');
const { db, toInt, fromInt, DATA_DIR } = require('./db');
const { getActiveTimezone, getTimePartsInTimezone } = require('./aiSettings');
const { refreshDevicesFromDatabase } = require('./whatsapp');
const { seal, open, PREFIX } = require('./secretBox');
const { assignDefaultWorkspace, sealSecretsAtRest, migrateKnowledgeV2 } = require('./migrate');

const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const BACKUP_MARKER = '-- CRM WA Backup v1';
const DEFAULT_SCHEDULE_TIME = '02:00';
const DEFAULT_RETENTION_COUNT = 7;
const MIN_RETENTION_COUNT = 1;
const MAX_RETENTION_COUNT = 90;
const SCHEDULER_INTERVAL_MS = 60 * 1000;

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
  // AI agents, connections and Knowledge v2 (parents before children). The FTS
  // index is rebuilt after a restore instead of being dumped. MCP / connection
  // secrets stay encrypted inside the dump exactly as they are at rest.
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

// Columns written encrypted (see secretBox.js) and decrypted again on restore.
const SECRET_COLUMNS = {
  devices: ['access_token'],
  wa_platform_settings: ['app_secret'],
  ai_settings: ['api_key']
};

const DELETE_ORDER = [...BACKUP_TABLES].reverse();

db.exec(`
  CREATE TABLE IF NOT EXISTS backup_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    local_enabled INTEGER,
    schedule_time TEXT,
    retention_count INTEGER,
    last_local_backup_at INTEGER,
    last_run_day_stamp TEXT
  )
`);

if (!fs.existsSync(BACKUP_DIR)) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
}

const selectSettingsStmt = db.prepare(`
  SELECT local_enabled, schedule_time, retention_count, last_local_backup_at, last_run_day_stamp
  FROM backup_settings
  WHERE id = 1
`);

const upsertSettingsStmt = db.prepare(`
  INSERT INTO backup_settings (id, local_enabled, schedule_time, retention_count, last_local_backup_at, last_run_day_stamp)
  VALUES (1, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    local_enabled = excluded.local_enabled,
    schedule_time = excluded.schedule_time,
    retention_count = excluded.retention_count,
    last_local_backup_at = excluded.last_local_backup_at,
    last_run_day_stamp = excluded.last_run_day_stamp
`);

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

function getBackupSettings() {
  const row = selectSettingsStmt.get();
  return {
    localEnabled: fromInt(row?.local_enabled),
    scheduleTime: normalizeScheduleTime(row?.schedule_time),
    retentionCount: normalizeRetentionCount(row?.retention_count),
    lastLocalBackupAt: Number(row?.last_local_backup_at) || null,
    lastRunDayStamp: String(row?.last_run_day_stamp || '').trim() || null,
    timezone: getActiveTimezone()
  };
}

function persistBackupSettings(nextSettings) {
  upsertSettingsStmt.run(
    toInt(nextSettings.localEnabled),
    nextSettings.scheduleTime,
    nextSettings.retentionCount,
    nextSettings.lastLocalBackupAt || null,
    nextSettings.lastRunDayStamp || null
  );
  return getBackupSettings();
}

function updateBackupSettings(input = {}) {
  const current = getBackupSettings();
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

function sqlValue(value) {
  if (value === null || value === undefined) return 'NULL';
  if (Buffer.isBuffer(value)) return `X'${value.toString('hex')}'`;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  return `'${String(value).replace(/'/g, "''")}'`;
}

function getTableColumns(tableName) {
  return db.prepare(`PRAGMA table_info(${sqlIdentifier(tableName)})`).all().map((column) => column.name);
}

function buildInsertStatements(tableName) {
  const columns = getTableColumns(tableName);
  if (columns.length === 0) return [];

  const rows = db.prepare(`SELECT * FROM ${sqlIdentifier(tableName)}`).all();
  const columnSql = columns.map(sqlIdentifier).join(', ');

  const secrets = SECRET_COLUMNS[tableName] || [];
  return rows.map((row) => {
    const valuesSql = columns.map((column) => sqlValue(secrets.includes(column) ? seal(row[column]) : row[column])).join(', ');
    return `INSERT INTO ${sqlIdentifier(tableName)} (${columnSql}) VALUES (${valuesSql});`;
  });
}

function createBackupSql() {
  const now = new Date();
  const lines = [
    BACKUP_MARKER,
    `-- Generated at ${now.toISOString()}`,
    'PRAGMA foreign_keys = OFF;',
    'BEGIN TRANSACTION;'
  ];

  for (const tableName of DELETE_ORDER) {
    lines.push(`DELETE FROM ${sqlIdentifier(tableName)};`);
  }

  for (const tableName of BACKUP_TABLES) {
    lines.push(...buildInsertStatements(tableName));
  }

  lines.push('COMMIT;');
  lines.push('PRAGMA foreign_keys = ON;');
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

function createLocalBackup() {
  const sql = createBackupSql();
  const filename = buildBackupFilename('crm-wa-local-backup');
  const filePath = path.join(BACKUP_DIR, filename);
  fs.writeFileSync(filePath, sql, 'utf8');

  const settings = persistBackupSettings({
    ...getBackupSettings(),
    lastLocalBackupAt: Date.now(),
    lastRunDayStamp: getTimePartsInTimezone(new Date(), getActiveTimezone()).dayStamp
  });

  pruneLocalBackups(settings.retentionCount);
  return {
    filename,
    filePath,
    settings
  };
}

async function restoreBackupSql(sqlText) {
  const source = String(sqlText || '');
  if (!source.includes(BACKUP_MARKER)) {
    throw new Error('Invalid backup file');
  }

  db.exec(source);
  for (const [table, cols] of Object.entries(SECRET_COLUMNS)) {
    for (const col of cols) {
      const rows = db.prepare(`SELECT rowid AS rid, ${col} AS v FROM ${table} WHERE ${col} LIKE ?`).all(PREFIX + '%');
      const update = db.prepare(`UPDATE ${table} SET ${col} = ? WHERE rowid = ?`);
      for (const r of rows) {
        try {
          update.run(open(r.v), r.rid);
        } catch {
          throw new Error(`Backup secrets could not be decrypted (${table}.${col}). Set BACKUP_SECRET/JWT_SECRET to the value used when the backup was made.`);
        }
      }
    }
  }
  // Backups from before workspaces carry no workspace_id: put those rows in the default workspace.
  assignDefaultWorkspace();
  sealSecretsAtRest();
  migrateKnowledgeV2();
  require('./knowledge/store').rebuildFts();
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

function tickLocalBackupScheduler() {
  const settings = getBackupSettings();
  if (!settings.localEnabled) return;

  const now = getTimePartsInTimezone(new Date(), settings.timezone);
  const [hours, minutes] = settings.scheduleTime.split(':').map(Number);
  const scheduledMinutes = (hours * 60) + minutes;
  const alreadyRanToday = settings.lastRunDayStamp === now.dayStamp;

  if (alreadyRanToday || now.minutes < scheduledMinutes) {
    return;
  }

  try {
    createLocalBackup();
  } catch (error) {
    console.error('[backup] scheduled local backup failed:', error.message);
  }
}

function startBackupScheduler() {
  if (intervalHandle) return;
  intervalHandle = setInterval(tickLocalBackupScheduler, SCHEDULER_INTERVAL_MS);
}

module.exports = {
  BACKUP_DIR,
  buildBackupFilename,
  createBackupSql,
  createLocalBackup,
  getBackupSettings,
  getLocalBackupPath,
  listLocalBackups,
  restoreBackupSql,
  startBackupScheduler,
  updateBackupSettings
};
