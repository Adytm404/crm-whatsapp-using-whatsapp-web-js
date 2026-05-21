const { MessageMedia } = require('whatsapp-web.js');
const {
  getClient,
  getChatsStore,
  getChatFromDatabase,
  persistDeviceStores
} = require('../whatsapp');
const { resolveWhatsAppContactNumber, formatPhoneNumber, normalizeAnyPhoneCandidate, extractDigits } = require('../phoneNumbers');

function requireClient(deviceId) {
  const client = getClient(deviceId);
  if (!client) throw new Error('WhatsApp not connected');
  return client;
}

async function buildChatSummary(client, chatId, contact, existingChat = null) {
  let formattedPhoneNumber = null;
  if (contact?.getFormattedNumber) {
    try { formattedPhoneNumber = await contact.getFormattedNumber(); } catch (e) {}
  }
  if (!formattedPhoneNumber) {
    try { formattedPhoneNumber = await client.getFormattedNumber(chatId); } catch (e) {}
  }

  const phoneNumber = resolveWhatsAppContactNumber({
    chatId,
    contactNumber: contact?.number,
    formattedNumber: formattedPhoneNumber,
    textValues: [contact?.pushname, contact?.name, contact?.shortName, contact?.verifiedName, existingChat?.name]
  }) || normalizeAnyPhoneCandidate(contact?.number)
    || normalizeAnyPhoneCandidate(formattedPhoneNumber)
    || normalizeAnyPhoneCandidate(contact?.id?.user)
    || normalizeAnyPhoneCandidate(chatId);

  return {
    id: chatId,
    name: contact?.pushname || contact?.name || existingChat?.name || (phoneNumber ? `+${phoneNumber}` : chatId),
    isGroup: false,
    phoneNumber,
    formattedPhoneNumber: formatPhoneNumber(phoneNumber),
    pipeline: existingChat?.pipeline || null,
    unreadCount: existingChat?.unreadCount || 0,
    lastMessage: existingChat?.lastMessage || null,
    timestamp: existingChat?.timestamp || 0,
    profilePic: existingChat?.profilePic || null
  };
}

async function startChat(deviceId, number) {
  const client = requireClient(deviceId);
  const chatsStore = getChatsStore(deviceId);
  const digits = extractDigits(number);
  if (!digits) throw new Error('Invalid WhatsApp number');

  let chatId = `${digits}@c.us`;
  try {
    const registered = await client.getNumberId(digits);
    if (registered?._serialized) chatId = registered._serialized;
  } catch (e) {}

  let contact = null;
  let existingChat = chatsStore?.get(chatId) || getChatFromDatabase(deviceId, chatId) || null;
  try {
    const chat = await client.getChatById(chatId);
    contact = await chat.getContact().catch(() => null);
    existingChat = {
      ...existingChat,
      unreadCount: chat.unreadCount || 0,
      lastMessage: existingChat?.lastMessage || (chat.lastMessage ? {
        body: chat.lastMessage.body,
        timestamp: chat.lastMessage.timestamp,
        fromMe: chat.lastMessage.fromMe,
        type: chat.lastMessage.type,
        hasMedia: chat.lastMessage.hasMedia
      } : null),
      timestamp: existingChat?.timestamp || chat.lastMessage?.timestamp || 0
    };
  } catch (e) {}

  const chatSummary = await buildChatSummary(client, chatId, contact, existingChat);
  if (chatsStore) chatsStore.set(chatId, chatSummary);
  persistDeviceStores(deviceId);
  return chatSummary;
}

async function sendText(deviceId, chatId, text, options = {}) {
  const client = requireClient(deviceId);
  const chat = await client.getChatById(chatId);
  if (options.enableTyping !== false) {
    await chat.sendStateTyping().catch(() => null);
    await new Promise((resolve) => setTimeout(resolve, options.typingMs || 1000));
    await chat.clearState().catch(() => null);
  }

  if (options.quotedMessageId) {
    try {
      const quotedMsg = await client.getMessageById(options.quotedMessageId);
      if (quotedMsg) return quotedMsg.reply(text);
    } catch (e) {}
  }

  return client.sendMessage(chatId, text);
}

async function sendMedia(deviceId, chatId, filePath, options = {}) {
  const client = requireClient(deviceId);
  const chat = await client.getChatById(chatId);
  if (options.enableTyping !== false) {
    await chat.sendStateTyping().catch(() => null);
    await new Promise((resolve) => setTimeout(resolve, options.typingMs || 500));
    await chat.clearState().catch(() => null);
  }

  const media = MessageMedia.fromFilePath(filePath);
  const sendOptions = { caption: options.caption || '' };
  if (options.quotedMessageId) {
    try {
      const quotedMsg = await client.getMessageById(options.quotedMessageId);
      if (quotedMsg) return quotedMsg.reply(media, chatId, sendOptions);
    } catch (e) {}
  }
  return client.sendMessage(chatId, media, sendOptions);
}

module.exports = { startChat, sendText, sendMedia };
