const express = require('express');
const multer = require('multer');
const {
  buildBackupFilename,
  createBackupSql,
  createLocalBackup,
  getBackupSettings,
  getLocalBackupPath,
  listLocalBackups,
  restoreBackupSql,
  updateBackupSettings
} = require('../backupManager');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 100 * 1024 * 1024 } });

router.get('/settings', async (_req, res) => {
  res.json(await getBackupSettings());
});

router.put('/settings', async (req, res) => {
  try {
    const settings = await updateBackupSettings(req.body || {});
    res.json(settings);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.get('/files', (_req, res) => {
  res.json(listLocalBackups());
});

router.get('/files/:filename', (req, res) => {
  try {
    const filePath = getLocalBackupPath(req.params.filename);
    res.download(filePath, req.params.filename);
  } catch (error) {
    const status = error.message === 'Backup file not found' ? 404 : 400;
    res.status(status).json({ error: error.message });
  }
});

router.get('/export', async (_req, res) => {
  try {
    const sql = await createBackupSql();
    const filename = buildBackupFilename();
    res.setHeader('Content-Type', 'application/sql; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(sql);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/restore', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Backup file is required' });
    }

    const sqlText = req.file.buffer.toString('utf8');
    const result = await restoreBackupSql(sqlText);
    res.json(result);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.post('/local-run', async (_req, res) => {
  try {
    const result = await createLocalBackup();
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
