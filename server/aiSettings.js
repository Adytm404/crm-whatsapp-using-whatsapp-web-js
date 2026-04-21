const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');
const AI_SETTINGS_FILE = path.join(DATA_DIR, 'ai-settings.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function readSettings() {
  if (!fs.existsSync(AI_SETTINGS_FILE)) {
    return {
      baseURL: '',
      apiKey: '',
      model: ''
    };
  }

  try {
    const raw = fs.readFileSync(AI_SETTINGS_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return {
      baseURL: String(parsed?.baseURL || '').trim(),
      apiKey: String(parsed?.apiKey || '').trim(),
      model: String(parsed?.model || '').trim()
    };
  } catch (error) {
    console.error('Error reading AI settings:', error.message);
    return {
      baseURL: '',
      apiKey: '',
      model: ''
    };
  }
}

function writeSettings(settings) {
  fs.writeFileSync(AI_SETTINGS_FILE, JSON.stringify(settings, null, 2));
}

function getAiSettings() {
  return readSettings();
}

function updateAiSettings(input) {
  const nextSettings = {
    baseURL: String(input?.baseURL || '').trim(),
    apiKey: String(input?.apiKey || '').trim(),
    model: String(input?.model || '').trim()
  };

  writeSettings(nextSettings);
  return nextSettings;
}

module.exports = {
  getAiSettings,
  updateAiSettings
};
