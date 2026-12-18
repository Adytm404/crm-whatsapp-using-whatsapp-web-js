const fs = require('fs');
const { db, jsonStringify, jsonParse, toInt, fromInt } = require('./db');
const { getActiveTimezone, getTimePartsInTimezone } = require('./aiSettings');

const DAY_ORDER = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const selectAllStmt = db.prepare('SELECT * FROM auto_responders ORDER BY updated_at DESC');
const selectByIdStmt = db.prepare('SELECT * FROM auto_responders WHERE id = ?');
const selectByDeviceStmt = db.prepare('SELECT * FROM auto_responders WHERE device_id = ? ORDER BY updated_at DESC');
const insertStmt = db.prepare(`
  INSERT INTO auto_responders (
    id, device_id, name, enabled, enable_typing, once_per_day_per_user,
    trigger_type, keywords_json, reply_text, message_mode, media_json,
    schedule_type, days_json, start_time, end_time, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const updateStmt = db.prepare(`
  UPDATE auto_responders
  SET device_id = ?, name = ?, enabled = ?, enable_typing = ?, once_per_day_per_user = ?,
      trigger_type = ?, keywords_json = ?, reply_text = ?, message_mode = ?, media_json = ?,
      schedule_type = ?, days_json = ?, start_time = ?, end_time = ?, updated_at = ?
  WHERE id = ?
`);
const deleteStmt = db.prepare('DELETE FROM auto_responders WHERE id = ?');
const deleteByDeviceStmt = db.prepare('DELETE FROM auto_responders WHERE device_id = ?');

const insertLogStmt = db.prepare(`
  INSERT INTO auto_responder_logs (rule_id, device_id, user_chat_id, day_key, timestamp)
  VALUES (?, ?, ?, ?, ?)
`);
const findLogStmt = db.prepare(`
  SELECT 1 FROM auto_responder_logs
  WHERE rule_id = ? AND device_id = ? AND user_chat_id = ? AND day_key = ?
  LIMIT 1
`);
const trimLogsStmt = db.prepare('DELETE FROM auto_responder_logs WHERE timestamp < ?');

function rowToRule(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name || '',
    deviceId: row.device_id,
    enabled: fromInt(row.enabled),
    enableTyping: fromInt(row.enable_typing),
    oncePerDayPerUser: fromInt(row.once_per_day_per_user),
    triggerType: row.trigger_type || 'all',
    keywords: jsonParse(row.keywords_json, []),
    replyText: row.reply_text || '',
    messageMode: row.message_mode || 'caption',
    media: jsonParse(row.media_json, null),
    scheduleType: row.schedule_type || 'always',
    days: jsonParse(row.days_json, []),
    startTime: row.start_time || null,
    endTime: row.end_time || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function removeStoredMedia(media) {
  const storedPath = String(media?.path || '').trim();
  if (!storedPath) {
    return;
  }

  try {
    if (fs.existsSync(storedPath)) {
      fs.rmSync(storedPath, { force: true });
    }
  } catch (error) {
    console.error('Error removing auto responder media:', error.message);
  }
}

function getLogDayKey(now = new Date()) {
  return getTimePartsInTimezone(now, getActiveTimezone()).dayStamp;
}

function normalizeTime(value) {
  const input = String(value || '').trim();
  if (!/^\d{2}:\d{2}$/.test(input)) {
    return null;
  }

  const [hours, minutes] = input.split(':').map(Number);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return null;
  }

  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function timeToMinutes(value) {
  const normalized = normalizeTime(value);
  if (!normalized) {
    return null;
  }

  const [hours, minutes] = normalized.split(':').map(Number);
  return (hours * 60) + minutes;
}

function normalizeDays(days) {
  if (!Array.isArray(days)) {
    return [];
  }

  return Array.from(new Set(days
    .map((day) => String(day || '').trim().toLowerCase())
    .filter((day) => DAY_ORDER.includes(day))))
    .sort((a, b) => DAY_ORDER.indexOf(a) - DAY_ORDER.indexOf(b));
}

function normalizeKeywords(keywords) {
  if (!Array.isArray(keywords)) {
    return [];
  }

  return Array.from(new Set(keywords
    .map((keyword) => String(keyword || '').trim().toLowerCase())
    .filter(Boolean)));
}

function validateRuleInput(input, deviceIds, existingRule = null) {
  const deviceId = String(input?.deviceId || '').trim();
  if (!deviceId) {
    throw new Error('Device is required');
  }

  if (!deviceIds.includes(deviceId)) {
    throw new Error('Selected device was not found');
  }

  const replyText = String(input?.replyText || '').trim();
  const media = input?.media && input.media.path ? {
    path: String(input.media.path),
    url: String(input.media.url || ''),
    filename: String(input.media.filename || ''),
    mimetype: String(input.media.mimetype || ''),
    originalname: String(input.media.originalname || input.media.filename || '')
  } : null;
  const messageMode = input?.messageMode === 'separate' ? 'separate' : 'caption';

  if (!replyText && !media) {
    throw new Error('Reply message is required');
  }

  const triggerType = input?.triggerType === 'keyword' ? 'keyword' : 'all';
  const keywords = normalizeKeywords(input?.keywords);
  if (triggerType === 'keyword' && keywords.length === 0) {
    throw new Error('At least one keyword is required for keyword trigger');
  }

  const scheduleType = ['always', 'time', 'days', 'days_time'].includes(input?.scheduleType)
    ? input.scheduleType
    : 'always';
  const days = normalizeDays(input?.days);
  const startTime = normalizeTime(input?.startTime);
  const endTime = normalizeTime(input?.endTime);

  if ((scheduleType === 'days' || scheduleType === 'days_time') && days.length === 0) {
    throw new Error('Select at least one active day');
  }

  if ((scheduleType === 'time' || scheduleType === 'days_time') && (!startTime || !endTime)) {
    throw new Error('Start time and end time are required');
  }

  return {
    id: existingRule?.id || `ar_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: String(input?.name || '').trim() || `Auto Reply ${deviceId}`,
    deviceId,
    enabled: input?.enabled !== false,
    enableTyping: input?.enableTyping !== false,
    oncePerDayPerUser: input?.oncePerDayPerUser === true,
    triggerType,
    keywords,
    replyText,
    messageMode,
    media,
    scheduleType,
    days,
    startTime,
    endTime,
    updatedAt: Date.now(),
    createdAt: existingRule?.createdAt || Date.now()
  };
}

// deviceIds: the caller's workspace numbers. Rules on other numbers are invisible.
function getAutoResponders(deviceIds = null) {
  const rules = selectAllStmt.all().map(rowToRule);
  return Array.isArray(deviceIds) ? rules.filter((rule) => deviceIds.includes(rule.deviceId)) : rules;
}

function createAutoResponder(input, deviceIds) {
  const newRule = validateRuleInput(input, deviceIds);
  insertStmt.run(
    newRule.id, newRule.deviceId, newRule.name,
    toInt(newRule.enabled), toInt(newRule.enableTyping), toInt(newRule.oncePerDayPerUser),
    newRule.triggerType, jsonStringify(newRule.keywords),
    newRule.replyText, newRule.messageMode, jsonStringify(newRule.media),
    newRule.scheduleType, jsonStringify(newRule.days),
    newRule.startTime, newRule.endTime,
    newRule.createdAt, newRule.updatedAt
  );
  return newRule;
}

function updateAutoResponder(id, input, deviceIds) {
  const existingRow = selectByIdStmt.get(id);
  if (!existingRow) {
    throw new Error('Auto responder not found');
  }

  const existingRule = rowToRule(existingRow);
  if (!deviceIds.includes(existingRule.deviceId)) {
    throw new Error('Auto responder not found');
  }
  const updatedRule = validateRuleInput({ ...existingRule, ...input }, deviceIds, existingRule);

  if (existingRule.media?.path && existingRule.media.path !== updatedRule.media?.path) {
    removeStoredMedia(existingRule.media);
  }

  updateStmt.run(
    updatedRule.deviceId, updatedRule.name,
    toInt(updatedRule.enabled), toInt(updatedRule.enableTyping), toInt(updatedRule.oncePerDayPerUser),
    updatedRule.triggerType, jsonStringify(updatedRule.keywords),
    updatedRule.replyText, updatedRule.messageMode, jsonStringify(updatedRule.media),
    updatedRule.scheduleType, jsonStringify(updatedRule.days),
    updatedRule.startTime, updatedRule.endTime,
    updatedRule.updatedAt, id
  );
  return updatedRule;
}

function deleteAutoResponder(id, deviceIds = null) {
  const existingRow = selectByIdStmt.get(id);
  if (!existingRow) {
    throw new Error('Auto responder not found');
  }

  const existingRule = rowToRule(existingRow);
  if (Array.isArray(deviceIds) && !deviceIds.includes(existingRule.deviceId)) {
    throw new Error('Auto responder not found');
  }
  if (existingRule.media) {
    removeStoredMedia(existingRule.media);
  }

  deleteStmt.run(id);
}

function deleteAutoRespondersByDevice(deviceId) {
  deleteByDeviceStmt.run(deviceId);
}

function hasSentAutoResponseToday(ruleId, deviceId, userChatId, now = new Date()) {
  const dayKey = getLogDayKey(now);
  return Boolean(findLogStmt.get(ruleId, deviceId, userChatId, dayKey));
}

function recordAutoResponse(ruleId, deviceId, userChatId, now = new Date()) {
  insertLogStmt.run(ruleId, deviceId, userChatId, getLogDayKey(now), now.getTime());
  const recentLimit = now.getTime() - (45 * 24 * 60 * 60 * 1000);
  trimLogsStmt.run(recentLimit);
}

function isRuleActiveForNow(rule, now = new Date()) {
  if (!rule?.enabled) {
    return false;
  }

  const currentTime = getTimePartsInTimezone(now, getActiveTimezone());

  if (rule.scheduleType === 'always') {
    return true;
  }

  const dayKey = currentTime.dayKey;
  if ((rule.scheduleType === 'days' || rule.scheduleType === 'days_time') && !rule.days?.includes(dayKey)) {
    return false;
  }

  if (rule.scheduleType === 'time' || rule.scheduleType === 'days_time') {
    const startMinutes = timeToMinutes(rule.startTime);
    const endMinutes = timeToMinutes(rule.endTime);
    if (startMinutes === null || endMinutes === null) {
      return false;
    }

    const currentMinutes = currentTime.minutes;
    if (startMinutes <= endMinutes) {
      return currentMinutes >= startMinutes && currentMinutes <= endMinutes;
    }

    return currentMinutes >= startMinutes || currentMinutes <= endMinutes;
  }

  return true;
}

function doesRuleMatchMessage(rule, msg) {
  if (!rule || !msg || msg.fromMe) {
    return false;
  }

  if (rule.triggerType === 'all') {
    return true;
  }

  const body = String(msg.body || '').toLowerCase();
  if (!body) {
    return false;
  }

  return rule.keywords.some((keyword) => body.includes(keyword));
}

function findMatchingAutoResponder(deviceId, msg, now = new Date()) {
  const rules = selectByDeviceStmt.all(deviceId).map(rowToRule);

  return rules.find((rule) => {
    if (!isRuleActiveForNow(rule, now) || !doesRuleMatchMessage(rule, msg)) {
      return false;
    }

    if (rule.oncePerDayPerUser && hasSentAutoResponseToday(rule.id, deviceId, msg.from, now)) {
      return false;
    }

    return true;
  }) || null;
}

module.exports = {
  DAY_ORDER,
  getAutoResponders,
  createAutoResponder,
  updateAutoResponder,
  deleteAutoResponder,
  deleteAutoRespondersByDevice,
  findMatchingAutoResponder,
  isRuleActiveForNow,
  recordAutoResponse
};
