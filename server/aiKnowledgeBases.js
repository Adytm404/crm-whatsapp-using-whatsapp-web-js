const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');
const AI_KNOWLEDGE_BASES_FILE = path.join(DATA_DIR, 'ai-knowledge-bases.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function readKnowledgeBases() {
  if (!fs.existsSync(AI_KNOWLEDGE_BASES_FILE)) {
    return [];
  }

  try {
    const raw = fs.readFileSync(AI_KNOWLEDGE_BASES_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.error('Error reading AI knowledge bases:', error.message);
    return [];
  }
}

function writeKnowledgeBases(knowledgeBases) {
  fs.writeFileSync(AI_KNOWLEDGE_BASES_FILE, JSON.stringify(knowledgeBases, null, 2));
}

function normalizeKnowledgeItems(items) {
  if (!Array.isArray(items)) {
    return [];
  }

  return items
    .map((item, index) => ({
      id: String(item?.id || `knowledge_${Date.now()}_${index}`),
      title: String(item?.title || '').trim(),
      content: String(item?.content || '').trim()
    }))
    .filter((item) => item.title || item.content);
}

function validateKnowledgeBaseInput(input, existingKnowledgeBase = null) {
  const name = String(input?.name || '').trim();
  if (!name) {
    throw new Error('Knowledge base title is required');
  }

  const items = normalizeKnowledgeItems(input?.items);
  if (items.length === 0) {
    throw new Error('Add at least one knowledge item');
  }

  return {
    id: existingKnowledgeBase?.id || `kb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name,
    items,
    updatedAt: Date.now(),
    createdAt: existingKnowledgeBase?.createdAt || Date.now()
  };
}

function getAiKnowledgeBases() {
  return readKnowledgeBases().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

function getAiKnowledgeBaseById(id) {
  return readKnowledgeBases().find((knowledgeBase) => knowledgeBase.id === id) || null;
}

function createAiKnowledgeBase(input) {
  const knowledgeBases = readKnowledgeBases();
  const knowledgeBase = validateKnowledgeBaseInput(input);
  knowledgeBases.unshift(knowledgeBase);
  writeKnowledgeBases(knowledgeBases);
  return knowledgeBase;
}

function updateAiKnowledgeBase(id, input) {
  const knowledgeBases = readKnowledgeBases();
  const existingKnowledgeBase = knowledgeBases.find((knowledgeBase) => knowledgeBase.id === id);
  if (!existingKnowledgeBase) {
    throw new Error('AI knowledge base not found');
  }

  const updatedKnowledgeBase = validateKnowledgeBaseInput({ ...existingKnowledgeBase, ...input }, existingKnowledgeBase);
  writeKnowledgeBases(knowledgeBases.map((knowledgeBase) => (knowledgeBase.id === id ? updatedKnowledgeBase : knowledgeBase)));
  return updatedKnowledgeBase;
}

function deleteAiKnowledgeBase(id) {
  const knowledgeBases = readKnowledgeBases();
  const nextKnowledgeBases = knowledgeBases.filter((knowledgeBase) => knowledgeBase.id !== id);
  if (nextKnowledgeBases.length === knowledgeBases.length) {
    throw new Error('AI knowledge base not found');
  }

  writeKnowledgeBases(nextKnowledgeBases);
}

module.exports = {
  normalizeKnowledgeItems,
  getAiKnowledgeBases,
  getAiKnowledgeBaseById,
  createAiKnowledgeBase,
  updateAiKnowledgeBase,
  deleteAiKnowledgeBase
};
