const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

// CRM_DATA_DIR moves the database and backups elsewhere (tests run against a temp dir).
const DATA_DIR = process.env.CRM_DATA_DIR ? path.resolve(process.env.CRM_DATA_DIR) : path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'app.db');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const db = new Database(DB_FILE);
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('foreign_keys = ON');

const SCHEMA = `
-- One business (tenant). Users, numbers, knowledge bases and quick replies
-- belong to exactly one workspace; per-number data inherits it from the device.
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER,
  updated_at INTEGER
);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  base_url TEXT,
  api_key TEXT,
  model TEXT,
  timezone TEXT
);

CREATE TABLE IF NOT EXISTS backup_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  local_enabled INTEGER,
  schedule_time TEXT,
  retention_count INTEGER,
  last_local_backup_at INTEGER,
  last_run_day_stamp TEXT
);

CREATE TABLE IF NOT EXISTS auto_responders (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  name TEXT,
  enabled INTEGER,
  enable_typing INTEGER,
  once_per_day_per_user INTEGER,
  trigger_type TEXT,
  keywords_json TEXT,
  reply_text TEXT,
  message_mode TEXT,
  media_json TEXT,
  schedule_type TEXT,
  days_json TEXT,
  start_time TEXT,
  end_time TEXT,
  created_at INTEGER,
  updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_auto_responders_device ON auto_responders(device_id);

CREATE TABLE IF NOT EXISTS auto_responder_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rule_id TEXT,
  device_id TEXT,
  user_chat_id TEXT,
  day_key TEXT,
  timestamp INTEGER
);
CREATE INDEX IF NOT EXISTS idx_ar_logs_lookup ON auto_responder_logs(rule_id, device_id, user_chat_id, day_key);
CREATE INDEX IF NOT EXISTS idx_ar_logs_timestamp ON auto_responder_logs(timestamp);

CREATE TABLE IF NOT EXISTS ai_chatbots (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  name TEXT,
  enabled INTEGER,
  enable_typing INTEGER,
  trigger_type TEXT,
  keywords_json TEXT,
  history_count INTEGER,
  system_prompt TEXT,
  fallback_message TEXT,
  knowledge_base_id TEXT,
  knowledge_items_json TEXT,
  schedule_type TEXT,
  days_json TEXT,
  start_time TEXT,
  end_time TEXT,
  created_at INTEGER,
  updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_ai_chatbots_device ON ai_chatbots(device_id);

CREATE TABLE IF NOT EXISTS ai_knowledge_bases (
  id TEXT PRIMARY KEY,
  name TEXT,
  items_json TEXT,
  created_at INTEGER,
  updated_at INTEGER
);

CREATE TABLE IF NOT EXISTS chat_templates (
  id TEXT PRIMARY KEY,
  name TEXT,
  shortcut TEXT,
  content TEXT,
  device_ids_json TEXT,
  created_at INTEGER,
  updated_at INTEGER
);

CREATE TABLE IF NOT EXISTS pipelines (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  name TEXT,
  stages_json TEXT,
  created_at INTEGER,
  updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_pipelines_device ON pipelines(device_id);

CREATE TABLE IF NOT EXISTS chats (
  device_id TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  name TEXT,
  is_group INTEGER,
  phone_number TEXT,
  formatted_phone_number TEXT,
  pipeline_json TEXT,
  unread_count INTEGER,
  last_message_json TEXT,
  timestamp INTEGER,
  profile_pic TEXT,
  PRIMARY KEY (device_id, chat_id),
  FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_chats_timestamp ON chats(device_id, timestamp DESC);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  msg_from TEXT,
  msg_to TEXT,
  from_me INTEGER,
  body TEXT,
  timestamp INTEGER,
  type TEXT,
  has_media INTEGER,
  media_json TEXT,
  ack INTEGER,
  contact_name TEXT,
  quoted_message_json TEXT,
  PRIMARY KEY (device_id, id),
  FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(device_id, chat_id, timestamp);

CREATE TABLE IF NOT EXISTS broadcasts (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  template_name TEXT,
  language TEXT,
  created_by TEXT,
  total INTEGER,
  sent INTEGER,
  failed INTEGER,
  skipped INTEGER,
  status TEXT,
  results_json TEXT,
  numbers_json TEXT,
  payload_json TEXT,
  delay_min REAL,
  delay_max REAL,
  scheduled_at INTEGER,
  created_at INTEGER,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_broadcasts_device ON broadcasts(device_id, created_at DESC);

CREATE TABLE IF NOT EXISTS wa_platform_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  app_id TEXT,
  app_secret TEXT,
  webhook_verify_token TEXT,
  embedded_signup_config_id TEXT,
  graph_api_version TEXT
);
`;

function initSchema() {
  db.exec(SCHEMA);

  // Idempotent column additions for pre-existing installs.
  // SQLite lacks `ADD COLUMN IF NOT EXISTS`; wrap in try/catch and ignore
  // the "duplicate column name" error when the column already exists.
  const addColumnIfMissing = (sql) => {
    try { db.exec(sql); } catch (e) {
      if (!/duplicate column name/i.test(e.message)) throw e;
    }
  };
  addColumnIfMissing('ALTER TABLE pipelines ADD COLUMN max_chats INTEGER');
  addColumnIfMissing('ALTER TABLE ai_settings ADD COLUMN timezone TEXT');

  // WhatsApp Cloud API credentials per device (one device = one business phone number).
  addColumnIfMissing('ALTER TABLE devices ADD COLUMN phone_number_id TEXT');
  addColumnIfMissing('ALTER TABLE devices ADD COLUMN waba_id TEXT');
  addColumnIfMissing('ALTER TABLE devices ADD COLUMN access_token TEXT');
  addColumnIfMissing('ALTER TABLE devices ADD COLUMN connection_type TEXT');
  addColumnIfMissing('ALTER TABLE devices ADD COLUMN phone_info_json TEXT');
  addColumnIfMissing('ALTER TABLE devices ADD COLUMN connected_at INTEGER');
  addColumnIfMissing('ALTER TABLE messages ADD COLUMN error_json TEXT');
  // Business-scoped user id (BSUID) — present even when a user hides their phone behind a username.
  addColumnIfMissing('ALTER TABLE chats ADD COLUMN user_id TEXT');
  // Team workflow: who handles the chat, bot hand-off and marketing opt-out.
  addColumnIfMissing('ALTER TABLE chats ADD COLUMN assigned_user_id TEXT');
  addColumnIfMissing('ALTER TABLE chats ADD COLUMN bot_paused_until INTEGER');
  addColumnIfMissing('ALTER TABLE chats ADD COLUMN opted_out INTEGER');
  addColumnIfMissing('ALTER TABLE chats ADD COLUMN opted_out_at INTEGER');
  addColumnIfMissing('ALTER TABLE chats ADD COLUMN custom_name INTEGER');
  addColumnIfMissing('ALTER TABLE chats ADD COLUMN tags_json TEXT');
  addColumnIfMissing('ALTER TABLE chats ADD COLUMN notes TEXT');
  // Roles: admin (everything) or agent (inbox work only). Accounts that predate
  // roles were all full admins, so they stay admins.
  addColumnIfMissing("ALTER TABLE users ADD COLUMN role TEXT");
  db.exec("UPDATE users SET role = 'admin' WHERE role IS NULL OR role = ''");
  for (const col of ['numbers_json TEXT', 'payload_json TEXT', 'delay_min REAL', 'delay_max REAL', 'scheduled_at INTEGER', 'skipped INTEGER', 'created_by TEXT']) {
    addColumnIfMissing(`ALTER TABLE broadcasts ADD COLUMN ${col}`);
  }
  // Multi-tenant workspaces. Rows that predate them are assigned to the default
  // workspace by migrate.js (assignDefaultWorkspace).
  addColumnIfMissing('ALTER TABLE users ADD COLUMN workspace_id TEXT');
  // Platform (operator) role: owner | support | finance | viewer. NULL = customer user.
  addColumnIfMissing('ALTER TABLE users ADD COLUMN platform_role TEXT');
  addColumnIfMissing('ALTER TABLE devices ADD COLUMN workspace_id TEXT');
  addColumnIfMissing('ALTER TABLE ai_knowledge_bases ADD COLUMN workspace_id TEXT');
  addColumnIfMissing('ALTER TABLE chat_templates ADD COLUMN workspace_id TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS idx_users_workspace ON users(workspace_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_devices_workspace ON devices(workspace_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_kb_workspace ON ai_knowledge_bases(workspace_id)');
  // Installs created before workspaces still carry the old global UNIQUE on
  // chat_templates.shortcut (SQLite cannot drop it without a table rebuild).
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_templates_ws_shortcut ON chat_templates(workspace_id, shortcut)');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_devices_phone_number_id ON devices(phone_number_id) WHERE phone_number_id IS NOT NULL');

  // Channels: a device is a WhatsApp number, a Facebook Page (Messenger) or an
  // Instagram professional account linked to a Page. Rows that predate channels
  // are WhatsApp numbers.
  addColumnIfMissing("ALTER TABLE devices ADD COLUMN channel TEXT NOT NULL DEFAULT 'whatsapp'");
  addColumnIfMissing('ALTER TABLE devices ADD COLUMN page_id TEXT');
  addColumnIfMissing('ALTER TABLE devices ADD COLUMN ig_user_id TEXT');
  addColumnIfMissing('ALTER TABLE devices ADD COLUMN channel_info_json TEXT');
  addColumnIfMissing('ALTER TABLE devices ADD COLUMN token_expires_at INTEGER');
  addColumnIfMissing("ALTER TABLE chats ADD COLUMN channel TEXT NOT NULL DEFAULT 'whatsapp'");
  // Channel-specific context of a message: IG story reply/mention, reaction, postback.
  addColumnIfMissing('ALTER TABLE messages ADD COLUMN meta_json TEXT');
  // One Page per Messenger device, one IG account per Instagram device (a Page
  // may be connected once as Messenger and once through its linked Instagram).
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_devices_messenger_page ON devices(page_id) WHERE page_id IS NOT NULL AND channel = 'messenger'");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_devices_ig_user ON devices(ig_user_id) WHERE ig_user_id IS NOT NULL AND channel = 'instagram'");
  addColumnIfMissing('ALTER TABLE wa_platform_settings ADD COLUMN pages_login_config_id TEXT');
  addColumnIfMissing('ALTER TABLE wa_platform_settings ADD COLUMN human_agent_enabled INTEGER');

  // AI agents: the ai_chatbots table doubles as the agents table. NULL columns
  // mean "a chatbot from before agents" and get the legacy defaults (agent/config.js).
  addColumnIfMissing('ALTER TABLE ai_chatbots ADD COLUMN tools_json TEXT');
  addColumnIfMissing('ALTER TABLE ai_chatbots ADD COLUMN handoff_rules_json TEXT');
  addColumnIfMissing('ALTER TABLE ai_chatbots ADD COLUMN collection_ids_json TEXT');
  addColumnIfMissing('ALTER TABLE ai_chatbots ADD COLUMN mode TEXT');
  addColumnIfMissing('ALTER TABLE ai_chatbots ADD COLUMN max_reply_chars INTEGER');
  // Hand-off to a person: set by the agent runtime, cleared by a staff reply or by hand.
  addColumnIfMissing('ALTER TABLE chats ADD COLUMN needs_human INTEGER');
  addColumnIfMissing('ALTER TABLE chats ADD COLUMN handoff_reason TEXT');
  addColumnIfMissing('ALTER TABLE chats ADD COLUMN handoff_at INTEGER');
  addColumnIfMissing('ALTER TABLE chats ADD COLUMN ai_no_answer_streak INTEGER');
  db.exec(AI_SCHEMA);
  // The knowledge search index (SQLite FTS5) is created by knowledge/search.js.
  require('./knowledge/search').initSearchIndex();
}

// Agent runs, MCP connections, approvals and Knowledge v2. Every table carries
// workspace_id; per-number rows also reference the device (ON DELETE CASCADE).
const AI_SCHEMA = `
CREATE TABLE IF NOT EXISTS agent_runs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  agent_id TEXT,
  device_id TEXT REFERENCES devices(id) ON DELETE CASCADE,
  chat_id TEXT,
  user_id TEXT,
  trigger TEXT NOT NULL,
  status TEXT NOT NULL,
  handoff_reason TEXT,
  message_id TEXT,
  reply_text TEXT,
  input_text TEXT,
  model TEXT,
  tools_mode TEXT,
  error TEXT,
  tokens_in INTEGER,
  tokens_out INTEGER,
  started_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_agent_runs_chat ON agent_runs(device_id, chat_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_runs_ws ON agent_runs(workspace_id, started_at DESC);

CREATE TABLE IF NOT EXISTS agent_steps (
  id INTEGER PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL,
  name TEXT,
  label TEXT,
  server_id TEXT,
  args_json TEXT,
  result_summary TEXT,
  status TEXT,
  duration_ms INTEGER,
  created_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_agent_steps_run ON agent_steps(run_id, seq);

CREATE TABLE IF NOT EXISTS mcp_servers (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'mcp',
  preset TEXT,
  url TEXT,
  transport TEXT,
  auth_type TEXT NOT NULL DEFAULT 'none',
  secret TEXT,
  oauth_json TEXT,
  oauth_state TEXT,
  options_json TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  device_ids_json TEXT,
  status TEXT,
  last_ok_at INTEGER,
  last_error TEXT,
  tools_cache_json TEXT,
  tools_cached_at INTEGER,
  created_at INTEGER,
  updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_mcp_servers_ws ON mcp_servers(workspace_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_mcp_servers_oauth_state ON mcp_servers(oauth_state) WHERE oauth_state IS NOT NULL;

CREATE TABLE IF NOT EXISTS mcp_tool_policies (
  server_id TEXT NOT NULL REFERENCES mcp_servers(id) ON DELETE CASCADE,
  tool TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'off',
  agent_ids_json TEXT,
  updated_at INTEGER,
  PRIMARY KEY (server_id, tool)
);

CREATE TABLE IF NOT EXISTS tool_approvals (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  run_id TEXT,
  agent_id TEXT,
  device_id TEXT REFERENCES devices(id) ON DELETE CASCADE,
  chat_id TEXT,
  server_id TEXT,
  tool TEXT NOT NULL,
  tool_label TEXT,
  args_json TEXT,
  summary TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  result_summary TEXT,
  requested_at INTEGER NOT NULL,
  decided_by TEXT,
  decided_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_tool_approvals_chat ON tool_approvals(device_id, chat_id, requested_at DESC);
CREATE INDEX IF NOT EXISTS idx_tool_approvals_ws ON tool_approvals(workspace_id, status);

CREATE TABLE IF NOT EXISTS knowledge_collections (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  legacy_kb_id TEXT,
  created_at INTEGER,
  updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_kc_ws ON knowledge_collections(workspace_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_kc_legacy ON knowledge_collections(legacy_kb_id) WHERE legacy_kb_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS knowledge_entries (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  collection_id TEXT NOT NULL REFERENCES knowledge_collections(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'note',
  title TEXT,
  fields_json TEXT,
  body TEXT,
  source TEXT,
  source_id TEXT,
  source_ref TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  valid_from INTEGER,
  valid_to INTEGER,
  version INTEGER NOT NULL DEFAULT 1,
  approved_by TEXT,
  approved_at INTEGER,
  created_at INTEGER,
  updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_ke_collection ON knowledge_entries(collection_id, status);
CREATE INDEX IF NOT EXISTS idx_ke_ws ON knowledge_entries(workspace_id);

CREATE TABLE IF NOT EXISTS knowledge_entry_versions (
  entry_id TEXT NOT NULL REFERENCES knowledge_entries(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  snapshot_json TEXT,
  changed_by TEXT,
  created_at INTEGER,
  PRIMARY KEY (entry_id, version)
);

CREATE TABLE IF NOT EXISTS knowledge_sources (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  collection_id TEXT REFERENCES knowledge_collections(id) ON DELETE SET NULL,
  filename TEXT,
  mime TEXT,
  size INTEGER,
  path TEXT,
  uploaded_by TEXT,
  uploaded_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_ks_ws ON knowledge_sources(workspace_id);

CREATE TABLE IF NOT EXISTS import_jobs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  source_id TEXT REFERENCES knowledge_sources(id) ON DELETE CASCADE,
  collection_id TEXT,
  kind TEXT,
  status TEXT NOT NULL,
  progress INTEGER,
  stage TEXT,
  error TEXT,
  stats_json TEXT,
  mapping_json TEXT,
  created_by TEXT,
  created_at INTEGER,
  updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_import_jobs_ws ON import_jobs(workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS import_items (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES import_jobs(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL,
  type TEXT NOT NULL,
  title TEXT,
  fields_json TEXT,
  body TEXT,
  source_ref TEXT,
  source_excerpt TEXT,
  confidence REAL,
  status TEXT NOT NULL,
  ambiguities_json TEXT,
  match_entry_id TEXT,
  diff_json TEXT,
  accept_as_is INTEGER,
  decision TEXT NOT NULL DEFAULT 'pending',
  published_entry_id TEXT,
  seq INTEGER,
  updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_import_items_job ON import_items(job_id, seq);

CREATE TABLE IF NOT EXISTS knowledge_questions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  collection_id TEXT,
  origin TEXT NOT NULL,
  job_id TEXT,
  import_item_id TEXT,
  entry_id TEXT,
  field TEXT,
  question TEXT NOT NULL,
  question_key TEXT,
  answer_type TEXT,
  options_json TEXT,
  answer TEXT,
  occurrences INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'open',
  device_id TEXT,
  chat_id TEXT,
  created_at INTEGER,
  updated_at INTEGER,
  answered_by TEXT,
  answered_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_kq_ws ON knowledge_questions(workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_kq_item ON knowledge_questions(import_item_id);

CREATE TABLE IF NOT EXISTS ai_usage_daily (
  workspace_id TEXT NOT NULL,
  day TEXT NOT NULL,
  runs INTEGER NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, day)
);
`;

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
  db,
  initSchema,
  jsonStringify,
  jsonParse,
  toInt,
  fromInt,
  DB_FILE,
  DATA_DIR
};
