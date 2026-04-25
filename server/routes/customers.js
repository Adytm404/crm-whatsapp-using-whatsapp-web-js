const express = require('express');
const { db, jsonParse } = require('../db');
const { getClient } = require('../whatsapp');
const { normalizeAnyPhoneCandidate, formatPhoneNumber } = require('../phoneNumbers');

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

const selectCustomersStmt = db.prepare(`
  SELECT *
  FROM chats
  WHERE ${CUSTOMER_FILTER_SQL}
  ORDER BY timestamp DESC, name COLLATE NOCASE ASC
  LIMIT ? OFFSET ?
`);

const countCustomersStmt = db.prepare(`
  SELECT COUNT(*) AS total
  FROM chats
  WHERE ${CUSTOMER_FILTER_SQL}
`);

const selectCustomersForExportStmt = db.prepare(`
  SELECT *
  FROM chats
  WHERE ${CUSTOMER_FILTER_SQL}
  ORDER BY timestamp DESC, name COLLATE NOCASE ASC
`);

const updateCustomerPhoneStmt = db.prepare(`
  UPDATE chats
  SET phone_number = ?, formatted_phone_number = ?
  WHERE device_id = ? AND chat_id = ?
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

function getPhoneFromStoredRow(row) {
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

async function resolveLivePhone(client, chatId) {
  if (!client || !chatId) return null;

  try {
    const contact = await client.getContactById(chatId).catch(() => null);
    const contactFormatted = contact?.getFormattedNumber
      ? await contact.getFormattedNumber().catch(() => null)
      : null;
    const clientFormatted = await client.getFormattedNumber(chatId).catch(() => null);
    const phoneNumber = normalizeAnyPhoneCandidate(contact?.number)
      || normalizeAnyPhoneCandidate(contactFormatted)
      || normalizeAnyPhoneCandidate(clientFormatted)
      || normalizeAnyPhoneCandidate(contact?.id?.user)
      || normalizeAnyPhoneCandidate(chatId);

    if (phoneNumber) {
      return {
        phoneNumber,
        formattedPhoneNumber: contactFormatted || clientFormatted || formatPhoneNumber(phoneNumber)
      };
    }
  } catch (error) {}

  if (/@lid(\.us)?$/i.test(String(chatId))) {
    try {
      const pairs = await client.getContactLidAndPhone([chatId]);
      const pair = Array.isArray(pairs) ? pairs.find((item) => item?.pn || item?.phone) : null;
      const phoneNumber = normalizeAnyPhoneCandidate(pair?.pn || pair?.phone);
      if (phoneNumber) {
        return {
          phoneNumber,
          formattedPhoneNumber: formatPhoneNumber(phoneNumber)
        };
      }
    } catch (error) {}
  }

  return null;
}

async function hydrateCustomerPhone(deviceId, row, client) {
  const storedPhone = getPhoneFromStoredRow(row);
  if (storedPhone) {
    return rowToCustomer(row, storedPhone, row.formatted_phone_number || formatPhoneNumber(storedPhone));
  }

  const resolved = await resolveLivePhone(client, row.chat_id);
  if (resolved?.phoneNumber) {
    updateCustomerPhoneStmt.run(resolved.phoneNumber, resolved.formattedPhoneNumber, deviceId, row.chat_id);
    return rowToCustomer(row, resolved.phoneNumber, resolved.formattedPhoneNumber);
  }

  return rowToCustomer(row);
}

router.get('/export', async (req, res) => {
  try {
    const deviceId = req.query.deviceId;
    const q = normalizeQuery(req.query.q);

    if (!deviceId) {
      return res.status(400).json({ error: 'deviceId is required' });
    }

    const filterParams = buildFilterParams(deviceId, q);
    const rows = selectCustomersForExportStmt.all(...filterParams);
    const client = getClient(deviceId);
    const customers = await Promise.all(rows.map((row) => hydrateCustomerPhone(deviceId, row, client)));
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
    const deviceId = req.query.deviceId;
    const q = normalizeQuery(req.query.q);
    const limit = normalizeLimit(req.query.limit);
    const page = normalizePage(req.query.page);

    if (!deviceId) {
      return res.status(400).json({ error: 'deviceId is required' });
    }

    const filterParams = buildFilterParams(deviceId, q);
    const total = Number(countCustomersStmt.get(...filterParams)?.total) || 0;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const currentPage = Math.min(page, totalPages);
    const offset = (currentPage - 1) * limit;
    const rows = selectCustomersStmt.all(...filterParams, limit, offset);
    const client = getClient(deviceId);
    const customers = await Promise.all(rows.map((row) => hydrateCustomerPhone(deviceId, row, client)));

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
