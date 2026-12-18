// AI agent endpoints: run history (inbox chips), tool approvals, drafts,
// hand-off resolution, Tanya AI and the agent editor's metadata.
const express = require('express');
const { scopedDeviceId } = require('../tenancy');
const { requireAdmin, requireActiveWorkspace } = require('../middleware/auth');
const runs = require('../agent/runs');
const runtime = require('../agent/runtime');
const { BUILTIN_TOOLS, HANDOFF_RULES, DEFAULT_HANDOFF_MESSAGE, NEW_AGENT_TOOLS } = require('../agent/config');
const { clearHandoff } = require('../whatsapp');

function sendError(res, error) {
  const status = error.status || (error.code === 'NOT_FOUND' ? 404 : 400);
  if (status >= 500) console.error('[agent route]', error);
  res.status(status).json({ error: error.message, code: error.code || null });
}

// ----- /api/agent-runs -----
const runsRouter = express.Router();

runsRouter.get('/', async (req, res) => {
  if (req.query.chatId) {
    const deviceId = await scopedDeviceId(req, res, req.query.deviceId);
    if (!deviceId) return;
    return res.json(await runs.listRunsForChat(deviceId, String(req.query.chatId), req.query.limit));
  }
  res.json(await runs.listRunsForWorkspace(req.user.workspaceId, req.query.limit));
});

runsRouter.get('/meta', (req, res) => {
  res.json({
    builtinTools: Object.entries(BUILTIN_TOOLS).map(([name, meta]) => ({ name, ...meta, defaultOn: NEW_AGENT_TOOLS.includes(name) })),
    handoffRules: Object.entries(HANDOFF_RULES).map(([key, label]) => ({ key, label })),
    defaultHandoffMessage: DEFAULT_HANDOFF_MESSAGE
  });
});

runsRouter.get('/:id', async (req, res) => {
  const run = await runs.getRun(req.params.id, req.user.workspaceId);
  if (!run) return res.status(404).json({ error: 'Run not found' });
  res.json(run);
});

// ----- /api/tool-approvals -----
const approvalsRouter = express.Router();

approvalsRouter.get('/', async (req, res) => {
  if (req.query.chatId) {
    const deviceId = await scopedDeviceId(req, res, req.query.deviceId);
    if (!deviceId) return;
    return res.json(await runs.listApprovalsForChat(deviceId, String(req.query.chatId)));
  }
  res.json(await runs.listPendingApprovals(req.user.workspaceId));
});

// D4: admins decide (default). body: { decision: 'approved' | 'rejected' }
approvalsRouter.post('/:id', requireAdmin, requireActiveWorkspace, async (req, res) => {
  try {
    const decision = req.body?.decision === 'approve' ? 'approved' : req.body?.decision === 'reject' ? 'rejected' : req.body?.decision;
    const result = await runtime.decideToolApproval(req.params.id, req.user.workspaceId, decision, req.user);
    res.json(result);
  } catch (error) {
    sendError(res, error);
  }
});

// ----- /api/chats/:chatId/draft and /handoff (mounted next to the messages router) -----
const chatAiRouter = express.Router();

chatAiRouter.post('/:chatId/draft', requireActiveWorkspace, async (req, res) => {
  try {
    const deviceId = await scopedDeviceId(req, res, req.query.deviceId || req.body?.deviceId);
    if (!deviceId) return;
    const { text, run } = await runtime.draftReply({ workspaceId: req.user.workspaceId, deviceId, chatId: req.params.chatId, user: req.user });
    res.json({ text, runId: run?.id || null, steps: run?.steps || [] });
  } catch (error) {
    sendError(res, error);
  }
});

// Closes the AI hand-off banner; resumeBot: true also lets the AI answer again.
chatAiRouter.post('/:chatId/handoff/resolve', async (req, res) => {
  try {
    const deviceId = await scopedDeviceId(req, res, req.query.deviceId || req.body?.deviceId);
    if (!deviceId) return;
    res.json(clearHandoff(deviceId, req.params.chatId, { resumeBot: Boolean(req.body?.resumeBot) }));
  } catch (error) {
    sendError(res, error);
  }
});

// ----- /api/assistant -----
const assistantRouter = express.Router();

// body: { question, history?: [{ role, content }] }
assistantRouter.post('/ask', async (req, res) => {
  try {
    const { answer, run } = await runtime.askAssistant({
      workspaceId: req.user.workspaceId,
      workspaceName: req.workspace?.name,
      user: req.user,
      question: req.body?.question,
      history: req.body?.history
    });
    res.json({ answer, runId: run?.id || null, steps: (run?.steps || []).filter((s) => s.kind === 'tool').map((s) => ({ label: s.label, status: s.status })) });
  } catch (error) {
    sendError(res, error);
  }
});

module.exports = { runsRouter, approvalsRouter, chatAiRouter, assistantRouter };
