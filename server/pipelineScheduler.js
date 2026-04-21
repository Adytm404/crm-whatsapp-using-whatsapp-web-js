const path = require('path');
const { Worker } = require('worker_threads');
const { getAllDevicesState, getChatsStore, getMessagesStore, persistDeviceStores } = require('./whatsapp');
const { getPipelines, findPipeline } = require('./pipelines');
const { getAiSettings } = require('./aiSettings');

const INTERVAL_MS = 60 * 60 * 1000; // 1 hour
const MAX_CHATS_PER_DEVICE = Number(process.env.PIPELINE_MAX_CHATS) || 200;
const WORKER_PATH = path.join(__dirname, 'pipelineWorker.js');

const state = {
  isRunning: false,
  lastRunAt: null,
  nextRunAt: null,
  lastResult: null,
  currentProgress: null,
  runId: 0
};

let io = null;
let intervalHandle = null;
const activeWorkers = new Map(); // runId -> Worker

function emitStatus() {
  if (!io) return;
  io.emit('pipeline_scheduler_update', {
    isRunning: state.isRunning,
    lastRunAt: state.lastRunAt,
    nextRunAt: state.nextRunAt,
    lastResult: state.lastResult,
    currentProgress: state.currentProgress
  });
}

function getStatus() {
  return {
    isRunning: state.isRunning,
    lastRunAt: state.lastRunAt,
    nextRunAt: state.nextRunAt,
    lastResult: state.lastResult,
    currentProgress: state.currentProgress,
    intervalMs: INTERVAL_MS
  };
}

function collectDeviceTask(deviceId, targetPipelineId = null) {
  const chatsStore = getChatsStore(deviceId);
  const messagesStore = getMessagesStore(deviceId);
  if (!chatsStore || !messagesStore) {
    return { task: null, reason: 'device not connected or store not ready' };
  }

  let pipeline = null;
  if (targetPipelineId) {
    pipeline = findPipeline(deviceId, targetPipelineId);
    if (!pipeline) {
      return { task: null, reason: `pipeline ${targetPipelineId} not found for device` };
    }
  } else {
    const pipelines = getPipelines(deviceId);
    if (!pipelines.length) {
      return { task: null, reason: 'no pipeline configured for device' };
    }
    pipeline = pipelines[0];
  }

  const limit = Number(pipeline?.maxChats) > 0 ? Number(pipeline.maxChats) : MAX_CHATS_PER_DEVICE;
  const candidates = Array.from(chatsStore.values())
    .filter((chat) => !chat.isGroup)
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
    .slice(0, limit);

  let skippedEmpty = 0;
  const chats = [];

  for (const chat of candidates) {
    const stored = messagesStore.get(chat.id) || [];
    let recentMessages = stored
      .slice(-10)
      .map((m) => ({
        fromMe: Boolean(m.fromMe),
        body: String(m.body || '').slice(0, 500)
      }))
      .filter((m) => m.body.trim().length > 0);

    if (recentMessages.length === 0 && chat.lastMessage?.body) {
      recentMessages = [{
        fromMe: Boolean(chat.lastMessage.fromMe),
        body: String(chat.lastMessage.body).slice(0, 500)
      }];
    }

    if (recentMessages.length === 0) {
      skippedEmpty += 1;
      continue;
    }

    chats.push({ id: chat.id, name: chat.name, recentMessages });
  }

  if (chats.length === 0) {
    return { task: null, reason: `no chats with any message content (${candidates.length} candidate${candidates.length === 1 ? '' : 's'} scanned, all empty)` };
  }

  return {
    task: { deviceId, pipeline, chats, skippedEmpty, totalCandidates: candidates.length },
    reason: null
  };
}

function applyResults(deviceId, pipeline, results) {
  const chatsStore = getChatsStore(deviceId);
  if (!chatsStore) return 0;

  let updatedCount = 0;
  for (const result of results) {
    if (!result.stageId) continue;
    const chat = chatsStore.get(result.chatId);
    if (!chat) continue;

    const stage = pipeline.stages.find((s) => s.id === result.stageId);
    if (!stage) continue;

    const alreadySame = chat.pipeline?.pipelineId === pipeline.id && chat.pipeline?.stageId === stage.id;
    if (alreadySame) continue;

    chatsStore.set(result.chatId, {
      ...chat,
      pipeline: {
        pipelineId: pipeline.id,
        pipelineName: pipeline.name,
        stageId: stage.id,
        stageName: stage.name,
        stageColor: stage.color,
        assignedAt: Date.now(),
        assignedBy: 'auto'
      }
    });
    updatedCount += 1;

    if (io) {
      io.emit('chat_updated', { deviceId, chat: chatsStore.get(result.chatId) });
      io.emit('pipeline_updated', { deviceId, chat: chatsStore.get(result.chatId), pipelineId: pipeline.id });
    }
  }

  if (updatedCount > 0) {
    persistDeviceStores(deviceId);
  }
  return updatedCount;
}

function runDeviceWorker(task, runId) {
  return new Promise((resolve) => {
    const aiSettings = getAiSettings();
    const worker = new Worker(WORKER_PATH, {
      workerData: { ...task, aiSettings }
    });

    activeWorkers.set(`${runId}:${task.deviceId}`, worker);

    const summary = {
      deviceId: task.deviceId,
      pipelineId: task.pipeline.id,
      pipelineName: task.pipeline.name,
      totalChats: task.chats.length,
      totalCandidates: task.totalCandidates || task.chats.length,
      skippedEmpty: task.skippedEmpty || 0,
      processed: 0,
      updated: 0,
      errors: 0
    };

    worker.on('message', (message) => {
      if (message.type === 'progress') {
        summary.processed = message.processed;
        if (message.error) summary.errors += 1;
        state.currentProgress = {
          deviceId: task.deviceId,
          processed: message.processed,
          total: message.total,
          chatId: message.chatId,
          stageId: message.stageId
        };
        emitStatus();
      } else if (message.type === 'done') {
        summary.updated = applyResults(task.deviceId, task.pipeline, message.results);
        resolve(summary);
      } else if (message.type === 'error') {
        summary.errors += 1;
        summary.error = message.error;
        resolve(summary);
      }
    });

    worker.on('error', (error) => {
      summary.errors += 1;
      summary.error = error.message;
      resolve(summary);
    });

    worker.on('exit', () => {
      activeWorkers.delete(`${runId}:${task.deviceId}`);
    });
  });
}

async function executeRun(options = {}) {
  const { trigger = 'scheduled', deviceId: targetDeviceId = null, pipelineId: targetPipelineId = null } = options;

  if (state.isRunning) {
    return { skipped: true, reason: 'already running' };
  }

  const aiSettings = getAiSettings();
  if (!aiSettings.apiKey || !aiSettings.model) {
    return {
      skipped: true,
      reason: 'AI settings not configured — set API key, base URL, and model in Settings first'
    };
  }

  const runId = ++state.runId;
  state.isRunning = true;
  state.currentProgress = null;
  emitStatus();

  const allDevices = getAllDevicesState();
  const connectedDevices = allDevices.filter((d) => d.status === 'connected');
  const devicesToProcess = targetDeviceId
    ? connectedDevices.filter((d) => d.id === targetDeviceId)
    : connectedDevices;

  const collected = devicesToProcess.map((device) => ({
    device,
    ...collectDeviceTask(device.id, targetPipelineId)
  }));

  const tasks = collected.filter((item) => item.task).map((item) => item.task);
  const skippedReasons = collected
    .filter((item) => !item.task)
    .map((item) => `${item.device.name}: ${item.reason}`);

  if (tasks.length === 0) {
    state.isRunning = false;
    state.lastRunAt = Date.now();
    state.nextRunAt = state.lastRunAt + INTERVAL_MS;

    let note;
    if (connectedDevices.length === 0) {
      note = 'No connected devices';
    } else if (targetDeviceId && devicesToProcess.length === 0) {
      note = `Device ${targetDeviceId} is not connected`;
    } else if (skippedReasons.length > 0) {
      note = `Nothing to classify — ${skippedReasons.join('; ')}`;
    } else {
      note = 'Nothing to classify';
    }

    state.lastResult = {
      trigger,
      finishedAt: state.lastRunAt,
      devicesProcessed: 0,
      totalUpdated: 0,
      summaries: [],
      note
    };
    emitStatus();
    return state.lastResult;
  }

  const summaries = await Promise.all(tasks.map((task) => runDeviceWorker(task, runId)));
  const totalUpdated = summaries.reduce((sum, s) => sum + (s.updated || 0), 0);

  state.isRunning = false;
  state.currentProgress = null;
  state.lastRunAt = Date.now();
  state.nextRunAt = state.lastRunAt + INTERVAL_MS;
  state.lastResult = {
    trigger,
    finishedAt: state.lastRunAt,
    devicesProcessed: summaries.length,
    totalUpdated,
    summaries,
    note: skippedReasons.length > 0 ? `Skipped: ${skippedReasons.join('; ')}` : undefined
  };
  emitStatus();
  return state.lastResult;
}

function startScheduler(socketIO) {
  io = socketIO;
  if (intervalHandle) return;

  state.nextRunAt = Date.now() + INTERVAL_MS;
  emitStatus();

  intervalHandle = setInterval(() => {
    executeRun({ trigger: 'scheduled' }).catch((error) => {
      console.error('[pipelineScheduler] scheduled run failed:', error.message);
      state.isRunning = false;
      emitStatus();
    });
  }, INTERVAL_MS);
}

function triggerNow(options = {}) {
  return executeRun({ ...options, trigger: 'manual' });
}

module.exports = {
  startScheduler,
  triggerNow,
  getStatus
};
