// Team notifications (plan section 6): new lead, a money action waiting for
// approval, a number whose quality dropped. Posted as JSON to the notifier
// webhook from Ops → Pricing and rules (e.g. a WhatsApp/Slack relay). No
// e-mail sender exists on this server; the e-mail address is stored for later.
// Best effort: never throws, 5-second timeout.
const { getRules } = require('../billing/rules');
const { logSystemEvent } = require('./systemLog');

async function notifyTeam(event, payload = {}) {
  try {
    const { notifierWebhookUrl } = await getRules();
    if (!notifierWebhookUrl) return false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(notifierWebhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event, at: new Date().toISOString(), ...payload }),
        signal: controller.signal
      });
      if (!res.ok) logSystemEvent('notifier', `Team notifier answered ${res.status} for ${event}`, { level: 'warning' });
      return res.ok;
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    logSystemEvent('notifier', `Team notifier failed for ${event}: ${error.message}`, { level: 'warning' });
    return false;
  }
}

module.exports = { notifyTeam };
