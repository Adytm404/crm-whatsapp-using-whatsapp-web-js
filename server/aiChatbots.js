// AI agents (formerly "AI chatbots"). Rows of ai_chatbots: the classic fields
// (trigger, schedule, system prompt = instructions, knowledge base) plus the
// agent fields (tools, hand-off rules, knowledge collections, mode). Replies are
// produced by agent/runtime.js; generateAiReply is kept for callers outside the
// inbound flow that still want a single plain completion.
const OpenAI = require('openai');
const { one, many, run, jsonStringify, jsonParse, toInt, fromInt } = require('./db');
const {
  normalizeAgentTools, normalizeHandoffRules, normalizeMaxReplyChars
} = require('./agent/config');
const { DAY_ORDER, isRuleActiveForNow } = require('./autoResponder');
const { getAiSettings, getActiveTimezone } = require('./aiSettings');
const { getAiKnowledgeBaseById, normalizeKnowledgeItems } = require('./aiKnowledgeBases');

const INSERT_SQL = `
  INSERT INTO ai_chatbots (
    id, device_id, name, enabled, enable_typing, trigger_type, keywords_json,
    history_count, system_prompt, fallback_message, knowledge_base_id, knowledge_items_json,
    schedule_type, days_json, start_time, end_time, created_at, updated_at,
    tools_json, handoff_rules_json, collection_ids_json, mode, max_reply_chars
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`;
const UPDATE_SQL = `
  UPDATE ai_chatbots
  SET device_id = ?, name = ?, enabled = ?, enable_typing = ?, trigger_type = ?, keywords_json = ?,
      history_count = ?, system_prompt = ?, fallback_message = ?, knowledge_base_id = ?, knowledge_items_json = ?,
      schedule_type = ?, days_json = ?, start_time = ?, end_time = ?, updated_at = ?,
      tools_json = ?, handoff_rules_json = ?, collection_ids_json = ?, mode = ?, max_reply_chars = ?
  WHERE id = ?
`;
const selectById = (id) => one('SELECT * FROM ai_chatbots WHERE id = ?', [id]);
const selectByDevice = (deviceId) => many('SELECT * FROM ai_chatbots WHERE device_id = ? ORDER BY updated_at DESC', [deviceId]);

function rowToChatbot(row) {
  if (!row) return null;
  // NULL agent columns = a chatbot saved before agents existed.
  const legacy = row.tools_json === null || row.tools_json === undefined;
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
    tools: normalizeAgentTools(jsonParse(row.tools_json, null), { legacy }),
    handoffRules: normalizeHandoffRules(jsonParse(row.handoff_rules_json, null)),
    collectionIds: jsonParse(row.collection_ids_json, []) || [],
    mode: row.mode === 'staff' ? 'staff' : 'customer',
    maxReplyChars: normalizeMaxReplyChars(row.max_reply_chars),
    legacy,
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
async function validateChatbotInput(input, deviceIds, existingChatbot = null, workspaceId = null) {
  const deviceId = String(input?.deviceId || '').trim();
  if (!deviceId) {
    throw new Error('Device is required');
  }

  if (!deviceIds.includes(deviceId)) {
    throw new Error('Selected device was not found');
  }

  const knowledgeBaseId = String(input?.knowledgeBaseId || '').trim();
  const knowledgeItems = normalizeKnowledgeItems(input?.knowledgeItems);
  const requestedCollections = Array.isArray(input?.collectionIds) ? input.collectionIds.map(String) : [];
  const collectionIds = workspaceId
    ? await require('./knowledge/store').filterCollectionIds(workspaceId, requestedCollections)
    : requestedCollections;
  if (requestedCollections.length !== collectionIds.length) {
    throw new Error('Selected knowledge collection was not found');
  }
  if (!knowledgeBaseId && knowledgeItems.length === 0 && collectionIds.length === 0) {
    throw new Error('Select a knowledge base');
  }

  if (knowledgeBaseId) {
    const knowledgeBase = await getAiKnowledgeBaseById(knowledgeBaseId);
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
    // A chatbot saved through the editor becomes a full agent (legacy defaults no longer apply).
    tools: normalizeAgentTools(input?.tools, { legacy: Boolean(existingChatbot?.legacy) && !input?.tools }),
    handoffRules: normalizeHandoffRules(input?.handoffRules),
    collectionIds,
    mode: input?.mode === 'staff' ? 'staff' : 'customer',
    maxReplyChars: normalizeMaxReplyChars(input?.maxReplyChars),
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
async function getAiChatbots(deviceIds = null) {
  const chatbots = (await many('SELECT * FROM ai_chatbots ORDER BY updated_at DESC')).map(rowToChatbot);
  return Array.isArray(deviceIds) ? chatbots.filter((chatbot) => deviceIds.includes(chatbot.deviceId)) : chatbots;
}

async function createAiChatbot(input, deviceIds, { workspaceId = null } = {}) {
  const chatbot = await validateChatbotInput(input, deviceIds, null, workspaceId);
  await run(INSERT_SQL, [
    chatbot.id, chatbot.deviceId, chatbot.name,
    toInt(chatbot.enabled), toInt(chatbot.enableTyping),
    chatbot.triggerType, jsonStringify(chatbot.keywords),
    chatbot.historyCount, chatbot.systemPrompt, chatbot.fallbackMessage,
    chatbot.knowledgeBaseId, jsonStringify(chatbot.knowledgeItems),
    chatbot.scheduleType, jsonStringify(chatbot.days),
    chatbot.startTime, chatbot.endTime,
    chatbot.createdAt, chatbot.updatedAt,
    jsonStringify(chatbot.tools), jsonStringify(chatbot.handoffRules), jsonStringify(chatbot.collectionIds),
    chatbot.mode, chatbot.maxReplyChars
  ]);
  return { ...chatbot, legacy: false };
}

async function updateAiChatbot(id, input, deviceIds, { workspaceId = null } = {}) {
  const existingRow = await selectById(id);
  if (!existingRow) {
    throw new Error('AI chatbot not found');
  }

  const existingChatbot = rowToChatbot(existingRow);
  if (!deviceIds.includes(existingChatbot.deviceId)) {
    throw new Error('AI chatbot not found');
  }
  const updatedChatbot = await validateChatbotInput({ ...existingChatbot, ...input }, deviceIds, existingChatbot, workspaceId);
  await run(UPDATE_SQL, [
    updatedChatbot.deviceId, updatedChatbot.name,
    toInt(updatedChatbot.enabled), toInt(updatedChatbot.enableTyping),
    updatedChatbot.triggerType, jsonStringify(updatedChatbot.keywords),
    updatedChatbot.historyCount, updatedChatbot.systemPrompt, updatedChatbot.fallbackMessage,
    updatedChatbot.knowledgeBaseId, jsonStringify(updatedChatbot.knowledgeItems),
    updatedChatbot.scheduleType, jsonStringify(updatedChatbot.days),
    updatedChatbot.startTime, updatedChatbot.endTime,
    updatedChatbot.updatedAt,
    jsonStringify(updatedChatbot.tools), jsonStringify(updatedChatbot.handoffRules), jsonStringify(updatedChatbot.collectionIds),
    updatedChatbot.mode, updatedChatbot.maxReplyChars,
    id
  ]);
  return { ...updatedChatbot, legacy: false };
}

async function deleteAiChatbot(id, deviceIds = null) {
  if (Array.isArray(deviceIds)) {
    const row = await selectById(id);
    if (!row || !deviceIds.includes(row.device_id)) throw new Error('AI chatbot not found');
  }
  const info = await run('DELETE FROM ai_chatbots WHERE id = ?', [id]);
  if (info.rowCount === 0) {
    throw new Error('AI chatbot not found');
  }
}

async function deleteAiChatbotsByDevice(deviceId) {
  await run('DELETE FROM ai_chatbots WHERE device_id = ?', [deviceId]);
}

async function getAiChatbotById(id, deviceIds = null) {
  const chatbot = rowToChatbot(await selectById(id));
  if (!chatbot || (Array.isArray(deviceIds) && !deviceIds.includes(chatbot.deviceId))) return null;
  return chatbot;
}

// First enabled agent of a number, ignoring trigger and schedule (drafts, approvals).
async function getPrimaryAgent(deviceId) {
  return (await selectByDevice(deviceId)).map(rowToChatbot).find((chatbot) => chatbot.enabled) || null;
}

async function findMatchingAiChatbot(deviceId, msg, now = new Date()) {
  const timezone = await getActiveTimezone();
  return (await selectByDevice(deviceId))
    .map(rowToChatbot)
    .find((chatbot) => isRuleActiveForNow(chatbot, now, timezone) && doesChatbotMatchMessage(chatbot, msg)) || null;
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
  const settings = await getAiSettings();
  if (!settings.apiKey || !settings.model) {
    throw new Error('AI credentials are incomplete');
  }

  const knowledgeBase = chatbot.knowledgeBaseId ? await getAiKnowledgeBaseById(chatbot.knowledgeBaseId) : null;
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
  getAiChatbotById,
  getPrimaryAgent,
  generateAiReply
};
