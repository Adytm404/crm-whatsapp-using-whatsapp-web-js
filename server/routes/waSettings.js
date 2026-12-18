const express = require('express');
const { getPublicWaSettings, updateWaSettings } = require('../waSettings');

const router = express.Router();

router.get('/', (req, res) => {
  res.json(getPublicWaSettings());
});

router.put('/', (req, res) => {
  try {
    res.json(updateWaSettings(req.body || {}));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

module.exports = router;
