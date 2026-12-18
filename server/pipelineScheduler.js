const path = require('path');
const { Worker } = require('worker_threads');
const { getAllDevicesState, getChatsStore, getMessagesStore, persistDeviceStores } = require('./whatsapp');
const { getPipelines, findPipeline } = require('./pipelines');
const { getAiSettings } = require('./aiSettings');
const { emitToWorkspace, getDeviceWorkspaceId, listWorkspaces } = require('./tenancy');
const { checkEntitlement } = require('./billing/entitlements');

const INTERVAL_MS = 60 * 60 * 1000; // 1 hour
const MAX_CHATS_PER_DEVICE = Number(process.env.PIPELINE_MAX_CHATS) || 200;
const WORKER_PATH = path.join(__dirname, 'pipelineWorker.js');

// One run at a time across the server (the LLM key is platform-wide), but every
// workspace only sees its own part of it: whether its numbers are in the
// current run, its own progress and its own last result.
const state = {
  isRunning: false,
  nextRunAt: null,
  currentProgress: null,
  runId: 0,
  runWorkspaces: new Set(),
  byWorkspace: new Map() // workspaceId -> { lastRunAt, lastResult }
};

let io = null;
let intervalHandle = null;
const activeWorkers = new Map(); // runId -> Worker

async function getStatus(workspaceId) {
  const own = state.byWorkspace.get(workspaceId) || {};
  const progressWs = state.currentProgress ? await getDeviceWorkspaceId(state.currentProgress.deviceId) : null;
  return {
    isRunning: state.isRunning && state.runWorkspaces.has(workspaceId),
    lastRunAt: own.lastRunAt || null,
    nextRunAt: state.nextRunAt,
    lastResult: own.lastResult || null,
    currentProgress: progressWs && progressWs === workspaceId ? state.currentProgress : null,
    intervalMs: INTERVAL_MS
  };
}

// Ops → System: the whole scheduler, across workspaces.
function getGlobalStatus() {
  let lastRunAt = null;
  for (const entry of state.byWorkspace.values()) if (entry.lastRunAt && (!lastRunAt || entry.lastRunAt > lastRunAt)) lastRunAt = entry.lastRunAt;
  return {
    running: Boolean(intervalHandle),
    isRunning: state.isRunning,
    nextRunAt: state.nextRunAt,
    lastRunAt,
    workspacesWithRuns: state.byWorkspace.size,
    intervalMs: INTERVAL_MS
  };
}

// Pass the workspaces affected; omitted = every workspace (e.g. the next-run time changed).
async function emitStatus(workspaceIds) {
  if (!io) return;
  const targets = workspaceIds ? Array.from(workspaceIds) : (await listWorkspaces()).map((w) => w.id);
  for (const workspaceId of targets) {
    if (!workspaceId) continue;
    const { intervalMs, ...status } = await getStatus(workspaceId);
    emitToWorkspace(io, workspaceId, 'pipeline_scheduler_update', status);
  }
}

function recordResult(workspaceId, result) {
  state.byWorkspace.set(workspaceId, { lastRunAt: result.finishedAt, lastResult: result });
}

async function collectDeviceTask(deviceId, targetPipelineId = null) {
  const chatsStore = getChatsStore(deviceId);
  const messagesStore = getMessagesStore(deviceId);
  if (!chatsStore || !messagesStore) {
    return { task: null, reason: 'device not connected or store not ready' };
  }

  let pipeline = null;
  if (targetPipelineId) {
    pipeline = await findPipeline(deviceId, targetPipelineId);
    if (!pipeline) {
      return { task: null, reason: `pipeline ${targetPipelineId} not found for device` };
    }
  } else {
    const pipelines = await getPipelines(deviceId);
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

async function applyResults(deviceId, pipeline, results) {
  const chatsStore = getChatsStore(deviceId);
  if (!chatsStore) return 0;

  let updatedCount = 0;
  const workspaceId = await getDeviceWorkspaceId(deviceId);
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

    emitToWorkspace(io, workspaceId, 'chat_updated', { deviceId, chat: chatsStore.get(result.chatId) });
    emitToWorkspace(io, workspaceId, 'pipeline_updated', { deviceId, chat: chatsStore.get(result.chatId), pipelineId: pipeline.id });
  }

  if (updatedCount > 0) {
    await persistDeviceStores(deviceId);
  }
  return updatedCount;
}

// The worker gets plain data (chats, pipeline, AI settings) and never touches
// the database; results are applied here on the main thread.
async function runDeviceWorker(task, runId) {
  const aiSettings = await getAiSettings();
  const workspaceId = await getDeviceWorkspaceId(task.deviceId);
  return new Promise((resolve) => {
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
        emitStatus([workspaceId]).catch(() => {});
      } else if (message.type === 'done') {
        applyResults(task.deviceId, task.pipeline, message.results)
          .then((updated) => { summary.updated = updated; })
          .catch((error) => {
            summary.errors += 1;
            summary.error = error.message;
          })
          .finally(() => resolve(summary));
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

// workspaceId: limit the run to one workspace's numbers (manual trigger). The
// hourly run covers every workspace.
async function executeRun(options = {}) {
  const { trigger = 'scheduled', deviceId: targetDeviceId = null, pipelineId: targetPipelineId = null, workspaceId = null } = options;

  if (state.isRunning) {
    return { skipped: true, reason: 'already running' };
  }

  const aiSettings = await getAiSettings();
  if (!aiSettings.apiKey || !aiSettings.model) {
    return {
      skipped: true,
      reason: 'AI settings not configured — ask the platform operator to set the AI API key, base URL and model'
    };
  }

  const allDevices = getAllDevicesState(workspaceId || undefined);
  const connectedDevices = allDevices.filter((d) => d.status === 'connected');
  const devicesToProcess = targetDeviceId
    ? connectedDevices.filter((d) => d.id === targetDeviceId)
    : connectedDevices;

  const runId = ++state.runId;
  state.isRunning = true;
  state.currentProgress = null;
  state.runWorkspaces = new Set(workspaceId ? [workspaceId] : allDevices.map((d) => d.workspaceId).filter(Boolean));
  await emitStatus(state.runWorkspaces);

  const collected = [];
  const entitled = new Map(); // workspaceId -> allowed (billing: AI classification needs trial or balance)
  for (const device of devicesToProcess) {
    if (!entitled.has(device.workspaceId)) {
      entitled.set(device.workspaceId, (await checkEntitlement(device.workspaceId, 'pipeline_ai')).allowed);
    }
    if (!entitled.get(device.workspaceId)) {
      collected.push({ device, task: null, reason: 'AI classification is paused until the balance is topped up' });
      continue;
    }
    collected.push({ device, ...await collectDeviceTask(device.id, targetPipelineId) });
  }

  const tasks = collected.filter((item) => item.task).map((item) => item.task);
  const summaries = await Promise.all(tasks.map((task) => runDeviceWorker(task, runId)));

  const finishedAt = Date.now();
  state.isRunning = false;
  state.currentProgress = null;
  state.nextRunAt = finishedAt + INTERVAL_MS;

  // Each workspace gets a result that only mentions its own numbers.
  let callerResult = null;
  const workspaceOf = new Map(allDevices.map((d) => [d.id, d.workspaceId]));
  for (const wsId of state.runWorkspaces) {
    const wsConnected = connectedDevices.filter((d) => d.workspaceId === wsId);
    const wsSummaries = summaries.filter((summary) => workspaceOf.get(summary.deviceId) === wsId);
    const wsSkipped = collected
      .filter((item) => !item.task && item.device.workspaceId === wsId)
      .map((item) => `${item.device.name}: ${item.reason}`);

    let note;
    if (wsSummaries.length === 0) {
      if (wsConnected.length === 0) note = 'No connected devices';
      else if (targetDeviceId && !wsConnected.some((d) => d.id === targetDeviceId)) note = `Device ${targetDeviceId} is not connected`;
      else if (wsSkipped.length > 0) note = `Nothing to classify — ${wsSkipped.join('; ')}`;
      else note = 'Nothing to classify';
    } else if (wsSkipped.length > 0) {
      note = `Skipped: ${wsSkipped.join('; ')}`;
    }

    const result = {
      trigger,
      finishedAt,
      devicesProcessed: wsSummaries.length,
      totalUpdated: wsSummaries.reduce((sum, item) => sum + (item.updated || 0), 0),
      summaries: wsSummaries,
      note
    };
    recordResult(wsId, result);
    if (wsId === workspaceId) callerResult = result;
  }

  // Everyone's next-run time moved; the run's workspaces also get their new results.
  await emitStatus();
  state.runWorkspaces = new Set();
  return callerResult || {
    trigger,
    finishedAt,
    devicesProcessed: summaries.length,
    totalUpdated: summaries.reduce((sum, item) => sum + (item.updated || 0), 0),
    summaries: [],
    note: workspaceId ? 'No connected devices' : undefined
  };
}

function startScheduler(socketIO) {
  io = socketIO;
  if (intervalHandle) return;

  state.nextRunAt = Date.now() + INTERVAL_MS;
  emitStatus().catch(() => {});

  intervalHandle = setInterval(() => {
    executeRun({ trigger: 'scheduled' }).catch((error) => {
      console.error('[pipelineScheduler] scheduled run failed:', error.message);
      state.isRunning = false;
      state.runWorkspaces = new Set();
      emitStatus().catch(() => {});
    });
  }, INTERVAL_MS);
}

function triggerNow(options = {}) {
  return executeRun({ ...options, trigger: 'manual' });
}

module.exports = {
  startScheduler,
  triggerNow,
  getStatus,
  getGlobalStatus
};
