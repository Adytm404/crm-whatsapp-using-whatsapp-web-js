const express = require('express');
const { statement, jsonParse } = require('../db');
const { normalizeAnyPhoneCandidate, formatPhoneNumber } = require('../phoneNumbers');
const { scopedDeviceId } = require('../tenancy');

const router = express.Router();
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

const CUSTOMER_FILTER_SQL = `
  device_id = ?
  AND is_group = 0
  AND (
    ? = ''
    OR LOWER(COALESCE(name, '')) LIKE ?
    OR LOWER(COALESCE(phone_number, '')) LIKE ?
    OR LOWER(COALESCE(formatted_phone_number, '')) LIKE ?
    OR LOWER(COALESCE(chat_id, '')) LIKE ?
    OR (
      ? != ''
      AND (
        COALESCE(phone_number, '') LIKE ?
        OR REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(formatted_phone_number, ''), '+', ''), ' ', ''), '-', ''), '(', ''), ')', '') LIKE ?
        OR COALESCE(chat_id, '') LIKE ?
      )
    )
  )
`;

const selectCustomersStmt = statement(`
  SELECT *
  FROM chats
  WHERE ${CUSTOMER_FILTER_SQL}
  ORDER BY timestamp DESC, LOWER(name) COLLATE "C" ASC
  LIMIT ? OFFSET ?
`);

const countCustomersStmt = statement(`
  SELECT COUNT(*) AS total
  FROM chats
  WHERE ${CUSTOMER_FILTER_SQL}
`);

const selectCustomersForExportStmt = statement(`
  SELECT *
  FROM chats
  WHERE ${CUSTOMER_FILTER_SQL}
  ORDER BY timestamp DESC, LOWER(name) COLLATE "C" ASC
`);

function normalizeQuery(value) {
  return String(value || '').trim().toLowerCase();
}

function extractDigits(value) {
  return String(value || '').replace(/[^0-9]/g, '');
}

function normalizeLimit(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_LIMIT;
  return Math.min(Math.floor(parsed), MAX_LIMIT);
}

function normalizePage(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return 1;
  return Math.floor(parsed);
}

function buildFilterParams(deviceId, q) {
  const like = `%${q}%`;
  const qDigits = extractDigits(q);
  const digitLike = `%${qDigits}%`;
  return [deviceId, q, like, like, like, like, qDigits, digitLike, digitLike, digitLike];
}

// Messenger (@fb) and Instagram (@ig) chat ids are numeric user ids, not phone numbers.
function isPageChat(row) {
  return /@(fb|ig)$/.test(String(row.chat_id || ''));
}

function getPhoneFromStoredRow(row) {
  if (isPageChat(row)) return null;
  return normalizeAnyPhoneCandidate(row.phone_number)
    || normalizeAnyPhoneCandidate(row.formatted_phone_number)
    || normalizeAnyPhoneCandidate(row.chat_id);
}

function rowToCustomer(row, resolvedPhone = null, resolvedFormattedPhone = null) {
  const phoneNumber = normalizeAnyPhoneCandidate(resolvedPhone) || getPhoneFromStoredRow(row);
  const formattedPhoneNumber = resolvedFormattedPhone || row.formatted_phone_number || formatPhoneNumber(phoneNumber);

  return {
    id: row.chat_id,
    chatId: row.chat_id,
    channel: row.channel || 'whatsapp',
    name: row.name || '',
    phoneNumber: phoneNumber || null,
    formattedPhoneNumber: formattedPhoneNumber || null,
    lastMessage: jsonParse(row.last_message_json, null),
    timestamp: Number(row.timestamp) || 0,
    profilePic: row.profile_pic || null,
    unreadCount: Number(row.unread_count) || 0,
    pipeline: jsonParse(row.pipeline_json, null)
  };
}

// Cloud API webhooks carry the sender's number (unless they hide it behind a
// username), so the stored value is authoritative — no live lookup needed.
function hydrateCustomerPhone(row) {
  const storedPhone = getPhoneFromStoredRow(row);
  if (storedPhone) {
    return rowToCustomer(row, storedPhone, row.formatted_phone_number || formatPhoneNumber(storedPhone));
  }
  return rowToCustomer(row);
}

router.get('/export', async (req, res) => {
  try {
    const deviceId = await scopedDeviceId(req, res, req.query.deviceId);
    if (!deviceId) return;
    const q = normalizeQuery(req.query.q);

    const filterParams = buildFilterParams(deviceId, q);
    const rows = await selectCustomersForExportStmt.all(...filterParams);
    const customers = rows.map(hydrateCustomerPhone);
    const numbers = Array.from(new Set(
      customers.map((customer) => customer.phoneNumber).filter(Boolean)
    ));

    res.json({
      numbers,
      total: numbers.length,
      stats: {
        source: 'customers',
        customersScanned: customers.length,
        unresolvedCount: Math.max(0, customers.length - numbers.length)
      }
    });
  } catch (error) {
    console.error('Error exporting customers:', error);
    res.status(500).json({ error: error.message });
  }
});

router.get('/', async (req, res) => {
  try {
    const deviceId = await scopedDeviceId(req, res, req.query.deviceId);
    if (!deviceId) return;
    const q = normalizeQuery(req.query.q);
    const limit = normalizeLimit(req.query.limit);
    const page = normalizePage(req.query.page);

    const filterParams = buildFilterParams(deviceId, q);
    const total = Number((await countCustomersStmt.get(...filterParams))?.total) || 0;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const currentPage = Math.min(page, totalPages);
    const offset = (currentPage - 1) * limit;
    const rows = await selectCustomersStmt.all(...filterParams, limit, offset);
    const customers = rows.map(hydrateCustomerPhone);

    res.json({
      data: customers,
      pagination: {
        page: currentPage,
        limit,
        total,
        totalPages,
        hasPrev: currentPage > 1,
        hasNext: currentPage < totalPages
      }
    });
  } catch (error) {
    console.error('Error fetching customers:', error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
