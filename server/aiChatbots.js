const fs = require('fs');
const path = require('path');
const OpenAI = require('openai');
const { DAY_ORDER, isRuleActiveForNow } = require('./autoResponder');
const { getAiSettings } = require('./aiSettings');
const { getAiKnowledgeBaseById, normalizeKnowledgeItems } = require('./aiKnowledgeBases');

const DATA_DIR = path.join(__dirname, 'data');
const AI_CHATBOTS_FILE = path.join(DATA_DIR, 'ai-chatbots.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function readChatbots() {
  if (!fs.existsSync(AI_CHATBOTS_FILE)) {
    return [];
  }

  try {
    const raw = fs.readFileSync(AI_CHATBOTS_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.error('Error reading AI chatbots:', error.message);
    return [];
  }
}

function writeChatbots(chatbots) {
  fs.writeFileSync(AI_CHATBOTS_FILE, JSON.stringify(chatbots, null, 2));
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

function validateChatbotInput(input, deviceIds, existingChatbot = null) {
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

  if (knowledgeBaseId && !getAiKnowledgeBaseById(knowledgeBaseId)) {
    throw new Error('Selected knowledge base was not found');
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

function getAiChatbots() {
  return readChatbots().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

function createAiChatbot(input, deviceIds) {
  const chatbots = readChatbots();
  const chatbot = validateChatbotInput(input, deviceIds);
  chatbots.unshift(chatbot);
  writeChatbots(chatbots);
  return chatbot;
}

function updateAiChatbot(id, input, deviceIds) {
  const chatbots = readChatbots();
  const existingChatbot = chatbots.find((chatbot) => chatbot.id === id);
  if (!existingChatbot) {
    throw new Error('AI chatbot not found');
  }

  const updatedChatbot = validateChatbotInput({ ...existingChatbot, ...input }, deviceIds, existingChatbot);
  writeChatbots(chatbots.map((chatbot) => (chatbot.id === id ? updatedChatbot : chatbot)));
  return updatedChatbot;
}

function deleteAiChatbot(id) {
  const chatbots = readChatbots();
  const nextChatbots = chatbots.filter((chatbot) => chatbot.id !== id);
  if (nextChatbots.length === chatbots.length) {
    throw new Error('AI chatbot not found');
  }

  writeChatbots(nextChatbots);
}

function deleteAiChatbotsByDevice(deviceId) {
  const chatbots = readChatbots();
  const nextChatbots = chatbots.filter((chatbot) => chatbot.deviceId !== deviceId);
  if (nextChatbots.length !== chatbots.length) {
    writeChatbots(nextChatbots);
  }
}

function findMatchingAiChatbot(deviceId, msg, now = new Date()) {
  return getAiChatbots()
    .filter((chatbot) => chatbot.deviceId === deviceId)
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
