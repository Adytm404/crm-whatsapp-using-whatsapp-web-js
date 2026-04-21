const { db } = require('./db');

const selectStmt = db.prepare('SELECT base_url, api_key, model FROM ai_settings WHERE id = 1');
const upsertStmt = db.prepare(`
  INSERT INTO ai_settings (id, base_url, api_key, model)
  VALUES (1, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET base_url = excluded.base_url, api_key = excluded.api_key, model = excluded.model
`);

function getAiSettings() {
  const row = selectStmt.get();
  return {
    baseURL: String(row?.base_url || '').trim(),
    apiKey: String(row?.api_key || '').trim(),
    model: String(row?.model || '').trim()
  };
}

function updateAiSettings(input) {
  const nextSettings = {
    baseURL: String(input?.baseURL || '').trim(),
    apiKey: String(input?.apiKey || '').trim(),
    model: String(input?.model || '').trim()
  };

  upsertStmt.run(nextSettings.baseURL, nextSettings.apiKey, nextSettings.model);
  return nextSettings;
}

module.exports = {
  getAiSettings,
  updateAiSettings
};
