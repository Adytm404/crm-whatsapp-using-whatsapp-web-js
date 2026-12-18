// Helpers for WhatsApp message templates: listing (cached), turning user-filled
// variables into Cloud API `components`, and rendering a preview for the CRM's
// own message history.
const cloud = require('./whatsappCloud');

const CACHE_MS = 60 * 1000;
const cache = new Map(); // wabaId -> { at, templates }

const PLACEHOLDER_RE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

function placeholdersOf(text) {
  const names = [];
  for (const match of String(text || '').matchAll(PLACEHOLDER_RE)) {
    if (!names.includes(match[1])) names.push(match[1]);
  }
  return names;
}

function normalizeTemplate(raw) {
  const components = Array.isArray(raw.components) ? raw.components : [];
  const header = components.find((c) => c.type === 'HEADER') || null;
  const body = components.find((c) => c.type === 'BODY') || null;
  const footer = components.find((c) => c.type === 'FOOTER') || null;
  const buttons = components.find((c) => c.type === 'BUTTONS')?.buttons || [];
  return {
    id: raw.id,
    name: raw.name,
    language: raw.language,
    status: raw.status,
    category: raw.category,
    parameterFormat: raw.parameter_format || 'POSITIONAL',
    rejectedReason: raw.rejected_reason && raw.rejected_reason !== 'NONE' ? raw.rejected_reason : null,
    qualityScore: raw.quality_score?.score || null,
    header: header ? {
      format: header.format || 'TEXT',
      text: header.text || '',
      variables: header.format === 'TEXT' || !header.format ? placeholdersOf(header.text) : []
    } : null,
    body: { text: body?.text || '', variables: placeholdersOf(body?.text) },
    footer: footer?.text || '',
    buttons: buttons.map((b, index) => ({
      index,
      type: b.type,
      text: b.text,
      url: b.url || null,
      phoneNumber: b.phone_number || null,
      variables: b.type === 'URL' ? placeholdersOf(b.url) : []
    }))
  };
}

async function getTemplates(wabaId, token, { force = false } = {}) {
  const cached = cache.get(wabaId);
  if (!force && cached && Date.now() - cached.at < CACHE_MS) return cached.templates;
  const templates = (await cloud.listTemplates(wabaId, token)).map(normalizeTemplate);
  cache.set(wabaId, { at: Date.now(), templates });
  return templates;
}

function invalidateTemplates(wabaId) {
  cache.delete(wabaId);
}

async function findTemplate(wabaId, token, name, language) {
  const templates = await getTemplates(wabaId, token);
  return templates.find((t) => t.name === name && t.language === language) || null;
}

function fillText(text, variables, values) {
  let index = 0;
  return String(text || '').replace(PLACEHOLDER_RE, (whole, key) => {
    const position = variables.indexOf(key);
    const value = values[position >= 0 ? position : index];
    index += 1;
    return value !== undefined && value !== '' ? String(value) : whole;
  });
}

function toParameters(template, variables, values) {
  return variables.map((name, i) => {
    const parameter = { type: 'text', text: String(values?.[i] ?? '') };
    if (template.parameterFormat === 'NAMED') parameter.parameter_name = name;
    return parameter;
  });
}

// input: { headerValues: [], bodyValues: [], buttonValues: { [index]: [] }, headerMediaId, headerMediaLink }
function buildComponents(template, input = {}) {
  const components = [];

  if (template.header) {
    const format = template.header.format;
    if (format === 'TEXT' && template.header.variables.length > 0) {
      components.push({ type: 'header', parameters: toParameters(template, template.header.variables, input.headerValues || []) });
    } else if (['IMAGE', 'VIDEO', 'DOCUMENT'].includes(format)) {
      const kind = format.toLowerCase();
      const media = input.headerMediaId ? { id: input.headerMediaId } : input.headerMediaLink ? { link: input.headerMediaLink } : null;
      if (!media) throw new Error(`Template "${template.name}" needs a ${kind} header file`);
      components.push({ type: 'header', parameters: [{ type: kind, [kind]: media }] });
    }
  }

  if (template.body.variables.length > 0) {
    const values = input.bodyValues || [];
    const missing = template.body.variables.filter((_, i) => !String(values[i] ?? '').trim());
    if (missing.length > 0) throw new Error(`Fill every template variable (${missing.map((v) => `{{${v}}}`).join(', ')})`);
    components.push({ type: 'body', parameters: toParameters(template, template.body.variables, values) });
  }

  for (const button of template.buttons) {
    if (button.type === 'URL' && button.variables.length > 0) {
      const values = input.buttonValues?.[button.index] || [];
      components.push({
        type: 'button',
        sub_type: 'url',
        index: String(button.index),
        parameters: [{ type: 'text', text: String(values[0] ?? '') }]
      });
    }
  }

  return components;
}

function renderPreview(template, input = {}) {
  const parts = [];
  if (template.header?.format === 'TEXT' && template.header.text) {
    parts.push(`*${fillText(template.header.text, template.header.variables, input.headerValues || [])}*`);
  }
  parts.push(fillText(template.body.text, template.body.variables, input.bodyValues || []));
  if (template.footer) parts.push(`_${template.footer}_`);
  const buttonLabels = template.buttons.map((b) => `[${b.text}]`).join(' ');
  if (buttonLabels) parts.push(buttonLabels);
  return parts.filter(Boolean).join('\n\n');
}

// Turns the simple form from the Templates page into a Graph API create payload.
function buildCreatePayload(input = {}) {
  const name = String(input.name || '').trim().toLowerCase();
  if (!/^[a-z0-9_]{1,512}$/.test(name)) throw new Error('Template name may only contain lowercase letters, numbers and underscores');
  const category = String(input.category || 'UTILITY').toUpperCase();
  if (!['MARKETING', 'UTILITY'].includes(category)) throw new Error('Category must be MARKETING or UTILITY');
  const language = String(input.language || 'id').trim();
  const bodyText = String(input.bodyText || '').trim();
  if (!bodyText) throw new Error('Body text is required');

  const components = [];
  const headerFormat = String(input.headerFormat || 'TEXT').toUpperCase();
  const headerText = String(input.headerText || '').trim();
  if (['IMAGE', 'VIDEO', 'DOCUMENT'].includes(headerFormat)) {
    if (!input.headerHandle) throw new Error(`Upload an example ${headerFormat.toLowerCase()} for the header — Meta requires one for review`);
    components.push({ type: 'HEADER', format: headerFormat, example: { header_handle: [input.headerHandle] } });
  } else if (headerText) {
    const header = { type: 'HEADER', format: 'TEXT', text: headerText };
    const vars = placeholdersOf(headerText);
    if (vars.length > 0) header.example = { header_text: (input.headerExamples || []).slice(0, vars.length).map(String) };
    components.push(header);
  }

  const body = { type: 'BODY', text: bodyText };
  const bodyVars = placeholdersOf(bodyText);
  if (bodyVars.length > 0) {
    const examples = (input.bodyExamples || []).map(String);
    if (examples.length < bodyVars.length || examples.some((e) => !e.trim())) {
      throw new Error('Give an example value for every body variable — Meta requires them for review');
    }
    body.example = { body_text: [examples.slice(0, bodyVars.length)] };
  }
  components.push(body);

  const footerText = String(input.footerText || '').trim();
  if (footerText) components.push({ type: 'FOOTER', text: footerText });

  const buttons = (Array.isArray(input.buttons) ? input.buttons : [])
    .filter((b) => String(b?.text || '').trim())
    .map((b) => {
      const type = String(b.type || 'QUICK_REPLY').toUpperCase();
      if (type === 'URL') return { type, text: String(b.text).trim(), url: String(b.url || '').trim() };
      if (type === 'PHONE_NUMBER') return { type, text: String(b.text).trim(), phone_number: String(b.phoneNumber || '').trim() };
      return { type: 'QUICK_REPLY', text: String(b.text).trim() };
    });
  if (buttons.length > 0) components.push({ type: 'BUTTONS', buttons });

  return { name, category, language, components };
}

// Shared by the inbox and broadcast: resolve an approved template and build
// its components from the submitted variable values.
async function prepareTemplate(deviceId, { name, language, params }, headerFile) {
  const { getDeviceCredentials } = require('./whatsapp');
  const credentials = getDeviceCredentials(deviceId);
  if (!credentials) {
    const error = new Error('WhatsApp number is not connected');
    error.status = 400;
    throw error;
  }
  if (!credentials.wabaId) {
    const error = new Error('Reconnect this number with its WABA ID to use templates');
    error.status = 400;
    throw error;
  }
  const template = await findTemplate(credentials.wabaId, credentials.accessToken, name, language);
  if (!template) {
    const error = new Error(`Template "${name}" (${language}) not found`);
    error.status = 404;
    throw error;
  }
  if (template.status !== 'APPROVED') {
    const error = new Error(`Template "${name}" is ${template.status}, only APPROVED templates can be sent`);
    error.status = 400;
    throw error;
  }

  const input = { ...(params || {}) };
  if (headerFile) {
    input.headerMediaId = await cloud.uploadMedia(
      credentials.phoneNumberId, credentials.accessToken, headerFile.path, headerFile.mimetype, headerFile.originalname
    );
  }

  let components;
  try {
    components = buildComponents(template, input);
  } catch (error) {
    error.status = 400;
    throw error;
  }
  return { template, components, input };
}

function parseParams(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch { return {}; }
}

module.exports = {
  prepareTemplate,
  parseParams,
  getTemplates,
  invalidateTemplates,
  findTemplate,
  buildComponents,
  renderPreview,
  buildCreatePayload
};
