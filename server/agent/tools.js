// Tool registry for the agent runtime (A3): built-in CRM tools, staff tools
// for Tanya AI, and workspace connection tools (MCP servers, RajaOngkir).
// Every tool works only inside the run's workspace / device / chat.
//
// A registry entry:
//   { name, label, description, parameters, policy: 'auto'|'approval',
//     source: 'builtin'|'connection', serverId?, toolName?, execute(args, ctx) }
// execute returns { data, label? } (data is serialized for the model) or throws.
const { BUILTIN_TOOLS } = require('./config');
const connections = require('../mcp/connections');
const { searchKnowledge, entryToPromptText, listCollections } = require('../knowledge/store');

function wa() {
  return require('../whatsapp');
}

function humanize(name) {
  const text = String(name || '').replace(/[_\-.]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1).toLowerCase() : 'Tool';
}

// OpenAI function names: ^[a-zA-Z0-9_-]{1,64}$
function safeFunctionName(name, used) {
  let base = String(name || 'tool').replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'tool';
  let candidate = base;
  let i = 2;
  while (used.has(candidate)) {
    candidate = `${base.slice(0, 56)}_${i}`;
    i += 1;
  }
  used.add(candidate);
  return candidate;
}

function normalizeSchema(schema) {
  if (!schema || typeof schema !== 'object' || schema.type !== 'object') return { type: 'object', properties: {} };
  const clean = JSON.parse(JSON.stringify(schema));
  delete clean.$schema;
  if (!clean.properties) clean.properties = {};
  return clean;
}

function customerProfile(ctx) {
  const chat = ctx.chat;
  if (!chat) return null;
  return {
    name: chat.name || null,
    phone: chat.phoneNumber ? `+${chat.phoneNumber}` : null,
    channel: chat.channel || 'whatsapp',
    tags: chat.tags || [],
    notes: chat.notes || '',
    pipeline_stage: chat.pipeline?.stageName || null,
    pipeline: chat.pipeline?.pipelineName || null,
    assigned_to_person: Boolean(chat.assignedUserId),
    window_open: wa().serviceWindowOpen(chat),
    opted_out_of_promotions: Boolean(chat.optedOut)
  };
}

function findStage(pipelines, wanted, currentPipelineId) {
  const target = String(wanted || '').trim().toLowerCase();
  if (!target) return null;
  const ordered = [...pipelines].sort((a, b) => (a.id === currentPipelineId ? -1 : b.id === currentPipelineId ? 1 : 0));
  for (const pipeline of ordered) {
    const stage = pipeline.stages.find((s) => s.id.toLowerCase() === target || s.name.toLowerCase() === target)
      || pipeline.stages.find((s) => s.name.toLowerCase().includes(target) || target.includes(s.name.toLowerCase()));
    if (stage) return { pipeline, stage };
  }
  return null;
}

// ---------- Built-in customer-facing tools ----------

const BUILTIN_DEFS = {
  get_customer: {
    description: 'Get the profile of the customer in this chat: name, phone, tags, notes, pipeline stage, channel and whether the 24-hour window is open.',
    parameters: { type: 'object', properties: {} },
    execute: async (args, ctx) => ({ data: customerProfile(ctx) })
  },
  search_knowledge: {
    description: 'Search the business knowledge (products, prices, policies, shipping, hours, FAQ, promos) for a query. Use it when the provided knowledge does not cover the question.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'What to look for' } }, required: ['query'] },
    execute: async (args, ctx) => {
      const entries = await searchKnowledge(ctx.workspaceId, ctx.collectionIds, args.query, { limit: 5 });
      entries.forEach((entry) => ctx.sources?.add(entry.id));
      return { data: entries.length ? entries.map(entryToPromptText).join('\n\n') : 'No matching knowledge entry.' };
    }
  },
  search_quick_replies: {
    description: "Search the team's saved quick replies (standard answers) for a query.",
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    execute: async (args, ctx) => {
      const { getChatTemplates } = require('../chatTemplates');
      const words = String(args.query || '').toLowerCase().split(/\s+/).filter((w) => w.length > 2);
      const found = (await getChatTemplates(ctx.workspaceId, ctx.deviceId))
        .map((t) => ({ t, score: words.filter((w) => `${t.name} ${t.shortcut} ${t.content}`.toLowerCase().includes(w)).length }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 5)
        .map(({ t }) => ({ name: t.name, shortcut: t.shortcut, content: t.content }));
      return { data: found.length ? found : 'No matching quick reply.' };
    }
  },
  set_pipeline_stage: {
    description: 'Move this customer to a pipeline stage (by stage name), e.g. when they become interested or ready to pay.',
    parameters: { type: 'object', properties: { stage: { type: 'string', description: 'Stage name' } }, required: ['stage'] },
    execute: async (args, ctx) => {
      const { getPipelines } = require('../pipelines');
      const pipelines = await getPipelines(ctx.deviceId);
      if (!pipelines.length) throw new Error('This number has no pipeline');
      const match = findStage(pipelines, args.stage, ctx.chat?.pipeline?.pipelineId);
      if (!match) throw new Error(`Stage "${args.stage}" does not exist. Stages: ${pipelines.flatMap((p) => p.stages.map((s) => s.name)).join(', ')}`);
      wa().setChatPipelineStage(ctx.deviceId, ctx.chatId, match.pipeline, match.stage);
      return { data: { ok: true, stage: match.stage.name }, label: `Pipeline → ${match.stage.name}` };
    }
  },
  add_tag: {
    description: 'Add a short tag to this customer (e.g. "reseller", "cod").',
    parameters: { type: 'object', properties: { tag: { type: 'string' } }, required: ['tag'] },
    execute: async (args, ctx) => {
      const tag = String(args.tag || '').trim().toLowerCase().slice(0, 30);
      if (!tag) throw new Error('Tag is empty');
      const chat = wa().updateChatProfile(ctx.deviceId, ctx.chatId, { tags: [...(ctx.chat?.tags || []), tag] });
      return { data: { ok: true, tags: chat.tags }, label: `Tag · ${tag}` };
    }
  },
  add_note: {
    description: 'Add an internal note about this customer for the team (not sent to the customer).',
    parameters: { type: 'object', properties: { note: { type: 'string' } }, required: ['note'] },
    execute: async (args, ctx) => {
      const note = String(args.note || '').trim().slice(0, 500);
      if (!note) throw new Error('Note is empty');
      const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
      const current = ctx.chat?.notes ? `${ctx.chat.notes}\n` : '';
      wa().updateChatProfile(ctx.deviceId, ctx.chatId, { notes: `${current}[AI ${stamp}] ${note}`.slice(-2000) });
      return { data: { ok: true }, label: 'Note added' };
    }
  },
  handoff_to_human: {
    description: 'Hand this chat to a person on the team. Use it when the customer asks for a human, is upset, has a payment or refund problem, or you cannot help.',
    parameters: { type: 'object', properties: { reason: { type: 'string', description: 'Short reason for the team' } }, required: ['reason'] },
    execute: async (args, ctx) => {
      ctx.handoff = { reason: String(args.reason || 'Agent asked for a person').slice(0, 200), rule: 'agent' };
      return { data: { ok: true, note: 'The chat will be handed to the team after this reply.' } };
    }
  },
  send_template: {
    description: 'Send an approved WhatsApp message template to this customer (needed outside the 24-hour window). An admin must approve it first.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Template name' },
        language: { type: 'string', description: 'Template language code, e.g. "id"' },
        body_values: { type: 'array', items: { type: 'string' }, description: 'Values for the body variables in order' }
      },
      required: ['name', 'language']
    },
    approval: true,
    execute: async (args, ctx) => {
      const { prepareTemplate, renderPreview } = require('../waTemplates');
      const { template, components, input } = await prepareTemplate(ctx.deviceId, {
        name: args.name, language: args.language, params: { bodyValues: Array.isArray(args.body_values) ? args.body_values.map(String) : [] }
      });
      const sent = await wa().sendTemplateMessage(ctx.deviceId, ctx.chatId, {
        name: template.name, language: template.language, components, previewText: renderPreview(template, input), meta: ctx.runId ? { agentRunId: ctx.runId } : null
      });
      return { data: { ok: true, messageId: sent.id }, label: `Template · ${template.name}` };
    }
  }
};

// Pseudo-tool: the model reports that neither knowledge nor tools answer the question.
const NO_ANSWER_DEF = {
  description: 'Call this when the knowledge and tools do not contain the answer to the customer\'s question. Then tell the customer briefly that you will check with the team.',
  parameters: { type: 'object', properties: { question: { type: 'string', description: 'The customer question you could not answer' } }, required: ['question'] },
  execute: async (args, ctx) => {
    ctx.noAnswer = String(args.question || ctx.inputText || '').slice(0, 500);
    return { data: { ok: true, note: 'Recorded for the team. Tell the customer you will check and get back to them.' } };
  }
};

// ---------- Staff tools (Tanya AI) ----------

async function workspaceDevices(ctx) {
  const { listWorkspaceDeviceIds } = require('../tenancy');
  return (await listWorkspaceDeviceIds(ctx.workspaceId)).map((id) => wa().getDeviceSummary(id)).filter(Boolean);
}

function chatSummary(device, chat) {
  return {
    deviceId: device.id,
    number: device.name,
    chatId: chat.id,
    name: chat.name,
    stage: chat.pipeline?.stageName || null,
    tags: chat.tags || [],
    unread: chat.unreadCount || 0,
    last_message: chat.lastMessage ? { fromCustomer: !chat.lastMessage.fromMe, text: String(chat.lastMessage.body || '').slice(0, 120), at: new Date((chat.lastMessage.timestamp || 0) * 1000).toISOString() } : null,
    needs_human: Boolean(chat.needsHuman),
    handoff_reason: chat.handoffReason || null,
    link: `/inbox?deviceId=${encodeURIComponent(device.id)}&chatId=${encodeURIComponent(chat.id)}`
  };
}

const STAFF_DEFS = {
  list_chats: {
    description: 'List chats across this workspace. filter: "waiting" (customer spoke last, not answered), "needs_human" (handed off by the AI), "unassigned", or "all". Optional stage name and minimum waiting hours.',
    parameters: {
      type: 'object',
      properties: {
        filter: { type: 'string', enum: ['waiting', 'needs_human', 'unassigned', 'all'] },
        stage: { type: 'string' },
        min_waiting_hours: { type: 'number' },
        limit: { type: 'number' }
      }
    },
    execute: async (args, ctx) => {
      const nowSec = Date.now() / 1000;
      const out = [];
      for (const device of await workspaceDevices(ctx)) {
        for (const chat of (wa().getChatsStore(device.id) || new Map()).values()) {
          if (chat.isGroup) continue;
          const last = chat.lastMessage;
          if (args.filter === 'waiting' && (!last || last.fromMe)) continue;
          if (args.filter === 'needs_human' && !chat.needsHuman) continue;
          if (args.filter === 'unassigned' && chat.assignedUserId) continue;
          if (args.stage && String(chat.pipeline?.stageName || '').toLowerCase() !== String(args.stage).toLowerCase()) continue;
          if (args.min_waiting_hours && (!last || last.fromMe || (nowSec - (last.timestamp || 0)) / 3600 < Number(args.min_waiting_hours))) continue;
          out.push({ ts: chat.timestamp || 0, summary: chatSummary(device, chat) });
        }
      }
      out.sort((a, b) => b.ts - a.ts);
      return { data: { total: out.length, chats: out.slice(0, Math.min(Number(args.limit) || 20, 50)).map((x) => x.summary) } };
    }
  },
  get_chat_messages: {
    description: 'Read the latest messages of one chat (use chatId and deviceId from list_chats or search_customers).',
    parameters: { type: 'object', properties: { deviceId: { type: 'string' }, chatId: { type: 'string' }, limit: { type: 'number' } }, required: ['deviceId', 'chatId'] },
    execute: async (args, ctx) => {
      const { isDeviceInWorkspace } = require('../tenancy');
      if (!await isDeviceInWorkspace(args.deviceId, ctx.workspaceId)) throw new Error('Chat not found');
      const messages = wa().getChatMessages(args.deviceId, args.chatId).slice(-Math.min(Number(args.limit) || 15, 40));
      if (!messages.length) throw new Error('Chat not found');
      return { data: messages.map((m) => `${m.fromMe ? 'Business' : 'Customer'} (${new Date(m.timestamp * 1000).toISOString().slice(0, 16)}): ${String(m.body || `[${m.type}]`).slice(0, 300)}`).join('\n') };
    }
  },
  pipeline_summary: {
    description: 'Count chats per pipeline stage for every number in this workspace.',
    parameters: { type: 'object', properties: {} },
    execute: async (args, ctx) => {
      const { getPipelines } = require('../pipelines');
      const result = [];
      for (const device of await workspaceDevices(ctx)) {
        const chats = Array.from((wa().getChatsStore(device.id) || new Map()).values());
        for (const pipeline of await getPipelines(device.id)) {
          result.push({
            number: device.name,
            pipeline: pipeline.name,
            stages: pipeline.stages.map((s) => ({ stage: s.name, chats: chats.filter((c) => c.pipeline?.pipelineId === pipeline.id && c.pipeline?.stageId === s.id).length }))
          });
        }
      }
      return { data: result };
    }
  },
  search_customers: {
    description: 'Find customers by name, phone number, tag or note text.',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    execute: async (args, ctx) => {
      const q = String(args.query || '').toLowerCase().trim();
      if (!q) throw new Error('Query is empty');
      const out = [];
      for (const device of await workspaceDevices(ctx)) {
        for (const chat of (wa().getChatsStore(device.id) || new Map()).values()) {
          const hay = `${chat.name} ${chat.phoneNumber || ''} ${(chat.tags || []).join(' ')} ${chat.notes || ''}`.toLowerCase();
          if (hay.includes(q)) out.push(chatSummary(device, chat));
          if (out.length >= 20) break;
        }
      }
      return { data: out };
    }
  },
  search_knowledge: {
    description: 'Search the business knowledge base.',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    execute: async (args, ctx) => {
      const entries = await searchKnowledge(ctx.workspaceId, (await listCollections(ctx.workspaceId)).map((c) => c.id), args.query, { limit: 6 });
      return { data: entries.length ? entries.map(entryToPromptText).join('\n\n') : 'No matching knowledge entry.' };
    }
  }
};

// ---------- Registry ----------

function connectionLabel(server, toolName) {
  return `${humanize(toolName)} · ${server.name}`;
}

// mode: 'customer' (inbound reply), 'draft' (inbox draft: no CRM writes, no
// approvals), 'staff' (Tanya AI). `excludeTools`: registry names to leave out.
async function buildRegistry({ workspaceId, deviceId = null, agent = null, mode = 'customer', channel = 'whatsapp', excludeTools = [] }) {
  const used = new Set();
  const registry = [];
  const exclude = new Set(excludeTools);

  if (mode === 'staff') {
    for (const [name, def] of Object.entries(STAFF_DEFS)) {
      registry.push({ name: safeFunctionName(name, used), label: humanize(name), source: 'builtin', policy: 'auto', ...def });
    }
  } else {
    const allowed = agent?.tools?.builtin || ['get_customer', 'search_knowledge', 'search_quick_replies'];
    for (const name of allowed) {
      const def = BUILTIN_DEFS[name];
      const meta = BUILTIN_TOOLS[name];
      if (!def || !meta || exclude.has(name)) continue;
      if (meta.whatsappOnly && channel !== 'whatsapp') continue;
      if (mode === 'draft' && meta.write) continue;
      if (mode === 'draft' && def.approval) continue;
      registry.push({ name: safeFunctionName(name, used), label: meta.label, source: 'builtin', policy: def.approval ? 'approval' : 'auto', ...def });
    }
    if (mode === 'customer') registry.push({ name: safeFunctionName('no_answer', used), label: 'No answer', source: 'builtin', policy: 'auto', ...NO_ANSWER_DEF });
  }

  for (const { server, tool, policy } of await connections.listAgentTools(workspaceId, { deviceId, agent, mode: mode === 'staff' ? 'staff' : 'customer' })) {
    if (mode === 'draft' && policy !== 'auto') continue;
    const key = `${server.id}:${tool.name}`;
    if (exclude.has(key)) continue;
    const name = safeFunctionName(tool.name, used);
    registry.push({
      name,
      label: connectionLabel(server, tool.name),
      description: `${tool.description || humanize(tool.name)} (from ${server.name})`.slice(0, 1000),
      parameters: normalizeSchema(tool.inputSchema),
      source: 'connection',
      serverId: server.id,
      serverName: server.name,
      toolName: tool.name,
      policy,
      execute: async (args, ctx) => {
        const result = await connections.callTool(server.id, ctx.workspaceId, tool.name, args);
        if (result.isError) throw new Error(result.text || 'The tool reported an error');
        return { data: result.text };
      }
    });
  }
  return registry;
}

function toOpenAiTools(registry) {
  return registry.map((tool) => ({
    type: 'function',
    function: { name: tool.name, description: String(tool.description || tool.label).slice(0, 1000), parameters: tool.parameters || { type: 'object', properties: {} } }
  }));
}

module.exports = { BUILTIN_DEFS, STAFF_DEFS, buildRegistry, toOpenAiTools, humanize, customerProfile, connectionLabel };
