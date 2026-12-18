// Knowledge entry types, their fields and value normalization. Shared by the
// store, the importer (main thread) and the import worker, so it must stay
// dependency-free.

// required: every item is a field name, or an array meaning "one of these".
const TYPE_DEFS = {
  product: { label: 'Product', required: ['name', 'price'], optional: ['sku', 'variant', 'size', 'color', 'material', 'weight', 'stock', 'category', 'photo', 'description'] },
  variant: { label: 'Variant', required: ['product', 'variant'], optional: ['price', 'sku', 'stock'] },
  policy: { label: 'Policy', required: ['topic', 'content'], optional: ['deadline', 'terms', 'exceptions'] },
  shipping: { label: 'Shipping', required: [['courier', 'area']], optional: ['estimate', 'cost', 'free_shipping_min'] },
  hours: { label: 'Opening hours', required: ['days', 'hours'], optional: ['holidays', 'timezone'] },
  contact: { label: 'Contact / location', required: ['name', ['address', 'contact']], optional: ['map_link'] },
  faq: { label: 'FAQ', required: ['question', 'answer'], optional: [] },
  promo: { label: 'Promo', required: ['name', 'content'], optional: ['period', 'terms'] },
  note: { label: 'Note', required: ['content'], optional: [] }
};
const ENTRY_TYPES = Object.keys(TYPE_DEFS);
const PRICE_FIELDS = new Set(['price', 'cost', 'free_shipping_min']);
const NUMBER_FIELDS = new Set(['stock', 'weight']);

// Field asked about when it is missing (Indonesian: shown to the business owner).
const FIELD_QUESTIONS = {
  price: (t) => `"${t}" belum punya harga. Berapa harganya?`,
  name: () => 'Item ini belum punya nama. Apa namanya?',
  product: (t) => `Varian "${t}" milik produk apa?`,
  variant: (t) => `Apa nama varian untuk "${t}"?`,
  topic: (t) => `Kebijakan "${t}" tentang apa (retur, garansi, pembayaran, ...)?`,
  content: (t) => `Apa isi lengkap untuk "${t}"?`,
  courier: (t) => `Pengiriman "${t}" memakai kurir apa atau ke area mana?`,
  days: (t) => `Hari apa saja "${t}" berlaku?`,
  hours: (t) => `Jam berapa "${t}" buka dan tutup?`,
  address: (t) => `Apa alamat atau kontak untuk "${t}"?`,
  question: () => 'Apa pertanyaan untuk FAQ ini?',
  answer: (t) => `Apa jawaban untuk "${t}"?`
};

function normalizeType(value) {
  const type = String(value || '').trim().toLowerCase();
  const aliases = { produk: 'product', varian: 'variant', kebijakan: 'policy', pengiriman: 'shipping', ongkir: 'shipping', jam: 'hours', jam_operasional: 'hours', kontak: 'contact', lokasi: 'contact', catatan: 'note', text: 'note' };
  const resolved = aliases[type] || type;
  return ENTRY_TYPES.includes(resolved) ? resolved : 'note';
}

// "Rp 189.000", "189,000", "150rb", "150 ribu", "150k", "1,5jt", "Rp189.000,00" -> integer rupiah.
function parsePrice(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
  const text = String(value).toLowerCase().replace(/\s+/g, ' ').trim();
  const match = text.match(/(\d[\d.,]*)\s*(jt|juta|rb|ribu|k)?(?![a-z])/);
  if (!match) return null;
  let digits = match[1].replace(/[.,]$/, '');
  const unit = match[2] || '';
  let number;
  if (unit) {
    // "1,5jt" / "1.5jt" / "150rb": one decimal separator is allowed before a unit.
    number = Number(digits.replace(/[.,](?=\d{3}(?:[.,]|$))/g, '').replace(',', '.'));
    number *= (unit === 'jt' || unit === 'juta') ? 1000000 : 1000;
  } else {
    // "189.000" / "189,000" / "189.000,00" / "189,000.00": drop cents, then separators.
    if (/[.,]\d{2}$/.test(digits)) digits = digits.slice(0, -3);
    number = Number(digits.replace(/[.,]/g, ''));
  }
  if (!Number.isFinite(number) || number < 0) return null;
  return Math.round(number);
}

function formatPrice(value) {
  const number = parsePrice(value);
  if (number === null) return String(value ?? '');
  return `Rp${number.toLocaleString('id-ID')}`;
}

function cleanString(value, max = 4000) {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map((v) => cleanString(v, max)).filter(Boolean).join(', ').slice(0, max);
  if (typeof value === 'object') return JSON.stringify(value).slice(0, max);
  return String(value).replace(/\s+/g, ' ').trim().slice(0, max);
}

function normalizeFieldKey(key) {
  return String(key || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
}

// Returns { fields, ambiguities[] }. Prices become integers; a price that is
// only a range or a "from" price is kept and reported as an ambiguity.
function normalizeFields(type, input = {}) {
  const fields = {};
  const ambiguities = [];
  for (const [rawKey, rawValue] of Object.entries(input || {})) {
    const key = normalizeFieldKey(rawKey);
    if (!key) continue;
    if (PRICE_FIELDS.has(key)) {
      if (rawValue === null || rawValue === undefined || rawValue === '') continue;
      const price = parsePrice(rawValue);
      if (price === null) {
        ambiguities.push(`Harga "${cleanString(rawValue, 80)}" tidak bisa dibaca sebagai angka`);
        continue;
      }
      if (typeof rawValue === 'string' && /(mulai|start|from|sd|s\/d|-|~|hingga|sampai)/i.test(rawValue.replace(/^\s*rp\s*/i, '')) && !/^\s*rp?\s*[\d.,]+\s*(rb|ribu|k|jt|juta)?\s*$/i.test(rawValue)) {
        ambiguities.push(`Harga tertulis "${cleanString(rawValue, 80)}"`);
      }
      fields[key] = price;
      continue;
    }
    if (NUMBER_FIELDS.has(key) && rawValue !== '' && rawValue !== null && rawValue !== undefined && /^\s*\d+([.,]\d+)?\s*$/.test(String(rawValue))) {
      fields[key] = Number(String(rawValue).replace(',', '.'));
      continue;
    }
    const value = cleanString(rawValue);
    if (value) fields[key] = value;
  }
  return { fields, ambiguities };
}

function hasValue(fields, key) {
  const value = fields?.[key];
  return value !== undefined && value !== null && String(value).trim() !== '';
}

// Required fields that are empty. An "one of" group reports its first member.
function missingRequired(type, fields, body = '') {
  const def = TYPE_DEFS[normalizeType(type)];
  const missing = [];
  for (const requirement of def.required) {
    const options = Array.isArray(requirement) ? requirement : [requirement];
    const satisfied = options.some((key) => hasValue(fields, key) || (key === 'content' && String(body || '').trim()) || (key === 'answer' && String(body || '').trim()));
    if (!satisfied) missing.push(options[0]);
  }
  return missing;
}

function titleFor(type, fields = {}, fallback = '') {
  const t = normalizeType(type);
  const candidates = {
    product: [fields.name],
    variant: [[fields.product, fields.variant].filter(Boolean).join(' - ')],
    policy: [fields.topic],
    shipping: [[fields.courier, fields.area].filter(Boolean).join(' - ')],
    hours: [fields.days ? `Jam buka ${fields.days}` : ''],
    contact: [fields.name],
    faq: [fields.question],
    promo: [fields.name],
    note: []
  }[t] || [];
  const found = candidates.find((value) => String(value || '').trim());
  return cleanString(found || fallback || '', 200);
}

function normalizeKeyText(value) {
  return String(value || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

// Identity of an entry for dedupe / "changed" detection: SKU when present, else type + title.
function entryKey(type, title, fields = {}) {
  const t = normalizeType(type);
  if (fields?.sku) return `${t}|sku:${normalizeKeyText(fields.sku)}`;
  return `${t}|${normalizeKeyText(title)}`;
}

function comparableFields(fields = {}, body = '') {
  const out = {};
  for (const [key, value] of Object.entries(fields || {})) {
    if (value === null || value === undefined || value === '') continue;
    out[key] = typeof value === 'number' ? value : normalizeKeyText(value);
  }
  if (String(body || '').trim()) out.__body = normalizeKeyText(body);
  return out;
}

// Field-level differences between an existing entry and an incoming item.
// Fields only present on one side count as a change only when the incoming side has them.
function diffFields(existing, incoming) {
  const a = comparableFields(existing.fields, existing.body);
  const b = comparableFields(incoming.fields, incoming.body);
  const changes = [];
  for (const key of Object.keys(b)) {
    if (a[key] === undefined) changes.push({ field: key, from: null, to: incoming.fields?.[key] ?? incoming.body });
    else if (a[key] !== b[key]) changes.push({ field: key, from: key === '__body' ? existing.body : existing.fields?.[key], to: key === '__body' ? incoming.body : incoming.fields?.[key] });
  }
  return changes;
}

function fieldsToText(type, fields = {}) {
  return Object.entries(fields || {})
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(([key, value]) => `${key.replace(/_/g, ' ')}: ${PRICE_FIELDS.has(key) ? formatPrice(value) : cleanString(value, 500)}`)
    .join('; ');
}

function confidenceLabel(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 'medium';
  if (n >= 0.8) return 'high';
  if (n >= 0.5) return 'medium';
  return 'low';
}

module.exports = {
  TYPE_DEFS,
  ENTRY_TYPES,
  PRICE_FIELDS,
  FIELD_QUESTIONS,
  normalizeType,
  parsePrice,
  formatPrice,
  cleanString,
  normalizeFieldKey,
  normalizeFields,
  missingRequired,
  titleFor,
  entryKey,
  normalizeKeyText,
  diffFields,
  fieldsToText,
  confidenceLabel
};
