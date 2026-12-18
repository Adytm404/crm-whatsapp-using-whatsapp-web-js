const express = require('express');
const { getPublicWaSettings, updateWaSettings } = require('../waSettings');

const router = express.Router();

router.get('/', async (req, res) => {
  res.json(await getPublicWaSettings());
});

router.put('/', async (req, res) => {
  try {
    res.json(await updateWaSettings(req.body || {}));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

module.exports = router;
