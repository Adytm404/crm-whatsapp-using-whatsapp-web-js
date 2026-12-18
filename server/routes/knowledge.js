// Knowledge v2: collections, entries, importer, questions, sources.
// Reading is open to every workspace member (agents see what the AI knows);
// changing knowledge, importing and answering questions is admin only.
const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const { requireAdmin, requireActiveWorkspace } = require('../middleware/auth');
const store = require('../knowledge/store');
const importer = require('../knowledge/importer');
const questions = require('../knowledge/questions');
const { TYPE_DEFS } = require('../knowledge/normalize');
const realtime = require('../realtime');

const router = express.Router();
// Uploads land next to their final folder (same disk, so the move is a rename).
const INCOMING_DIR = path.join(importer.UPLOAD_ROOT, '_incoming');
fs.mkdirSync(INCOMING_DIR, { recursive: true });
const upload = multer({ dest: INCOMING_DIR, limits: { fileSize: importer.MAX_FILE_BYTES, files: 1 } });

function sendError(res, error) {
  const status = error.status || (error.code === 'LIMIT_FILE_SIZE' ? 413 : 400);
  if (status >= 500) console.error('[knowledge route]', error);
  res.status(status).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'Files can be up to 20 MB' : error.message, code: error.code || null });
}

function changed(req, collectionId) {
  realtime.toWorkspace(req.user.workspaceId, 'knowledge_updated', { collectionId: collectionId || null });
}

router.get('/types', (req, res) => {
  res.json(Object.entries(TYPE_DEFS).map(([type, def]) => ({ type, ...def })));
});

// ----- Collections -----
router.get('/collections', async (req, res) => {
  res.json(await store.listCollections(req.user.workspaceId));
});

router.post('/collections', requireAdmin, async (req, res) => {
  try {
    res.status(201).json(await store.createCollection(req.user.workspaceId, req.body || {}));
  } catch (error) {
    sendError(res, error);
  }
});

router.put('/collections/:id', requireAdmin, async (req, res) => {
  try {
    res.json(await store.updateCollection(req.params.id, req.user.workspaceId, req.body || {}));
  } catch (error) {
    sendError(res, error);
  }
});

router.delete('/collections/:id', requireAdmin, async (req, res) => {
  try {
    await store.deleteCollection(req.params.id, req.user.workspaceId);
    changed(req, req.params.id);
    res.json({ success: true });
  } catch (error) {
    sendError(res, error);
  }
});

// ----- Entries -----
// query: collectionId, type, status (active|archived|all), q (full-text), limit, offset
router.get('/entries', async (req, res) => {
  try {
    const { collectionId, type, status, q, limit, offset } = req.query;
    if (collectionId && !await store.getCollection(collectionId, req.user.workspaceId)) return res.status(404).json({ error: 'Collection not found' });
    res.json({ entries: await store.listEntries(req.user.workspaceId, { collectionId, type, status: status || 'active', q, limit, offset }), counts: await store.countEntries(req.user.workspaceId) });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/entries/:id', async (req, res) => {
  const entry = await store.getEntry(req.params.id, req.user.workspaceId);
  if (!entry) return res.status(404).json({ error: 'Entry not found' });
  res.json({ ...entry, versions: await store.listEntryVersions(entry.id, req.user.workspaceId) });
});

router.post('/entries', requireAdmin, async (req, res) => {
  try {
    const entry = await store.createEntry(req.user.workspaceId, req.body || {}, { userId: req.user.id });
    changed(req, entry.collectionId);
    res.status(201).json(entry);
  } catch (error) {
    sendError(res, error);
  }
});

router.put('/entries/:id', requireAdmin, async (req, res) => {
  try {
    const entry = await store.updateEntry(req.params.id, req.user.workspaceId, req.body || {}, { userId: req.user.id });
    changed(req, entry.collectionId);
    res.json(entry);
  } catch (error) {
    sendError(res, error);
  }
});

router.delete('/entries/:id', requireAdmin, async (req, res) => {
  try {
    await store.deleteEntry(req.params.id, req.user.workspaceId);
    changed(req);
    res.json({ success: true });
  } catch (error) {
    sendError(res, error);
  }
});

// Retrieval preview: what the agent would receive for a customer message.
router.get('/search', async (req, res) => {
  const ids = req.query.collectionId ? [String(req.query.collectionId)] : (await store.listCollections(req.user.workspaceId)).map((c) => c.id);
  res.json(await store.searchKnowledge(req.user.workspaceId, ids, String(req.query.q || ''), { limit: Math.min(Number(req.query.limit) || 8, 20) }));
});

// ----- Importer -----
router.get('/import', async (req, res) => {
  res.json(await importer.listJobs(req.user.workspaceId));
});

// multipart: file, collectionId
router.post('/import', requireAdmin, requireActiveWorkspace, upload.single('file'), async (req, res) => {
  try {
    const job = await importer.startImport({ workspaceId: req.user.workspaceId, userId: req.user.id, file: req.file, collectionId: req.body?.collectionId || null });
    res.status(202).json({ jobId: job.id, job });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/import/:jobId', async (req, res) => {
  try {
    res.json(await importer.getJob(req.params.jobId, req.user.workspaceId, { withItems: true }));
  } catch (error) {
    sendError(res, error);
  }
});

// body: { sheets: [{ name, type, columns: { field: header }, skip? }] }
router.post('/import/:jobId/mapping', requireAdmin, async (req, res) => {
  try {
    res.json(await importer.confirmMapping(req.params.jobId, req.user.workspaceId, req.body || {}));
  } catch (error) {
    sendError(res, error);
  }
});

// body: { type?, title?, fields?, body?, decision?: 'approved'|'rejected'|'pending', acceptAsIs? }
router.patch('/import/:jobId/items/:itemId', requireAdmin, async (req, res) => {
  try {
    res.json(await importer.updateItem(req.params.jobId, req.params.itemId, req.user.workspaceId, req.body || {}));
  } catch (error) {
    sendError(res, error);
  }
});

// body: { itemIds?: string[], highConfidence?: boolean }
router.post('/import/:jobId/approve', requireAdmin, async (req, res) => {
  try {
    res.json(await importer.approveItems(req.params.jobId, req.user.workspaceId, req.body || {}));
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/import/:jobId/publish', requireAdmin, async (req, res) => {
  try {
    res.json(await importer.publishJob(req.params.jobId, req.user.workspaceId, req.user.id));
  } catch (error) {
    sendError(res, error);
  }
});

// ----- Questions ("Perlu dijawab") -----
router.get('/questions', async (req, res) => {
  res.json(await questions.listQuestions(req.user.workspaceId, { status: req.query.status || 'open', origin: req.query.origin, jobId: req.query.jobId }));
});

// body: { answer } | { skip: true }, optional collectionId (chat questions)
router.post('/questions/:id/answer', requireAdmin, async (req, res) => {
  try {
    const result = await importer.answerQuestion(req.params.id, req.user.workspaceId, req.body || {}, req.user.id);
    res.json(result);
  } catch (error) {
    sendError(res, error);
  }
});

// ----- Sources -----
router.get('/sources', async (req, res) => {
  res.json(await importer.listSources(req.user.workspaceId));
});

router.delete('/sources/:id', requireAdmin, async (req, res) => {
  try {
    await importer.deleteSource(req.params.id, req.user.workspaceId);
    res.json({ success: true });
  } catch (error) {
    sendError(res, error);
  }
});

module.exports = router;
