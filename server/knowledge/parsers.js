// File readers for the knowledge importer (runs inside the import worker).
//   spreadsheet: { kind: 'spreadsheet', sheets: [{ name, headers, rows: [{header: value}] }], units }
//   text:        { kind: 'text', sections: [{ ref, text }], pages, units, warning? }
const fs = require('fs');
const path = require('path');

const MAX_PAGES = 200;
const MAX_ROWS = 5000;
const MAX_SHEETS = 10;
const CHUNK_CHARS = 6000;

const EXTENSIONS = {
  '.pdf': 'pdf',
  '.xlsx': 'xlsx',
  '.csv': 'csv',
  '.docx': 'docx',
  '.txt': 'txt',
  '.md': 'md',
  '.markdown': 'md'
};

function fileKind(filename) {
  return EXTENSIONS[path.extname(String(filename || '')).toLowerCase()] || null;
}

// ---------- CSV ----------

function detectDelimiter(firstLine) {
  const counts = [',', ';', '\t'].map((d) => [d, firstLine.split(d).length]);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 1 ? counts[0][0] : ',';
}

function parseCsvText(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  const delimiter = detectDelimiter(clean.split(/\r?\n/, 1)[0] || '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') { field += '"'; i += 1; } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === delimiter) { row.push(field); field = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (rows.length > MAX_ROWS + 1) break;
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((v) => String(v).trim() !== ''));
}

function rowsToSheet(name, matrix) {
  const headerIndex = matrix.findIndex((r) => r.filter((v) => String(v ?? '').trim()).length >= 1);
  if (headerIndex < 0) return null;
  const headers = matrix[headerIndex].map((h, i) => String(h ?? '').trim() || `Column ${i + 1}`);
  const rows = matrix.slice(headerIndex + 1, headerIndex + 1 + MAX_ROWS).map((r) => {
    const obj = {};
    headers.forEach((h, i) => {
      const value = r[i];
      if (value !== undefined && value !== null && String(value).trim() !== '') obj[h] = String(value).trim();
    });
    return obj;
  }).filter((obj) => Object.keys(obj).length > 0);
  return { name, headers, rows, truncated: matrix.length - headerIndex - 1 > MAX_ROWS };
}

// ---------- XLSX ----------

function cellText(cell) {
  const v = cell?.value;
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((t) => t.text).join('');
    if (v.text !== undefined) return String(v.text);
    if (v.result !== undefined) return String(v.result);
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    return String(cell.text ?? '');
  }
  return String(v);
}

async function parseXlsx(filePath) {
  const ExcelJS = require('exceljs');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const sheets = [];
  workbook.eachSheet((worksheet) => {
    if (sheets.length >= MAX_SHEETS) return;
    const matrix = [];
    worksheet.eachRow({ includeEmpty: false }, (row) => {
      if (matrix.length > MAX_ROWS + 1) return;
      const values = [];
      row.eachCell({ includeEmpty: true }, (cell, col) => { values[col - 1] = cellText(cell); });
      matrix.push(values);
    });
    const sheet = rowsToSheet(worksheet.name, matrix);
    if (sheet && sheet.rows.length) sheets.push(sheet);
  });
  return sheets;
}

// ---------- Text ----------

function chunkSections(sections) {
  // Merge small sections and split big ones so each LLM call gets ≤ CHUNK_CHARS.
  const out = [];
  let current = null;
  for (const section of sections) {
    const text = String(section.text || '').trim();
    if (!text) continue;
    if (text.length > CHUNK_CHARS) {
      if (current) { out.push(current); current = null; }
      for (let i = 0; i < text.length; i += CHUNK_CHARS) out.push({ ref: section.ref, text: text.slice(i, i + CHUNK_CHARS) });
      continue;
    }
    if (current && current.text.length + text.length + 2 <= CHUNK_CHARS) {
      current.text += `\n\n${text}`;
      current.refs.push(section.ref);
    } else {
      if (current) out.push(current);
      current = { ref: section.ref, refs: [section.ref], text };
    }
  }
  if (current) out.push(current);
  return out.map((c) => ({ ref: c.refs && c.refs.length > 1 ? `${c.refs[0]} – ${c.refs[c.refs.length - 1]}` : c.ref, text: c.text }));
}

// Splits markdown / plain text on headings ("# Title", "Title:" lines in caps).
function splitByHeadings(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const sections = [];
  let current = { ref: 'Start', lines: [] };
  for (const line of lines) {
    const heading = line.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
    if (heading) {
      if (current.lines.join('').trim()) sections.push(current);
      current = { ref: heading[1].slice(0, 80), lines: [line] };
    } else current.lines.push(line);
  }
  if (current.lines.join('').trim()) sections.push(current);
  return sections.map((s) => ({ ref: s.ref, text: s.lines.join('\n') }));
}

function htmlToSections(html) {
  const parts = String(html || '').split(/(?=<h[1-3][^>]*>)/i);
  return parts.map((part, i) => {
    const heading = part.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i);
    const text = part
      .replace(/<\/(p|li|h[1-6]|tr)>/gi, '\n')
      .replace(/<(td|th)[^>]*>/gi, ' | ')
      .replace(/<li[^>]*>/gi, '- ')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    const ref = heading ? heading[1].replace(/<[^>]+>/g, '').trim().slice(0, 80) : (i === 0 ? 'Start' : `Section ${i + 1}`);
    return { ref, text };
  }).filter((s) => s.text);
}

async function parsePdf(filePath) {
  const { PDFParse } = require('pdf-parse');
  const parser = new PDFParse({ data: fs.readFileSync(filePath) });
  try {
    const result = await parser.getText();
    const pages = (result.pages || []).slice(0, MAX_PAGES);
    const total = Number(result.total) || pages.length;
    const textChars = pages.reduce((sum, p) => sum + String(p.text || '').trim().length, 0);
    return {
      sections: pages.map((p) => ({ ref: `Page ${p.num}`, text: p.text })),
      pages: Math.min(total, MAX_PAGES),
      truncated: total > MAX_PAGES,
      // Scanned PDF (no text layer): OCR is a later phase (H3).
      warning: total > 0 && textChars / Math.max(pages.length, 1) < 40 ? 'scanned' : null
    };
  } finally {
    await parser.destroy?.();
  }
}

async function parseFile(filePath, filename) {
  const kind = fileKind(filename);
  if (!kind) throw new Error('Unsupported file type. Use PDF, XLSX, CSV, DOCX, TXT or MD.');
  if (kind === 'xlsx' || kind === 'csv') {
    const sheets = kind === 'xlsx'
      ? await parseXlsx(filePath)
      : [rowsToSheet(path.basename(filename, path.extname(filename)) || 'Sheet', parseCsvText(fs.readFileSync(filePath, 'utf8')))].filter((s) => s && s.rows.length);
    if (!sheets.length) throw new Error('The spreadsheet has no rows');
    const rowCount = sheets.reduce((sum, s) => sum + s.rows.length, 0);
    return { kind: 'spreadsheet', fileKind: kind, sheets, units: Math.max(1, Math.ceil(rowCount / 100)), rowCount };
  }
  let sections;
  let pages = null;
  let warning = null;
  let truncated = false;
  if (kind === 'pdf') {
    ({ sections, pages, warning, truncated } = await parsePdf(filePath));
  } else if (kind === 'docx') {
    const mammoth = require('mammoth');
    const { value } = await mammoth.convertToHtml({ path: filePath });
    sections = htmlToSections(value);
  } else {
    sections = splitByHeadings(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  }
  const chunks = chunkSections(sections);
  if (!chunks.length) {
    if (warning === 'scanned') return { kind: 'text', fileKind: kind, sections: [], pages, units: pages || 1, warning, truncated };
    throw new Error('No text found in the file');
  }
  return { kind: 'text', fileKind: kind, sections: chunks, pages, units: pages || chunks.length, warning, truncated };
}

module.exports = { parseFile, fileKind, parseCsvText, splitByHeadings, chunkSections, EXTENSIONS, MAX_ROWS, MAX_PAGES };
