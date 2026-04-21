const { db, jsonStringify, jsonParse } = require('./db');

const selectAllStmt = db.prepare('SELECT * FROM ai_knowledge_bases ORDER BY updated_at DESC');
const selectByIdStmt = db.prepare('SELECT * FROM ai_knowledge_bases WHERE id = ?');
const insertStmt = db.prepare(`
  INSERT INTO ai_knowledge_bases (id, name, items_json, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?)
`);
const updateStmt = db.prepare(`
  UPDATE ai_knowledge_bases SET name = ?, items_json = ?, updated_at = ? WHERE id = ?
`);
const deleteStmt = db.prepare('DELETE FROM ai_knowledge_bases WHERE id = ?');

function rowToKnowledgeBase(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name || '',
    items: jsonParse(row.items_json, []),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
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
  return selectAllStmt.all().map(rowToKnowledgeBase);
}

function getAiKnowledgeBaseById(id) {
  return rowToKnowledgeBase(selectByIdStmt.get(id));
}

function createAiKnowledgeBase(input) {
  const knowledgeBase = validateKnowledgeBaseInput(input);
  insertStmt.run(
    knowledgeBase.id,
    knowledgeBase.name,
    jsonStringify(knowledgeBase.items),
    knowledgeBase.createdAt,
    knowledgeBase.updatedAt
  );
  return knowledgeBase;
}

function updateAiKnowledgeBase(id, input) {
  const existingRow = selectByIdStmt.get(id);
  if (!existingRow) {
    throw new Error('AI knowledge base not found');
  }

  const existingKnowledgeBase = rowToKnowledgeBase(existingRow);
  const updatedKnowledgeBase = validateKnowledgeBaseInput({ ...existingKnowledgeBase, ...input }, existingKnowledgeBase);
  updateStmt.run(
    updatedKnowledgeBase.name,
    jsonStringify(updatedKnowledgeBase.items),
    updatedKnowledgeBase.updatedAt,
    id
  );
  return updatedKnowledgeBase;
}

function deleteAiKnowledgeBase(id) {
  const info = deleteStmt.run(id);
  if (info.changes === 0) {
    throw new Error('AI knowledge base not found');
  }
}

module.exports = {
  normalizeKnowledgeItems,
  getAiKnowledgeBases,
  getAiKnowledgeBaseById,
  createAiKnowledgeBase,
  updateAiKnowledgeBase,
  deleteAiKnowledgeBase
};
