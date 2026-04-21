const express = require('express');
const { getAiSettings, updateAiSettings } = require('../aiSettings');

const router = express.Router();

router.get('/', (req, res) => {
  res.json(getAiSettings());
});

router.put('/', (req, res) => {
  try {
    const settings = updateAiSettings(req.body || {});
    res.json(settings);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

module.exports = router;
