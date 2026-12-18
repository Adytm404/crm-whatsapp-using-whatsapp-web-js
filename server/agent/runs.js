// Persistence for agent runs (A6), their steps and tool approvals (M3).
const crypto = require('crypto');
const { statement, jsonStringify, jsonParse } = require('../db');

const SENSITIVE_KEY_RE = /(token|secret|password|passwd|api[_-]?key|authorization|card|cvv|pin|otp|nik|ktp|rekening|account_number)/i;
const MAX_SUMMARY = 600;

const stmts = {
  insertRun: statement(`
    INSERT INTO agent_runs (id, workspace_id, agent_id, device_id, chat_id, user_id, trigger, status, input_text, model, started_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, ?)`),
  finishRun: statement(`
    UPDATE agent_runs SET status = ?, handoff_reason = ?, message_id = ?, reply_text = ?, tools_mode = ?, error = ?,
      tokens_in = ?, tokens_out = ?, finished_at = ? WHERE id = ?`),
  insertStep: statement(`
    INSERT INTO agent_steps (run_id, seq, kind, name, label, server_id, args_json, result_summary, status, duration_ms, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  getRun: statement('SELECT * FROM agent_runs WHERE id = ?'),
  stepsForRun: statement('SELECT * FROM agent_steps WHERE run_id = ? ORDER BY seq ASC'),
  runsForChat: statement('SELECT * FROM agent_runs WHERE device_id = ? AND chat_id = ? ORDER BY started_at DESC LIMIT ?'),
  runsForWorkspace: statement('SELECT * FROM agent_runs WHERE workspace_id = ? ORDER BY started_at DESC LIMIT ?'),
  usage: statement(`
    INSERT INTO ai_usage_daily (workspace_id, day, runs, tokens_in, tokens_out) VALUES (?, ?, 1, ?, ?)
    ON CONFLICT(workspace_id, day) DO UPDATE SET runs = ai_usage_daily.runs + 1, tokens_in = ai_usage_daily.tokens_in + excluded.tokens_in,
      tokens_out = ai_usage_daily.tokens_out + excluded.tokens_out`),
  insertApproval: statement(`
    INSERT INTO tool_approvals (id, workspace_id, run_id, agent_id, device_id, chat_id, server_id, tool, tool_label, args_json, summary, status, requested_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`),
  getApproval: statement('SELECT * FROM tool_approvals WHERE id = ?'),
  decideApproval: statement("UPDATE tool_approvals SET status = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = 'pending'"),
  finishApproval: statement('UPDATE tool_approvals SET status = ?, result_summary = ? WHERE id = ?'),
  approvalsForChat: statement('SELECT * FROM tool_approvals WHERE device_id = ? AND chat_id = ? ORDER BY requested_at DESC LIMIT 50'),
  approvalsForWorkspace: statement('SELECT * FROM tool_approvals WHERE workspace_id = ? AND status = ? ORDER BY requested_at DESC LIMIT 200')
};

// Masks values of sensitive-looking keys (recursively) before they are logged.
function maskArgs(value, depth = 0) {
  if (depth > 5 || value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => maskArgs(v, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [key, v] of Object.entries(value)) {
      out[key] = SENSITIVE_KEY_RE.test(key) ? '***' : maskArgs(v, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string') return value.length > 500 ? `${value.slice(0, 500)}…` : value;
  return value;
}

function summarize(text, max = MAX_SUMMARY) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

async function startRun({ workspaceId, agentId = null, deviceId = null, chatId = null, userId = null, trigger, inputText = '', model = null }) {
  const id = `run_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  await stmts.insertRun.run(id, workspaceId, agentId, deviceId, chatId, userId, trigger, summarize(inputText, 1000), model, Date.now());
  let seq = 0;
  return {
    id,
    steps: [],
    async addStep({ kind, name = null, label = null, serverId = null, args = null, result = null, status = 'ok', durationMs = 0 }) {
      seq += 1;
      const step = { seq, kind, name, label, serverId, args: maskArgs(args), resultSummary: summarize(result), status, durationMs: Math.round(durationMs) };
      this.steps.push(step);
      await stmts.insertStep.run(id, step.seq, kind, name, label, serverId, jsonStringify(step.args), step.resultSummary, status, step.durationMs, Date.now());
      return step;
    },
    async finish({ status, handoffReason = null, messageId = null, replyText = null, toolsMode = null, error = null, tokensIn = 0, tokensOut = 0 }) {
      await stmts.finishRun.run(status, handoffReason, messageId, summarize(replyText, 4000), toolsMode, error ? summarize(error, 500) : null, tokensIn, tokensOut, Date.now(), id);
      try {
        await stmts.usage.run(workspaceId, new Date().toISOString().slice(0, 10), tokensIn || 0, tokensOut || 0);
      } catch { /* usage counters are best effort */ }
      return await getRun(id);
    }
  };
}

function rowToStep(row) {
  return {
    seq: row.seq,
    kind: row.kind,
    name: row.name,
    label: row.label,
    serverId: row.server_id,
    args: jsonParse(row.args_json, null),
    resultSummary: row.result_summary || '',
    status: row.status,
    durationMs: row.duration_ms
  };
}

async function rowToRun(row, { withSteps = true } = {}) {
  if (!row) return null;
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    agentId: row.agent_id,
    deviceId: row.device_id,
    chatId: row.chat_id,
    userId: row.user_id,
    trigger: row.trigger,
    status: row.status,
    handoffReason: row.handoff_reason,
    messageId: row.message_id,
    replyText: row.reply_text,
    inputText: row.input_text,
    model: row.model,
    toolsMode: row.tools_mode,
    error: row.error,
    tokensIn: row.tokens_in || 0,
    tokensOut: row.tokens_out || 0,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    steps: withSteps ? (await stmts.stepsForRun.all(row.id)).map(rowToStep) : undefined
  };
}

async function getRun(id, workspaceId = null) {
  const run = await rowToRun(await stmts.getRun.get(String(id || '')));
  if (!run || (workspaceId && run.workspaceId !== workspaceId)) return null;
  return run;
}

async function listRunsForChat(deviceId, chatId, limit = 50) {
  const runs = [];
  for (const row of await stmts.runsForChat.all(deviceId, chatId, Math.min(Number(limit) || 50, 200))) runs.push(await rowToRun(row));
  return runs;
}

async function listRunsForWorkspace(workspaceId, limit = 50) {
  const runs = [];
  for (const row of await stmts.runsForWorkspace.all(workspaceId, Math.min(Number(limit) || 50, 200))) runs.push(await rowToRun(row, { withSteps: false }));
  return runs;
}

// ---------- Approvals ----------

function rowToApproval(row) {
  if (!row) return null;
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    runId: row.run_id,
    agentId: row.agent_id,
    deviceId: row.device_id,
    chatId: row.chat_id,
    serverId: row.server_id,
    tool: row.tool,
    toolLabel: row.tool_label,
    args: jsonParse(row.args_json, {}),
    summary: row.summary,
    status: row.status,
    resultSummary: row.result_summary,
    requestedAt: row.requested_at,
    decidedBy: row.decided_by,
    decidedAt: row.decided_at
  };
}

async function createApproval({ workspaceId, runId, agentId, deviceId, chatId, serverId = null, tool, toolLabel, args, summary }) {
  const id = `apr_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  // Approval cards show the real arguments to the approving admin (not masked):
  // they are what will be executed.
  await stmts.insertApproval.run(id, workspaceId, runId, agentId, deviceId, chatId, serverId, tool, toolLabel, jsonStringify(args || {}), summarize(summary, 300), Date.now());
  return await getApproval(id);
}

async function getApproval(id, workspaceId = null) {
  const approval = rowToApproval(await stmts.getApproval.get(String(id || '')));
  if (!approval || (workspaceId && approval.workspaceId !== workspaceId)) return null;
  return approval;
}

// Atomic pending -> approved/rejected. Returns false when already decided.
async function decideApproval(id, decision, userId) {
  return (await stmts.decideApproval.run(decision, userId, Date.now(), id)).changes === 1;
}

async function finishApproval(id, status, resultSummary) {
  await stmts.finishApproval.run(status, summarize(resultSummary), id);
  return await getApproval(id);
}

async function listApprovalsForChat(deviceId, chatId) {
  return (await stmts.approvalsForChat.all(deviceId, chatId)).map(rowToApproval);
}

async function listPendingApprovals(workspaceId) {
  return (await stmts.approvalsForWorkspace.all(workspaceId, 'pending')).map(rowToApproval);
}

module.exports = {
  maskArgs,
  summarize,
  startRun,
  getRun,
  listRunsForChat,
  listRunsForWorkspace,
  createApproval,
  getApproval,
  decideApproval,
  finishApproval,
  listApprovalsForChat,
  listPendingApprovals
};
