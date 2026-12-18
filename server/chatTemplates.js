const { one, many, run, tx, jsonStringify, jsonParse } = require('./db');

// Quick replies belong to a workspace (workspace_id); shortcuts are unique per workspace.
// COLLATE "C": byte order, as SQLite sorted them.
const UPDATE_SQL = `
  UPDATE chat_templates
  SET name = ?, shortcut = ?, content = ?, device_ids_json = ?, updated_at = ?
  WHERE id = ?
`;
const selectById = (id) => one('SELECT * FROM chat_templates WHERE id = ?', [id]);
const selectByShortcut = (shortcut, workspaceId) => one('SELECT * FROM chat_templates WHERE shortcut = ? AND workspace_id = ?', [shortcut, workspaceId]);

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

async function getChatTemplates(workspaceId, deviceId = null) {
  if (!workspaceId) return [];
  const templates = (await many('SELECT * FROM chat_templates WHERE workspace_id = ? ORDER BY shortcut COLLATE "C" ASC', [workspaceId])).map(rowToTemplate);
  if (!deviceId) {
    return templates;
  }

  return templates.filter((template) => Array.isArray(template.deviceIds) && template.deviceIds.includes(deviceId));
}

// A concurrent insert of the same shortcut hits idx_chat_templates_ws_shortcut.
async function runShortcutWrite(fn) {
  try {
    return await fn();
  } catch (error) {
    if (error.code === '23505' && /shortcut/i.test(String(error.constraint || error.message))) throw new Error('Shortcut already exists');
    throw error;
  }
}

async function createChatTemplate(input, allowedDeviceIds, workspaceId) {
  if (!workspaceId) throw new Error('workspaceId is required');
  const newTemplate = validateTemplateInput(input, allowedDeviceIds);

  if (await selectByShortcut(newTemplate.shortcut, workspaceId)) {
    throw new Error('Shortcut already exists');
  }

  await runShortcutWrite(() => run(`
    INSERT INTO chat_templates (id, name, shortcut, content, device_ids_json, created_at, updated_at, workspace_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [
    newTemplate.id,
    newTemplate.name,
    newTemplate.shortcut,
    newTemplate.content,
    jsonStringify(newTemplate.deviceIds),
    newTemplate.createdAt,
    newTemplate.updatedAt,
    workspaceId
  ]));
  return newTemplate;
}

async function updateChatTemplate(id, input, allowedDeviceIds, workspaceId) {
  const existingRow = await selectById(id);
  if (!existingRow || existingRow.workspace_id !== workspaceId) {
    throw new Error('Chat template not found');
  }

  const existingTemplate = rowToTemplate(existingRow);
  const updatedTemplate = validateTemplateInput({ ...existingTemplate, ...input }, allowedDeviceIds, existingTemplate);

  const shortcutConflict = await selectByShortcut(updatedTemplate.shortcut, workspaceId);
  if (shortcutConflict && shortcutConflict.id !== id) {
    throw new Error('Shortcut already exists');
  }

  await runShortcutWrite(() => run(UPDATE_SQL, [
    updatedTemplate.name,
    updatedTemplate.shortcut,
    updatedTemplate.content,
    jsonStringify(updatedTemplate.deviceIds),
    updatedTemplate.updatedAt,
    id
  ]));
  return updatedTemplate;
}

async function deleteChatTemplate(id, workspaceId) {
  const existingRow = await selectById(id);
  if (!existingRow || existingRow.workspace_id !== workspaceId) {
    throw new Error('Chat template not found');
  }
  const info = await run('DELETE FROM chat_templates WHERE id = ?', [id]);
  if (info.rowCount === 0) {
    throw new Error('Chat template not found');
  }
}

async function removeDeviceFromChatTemplates(deviceId) {
  const templates = (await many('SELECT * FROM chat_templates ORDER BY shortcut COLLATE "C" ASC')).map(rowToTemplate);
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

  if (toDelete.length === 0 && toUpdate.length === 0) return;
  await tx(async (db) => {
    for (const id of toDelete) {
      await db.run('DELETE FROM chat_templates WHERE id = ?', [id]);
    }
    for (const t of toUpdate) {
      await db.run(UPDATE_SQL, [t.name, t.shortcut, t.content, jsonStringify(t.deviceIds), Date.now(), t.id]);
    }
  });
}

module.exports = {
  getChatTemplates,
  createChatTemplate,
  updateChatTemplate,
  deleteChatTemplate,
  removeDeviceFromChatTemplates
};
