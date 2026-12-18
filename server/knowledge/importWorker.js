// Knowledge import worker (worker_threads, like pipelineWorker.js). Parses the
// file and asks the LLM either for a column mapping (spreadsheets: rows are
// imported deterministically later, after the admin confirms) or for JSON
// entries per text chunk. Posts:
//   { type: 'progress', progress, stage }
//   { type: 'mapping', sheets: [{ name, headers, rows, rowCount, sample, proposal }], units, warning }
//   { type: 'items', items: [...], units, warning }
//   { type: 'error', error }
const { parentPort, workerData } = require('worker_threads');
const OpenAI = require('openai');
const { parseFile } = require('./parsers');
const { TYPE_DEFS, ENTRY_TYPES } = require('./normalize');

const { filePath, filename, settings } = workerData;

function post(message) {
  parentPort.postMessage(message);
}

function progress(value, stage) {
  post({ type: 'progress', progress: Math.max(0, Math.min(100, Math.round(value))), stage });
}

function extractJson(text) {
  const cleaned = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/```(?:json)?/gi, '').trim();
  const start = cleaned.search(/[[{]/);
  if (start < 0) return null;
  for (let end = cleaned.length; end > start; end -= 1) {
    const ch = cleaned[end - 1];
    if (ch !== '}' && ch !== ']') continue;
    try { return JSON.parse(cleaned.slice(start, end)); } catch { /* keep shrinking */ }
  }
  return null;
}

const client = settings?.apiKey && settings?.model
  ? new OpenAI({ apiKey: settings.apiKey, baseURL: settings.baseURL || undefined, timeout: 60000, maxRetries: 1 })
  : null;

async function llmJson(system, user) {
  if (!client) return null;
  const completion = await client.chat.completions.create({
    model: settings.model,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    temperature: 0
  });
  return extractJson(completion.choices?.[0]?.message?.content || '');
}

function fieldGuide() {
  return ENTRY_TYPES.map((type) => {
    const def = TYPE_DEFS[type];
    const required = def.required.map((r) => (Array.isArray(r) ? r.join('|') : r)).join(', ');
    return `- ${type}: required ${required}${def.optional.length ? `; optional ${def.optional.join(', ')}` : ''}`;
  }).join('\n');
}

// ---------- Spreadsheet: column mapping only ----------

const HEADER_HINTS = {
  name: /^(nama|name|produk|product|nama produk|product name|item|judul|title)$/i,
  price: /(harga|price|hrg|tarif|biaya|rp)/i,
  sku: /^(sku|kode|code|kode produk|product code|id produk)$/i,
  stock: /(stok|stock|qty|jumlah|persediaan)/i,
  variant: /(varian|variant|tipe|type)/i,
  size: /(ukuran|size)/i,
  color: /(warna|color|colour)/i,
  material: /(bahan|material)/i,
  weight: /(berat|weight|gram)/i,
  category: /(kategori|category|jenis)/i,
  description: /(deskripsi|description|keterangan|detail|catatan)/i,
  question: /(pertanyaan|question|tanya)/i,
  answer: /(jawaban|answer|jawab)/i
};

function heuristicMapping(headers) {
  const columns = {};
  for (const [field, re] of Object.entries(HEADER_HINTS)) {
    const header = headers.find((h) => re.test(String(h).trim()) && !Object.values(columns).includes(h));
    if (header) columns[field] = header;
  }
  const type = columns.question && columns.answer ? 'faq' : 'product';
  if (type === 'faq') {
    for (const key of Object.keys(columns)) if (!['question', 'answer'].includes(key)) delete columns[key];
  } else {
    delete columns.question;
    delete columns.answer;
  }
  return { type, columns, confidence: 0.5, source: 'heuristic' };
}

async function proposeMapping(sheet) {
  const sample = sheet.rows.slice(0, 5);
  const fallback = heuristicMapping(sheet.headers);
  try {
    const result = await llmJson(
      [
        'COLUMN_MAPPING',
        'You map spreadsheet columns of an Indonesian online shop to knowledge entry fields.',
        'Return only JSON: {"type": "<entry type>", "columns": {"<field>": "<exact header>"}, "confidence": 0-1}.',
        'Use exact header strings from the list. Leave out fields with no matching column. Entry types and fields:',
        fieldGuide()
      ].join('\n'),
      `Sheet: ${sheet.name}\nHeaders: ${JSON.stringify(sheet.headers)}\nSample rows: ${JSON.stringify(sample).slice(0, 4000)}`
    );
    if (!result || typeof result.columns !== 'object') return fallback;
    const type = ENTRY_TYPES.includes(result.type) ? result.type : fallback.type;
    const columns = {};
    for (const [field, header] of Object.entries(result.columns || {})) {
      if (sheet.headers.includes(header)) columns[String(field).toLowerCase()] = header;
    }
    if (!Object.keys(columns).length) return fallback;
    return { type, columns, confidence: Number(result.confidence) || 0.8, source: 'ai' };
  } catch (error) {
    return { ...fallback, error: error.message };
  }
}

// ---------- Text: entry extraction ----------

async function extractEntries(section, index, total) {
  const result = await llmJson(
    [
      'KNOWLEDGE_EXTRACTION',
      'You extract business knowledge (for a customer service AI) from one section of a document of an Indonesian business.',
      'Return only JSON: {"entries": [{"type", "title", "fields": {}, "summary", "source", "confidence", "ambiguities": []}]}.',
      'Use only facts written in the text. Keep prices as written (e.g. "Rp189.000", "mulai 150rb"). confidence is 0-1.',
      'List in "ambiguities" anything unclear (e.g. a price range, a missing variant price, unclear dates). Entry types and fields:',
      fieldGuide()
    ].join('\n'),
    `File: ${filename}\nSection: ${section.ref} (${index + 1} of ${total})\n\n${section.text}`
  );
  const entries = Array.isArray(result) ? result : result?.entries;
  if (!Array.isArray(entries)) throw new Error('The AI did not return entries');
  return entries.slice(0, 200).map((entry) => ({ ...entry, source: entry.source || section.ref, sourceRef: section.ref, excerpt: section.text.slice(0, 600) }));
}

async function main() {
  progress(5, 'Reading the file');
  const parsed = await parseFile(filePath, filename);
  if (parsed.kind === 'spreadsheet') {
    progress(30, `Reading ${parsed.rowCount} rows`);
    const sheets = [];
    for (const [i, sheet] of parsed.sheets.entries()) {
      progress(30 + (60 * i) / parsed.sheets.length, `Mapping columns of "${sheet.name}"`);
      const proposal = await proposeMapping(sheet);
      sheets.push({ name: sheet.name, headers: sheet.headers, rows: sheet.rows, rowCount: sheet.rows.length, sample: sheet.rows.slice(0, 5), truncated: sheet.truncated, proposal });
    }
    post({ type: 'mapping', sheets, units: parsed.units });
    return;
  }
  const total = parsed.sections.length;
  const items = [];
  for (const [i, section] of parsed.sections.entries()) {
    progress(10 + (80 * i) / Math.max(total, 1), `Extracting ${section.ref} (${i + 1}/${total})`);
    try {
      items.push(...await extractEntries(section, i, total));
    } catch (error) {
      // The section is kept as a low-confidence note instead of being lost.
      items.push({ type: 'note', title: `${filename} · ${section.ref}`, fields: { content: section.text.slice(0, 4000) }, summary: '', source: section.ref, sourceRef: section.ref, excerpt: section.text.slice(0, 600), confidence: 0.3, ambiguities: [`AI extraction failed: ${error.message}`.slice(0, 200)] });
    }
  }
  progress(95, 'Checking duplicates');
  post({ type: 'items', items, units: parsed.units, warning: parsed.warning || null, truncated: parsed.truncated || false });
}

main().catch((error) => post({ type: 'error', error: error.message || String(error) }));
