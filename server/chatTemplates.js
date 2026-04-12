const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');
const CHAT_TEMPLATES_FILE = path.join(DATA_DIR, 'chat-templates.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function readTemplates() {
  if (!fs.existsSync(CHAT_TEMPLATES_FILE)) {
    return [];
  }

  try {
    const raw = fs.readFileSync(CHAT_TEMPLATES_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.error('Error reading chat templates:', error.message);
    return [];
  }
}

function writeTemplates(templates) {
  fs.writeFileSync(CHAT_TEMPLATES_FILE, JSON.stringify(templates, null, 2));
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

function getChatTemplates(deviceId = null) {
  const templates = readTemplates().sort((a, b) => a.shortcut.localeCompare(b.shortcut));
  if (!deviceId) {
    return templates;
  }

  return templates.filter((template) => Array.isArray(template.deviceIds) && template.deviceIds.includes(deviceId));
}

function createChatTemplate(input, allowedDeviceIds) {
  const templates = readTemplates();
  const newTemplate = validateTemplateInput(input, allowedDeviceIds);

  if (templates.some((template) => template.shortcut === newTemplate.shortcut)) {
    throw new Error('Shortcut already exists');
  }

  templates.unshift(newTemplate);
  writeTemplates(templates);
  return newTemplate;
}

function updateChatTemplate(id, input, allowedDeviceIds) {
  const templates = readTemplates();
  const existingTemplate = templates.find((template) => template.id === id);
  if (!existingTemplate) {
    throw new Error('Chat template not found');
  }

  const updatedTemplate = validateTemplateInput({ ...existingTemplate, ...input }, allowedDeviceIds, existingTemplate);
  if (templates.some((template) => template.id !== id && template.shortcut === updatedTemplate.shortcut)) {
    throw new Error('Shortcut already exists');
  }

  writeTemplates(templates.map((template) => (template.id === id ? updatedTemplate : template)));
  return updatedTemplate;
}

function deleteChatTemplate(id) {
  const templates = readTemplates();
  const nextTemplates = templates.filter((template) => template.id !== id);
  if (nextTemplates.length === templates.length) {
    throw new Error('Chat template not found');
  }

  writeTemplates(nextTemplates);
}

function removeDeviceFromChatTemplates(deviceId) {
  const templates = readTemplates();
  let hasChanges = false;
  const nextTemplates = templates
    .map((template) => {
      const nextDeviceIds = (template.deviceIds || []).filter((assignedDeviceId) => assignedDeviceId !== deviceId);
      if (nextDeviceIds.length !== (template.deviceIds || []).length) {
        hasChanges = true;
      }

      return {
        ...template,
        deviceIds: nextDeviceIds
      };
    })
    .filter((template) => template.deviceIds.length > 0);

  if (hasChanges || nextTemplates.length !== templates.length) {
    writeTemplates(nextTemplates);
  }
}

module.exports = {
  getChatTemplates,
  createChatTemplate,
  updateChatTemplate,
  deleteChatTemplate,
  removeDeviceFromChatTemplates
};
