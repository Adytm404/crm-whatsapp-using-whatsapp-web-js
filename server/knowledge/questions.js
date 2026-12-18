// "Perlu dijawab" (K5, K6): questions from the importer (missing fields,
// ambiguities, conflicts) and from chats the agent could not answer.
const crypto = require('crypto');
const { db, jsonStringify, jsonParse } = require('../db');
const { tokenize } = require('./store');

const stmts = {
  insert: db.prepare(`
    INSERT INTO knowledge_questions (id, workspace_id, collection_id, origin, job_id, import_item_id, entry_id, field, question, question_key,
      answer_type, options_json, occurrences, status, device_id, chat_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'open', ?, ?, ?, ?)`),
  get: db.prepare('SELECT * FROM knowledge_questions WHERE id = ?'),
  findOpenChat: db.prepare("SELECT * FROM knowledge_questions WHERE workspace_id = ? AND origin = 'chat' AND status = 'open' AND question_key = ?"),
  bump: db.prepare('UPDATE knowledge_questions SET occurrences = occurrences + 1, updated_at = ?, device_id = ?, chat_id = ? WHERE id = ?'),
  answer: db.prepare('UPDATE knowledge_questions SET status = ?, answer = ?, answered_by = ?, answered_at = ?, updated_at = ? WHERE id = ?'),
  forItem: db.prepare("SELECT * FROM knowledge_questions WHERE import_item_id = ? AND status = 'open'"),
  closeForItem: db.prepare("UPDATE knowledge_questions SET status = 'dismissed', updated_at = ? WHERE import_item_id = ? AND status = 'open'"),
  closeForJob: db.prepare("UPDATE knowledge_questions SET status = 'dismissed', updated_at = ? WHERE job_id = ? AND status = 'open'")
};

function rowToQuestion(row) {
  if (!row) return null;
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    collectionId: row.collection_id,
    origin: row.origin,
    jobId: row.job_id,
    importItemId: row.import_item_id,
    entryId: row.entry_id,
    field: row.field,
    question: row.question,
    questionKey: row.question_key || null,
    answerType: row.answer_type || 'text',
    options: jsonParse(row.options_json, null),
    answer: row.answer,
    occurrences: row.occurrences,
    status: row.status,
    deviceId: row.device_id,
    chatId: row.chat_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    answeredBy: row.answered_by,
    answeredAt: row.answered_at
  };
}

function createQuestion({ workspaceId, collectionId = null, origin, jobId = null, importItemId = null, entryId = null, field = null, question, answerType = 'text', options = null, deviceId = null, chatId = null, key = null }) {
  const id = `kq_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  const now = Date.now();
  stmts.insert.run(id, workspaceId, collectionId, origin, jobId, importItemId, entryId, field, String(question).slice(0, 1000), key, answerType, jsonStringify(options), deviceId, chatId, now, now);
  return getQuestion(id);
}

function getQuestion(id, workspaceId = null) {
  const q = rowToQuestion(stmts.get.get(String(id || '')));
  if (!q || (workspaceId && q.workspaceId !== workspaceId)) return null;
  return q;
}

// Phone numbers, e-mails and long digit runs are masked before a customer's
// question is stored.
function maskPersonalData(text) {
  return String(text || '')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
    .replace(/(\+?\d[\d\s-]{7,}\d)/g, '[nomor]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

function questionKey(text) {
  return tokenize(text).sort().slice(0, 8).join(' ');
}

// An unanswered customer question: grouped with open questions that share the
// same key words, counting occurrences.
function recordChatQuestion(workspaceId, { text, collectionId = null, deviceId = null, chatId = null }) {
  const masked = maskPersonalData(text);
  const key = questionKey(masked);
  if (!masked || !key) return null;
  const existing = stmts.findOpenChat.get(workspaceId, key);
  if (existing) {
    stmts.bump.run(Date.now(), deviceId, chatId, existing.id);
    return { question: getQuestion(existing.id), created: false };
  }
  return { question: createQuestion({ workspaceId, collectionId, origin: 'chat', question: masked, key, deviceId, chatId }), created: true };
}

function listQuestions(workspaceId, { status = 'open', origin, jobId, limit = 300 } = {}) {
  const where = ['workspace_id = ?'];
  const params = [workspaceId];
  if (status && status !== 'all') { where.push('status = ?'); params.push(status); }
  if (origin) { where.push('origin = ?'); params.push(origin); }
  if (jobId) { where.push('job_id = ?'); params.push(jobId); }
  params.push(Math.min(Number(limit) || 300, 1000));
  return db.prepare(`SELECT * FROM knowledge_questions WHERE ${where.join(' AND ')} ORDER BY occurrences DESC, created_at DESC LIMIT ?`).all(...params).map(rowToQuestion);
}

function setAnswered(id, { status = 'answered', answer = null, userId = null }) {
  const now = Date.now();
  stmts.answer.run(status, answer === null ? null : String(answer).slice(0, 4000), userId, now, now, id);
  return getQuestion(id);
}

function openQuestionsForItem(itemId) {
  return stmts.forItem.all(itemId).map(rowToQuestion);
}

function dismissQuestionsForItem(itemId) {
  stmts.closeForItem.run(Date.now(), itemId);
}

function dismissQuestionsForJob(jobId) {
  stmts.closeForJob.run(Date.now(), jobId);
}

module.exports = {
  createQuestion,
  getQuestion,
  recordChatQuestion,
  listQuestions,
  setAnswered,
  openQuestionsForItem,
  dismissQuestionsForItem,
  dismissQuestionsForJob,
  maskPersonalData
};
