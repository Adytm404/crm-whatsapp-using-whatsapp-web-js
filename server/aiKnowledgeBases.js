const { db, jsonStringify, jsonParse } = require('./db');
// Knowledge v2 mirrors every knowledge base into a collection (kc_<id>) so the
// agent runtime can search it; see knowledge/store.js.
const { syncLegacyKnowledgeBase, removeLegacyKnowledgeBase } = require('./knowledge/store');

// Knowledge bases belong to a workspace (workspace_id).
const selectByWorkspaceStmt = db.prepare('SELECT * FROM ai_knowledge_bases WHERE workspace_id = ? ORDER BY updated_at DESC');
const selectByIdStmt = db.prepare('SELECT * FROM ai_knowledge_bases WHERE id = ?');
const insertStmt = db.prepare(`
  INSERT INTO ai_knowledge_bases (id, name, items_json, created_at, updated_at, workspace_id)
  VALUES (?, ?, ?, ?, ?, ?)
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
    workspaceId: row.workspace_id || null,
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

function getAiKnowledgeBases(workspaceId) {
  if (!workspaceId) return [];
  return selectByWorkspaceStmt.all(workspaceId).map(rowToKnowledgeBase);
}

// Without workspaceId: any workspace (used when a chatbot replies). With it: only that workspace.
function getAiKnowledgeBaseById(id, workspaceId = null) {
  const knowledgeBase = rowToKnowledgeBase(selectByIdStmt.get(id));
  if (!knowledgeBase || (workspaceId && knowledgeBase.workspaceId !== workspaceId)) return null;
  return knowledgeBase;
}

function createAiKnowledgeBase(input, workspaceId) {
  if (!workspaceId) throw new Error('workspaceId is required');
  const knowledgeBase = validateKnowledgeBaseInput(input);
  insertStmt.run(
    knowledgeBase.id,
    knowledgeBase.name,
    jsonStringify(knowledgeBase.items),
    knowledgeBase.createdAt,
    knowledgeBase.updatedAt,
    workspaceId
  );
  syncLegacyKnowledgeBase({ ...knowledgeBase, workspaceId });
  return { ...knowledgeBase, workspaceId };
}

function updateAiKnowledgeBase(id, input, workspaceId) {
  const existingRow = selectByIdStmt.get(id);
  if (!existingRow || existingRow.workspace_id !== workspaceId) {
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
  syncLegacyKnowledgeBase({ ...updatedKnowledgeBase, workspaceId });
  return { ...updatedKnowledgeBase, workspaceId };
}

function deleteAiKnowledgeBase(id, workspaceId) {
  const existingRow = selectByIdStmt.get(id);
  if (!existingRow || existingRow.workspace_id !== workspaceId) {
    throw new Error('AI knowledge base not found');
  }
  const info = deleteStmt.run(id);
  if (info.changes === 0) {
    throw new Error('AI knowledge base not found');
  }
  removeLegacyKnowledgeBase(id, workspaceId);
}

module.exports = {
  normalizeKnowledgeItems,
  getAiKnowledgeBases,
  getAiKnowledgeBaseById,
  createAiKnowledgeBase,
  updateAiKnowledgeBase,
  deleteAiKnowledgeBase
};
