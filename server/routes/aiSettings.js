const express = require('express');
const { getAiSettings, updateAiSettings } = require('../aiSettings');

const router = express.Router();

router.get('/', async (req, res) => {
  res.json(await getAiSettings());
});

router.put('/', async (req, res) => {
  try {
    const settings = await updateAiSettings(req.body || {});
    res.json(settings);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

module.exports = router;
