const { db, jsonStringify, jsonParse } = require('./db');

// Quick replies belong to a workspace (workspace_id); shortcuts are unique per workspace.
const selectAllStmt = db.prepare('SELECT * FROM chat_templates ORDER BY shortcut ASC');
const selectByWorkspaceStmt = db.prepare('SELECT * FROM chat_templates WHERE workspace_id = ? ORDER BY shortcut ASC');
const insertStmt = db.prepare(`
  INSERT INTO chat_templates (id, name, shortcut, content, device_ids_json, created_at, updated_at, workspace_id)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`);
const updateStmt = db.prepare(`
  UPDATE chat_templates
  SET name = ?, shortcut = ?, content = ?, device_ids_json = ?, updated_at = ?
  WHERE id = ?
`);
const deleteStmt = db.prepare('DELETE FROM chat_templates WHERE id = ?');
const selectByIdStmt = db.prepare('SELECT * FROM chat_templates WHERE id = ?');
const selectByShortcutStmt = db.prepare('SELECT * FROM chat_templates WHERE shortcut = ? AND workspace_id = ?');

function rowToTemplate(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name || '',
    shortcut: row.shortcut || '',
    content: row.content || '',
    deviceIds: jsonParse(row.device_ids_json, []),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function normalizeDeviceIds(deviceIds, allowedDeviceIds) {
  if (!Array.isArray(deviceIds)) {
    return [];
  }

  return Array.from(new Set(deviceIds
    .map((deviceId) => String(deviceId || '').trim())
    .filter((deviceId) => allowedDeviceIds.includes(deviceId))));
}

function validateTemplateInput(input, allowedDeviceIds, existingTemplate = null) {
  const shortcut = String(input?.shortcut || '').trim().toLowerCase();
  const content = String(input?.content || '').trim();
  const name = String(input?.name || '').trim() || shortcut;
  const deviceIds = normalizeDeviceIds(input?.deviceIds, allowedDeviceIds);

  if (!shortcut) {
    throw new Error('Shortcut is required');
  }

  if (!/^[a-z0-9_-]{2,40}$/.test(shortcut.replace(/^\//, ''))) {
    throw new Error('Shortcut may only contain letters, numbers, dash, underscore, and optional leading slash');
  }

  if (!content) {
    throw new Error('Template content is required');
  }

  if (deviceIds.length === 0) {
    throw new Error('Assign at least one device session');
  }

  return {
    id: existingTemplate?.id || `tpl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name,
    shortcut: shortcut.startsWith('/') ? shortcut : `/${shortcut}`,
    content,
    deviceIds,
    updatedAt: Date.now(),
    createdAt: existingTemplate?.createdAt || Date.now()
  };
}

function getChatTemplates(workspaceId, deviceId = null) {
  if (!workspaceId) return [];
  const templates = selectByWorkspaceStmt.all(workspaceId).map(rowToTemplate);
  if (!deviceId) {
    return templates;
  }

  return templates.filter((template) => Array.isArray(template.deviceIds) && template.deviceIds.includes(deviceId));
}

// Databases created before workspaces still have a global UNIQUE on shortcut.
function runShortcutWrite(fn) {
  try {
    return fn();
  } catch (error) {
    if (/UNIQUE constraint failed: chat_templates\.shortcut/i.test(error.message)) throw new Error('Shortcut already exists');
    throw error;
  }
}

function createChatTemplate(input, allowedDeviceIds, workspaceId) {
  if (!workspaceId) throw new Error('workspaceId is required');
  const newTemplate = validateTemplateInput(input, allowedDeviceIds);

  if (selectByShortcutStmt.get(newTemplate.shortcut, workspaceId)) {
    throw new Error('Shortcut already exists');
  }

  runShortcutWrite(() => insertStmt.run(
    newTemplate.id,
    newTemplate.name,
    newTemplate.shortcut,
    newTemplate.content,
    jsonStringify(newTemplate.deviceIds),
    newTemplate.createdAt,
    newTemplate.updatedAt,
    workspaceId
  ));
  return newTemplate;
}

function updateChatTemplate(id, input, allowedDeviceIds, workspaceId) {
  const existingRow = selectByIdStmt.get(id);
  if (!existingRow || existingRow.workspace_id !== workspaceId) {
    throw new Error('Chat template not found');
  }

  const existingTemplate = rowToTemplate(existingRow);
  const updatedTemplate = validateTemplateInput({ ...existingTemplate, ...input }, allowedDeviceIds, existingTemplate);

  const shortcutConflict = selectByShortcutStmt.get(updatedTemplate.shortcut, workspaceId);
  if (shortcutConflict && shortcutConflict.id !== id) {
    throw new Error('Shortcut already exists');
  }

  runShortcutWrite(() => updateStmt.run(
    updatedTemplate.name,
    updatedTemplate.shortcut,
    updatedTemplate.content,
    jsonStringify(updatedTemplate.deviceIds),
    updatedTemplate.updatedAt,
    id
  ));
  return updatedTemplate;
}

function deleteChatTemplate(id, workspaceId) {
  const existingRow = selectByIdStmt.get(id);
  if (!existingRow || existingRow.workspace_id !== workspaceId) {
    throw new Error('Chat template not found');
  }
  const info = deleteStmt.run(id);
  if (info.changes === 0) {
    throw new Error('Chat template not found');
  }
}

function removeDeviceFromChatTemplates(deviceId) {
  const templates = selectAllStmt.all().map(rowToTemplate);
  const toDelete = [];
  const toUpdate = [];

  for (const template of templates) {
    if (!Array.isArray(template.deviceIds) || !template.deviceIds.includes(deviceId)) continue;
    const nextDeviceIds = template.deviceIds.filter((assignedDeviceId) => assignedDeviceId !== deviceId);
    if (nextDeviceIds.length === 0) {
      toDelete.push(template.id);
    } else {
      toUpdate.push({ ...template, deviceIds: nextDeviceIds });
    }
  }

  const tx = db.transaction(() => {
    for (const id of toDelete) {
      deleteStmt.run(id);
    }
    for (const t of toUpdate) {
      updateStmt.run(t.name, t.shortcut, t.content, jsonStringify(t.deviceIds), Date.now(), t.id);
    }
  });
  tx();
}

module.exports = {
  getChatTemplates,
  createChatTemplate,
  updateChatTemplate,
  deleteChatTemplate,
  removeDeviceFromChatTemplates
};
