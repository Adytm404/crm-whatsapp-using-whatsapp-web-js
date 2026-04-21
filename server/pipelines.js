const { db, jsonStringify, jsonParse } = require('./db');

const DEFAULT_STAGES = [
  { id: 'new', name: 'New Lead', color: '#2563eb', description: '' },
  { id: 'follow-up', name: 'Follow Up', color: '#f59e0b', description: '' },
  { id: 'won', name: 'Won', color: '#10b981', description: '' }
];

const DEFAULT_MAX_CHATS = 200;
const MIN_MAX_CHATS = 1;
const MAX_MAX_CHATS = 500;
const MAX_DESCRIPTION_LENGTH = 300;

const selectByDeviceStmt = db.prepare('SELECT * FROM pipelines WHERE device_id = ? ORDER BY created_at ASC');
const selectByIdStmt = db.prepare('SELECT * FROM pipelines WHERE id = ? AND device_id = ?');
const insertStmt = db.prepare(`
  INSERT INTO pipelines (id, device_id, name, stages_json, max_chats, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?)
`);
const updateStmt = db.prepare(`
  UPDATE pipelines
  SET name = ?, stages_json = ?, max_chats = ?, updated_at = ?
  WHERE id = ? AND device_id = ?
`);

function rowToPipeline(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name || '',
    stages: jsonParse(row.stages_json, []),
    maxChats: Number(row.max_chats) || DEFAULT_MAX_CHATS,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function sanitizeStageId(value, fallbackIndex) {
  const normalized = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (normalized) {
    return normalized;
  }

  return `stage-${fallbackIndex + 1}`;
}

function normalizeStages(stages) {
  const inputStages = Array.isArray(stages) && stages.length > 0 ? stages : DEFAULT_STAGES;
  const usedIds = new Set();

  return inputStages.map((stage, index) => {
    const baseId = sanitizeStageId(stage?.id || stage?.name, index);
    let finalId = baseId;
    let suffix = 1;

    while (usedIds.has(finalId)) {
      suffix += 1;
      finalId = `${baseId}-${suffix}`;
    }

    usedIds.add(finalId);

    const rawDescription = String(stage?.description || '').trim();
    const description = rawDescription.length > MAX_DESCRIPTION_LENGTH
      ? rawDescription.slice(0, MAX_DESCRIPTION_LENGTH)
      : rawDescription;

    return {
      id: finalId,
      name: String(stage?.name || `Stage ${index + 1}`).trim(),
      color: String(stage?.color || DEFAULT_STAGES[index % DEFAULT_STAGES.length].color || '#64748b'),
      description
    };
  });
}

function normalizeMaxChats(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_MAX_CHATS;
  if (parsed < MIN_MAX_CHATS) {
    throw new Error(`maxChats must be between ${MIN_MAX_CHATS} and ${MAX_MAX_CHATS}`);
  }
  if (parsed > MAX_MAX_CHATS) {
    throw new Error(`maxChats must be between ${MIN_MAX_CHATS} and ${MAX_MAX_CHATS}`);
  }
  return Math.floor(parsed);
}

function getPipelines(deviceId) {
  return selectByDeviceStmt.all(deviceId).map(rowToPipeline);
}

function createPipeline(deviceId, payload = {}) {
  const pipelineName = String(payload.name || '').trim();

  if (!pipelineName) {
    throw new Error('Pipeline name is required');
  }

  const maxChats = payload.maxChats === undefined || payload.maxChats === null
    ? DEFAULT_MAX_CHATS
    : normalizeMaxChats(payload.maxChats);

  const now = Date.now();
  const newPipeline = {
    id: `pipeline_${now}`,
    name: pipelineName,
    stages: normalizeStages(payload.stages),
    maxChats,
    createdAt: now,
    updatedAt: now
  };

  insertStmt.run(
    newPipeline.id,
    deviceId,
    newPipeline.name,
    jsonStringify(newPipeline.stages),
    newPipeline.maxChats,
    newPipeline.createdAt,
    newPipeline.updatedAt
  );

  return newPipeline;
}

function updatePipeline(deviceId, pipelineId, payload = {}) {
  const existing = rowToPipeline(selectByIdStmt.get(pipelineId, deviceId));
  if (!existing) {
    throw new Error('Pipeline not found');
  }

  const nextName = payload.name === undefined ? existing.name : String(payload.name || '').trim();
  if (!nextName) {
    throw new Error('Pipeline name is required');
  }

  const nextStages = payload.stages === undefined
    ? existing.stages
    : normalizeStages(payload.stages);

  const nextMaxChats = payload.maxChats === undefined || payload.maxChats === null
    ? existing.maxChats
    : normalizeMaxChats(payload.maxChats);

  const updatedAt = Date.now();
  updateStmt.run(
    nextName,
    jsonStringify(nextStages),
    nextMaxChats,
    updatedAt,
    pipelineId,
    deviceId
  );

  return {
    ...existing,
    name: nextName,
    stages: nextStages,
    maxChats: nextMaxChats,
    updatedAt
  };
}

function findPipeline(deviceId, pipelineId) {
  return rowToPipeline(selectByIdStmt.get(pipelineId, deviceId));
}

module.exports = {
  DEFAULT_STAGES,
  DEFAULT_MAX_CHATS,
  MIN_MAX_CHATS,
  MAX_MAX_CHATS,
  MAX_DESCRIPTION_LENGTH,
  getPipelines,
  createPipeline,
  updatePipeline,
  findPipeline
};
