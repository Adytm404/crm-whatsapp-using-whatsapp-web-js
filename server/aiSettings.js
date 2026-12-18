const { one, run } = require('./db');
const { sealOnce, openSafe } = require('./secretBox');

const DEFAULT_TIMEZONE = 'Asia/Jakarta';

const UPSERT_SQL = `
  INSERT INTO ai_settings (id, base_url, api_key, model, timezone)
  VALUES (1, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET base_url = excluded.base_url, api_key = excluded.api_key, model = excluded.model, timezone = excluded.timezone
`;

function normalizeTimezone(value) {
  const timezone = String(value || '').trim() || DEFAULT_TIMEZONE;

  try {
    Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date());
    return timezone;
  } catch (error) {
    throw new Error('Invalid timezone');
  }
}

function getTimePartsInTimezone(date = new Date(), timezone = DEFAULT_TIMEZONE) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: normalizeTimezone(timezone),
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  });

  const parts = formatter.formatToParts(date).reduce((acc, part) => {
    if (part.type !== 'literal') {
      acc[part.type] = part.value;
    }
    return acc;
  }, {});

  const weekdayMap = {
    Sun: 'sun',
    Mon: 'mon',
    Tue: 'tue',
    Wed: 'wed',
    Thu: 'thu',
    Fri: 'fri',
    Sat: 'sat'
  };

  return {
    timezone: normalizeTimezone(timezone),
    dayKey: weekdayMap[parts.weekday] || 'sun',
    dayStamp: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: (Number(parts.hour) * 60) + Number(parts.minute)
  };
}

async function getAiSettings() {
  const row = await one('SELECT base_url, api_key, model, timezone FROM ai_settings WHERE id = 1');
  return {
    baseURL: String(row?.base_url || '').trim(),
    apiKey: String(openSafe(row?.api_key) || '').trim(),
    model: String(row?.model || '').trim(),
    timezone: normalizeTimezone(row?.timezone)
  };
}

async function getActiveTimezone() {
  return (await getAiSettings()).timezone;
}

async function updateAiSettings(input) {
  const nextSettings = {
    baseURL: String(input?.baseURL || '').trim(),
    apiKey: String(input?.apiKey || '').trim(),
    model: String(input?.model || '').trim(),
    timezone: normalizeTimezone(input?.timezone)
  };

  // The API key is stored encrypted (secretBox); getAiSettings decrypts it.
  await run(UPSERT_SQL, [nextSettings.baseURL, nextSettings.apiKey ? sealOnce(nextSettings.apiKey) : '', nextSettings.model, nextSettings.timezone]);
  return nextSettings;
}

module.exports = {
  getAiSettings,
  updateAiSettings,
  getActiveTimezone,
  getTimePartsInTimezone,
  normalizeTimezone,
  DEFAULT_TIMEZONE
};
