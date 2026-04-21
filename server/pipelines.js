const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');
const PIPELINES_FILE = path.join(DATA_DIR, 'pipelines.json');

const DEFAULT_STAGES = [
  { id: 'new', name: 'New Lead', color: '#2563eb' },
  { id: 'follow-up', name: 'Follow Up', color: '#f59e0b' },
  { id: 'won', name: 'Won', color: '#10b981' }
];

function ensureDataFile() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  if (!fs.existsSync(PIPELINES_FILE)) {
    fs.writeFileSync(PIPELINES_FILE, JSON.stringify({}, null, 2));
  }
}

function readPipelineStore() {
  ensureDataFile();

  try {
    const raw = fs.readFileSync(PIPELINES_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (error) {
    console.error('Error reading pipelines store:', error.message);
    return {};
  }
}

function writePipelineStore(store) {
  ensureDataFile();
  fs.writeFileSync(PIPELINES_FILE, JSON.stringify(store, null, 2));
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

    return {
      id: finalId,
      name: String(stage?.name || `Stage ${index + 1}`).trim(),
      color: String(stage?.color || DEFAULT_STAGES[index % DEFAULT_STAGES.length].color || '#64748b')
    };
  });
}

function getPipelines(deviceId) {
  const store = readPipelineStore();
  return Array.isArray(store[deviceId]) ? store[deviceId] : [];
}

function savePipelines(deviceId, pipelines) {
  const store = readPipelineStore();
  store[deviceId] = pipelines;
  writePipelineStore(store);
  return store[deviceId];
}

function createPipeline(deviceId, payload = {}) {
  const pipelines = getPipelines(deviceId);
  const pipelineName = String(payload.name || '').trim();

  if (!pipelineName) {
    throw new Error('Pipeline name is required');
  }

  const newPipeline = {
    id: `pipeline_${Date.now()}`,
    name: pipelineName,
    stages: normalizeStages(payload.stages),
    createdAt: Date.now(),
    updatedAt: Date.now()
  };

  pipelines.push(newPipeline);
  savePipelines(deviceId, pipelines);
  return newPipeline;
}

function findPipeline(deviceId, pipelineId) {
  return getPipelines(deviceId).find((pipeline) => pipeline.id === pipelineId) || null;
}

module.exports = {
  DEFAULT_STAGES,
  getPipelines,
  savePipelines,
  createPipeline,
  findPipeline
};
