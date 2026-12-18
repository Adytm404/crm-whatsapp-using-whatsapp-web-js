// Built-in shipping connector (plan M17): RajaOngkir by Komerce, called with
// the customer's own API key. Not MCP — a native tool provider that the
// connection layer treats like an MCP server (row in mcp_servers with
// kind = 'rajaongkir', per-tool policies, test button).
//
// Verified 2026-12-18 against rajaongkir.com/docs (shipping-cost pages):
//   GET  https://rajaongkir.komerce.id/api/v1/destination/domestic-destination?search=&limit=&offset=  (header `key`)
//   POST https://rajaongkir.komerce.id/api/v1/calculate/domestic-cost
//   POST https://rajaongkir.komerce.id/api/v1/track/waybill
// TODO-verify: the docs pages fetched did not show the body/parameter names for
// the two POST endpoints. Implemented as form-urlencoded origin/destination/
// weight/courier/price (cost) and query awb/courier (waybill), per the brief.
const BASE_URL = 'https://rajaongkir.komerce.id/api/v1';

const TOOLS = [
  {
    name: 'hitung_ongkir',
    description: 'Calculate domestic shipping cost (ongkir) in Indonesia. origin and destination are city/district names or RajaOngkir location ids; weight is in grams; courier is one or more courier codes separated by ":" (e.g. "jne:sicepat:jnt").',
    inputSchema: {
      type: 'object',
      properties: {
        origin: { type: 'string', description: 'Origin city/district name or location id' },
        destination: { type: 'string', description: 'Destination city/district name or location id' },
        weight: { type: 'number', description: 'Package weight in grams' },
        courier: { type: 'string', description: 'Courier codes, e.g. "jne:sicepat:jnt:pos"' }
      },
      required: ['origin', 'destination', 'weight']
    }
  },
  {
    name: 'lacak_resi',
    description: 'Track a shipment by its waybill (resi / AWB) number and courier code.',
    inputSchema: {
      type: 'object',
      properties: {
        awb: { type: 'string', description: 'Waybill / resi number' },
        courier: { type: 'string', description: 'Courier code, e.g. "jne"' }
      },
      required: ['awb', 'courier']
    }
  }
];

class RajaOngkirError extends Error {}

async function request(apiKey, method, path, { query, form } = {}) {
  const url = new URL(`${BASE_URL}${path}`);
  for (const [key, value] of Object.entries(query || {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  }
  const headers = { key: apiKey, Accept: 'application/json' };
  let body;
  if (form) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(Object.entries(form).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])).toString();
  }
  const res = await fetch(url, { method, headers, body });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text.slice(0, 500) }; }
  if (!res.ok) {
    const message = data?.meta?.message || data?.message || `HTTP ${res.status}`;
    throw new RajaOngkirError(`RajaOngkir: ${message}`);
  }
  return data;
}

async function resolveLocation(apiKey, value) {
  const text = String(value || '').trim();
  if (!text) throw new RajaOngkirError('Location is required');
  if (/^\d+$/.test(text)) return { id: text, label: text };
  const data = await request(apiKey, 'GET', '/destination/domestic-destination', { query: { search: text, limit: 1, offset: 0 } });
  const first = Array.isArray(data?.data) ? data.data[0] : null;
  if (!first?.id) throw new RajaOngkirError(`Location "${text}" was not found`);
  return { id: String(first.id), label: first.label || [first.subdistrict_name, first.district_name, first.city_name].filter(Boolean).join(', ') || text };
}

async function callTool(apiKey, name, args = {}) {
  if (!apiKey) throw new RajaOngkirError('The RajaOngkir API key is missing');
  if (name === 'hitung_ongkir') {
    const weight = Math.max(1, Math.round(Number(args.weight) || 1000));
    const [origin, destination] = await Promise.all([resolveLocation(apiKey, args.origin), resolveLocation(apiKey, args.destination)]);
    const data = await request(apiKey, 'POST', '/calculate/domestic-cost', {
      form: { origin: origin.id, destination: destination.id, weight, courier: String(args.courier || 'jne:sicepat:jnt:pos:tiki').toLowerCase(), price: 'lowest' }
    });
    const options = (Array.isArray(data?.data) ? data.data : []).slice(0, 12).map((row) => ({
      courier: row.name || row.code, service: row.service, description: row.description, cost: row.cost, etd: row.etd
    }));
    return { origin: origin.label, destination: destination.label, weight_grams: weight, options };
  }
  if (name === 'lacak_resi') {
    const data = await request(apiKey, 'POST', '/track/waybill', { query: { awb: String(args.awb || '').trim(), courier: String(args.courier || '').trim().toLowerCase() } });
    const info = data?.data || {};
    return {
      delivered: info.delivered ?? null,
      summary: info.summary || null,
      status: info.delivery_status || null,
      history: (Array.isArray(info.manifest) ? info.manifest : []).slice(0, 10)
    };
  }
  throw new RajaOngkirError(`Unknown RajaOngkir tool "${name}"`);
}

module.exports = { TOOLS, callTool, RajaOngkirError, BASE_URL };
