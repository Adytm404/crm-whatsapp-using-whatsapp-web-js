// Agent configuration stored on ai_chatbots rows (tools_json, handoff_rules_json,
// collection_ids_json, mode, max_reply_chars). A row with NULL columns is a
// chatbot from before agents: it gets the legacy defaults below so it keeps
// answering from its knowledge base without new side effects.

// Built-in CRM tools (server/agent/tools.js). `write` tools change CRM data.
const BUILTIN_TOOLS = {
  get_customer: { label: 'Customer profile', write: false },
  search_knowledge: { label: 'Search knowledge', write: false },
  search_quick_replies: { label: 'Quick replies', write: false },
  set_pipeline_stage: { label: 'Pipeline', write: true },
  add_tag: { label: 'Add tag', write: true },
  add_note: { label: 'Add note', write: true },
  handoff_to_human: { label: 'Hand off to a person', write: true },
  send_template: { label: 'Send template', write: true, whatsappOnly: true, approval: true }
};
const BUILTIN_TOOL_NAMES = Object.keys(BUILTIN_TOOLS);

const NEW_AGENT_TOOLS = ['get_customer', 'search_knowledge', 'search_quick_replies', 'set_pipeline_stage', 'add_tag', 'add_note', 'handoff_to_human'];
const LEGACY_AGENT_TOOLS = ['get_customer', 'search_knowledge', 'search_quick_replies', 'handoff_to_human'];

const HANDOFF_RULES = {
  human_request: 'Customer asks for a person',
  angry: 'Customer is angry or complaining',
  payment_issue: 'Payment problem or refund',
  no_answer_twice: 'No answer twice in a row',
  tool_failure: 'A tool failed',
  step_limit: 'Step limit reached',
  window_closed: '24-hour window closed'
};

const DEFAULT_HANDOFF_MESSAGE = 'Baik kak, saya sambungkan ke tim kami ya. Mohon ditunggu sebentar 🙏';

function defaultHandoffRules() {
  return {
    enabled: true,
    rules: Object.fromEntries(Object.keys(HANDOFF_RULES).map((key) => [key, true])),
    keywords: [],
    message: DEFAULT_HANDOFF_MESSAGE,
    pauseHours: 12
  };
}

function normalizeHandoffRules(input) {
  const base = defaultHandoffRules();
  if (!input || typeof input !== 'object') return base;
  const rules = { ...base.rules };
  for (const key of Object.keys(HANDOFF_RULES)) {
    if (input.rules && typeof input.rules[key] === 'boolean') rules[key] = input.rules[key];
  }
  const keywords = Array.from(new Set((Array.isArray(input.keywords) ? input.keywords : String(input.keywords || '').split(','))
    .map((k) => String(k || '').trim().toLowerCase()).filter(Boolean))).slice(0, 50);
  const pauseHours = Number(input.pauseHours);
  return {
    enabled: input.enabled !== false,
    rules,
    keywords,
    message: String(input.message ?? base.message).trim().slice(0, 500),
    pauseHours: Number.isFinite(pauseHours) && pauseHours >= 0 && pauseHours <= 720 ? pauseHours : 12
  };
}

// tools_json: { builtin: string[], connections: 'all' | string[] }
// `connections` limits which workspace connections (MCP servers, RajaOngkir)
// the agent may use; each tool's own policy (off/auto/approval) still applies.
function normalizeAgentTools(input, { legacy = false } = {}) {
  const fallback = { builtin: legacy ? LEGACY_AGENT_TOOLS : NEW_AGENT_TOOLS, connections: legacy ? [] : 'all' };
  if (!input || typeof input !== 'object') return { ...fallback, builtin: [...fallback.builtin] };
  const builtin = Array.isArray(input.builtin)
    ? Array.from(new Set(input.builtin.map(String).filter((name) => BUILTIN_TOOL_NAMES.includes(name))))
    : [...fallback.builtin];
  let connections = fallback.connections;
  if (input.connections === 'all') connections = 'all';
  else if (Array.isArray(input.connections)) connections = Array.from(new Set(input.connections.map(String))).slice(0, 50);
  return { builtin, connections };
}

function normalizeMaxReplyChars(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 1000;
  return Math.min(Math.max(Math.round(n), 200), 4000);
}

module.exports = {
  BUILTIN_TOOLS,
  BUILTIN_TOOL_NAMES,
  NEW_AGENT_TOOLS,
  LEGACY_AGENT_TOOLS,
  HANDOFF_RULES,
  DEFAULT_HANDOFF_MESSAGE,
  defaultHandoffRules,
  normalizeHandoffRules,
  normalizeAgentTools,
  normalizeMaxReplyChars
};
