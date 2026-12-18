// Persistence for agent runs (A6), their steps and tool approvals (M3).
const crypto = require('crypto');
const { db, jsonStringify, jsonParse } = require('../db');

const SENSITIVE_KEY_RE = /(token|secret|password|passwd|api[_-]?key|authorization|card|cvv|pin|otp|nik|ktp|rekening|account_number)/i;
const MAX_SUMMARY = 600;

const stmts = {
  insertRun: db.prepare(`
    INSERT INTO agent_runs (id, workspace_id, agent_id, device_id, chat_id, user_id, trigger, status, input_text, model, started_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, ?)`),
  finishRun: db.prepare(`
    UPDATE agent_runs SET status = ?, handoff_reason = ?, message_id = ?, reply_text = ?, tools_mode = ?, error = ?,
      tokens_in = ?, tokens_out = ?, finished_at = ? WHERE id = ?`),
  insertStep: db.prepare(`
    INSERT INTO agent_steps (run_id, seq, kind, name, label, server_id, args_json, result_summary, status, duration_ms, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  getRun: db.prepare('SELECT * FROM agent_runs WHERE id = ?'),
  stepsForRun: db.prepare('SELECT * FROM agent_steps WHERE run_id = ? ORDER BY seq ASC'),
  runsForChat: db.prepare('SELECT * FROM agent_runs WHERE device_id = ? AND chat_id = ? ORDER BY started_at DESC LIMIT ?'),
  runsForWorkspace: db.prepare('SELECT * FROM agent_runs WHERE workspace_id = ? ORDER BY started_at DESC LIMIT ?'),
  usage: db.prepare(`
    INSERT INTO ai_usage_daily (workspace_id, day, runs, tokens_in, tokens_out) VALUES (?, ?, 1, ?, ?)
    ON CONFLICT(workspace_id, day) DO UPDATE SET runs = runs + 1, tokens_in = tokens_in + excluded.tokens_in, tokens_out = tokens_out + excluded.tokens_out`),
  insertApproval: db.prepare(`
    INSERT INTO tool_approvals (id, workspace_id, run_id, agent_id, device_id, chat_id, server_id, tool, tool_label, args_json, summary, status, requested_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`),
  getApproval: db.prepare('SELECT * FROM tool_approvals WHERE id = ?'),
  decideApproval: db.prepare("UPDATE tool_approvals SET status = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = 'pending'"),
  finishApproval: db.prepare('UPDATE tool_approvals SET status = ?, result_summary = ? WHERE id = ?'),
  approvalsForChat: db.prepare('SELECT * FROM tool_approvals WHERE device_id = ? AND chat_id = ? ORDER BY requested_at DESC LIMIT 50'),
  approvalsForWorkspace: db.prepare('SELECT * FROM tool_approvals WHERE workspace_id = ? AND status = ? ORDER BY requested_at DESC LIMIT 200')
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

function startRun({ workspaceId, agentId = null, deviceId = null, chatId = null, userId = null, trigger, inputText = '', model = null }) {
  const id = `run_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  stmts.insertRun.run(id, workspaceId, agentId, deviceId, chatId, userId, trigger, summarize(inputText, 1000), model, Date.now());
  let seq = 0;
  return {
    id,
    steps: [],
    addStep({ kind, name = null, label = null, serverId = null, args = null, result = null, status = 'ok', durationMs = 0 }) {
      seq += 1;
      const step = { seq, kind, name, label, serverId, args: maskArgs(args), resultSummary: summarize(result), status, durationMs: Math.round(durationMs) };
      stmts.insertStep.run(id, seq, kind, name, label, serverId, jsonStringify(step.args), step.resultSummary, status, step.durationMs, Date.now());
      this.steps.push(step);
      return step;
    },
    finish({ status, handoffReason = null, messageId = null, replyText = null, toolsMode = null, error = null, tokensIn = 0, tokensOut = 0 }) {
      stmts.finishRun.run(status, handoffReason, messageId, summarize(replyText, 4000), toolsMode, error ? summarize(error, 500) : null, tokensIn, tokensOut, Date.now(), id);
      try {
        stmts.usage.run(workspaceId, new Date().toISOString().slice(0, 10), tokensIn || 0, tokensOut || 0);
      } catch { /* usage counters are best effort */ }
      return getRun(id);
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

function rowToRun(row, { withSteps = true } = {}) {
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
    steps: withSteps ? stmts.stepsForRun.all(row.id).map(rowToStep) : undefined
  };
}

function getRun(id, workspaceId = null) {
  const run = rowToRun(stmts.getRun.get(String(id || '')));
  if (!run || (workspaceId && run.workspaceId !== workspaceId)) return null;
  return run;
}

function listRunsForChat(deviceId, chatId, limit = 50) {
  return stmts.runsForChat.all(deviceId, chatId, Math.min(Number(limit) || 50, 200)).map((row) => rowToRun(row));
}

function listRunsForWorkspace(workspaceId, limit = 50) {
  return stmts.runsForWorkspace.all(workspaceId, Math.min(Number(limit) || 50, 200)).map((row) => rowToRun(row, { withSteps: false }));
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

function createApproval({ workspaceId, runId, agentId, deviceId, chatId, serverId = null, tool, toolLabel, args, summary }) {
  const id = `apr_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  // Approval cards show the real arguments to the approving admin (not masked):
  // they are what will be executed.
  stmts.insertApproval.run(id, workspaceId, runId, agentId, deviceId, chatId, serverId, tool, toolLabel, jsonStringify(args || {}), summarize(summary, 300), Date.now());
  return getApproval(id);
}

function getApproval(id, workspaceId = null) {
  const approval = rowToApproval(stmts.getApproval.get(String(id || '')));
  if (!approval || (workspaceId && approval.workspaceId !== workspaceId)) return null;
  return approval;
}

// Atomic pending -> approved/rejected. Returns false when already decided.
function decideApproval(id, decision, userId) {
  return stmts.decideApproval.run(decision, userId, Date.now(), id).changes === 1;
}

function finishApproval(id, status, resultSummary) {
  stmts.finishApproval.run(status, summarize(resultSummary), id);
  return getApproval(id);
}

function listApprovalsForChat(deviceId, chatId) {
  return stmts.approvalsForChat.all(deviceId, chatId).map(rowToApproval);
}

function listPendingApprovals(workspaceId) {
  return stmts.approvalsForWorkspace.all(workspaceId, 'pending').map(rowToApproval);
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
