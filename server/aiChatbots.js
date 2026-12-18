const OpenAI = require('openai');
const { db, jsonStringify, jsonParse, toInt, fromInt } = require('./db');
const { DAY_ORDER, isRuleActiveForNow } = require('./autoResponder');
const { getAiSettings } = require('./aiSettings');
const { getAiKnowledgeBaseById, normalizeKnowledgeItems } = require('./aiKnowledgeBases');

const selectAllStmt = db.prepare('SELECT * FROM ai_chatbots ORDER BY updated_at DESC');
const selectByIdStmt = db.prepare('SELECT * FROM ai_chatbots WHERE id = ?');
const selectByDeviceStmt = db.prepare('SELECT * FROM ai_chatbots WHERE device_id = ? ORDER BY updated_at DESC');
const insertStmt = db.prepare(`
  INSERT INTO ai_chatbots (
    id, device_id, name, enabled, enable_typing, trigger_type, keywords_json,
    history_count, system_prompt, fallback_message, knowledge_base_id, knowledge_items_json,
    schedule_type, days_json, start_time, end_time, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const updateStmt = db.prepare(`
  UPDATE ai_chatbots
  SET device_id = ?, name = ?, enabled = ?, enable_typing = ?, trigger_type = ?, keywords_json = ?,
      history_count = ?, system_prompt = ?, fallback_message = ?, knowledge_base_id = ?, knowledge_items_json = ?,
      schedule_type = ?, days_json = ?, start_time = ?, end_time = ?, updated_at = ?
  WHERE id = ?
`);
const deleteStmt = db.prepare('DELETE FROM ai_chatbots WHERE id = ?');
const deleteByDeviceStmt = db.prepare('DELETE FROM ai_chatbots WHERE device_id = ?');

function rowToChatbot(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name || '',
    deviceId: row.device_id,
    enabled: fromInt(row.enabled),
    enableTyping: fromInt(row.enable_typing),
    triggerType: row.trigger_type || 'all',
    keywords: jsonParse(row.keywords_json, []),
    historyCount: Number(row.history_count) || 0,
    systemPrompt: row.system_prompt || '',
    fallbackMessage: row.fallback_message || '',
    knowledgeBaseId: row.knowledge_base_id || '',
    knowledgeItems: jsonParse(row.knowledge_items_json, []),
    scheduleType: row.schedule_type || 'always',
    days: jsonParse(row.days_json, []),
    startTime: row.start_time || null,
    endTime: row.end_time || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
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

function normalizeHistoryCount(value) {
  const count = Number(value);
  if (count === 5 || count === 10) {
    return count;
  }

  return 0;
}

// workspaceId: the knowledge base must belong to the same workspace as the number.
function validateChatbotInput(input, deviceIds, existingChatbot = null, workspaceId = null) {
  const deviceId = String(input?.deviceId || '').trim();
  if (!deviceId) {
    throw new Error('Device is required');
  }

  if (!deviceIds.includes(deviceId)) {
    throw new Error('Selected device was not found');
  }

  const knowledgeBaseId = String(input?.knowledgeBaseId || '').trim();
  const knowledgeItems = normalizeKnowledgeItems(input?.knowledgeItems);
  if (!knowledgeBaseId && knowledgeItems.length === 0) {
    throw new Error('Select a knowledge base');
  }

  if (knowledgeBaseId) {
    const knowledgeBase = getAiKnowledgeBaseById(knowledgeBaseId);
    if (!knowledgeBase || (workspaceId && knowledgeBase.workspaceId !== workspaceId)) {
      throw new Error('Selected knowledge base was not found');
    }
  }

  const triggerType = input?.triggerType === 'keyword' ? 'keyword' : 'all';
  const keywords = normalizeKeywords(input?.keywords);
  if (triggerType === 'keyword' && keywords.length === 0) {
    throw new Error('At least one keyword is required for keyword trigger');
  }

  const historyCount = normalizeHistoryCount(input?.historyCount);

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
    id: existingChatbot?.id || `aibot_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: String(input?.name || '').trim() || `AI Chatbot ${deviceId}`,
    deviceId,
    enabled: input?.enabled !== false,
    enableTyping: input?.enableTyping !== false,
    triggerType,
    keywords,
    historyCount,
    systemPrompt: String(input?.systemPrompt || '').trim(),
    fallbackMessage: String(input?.fallbackMessage || '').trim(),
    knowledgeBaseId,
    knowledgeItems,
    scheduleType,
    days,
    startTime,
    endTime,
    updatedAt: Date.now(),
    createdAt: existingChatbot?.createdAt || Date.now()
  };
}

function doesChatbotMatchMessage(chatbot, msg) {
  if (!chatbot || !msg || msg.fromMe) {
    return false;
  }

  if (chatbot.triggerType === 'all') {
    return true;
  }

  const body = String(msg.body || '').toLowerCase();
  if (!body) {
    return false;
  }

  return chatbot.keywords.some((keyword) => body.includes(keyword));
}

// deviceIds: the caller's workspace numbers. Chatbots on other numbers are invisible.
function getAiChatbots(deviceIds = null) {
  const chatbots = selectAllStmt.all().map(rowToChatbot);
  return Array.isArray(deviceIds) ? chatbots.filter((chatbot) => deviceIds.includes(chatbot.deviceId)) : chatbots;
}

function createAiChatbot(input, deviceIds, { workspaceId = null } = {}) {
  const chatbot = validateChatbotInput(input, deviceIds, null, workspaceId);
  insertStmt.run(
    chatbot.id, chatbot.deviceId, chatbot.name,
    toInt(chatbot.enabled), toInt(chatbot.enableTyping),
    chatbot.triggerType, jsonStringify(chatbot.keywords),
    chatbot.historyCount, chatbot.systemPrompt, chatbot.fallbackMessage,
    chatbot.knowledgeBaseId, jsonStringify(chatbot.knowledgeItems),
    chatbot.scheduleType, jsonStringify(chatbot.days),
    chatbot.startTime, chatbot.endTime,
    chatbot.createdAt, chatbot.updatedAt
  );
  return chatbot;
}

function updateAiChatbot(id, input, deviceIds, { workspaceId = null } = {}) {
  const existingRow = selectByIdStmt.get(id);
  if (!existingRow) {
    throw new Error('AI chatbot not found');
  }

  const existingChatbot = rowToChatbot(existingRow);
  if (!deviceIds.includes(existingChatbot.deviceId)) {
    throw new Error('AI chatbot not found');
  }
  const updatedChatbot = validateChatbotInput({ ...existingChatbot, ...input }, deviceIds, existingChatbot, workspaceId);
  updateStmt.run(
    updatedChatbot.deviceId, updatedChatbot.name,
    toInt(updatedChatbot.enabled), toInt(updatedChatbot.enableTyping),
    updatedChatbot.triggerType, jsonStringify(updatedChatbot.keywords),
    updatedChatbot.historyCount, updatedChatbot.systemPrompt, updatedChatbot.fallbackMessage,
    updatedChatbot.knowledgeBaseId, jsonStringify(updatedChatbot.knowledgeItems),
    updatedChatbot.scheduleType, jsonStringify(updatedChatbot.days),
    updatedChatbot.startTime, updatedChatbot.endTime,
    updatedChatbot.updatedAt, id
  );
  return updatedChatbot;
}

function deleteAiChatbot(id, deviceIds = null) {
  if (Array.isArray(deviceIds)) {
    const row = selectByIdStmt.get(id);
    if (!row || !deviceIds.includes(row.device_id)) throw new Error('AI chatbot not found');
  }
  const info = deleteStmt.run(id);
  if (info.changes === 0) {
    throw new Error('AI chatbot not found');
  }
}

function deleteAiChatbotsByDevice(deviceId) {
  deleteByDeviceStmt.run(deviceId);
}

function findMatchingAiChatbot(deviceId, msg, now = new Date()) {
  return selectByDeviceStmt.all(deviceId)
    .map(rowToChatbot)
    .find((chatbot) => isRuleActiveForNow(chatbot, now) && doesChatbotMatchMessage(chatbot, msg)) || null;
}

function buildHistoryMessages(historyMessages, historyCount) {
  if (!Array.isArray(historyMessages) || historyCount <= 0) {
    return [];
  }

  return historyMessages
    .slice(-historyCount)
    .map((message) => ({
      role: message.fromMe ? 'assistant' : 'user',
      content: String(message.body || '').trim()
    }))
    .filter((message) => message.content);
}

async function generateAiReply(chatbot, incomingText, historyMessages = []) {
  const settings = getAiSettings();
  if (!settings.apiKey || !settings.model) {
    throw new Error('AI credentials are incomplete');
  }

  const knowledgeBase = chatbot.knowledgeBaseId ? getAiKnowledgeBaseById(chatbot.knowledgeBaseId) : null;
  const knowledgeItems = knowledgeBase?.items?.length ? knowledgeBase.items : normalizeKnowledgeItems(chatbot.knowledgeItems);
  if (knowledgeItems.length === 0) {
    throw new Error('Knowledge base is empty');
  }

  const knowledgeText = knowledgeItems
    .map((item, index) => `${index + 1}. ${item.title || `Knowledge ${index + 1}`}\n${item.content}`)
    .join('\n\n');

  const systemContent = [
    chatbot.systemPrompt || 'You are a helpful WhatsApp customer service assistant. Answer using the provided knowledge base only. If the answer is not available, say so briefly and politely.',
    'Knowledge base:',
    knowledgeText
  ].join('\n\n');

  const conversationMessages = buildHistoryMessages(historyMessages, chatbot.historyCount || 0);

  const client = new OpenAI({
    apiKey: settings.apiKey,
    baseURL: settings.baseURL || undefined
  });

  const completion = await client.chat.completions.create({
    model: settings.model,
    messages: [
      { role: 'system', content: systemContent },
      ...conversationMessages,
      { role: 'user', content: String(incomingText || '').trim() }
    ]
  });

  const reply = String(completion.choices?.[0]?.message?.content || '').trim();
  if (reply) {
    return reply;
  }

  if (chatbot.fallbackMessage) {
    return chatbot.fallbackMessage;
  }

  throw new Error('AI model returned an empty response');
}

module.exports = {
  getAiChatbots,
  createAiChatbot,
  updateAiChatbot,
  deleteAiChatbot,
  deleteAiChatbotsByDevice,
  findMatchingAiChatbot,
  generateAiReply
};
