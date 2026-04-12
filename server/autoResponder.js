const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');
const AUTO_RESPONDERS_FILE = path.join(DATA_DIR, 'auto-responders.json');
const AUTO_RESPONDER_LOGS_FILE = path.join(DATA_DIR, 'auto-responder-logs.json');
const DAY_ORDER = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function readRules() {
  if (!fs.existsSync(AUTO_RESPONDERS_FILE)) {
    return [];
  }

  try {
    const raw = fs.readFileSync(AUTO_RESPONDERS_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.error('Error reading auto responders:', error.message);
    return [];
  }
}

function writeRules(rules) {
  fs.writeFileSync(AUTO_RESPONDERS_FILE, JSON.stringify(rules, null, 2));
}

function readLogs() {
  if (!fs.existsSync(AUTO_RESPONDER_LOGS_FILE)) {
    return [];
  }

  try {
    const raw = fs.readFileSync(AUTO_RESPONDER_LOGS_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.error('Error reading auto responder logs:', error.message);
    return [];
  }
}

function writeLogs(logs) {
  fs.writeFileSync(AUTO_RESPONDER_LOGS_FILE, JSON.stringify(logs, null, 2));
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
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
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

function getAutoResponders() {
  return readRules().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

function createAutoResponder(input, deviceIds) {
  const rules = readRules();
  const newRule = validateRuleInput(input, deviceIds);
  rules.unshift(newRule);
  writeRules(rules);
  return newRule;
}

function updateAutoResponder(id, input, deviceIds) {
  const rules = readRules();
  const existingRule = rules.find((rule) => rule.id === id);
  if (!existingRule) {
    throw new Error('Auto responder not found');
  }

  const updatedRule = validateRuleInput({ ...existingRule, ...input }, deviceIds, existingRule);
  if (existingRule.media?.path && existingRule.media.path !== updatedRule.media?.path) {
    removeStoredMedia(existingRule.media);
  }
  writeRules(rules.map((rule) => (rule.id === id ? updatedRule : rule)));
  return updatedRule;
}

function deleteAutoResponder(id) {
  const rules = readRules();
  const nextRules = rules.filter((rule) => rule.id !== id);
  if (nextRules.length === rules.length) {
    throw new Error('Auto responder not found');
  }

  const existingRule = rules.find((rule) => rule.id === id);
  if (existingRule?.media) {
    removeStoredMedia(existingRule.media);
  }

  writeRules(nextRules);
}

function deleteAutoRespondersByDevice(deviceId) {
  const rules = readRules();
  const nextRules = rules.filter((rule) => rule.deviceId !== deviceId);
  if (nextRules.length !== rules.length) {
    writeRules(nextRules);
  }
}

function hasSentAutoResponseToday(ruleId, deviceId, userChatId, now = new Date()) {
  const dayKey = getLogDayKey(now);
  return readLogs().some((entry) => (
    entry.ruleId === ruleId
    && entry.deviceId === deviceId
    && entry.userChatId === userChatId
    && entry.dayKey === dayKey
  ));
}

function recordAutoResponse(ruleId, deviceId, userChatId, now = new Date()) {
  const logs = readLogs();
  logs.push({
    ruleId,
    deviceId,
    userChatId,
    dayKey: getLogDayKey(now),
    timestamp: now.getTime()
  });

  const recentLimit = now.getTime() - (45 * 24 * 60 * 60 * 1000);
  const trimmedLogs = logs.filter((entry) => (entry.timestamp || 0) >= recentLimit);
  writeLogs(trimmedLogs);
}

function isRuleActiveForNow(rule, now = new Date()) {
  if (!rule?.enabled) {
    return false;
  }

  if (rule.scheduleType === 'always') {
    return true;
  }

  const dayKey = DAY_ORDER[now.getDay()];
  if ((rule.scheduleType === 'days' || rule.scheduleType === 'days_time') && !rule.days?.includes(dayKey)) {
    return false;
  }

  if (rule.scheduleType === 'time' || rule.scheduleType === 'days_time') {
    const startMinutes = timeToMinutes(rule.startTime);
    const endMinutes = timeToMinutes(rule.endTime);
    if (startMinutes === null || endMinutes === null) {
      return false;
    }

    const currentMinutes = (now.getHours() * 60) + now.getMinutes();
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
  const rules = getAutoResponders()
    .filter((rule) => rule.deviceId === deviceId)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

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
