const { getDeviceProvider } = require('../whatsapp');
const webProvider = require('./webProvider');
const metaProvider = require('./metaProvider');
const instagramProvider = require('./instagramProvider');

function getProvider(deviceId) {
  const provider = getDeviceProvider(deviceId);
  if (provider === 'cloud') return metaProvider;
  if (provider === 'instagram') return instagramProvider;
  return webProvider;
}

function getProviderName(deviceId) {
  return getDeviceProvider(deviceId);
}

async function startChat(deviceId, number) {
  return getProvider(deviceId).startChat(deviceId, number);
}

async function sendText(deviceId, chatId, text, options = {}) {
  return getProvider(deviceId).sendText(deviceId, chatId, text, options);
}

async function sendMedia(deviceId, chatId, filePath, options = {}) {
  return getProvider(deviceId).sendMedia(deviceId, chatId, filePath, options);
}

async function sendTemplate(deviceId, chatId, templateInput = {}) {
  const provider = getProvider(deviceId);
  if (!provider.sendTemplate) throw new Error('Template messages are only available for official Meta Cloud API devices');
  return provider.sendTemplate(deviceId, chatId, templateInput);
}

async function testConnection(deviceId) {
  const provider = getProvider(deviceId);
  if (!provider.testConnection) return { ok: true };
  return provider.testConnection(deviceId);
}

async function subscribeWebhook(deviceId) {
  const provider = getProvider(deviceId);
  if (!provider.subscribeWebhook) throw new Error('Webhook subscription is only available for official Meta Cloud API devices');
  return provider.subscribeWebhook(deviceId);
}

module.exports = {
  getProviderName,
  startChat,
  sendText,
  sendTemplate,
  sendMedia,
  testConnection,
  subscribeWebhook
};
