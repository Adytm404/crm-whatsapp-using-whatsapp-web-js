const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { db, jsonStringify, toInt, DATA_DIR } = require('./db');

const CHAT_CACHE_DIR = path.join(DATA_DIR, 'chat-cache');

function readJsonFile(file) {
  try {
    const raw = fs.readFileSync(file, 'utf-8');
    return JSON.parse(raw);
  } catch (error) {
    console.error(`[migrate] Failed to read ${file}:`, error.message);
    return null;
  }
}

function renameToMigrated(file) {
  const target = `${file}.migrated`;
  try {
    if (fs.existsSync(target)) {
      fs.rmSync(target, { force: true });
    }
    fs.renameSync(file, target);
  } catch (error) {
    console.error(`[migrate] Failed to rename ${file}:`, error.message);
  }
}

function tableIsEmpty(table) {
  const row = db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get();
  return (row?.c ?? 0) === 0;
}

function deviceExists(deviceId) {
  if (!deviceId) return false;
  const row = db.prepare('SELECT 1 FROM devices WHERE id = ? LIMIT 1').get(deviceId);
  return Boolean(row);
}

function migrateDevices() {
  const file = path.join(DATA_DIR, 'devices.json');
  if (!fs.existsSync(file) || !tableIsEmpty('devices')) return 0;

  const list = readJsonFile(file);
  if (!Array.isArray(list)) return 0;

  const insert = db.prepare('INSERT OR IGNORE INTO devices (id, name, created_at) VALUES (?, ?, ?)');
  const tx = db.transaction((rows) => {
    for (const row of rows) {
      if (!row?.id) continue;
      insert.run(String(row.id), String(row.name || row.id), Number(row.createdAt) || Date.now());
    }
  });
  tx(list);

  renameToMigrated(file);
  return list.length;
}

function migrateAiSettings() {
  const file = path.join(DATA_DIR, 'ai-settings.json');
  if (!fs.existsSync(file) || !tableIsEmpty('ai_settings')) return 0;

  const settings = readJsonFile(file);
  if (!settings || typeof settings !== 'object') return 0;

  db.prepare('INSERT OR REPLACE INTO ai_settings (id, base_url, api_key, model) VALUES (1, ?, ?, ?)').run(
    String(settings.baseURL || ''),
    String(settings.apiKey || ''),
    String(settings.model || '')
  );

  renameToMigrated(file);
  return 1;
}

function migrateAutoResponders() {
  const file = path.join(DATA_DIR, 'auto-responders.json');
  if (!fs.existsSync(file) || !tableIsEmpty('auto_responders')) return 0;

  const rules = readJsonFile(file);
  if (!Array.isArray(rules)) return 0;

  const insert = db.prepare(`
    INSERT OR IGNORE INTO auto_responders (
      id, device_id, name, enabled, enable_typing, once_per_day_per_user,
      trigger_type, keywords_json, reply_text, message_mode, media_json,
      schedule_type, days_json, start_time, end_time, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  let inserted = 0;
  const tx = db.transaction((rows) => {
    for (const row of rows) {
      if (!row?.id || !row?.deviceId) continue;
      if (!deviceExists(row.deviceId)) continue;
      insert.run(
        row.id, row.deviceId, row.name || '',
        toInt(row.enabled !== false),
        toInt(row.enableTyping !== false),
        toInt(row.oncePerDayPerUser === true),
        row.triggerType || 'all',
        jsonStringify(row.keywords || []),
        row.replyText || '',
        row.messageMode || 'caption',
        jsonStringify(row.media || null),
        row.scheduleType || 'always',
        jsonStringify(row.days || []),
        row.startTime || null,
        row.endTime || null,
        Number(row.createdAt) || Date.now(),
        Number(row.updatedAt) || Date.now()
      );
      inserted += 1;
    }
  });
  tx(rules);

  renameToMigrated(file);
  return inserted;
}

function migrateAutoResponderLogs() {
  const file = path.join(DATA_DIR, 'auto-responder-logs.json');
  if (!fs.existsSync(file) || !tableIsEmpty('auto_responder_logs')) return 0;

  const logs = readJsonFile(file);
  if (!Array.isArray(logs)) return 0;

  const insert = db.prepare(`
    INSERT INTO auto_responder_logs (rule_id, device_id, user_chat_id, day_key, timestamp)
    VALUES (?, ?, ?, ?, ?)
  `);

  const tx = db.transaction((rows) => {
    for (const row of rows) {
      if (!row?.ruleId) continue;
      insert.run(
        row.ruleId, row.deviceId || '', row.userChatId || '', row.dayKey || '',
        Number(row.timestamp) || Date.now()
      );
    }
  });
  tx(logs);

  renameToMigrated(file);
  return logs.length;
}

function migrateAiChatbots() {
  const file = path.join(DATA_DIR, 'ai-chatbots.json');
  if (!fs.existsSync(file) || !tableIsEmpty('ai_chatbots')) return 0;

  const chatbots = readJsonFile(file);
  if (!Array.isArray(chatbots)) return 0;

  const insert = db.prepare(`
    INSERT OR IGNORE INTO ai_chatbots (
      id, device_id, name, enabled, enable_typing, trigger_type, keywords_json,
      history_count, system_prompt, fallback_message, knowledge_base_id, knowledge_items_json,
      schedule_type, days_json, start_time, end_time, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  let inserted = 0;
  const tx = db.transaction((rows) => {
    for (const row of rows) {
      if (!row?.id || !row?.deviceId) continue;
      if (!deviceExists(row.deviceId)) continue;
      insert.run(
        row.id, row.deviceId, row.name || '',
        toInt(row.enabled !== false),
        toInt(row.enableTyping !== false),
        row.triggerType || 'all',
        jsonStringify(row.keywords || []),
        Number(row.historyCount) || 0,
        row.systemPrompt || '',
        row.fallbackMessage || '',
        row.knowledgeBaseId || '',
        jsonStringify(row.knowledgeItems || []),
        row.scheduleType || 'always',
        jsonStringify(row.days || []),
        row.startTime || null,
        row.endTime || null,
        Number(row.createdAt) || Date.now(),
        Number(row.updatedAt) || Date.now()
      );
      inserted += 1;
    }
  });
  tx(chatbots);

  renameToMigrated(file);
  return inserted;
}

function migrateAiKnowledgeBases() {
  const file = path.join(DATA_DIR, 'ai-knowledge-bases.json');
  if (!fs.existsSync(file) || !tableIsEmpty('ai_knowledge_bases')) return 0;

  const kbs = readJsonFile(file);
  if (!Array.isArray(kbs)) return 0;

  const insert = db.prepare(`
    INSERT OR IGNORE INTO ai_knowledge_bases (id, name, items_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `);

  const tx = db.transaction((rows) => {
    for (const row of rows) {
      if (!row?.id) continue;
      insert.run(
        row.id, row.name || '',
        jsonStringify(row.items || []),
        Number(row.createdAt) || Date.now(),
        Number(row.updatedAt) || Date.now()
      );
    }
  });
  tx(kbs);

  renameToMigrated(file);
  return kbs.length;
}

function migrateChatTemplates() {
  const file = path.join(DATA_DIR, 'chat-templates.json');
  if (!fs.existsSync(file) || !tableIsEmpty('chat_templates')) return 0;

  const templates = readJsonFile(file);
  if (!Array.isArray(templates)) return 0;

  const insert = db.prepare(`
    INSERT OR IGNORE INTO chat_templates (id, name, shortcut, content, device_ids_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const tx = db.transaction((rows) => {
    for (const row of rows) {
      if (!row?.id) continue;
      insert.run(
        row.id, row.name || '', row.shortcut || '', row.content || '',
        jsonStringify(row.deviceIds || []),
        Number(row.createdAt) || Date.now(),
        Number(row.updatedAt) || Date.now()
      );
    }
  });
  tx(templates);

  renameToMigrated(file);
  return templates.length;
}

function migratePipelines() {
  const file = path.join(DATA_DIR, 'pipelines.json');
  if (!fs.existsSync(file) || !tableIsEmpty('pipelines')) return 0;

  const store = readJsonFile(file);
  if (!store || typeof store !== 'object') return 0;

  const insert = db.prepare(`
    INSERT OR IGNORE INTO pipelines (id, device_id, name, stages_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  let count = 0;
  const tx = db.transaction((entries) => {
    for (const [deviceId, pipelines] of entries) {
      if (!Array.isArray(pipelines)) continue;
      if (!deviceExists(deviceId)) continue;
      for (const p of pipelines) {
        if (!p?.id) continue;
        insert.run(
          p.id, deviceId, p.name || '',
          jsonStringify(p.stages || []),
          Number(p.createdAt) || Date.now(),
          Number(p.updatedAt) || Date.now()
        );
        count += 1;
      }
    }
  });
  tx(Object.entries(store));

  renameToMigrated(file);
  return count;
}

function migrateChatCaches() {
  if (!fs.existsSync(CHAT_CACHE_DIR)) return { chats: 0, messages: 0 };
  if (!tableIsEmpty('chats') || !tableIsEmpty('messages')) return { chats: 0, messages: 0 };

  const files = fs.readdirSync(CHAT_CACHE_DIR).filter((f) => f.endsWith('.json'));
  let chatCount = 0;
  let messageCount = 0;

  const insertChat = db.prepare(`
    INSERT OR REPLACE INTO chats (
      device_id, chat_id, name, is_group, phone_number, formatted_phone_number,
      pipeline_json, unread_count, last_message_json, timestamp, profile_pic
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertMessage = db.prepare(`
    INSERT OR IGNORE INTO messages (
      id, device_id, chat_id, msg_from, msg_to, from_me, body, timestamp,
      type, has_media, media_json, ack, contact_name, quoted_message_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const file of files) {
    const deviceId = file.replace(/\.json$/, '');
    const fullPath = path.join(CHAT_CACHE_DIR, file);
    const payload = readJsonFile(fullPath);
    if (!payload) continue;
    if (!deviceExists(deviceId)) {
      console.warn(`[migrate] Skipping chat-cache for unknown device: ${deviceId}`);
      continue;
    }

    const tx = db.transaction(() => {
      if (Array.isArray(payload.chats)) {
        for (const chat of payload.chats) {
          if (!chat?.id) continue;
          insertChat.run(
            deviceId, chat.id, chat.name || null,
            toInt(chat.isGroup),
            chat.phoneNumber || null,
            chat.formattedPhoneNumber || null,
            jsonStringify(chat.pipeline || null),
            Number(chat.unreadCount) || 0,
            jsonStringify(chat.lastMessage || null),
            Number(chat.timestamp) || 0,
            chat.profilePic || null
          );
          chatCount += 1;
        }
      }
      if (Array.isArray(payload.messages)) {
        for (const entry of payload.messages) {
          if (!entry?.chatId || !Array.isArray(entry.items)) continue;
          for (const m of entry.items) {
            if (!m?.id) continue;
            insertMessage.run(
              m.id, deviceId, entry.chatId,
              m.from || null, m.to || null,
              toInt(m.fromMe),
              m.body || '',
              Number(m.timestamp) || 0,
              m.type || null,
              toInt(m.hasMedia),
              jsonStringify(m.media || null),
              Number(m.ack) || 0,
              m.contactName || null,
              jsonStringify(m.quotedMessage || null)
            );
            messageCount += 1;
          }
        }
      }
    });
    tx();

    renameToMigrated(fullPath);
  }

  return { chats: chatCount, messages: messageCount };
}

const DEFAULT_ADMIN_EMAIL = 'admin@nyandrive.id';
const LEGACY_ADMIN_EMAILS = ['admin@sarana.ai'];

function seedAdminUser() {
  // One-time rename of legacy admin emails so existing installs inherit the
  // new default without losing their password/session.
  let renamed = 0;
  const targetEmail = String(process.env.SEED_ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL).trim().toLowerCase();
  for (const legacy of LEGACY_ADMIN_EMAILS) {
    if (legacy === targetEmail) continue;
    const existingTarget = db.prepare('SELECT id FROM users WHERE email = ?').get(targetEmail);
    if (existingTarget) break; // target already taken; leave legacy row as-is
    const legacyRow = db.prepare('SELECT id FROM users WHERE email = ?').get(legacy);
    if (legacyRow) {
      db.prepare('UPDATE users SET email = ?, updated_at = ? WHERE id = ?').run(targetEmail, Date.now(), legacyRow.id);
      console.log(`[migrate] renamed admin user ${legacy} → ${targetEmail}`);
      renamed = 1;
    }
  }

  if (!tableIsEmpty('users')) return renamed;

  const email = targetEmail;
  const password = String(process.env.SEED_ADMIN_PASSWORD || 'admin123');
  const name = String(process.env.SEED_ADMIN_NAME || 'Admin');

  const passwordHash = bcrypt.hashSync(password, 10);
  const now = Date.now();
  const id = `user_${now}`;

  db.prepare(
    "INSERT INTO users (id, email, name, password_hash, created_at, updated_at, role) VALUES (?, ?, ?, ?, ?, ?, 'admin')"
  ).run(id, email, name, passwordHash, now, now);

  // Never print a real password into logs; only warn when the public default is in use.
  if (process.env.SEED_ADMIN_PASSWORD) {
    console.log(`[migrate] seeded admin user: ${email} (password from SEED_ADMIN_PASSWORD)`);
  } else {
    console.log(`[migrate] seeded admin user: ${email} with the DEFAULT password — change it in Settings → Account now.`);
  }
  return 1;
}

// Multi-tenancy: every user, device, knowledge base and quick reply that has no
// workspace yet (installs from before workspaces, the seed admin, rows from an
// old backup) goes to the default workspace — the oldest one, created here once.
// Admins assigned this way become platform owners so the operator who ran the
// single-tenant install keeps control of the platform settings.
const WORKSPACE_TABLES = ['users', 'devices', 'ai_knowledge_bases', 'chat_templates'];

function assignDefaultWorkspace() {
  const pending = WORKSPACE_TABLES.some((table) => db.prepare(`SELECT 1 FROM ${table} WHERE workspace_id IS NULL LIMIT 1`).get());
  if (!pending) return 0;

  let assigned = 0;
  db.transaction(() => {
    let workspace = db.prepare('SELECT id FROM workspaces ORDER BY created_at ASC, rowid ASC LIMIT 1').get();
    if (!workspace) {
      const now = Date.now();
      const name = String(process.env.DEFAULT_WORKSPACE_NAME || '').trim().slice(0, 80) || 'Workspace utama';
      workspace = { id: `ws_${crypto.randomUUID()}` };
      db.prepare("INSERT INTO workspaces (id, name, status, created_at, updated_at) VALUES (?, ?, 'active', ?, ?)")
        .run(workspace.id, name, now, now);
      console.log(`[migrate] created default workspace "${name}" (${workspace.id})`);
    }
    db.prepare(
      "UPDATE users SET platform_role = 'owner' WHERE workspace_id IS NULL AND role = 'admin' AND (platform_role IS NULL OR platform_role = '')"
    ).run();
    for (const table of WORKSPACE_TABLES) {
      assigned += db.prepare(`UPDATE ${table} SET workspace_id = ? WHERE workspace_id IS NULL`).run(workspace.id).changes;
    }
  })();
  console.log(`[migrate] assigned ${assigned} row(s) without a workspace to the default workspace`);
  return assigned;
}

// H1: secrets at rest. Values written before encryption (or restored from a
// backup, which decrypts them) are sealed in place. Idempotent.
const AT_REST_SECRETS = { devices: ['access_token'], ai_settings: ['api_key'] };

function sealSecretsAtRest() {
  const { sealOnce, PREFIX } = require('./secretBox');
  let sealed = 0;
  for (const [table, columns] of Object.entries(AT_REST_SECRETS)) {
    for (const column of columns) {
      const rows = db.prepare(`SELECT rowid AS rid, ${column} AS v FROM ${table} WHERE ${column} IS NOT NULL AND ${column} != '' AND ${column} NOT LIKE ?`).all(`${PREFIX}%`);
      const update = db.prepare(`UPDATE ${table} SET ${column} = ? WHERE rowid = ?`);
      for (const row of rows) {
        update.run(sealOnce(row.v), row.rid);
        sealed += 1;
      }
    }
  }
  return sealed;
}

function migrateKnowledgeV2() {
  return require('./knowledge/store').migrateLegacyKnowledgeBases();
}

function runMigrations() {
  const summary = {};
  summary.devices = migrateDevices();
  summary.aiSettings = migrateAiSettings();
  summary.autoResponders = migrateAutoResponders();
  summary.autoResponderLogs = migrateAutoResponderLogs();
  summary.aiChatbots = migrateAiChatbots();
  summary.aiKnowledgeBases = migrateAiKnowledgeBases();
  summary.chatTemplates = migrateChatTemplates();
  summary.pipelines = migratePipelines();
  const chatCaches = migrateChatCaches();
  summary.chats = chatCaches.chats;
  summary.messages = chatCaches.messages;
  summary.users = seedAdminUser();
  summary.workspaceAssignments = assignDefaultWorkspace();
  summary.secretsSealed = sealSecretsAtRest();
  summary.knowledgeCollections = migrateKnowledgeV2();

  const anyMigrated = Object.values(summary).some((n) => n > 0);
  if (anyMigrated) {
    console.log('[migrate] summary:', summary);
  }

  return summary;
}

module.exports = {
  runMigrations,
  assignDefaultWorkspace,
  sealSecretsAtRest,
  migrateKnowledgeV2
};
