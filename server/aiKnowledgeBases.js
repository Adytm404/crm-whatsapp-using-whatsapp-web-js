const { one, many, run, tx, jsonStringify, jsonParse } = require('./db');
// Knowledge v2 mirrors every knowledge base into a collection (kc_<id>) so the
// agent runtime can search it; see knowledge/store.js.
const { syncLegacyKnowledgeBase, removeLegacyKnowledgeBase } = require('./knowledge/store');

// Knowledge bases belong to a workspace (workspace_id).
const selectById = (id) => one('SELECT * FROM ai_knowledge_bases WHERE id = ?', [id]);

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

async function getAiKnowledgeBases(workspaceId) {
  if (!workspaceId) return [];
  return (await many('SELECT * FROM ai_knowledge_bases WHERE workspace_id = ? ORDER BY updated_at DESC', [workspaceId])).map(rowToKnowledgeBase);
}

// Without workspaceId: any workspace (used when a chatbot replies). With it: only that workspace.
async function getAiKnowledgeBaseById(id, workspaceId = null) {
  const knowledgeBase = rowToKnowledgeBase(await selectById(id));
  if (!knowledgeBase || (workspaceId && knowledgeBase.workspaceId !== workspaceId)) return null;
  return knowledgeBase;
}

async function createAiKnowledgeBase(input, workspaceId) {
  if (!workspaceId) throw new Error('workspaceId is required');
  const knowledgeBase = validateKnowledgeBaseInput(input);
  await tx(async (t) => {
    await t.run(`
      INSERT INTO ai_knowledge_bases (id, name, items_json, created_at, updated_at, workspace_id)
      VALUES (?, ?, ?, ?, ?, ?)`, [
      knowledgeBase.id,
      knowledgeBase.name,
      jsonStringify(knowledgeBase.items),
      knowledgeBase.createdAt,
      knowledgeBase.updatedAt,
      workspaceId
    ]);
    await syncLegacyKnowledgeBase({ ...knowledgeBase, workspaceId });
  });
  return { ...knowledgeBase, workspaceId };
}

async function updateAiKnowledgeBase(id, input, workspaceId) {
  const existingRow = await selectById(id);
  if (!existingRow || existingRow.workspace_id !== workspaceId) {
    throw new Error('AI knowledge base not found');
  }

  const existingKnowledgeBase = rowToKnowledgeBase(existingRow);
  const updatedKnowledgeBase = validateKnowledgeBaseInput({ ...existingKnowledgeBase, ...input }, existingKnowledgeBase);
  await tx(async (t) => {
    await t.run('UPDATE ai_knowledge_bases SET name = ?, items_json = ?, updated_at = ? WHERE id = ?', [
      updatedKnowledgeBase.name,
      jsonStringify(updatedKnowledgeBase.items),
      updatedKnowledgeBase.updatedAt,
      id
    ]);
    await syncLegacyKnowledgeBase({ ...updatedKnowledgeBase, workspaceId });
  });
  return { ...updatedKnowledgeBase, workspaceId };
}

async function deleteAiKnowledgeBase(id, workspaceId) {
  const existingRow = await selectById(id);
  if (!existingRow || existingRow.workspace_id !== workspaceId) {
    throw new Error('AI knowledge base not found');
  }
  await tx(async (t) => {
    const info = await t.run('DELETE FROM ai_knowledge_bases WHERE id = ?', [id]);
    if (info.rowCount === 0) {
      throw new Error('AI knowledge base not found');
    }
    await removeLegacyKnowledgeBase(id, workspaceId);
  });
}

module.exports = {
  normalizeKnowledgeItems,
  getAiKnowledgeBases,
  getAiKnowledgeBaseById,
  createAiKnowledgeBase,
  updateAiKnowledgeBase,
  deleteAiKnowledgeBase
};
