const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const qrcode = require('qrcode');
const path = require('path');
const fs = require('fs');
const { findMatchingAutoResponder, recordAutoResponse } = require('./autoResponder');
const { findMatchingAiChatbot, generateAiReply } = require('./aiChatbots');
const { resolveWhatsAppContactNumber, formatPhoneNumber } = require('./phoneNumbers');

let io = null;

// Multi-device state structure
// deviceId -> { id, name, client, status, info, qr, messagesStore, chatsStore }
const devices = new Map();

const DATA_DIR = path.join(__dirname, 'data');
const DEVICES_FILE = path.join(DATA_DIR, 'devices.json');
const CHAT_CACHE_DIR = path.join(DATA_DIR, 'chat-cache');

const persistTimers = new Map();

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

if (!fs.existsSync(CHAT_CACHE_DIR)) {
  fs.mkdirSync(CHAT_CACHE_DIR, { recursive: true });
}

function loadConfiguredDevices() {
  if (fs.existsSync(DEVICES_FILE)) {
    try {
      const data = fs.readFileSync(DEVICES_FILE, 'utf-8');
      return JSON.parse(data);
    } catch (e) {
      console.error('Error reading devices.json', e);
      return [];
    }
  }
  return [];
}

function saveConfiguredDevices(deviceList) {
  fs.writeFileSync(DEVICES_FILE, JSON.stringify(deviceList, null, 2));
}

function getDeviceCacheFile(id) {
  return path.join(CHAT_CACHE_DIR, `${id}.json`);
}

function loadPersistedStores(id) {
  const cacheFile = getDeviceCacheFile(id);
  if (!fs.existsSync(cacheFile)) {
    return {
      chatsStore: new Map(),
      messagesStore: new Map()
    };
  }

  try {
    const raw = fs.readFileSync(cacheFile, 'utf-8');
    const parsed = JSON.parse(raw);

    return {
      chatsStore: new Map(Array.isArray(parsed?.chats) ? parsed.chats.map((chat) => [chat.id, chat]) : []),
      messagesStore: new Map(
        Array.isArray(parsed?.messages)
          ? parsed.messages.map((entry) => [entry.chatId, Array.isArray(entry.items) ? entry.items : []])
          : []
      )
    };
  } catch (error) {
    console.error(`Error reading persisted chat cache for ${id}:`, error.message);
    return {
      chatsStore: new Map(),
      messagesStore: new Map()
    };
  }
}

function persistDeviceStores(id) {
  const device = devices.get(id);
  if (!device) return;

  try {
    const cacheFile = getDeviceCacheFile(id);
    const payload = {
      savedAt: Date.now(),
      chats: Array.from(device.chatsStore.values()),
      messages: Array.from(device.messagesStore.entries()).map(([chatId, items]) => ({
        chatId,
        items
      }))
    };

    fs.writeFileSync(cacheFile, JSON.stringify(payload, null, 2));
  } catch (error) {
    console.error(`Error persisting chat cache for ${id}:`, error.message);
  }
}

function schedulePersistDeviceStores(id) {
  const existingTimer = persistTimers.get(id);
  if (existingTimer) {
    clearTimeout(existingTimer);
  }

  const nextTimer = setTimeout(() => {
    persistTimers.delete(id);
    persistDeviceStores(id);
  }, 300);

  persistTimers.set(id, nextTimer);
}

function clearPersistedStores(id) {
  const existingTimer = persistTimers.get(id);
  if (existingTimer) {
    clearTimeout(existingTimer);
    persistTimers.delete(id);
  }

  const cacheFile = getDeviceCacheFile(id);
  if (fs.existsSync(cacheFile)) {
    fs.rmSync(cacheFile, { force: true });
  }
}

async function initWhatsApp(socketIO) {
  io = socketIO;
  
  const configured = loadConfiguredDevices();
  for (const config of configured) {
    createDeviceInstance(config.id, config.name);
  }
}

function createDeviceInstance(id, name) {
  if (devices.has(id)) {
    return devices.get(id);
  }

  const persistedStores = loadPersistedStores(id);

  const newDevice = {
    id,
    name,
    client: null,
    status: 'disconnected', // disconnected, qr_pending, connected, connecting, auth_failure
    info: null,
    qr: null,
    messagesStore: persistedStores.messagesStore, // chatId -> messages[]
    chatsStore: persistedStores.chatsStore // chatId -> chat info
  };

  devices.set(id, newDevice);
  
  // Initialize client if we want it to automatically start (or we could wait for user to click connect)
  // Let's connect automatically if it was previously authenticated
  const authPath = path.join(__dirname, `.wwebjs_auth/session-${id}`);
  if (fs.existsSync(authPath)) {
    connectClient(id);
  }
  
  return newDevice;
}

function getWhatsAppState(id) {
  if (!devices.has(id)) return null;
  const d = devices.get(id);
  return { id: d.id, name: d.name, status: d.status, info: d.info, qr: d.qr };
}

function getAllDevicesState() {
  const result = [];
  for (const [id, d] of devices.entries()) {
    result.push({ id: d.id, name: d.name, status: d.status, info: d.info, qr: d.qr });
  }
  return result;
}

function getClient(id) {
  return devices.get(id)?.client || null;
}

function getMessagesStore(id) {
  return devices.get(id)?.messagesStore || null;
}

function getChatsStore(id) {
  return devices.get(id)?.chatsStore || null;
}

async function resolveChatPhoneNumber(client, chatId, contact, isGroup) {
  if (isGroup) {
    return { phoneNumber: null, formattedPhoneNumber: null };
  }

  let formattedNumber = null;

  try {
    formattedNumber = await client.getFormattedNumber(chatId);
  } catch (e) {}

  const phoneNumber = resolveWhatsAppContactNumber({
    chatId,
    contactNumber: contact?.number,
    formattedNumber,
    textValues: [contact?.pushname, contact?.name, contact?.shortName, contact?.verifiedName]
  });

  if (!phoneNumber) {
    return {
      phoneNumber: null,
      formattedPhoneNumber: null
    };
  }

  return {
    phoneNumber,
    formattedPhoneNumber: formatPhoneNumber(phoneNumber)
  };
}

function createDevice(id, name) {
  const list = loadConfiguredDevices();
  if (!list.find(d => d.id === id)) {
    list.push({ id, name, createdAt: Date.now() });
    saveConfiguredDevices(list);
  }
  const newDevice = createDeviceInstance(id, name);
  
  if (io) {
    io.emit('device_list_updated', getAllDevicesState());
  }
  
  return newDevice;
}

async function deleteDevice(id) {
  await disconnectClient(id);
  devices.delete(id);
  
  let list = loadConfiguredDevices();
  list = list.filter(d => d.id !== id);
  saveConfiguredDevices(list);
  clearPersistedStores(id);
  
  // Emit updated list
  if (io) {
    io.emit('device_list_updated', getAllDevicesState());
  }
}

async function connectClient(id) {
  const device = devices.get(id);
  if (!device) throw new Error('Device not found');

  if (device.client) {
    try { await device.client.destroy(); } catch (e) {}
  }

  device.status = 'connecting';
  device.info = null;
  device.qr = null;
  emitDeviceStatus(id);

  const client = new Client({
    authStrategy: new LocalAuth({
      clientId: id, // ISOLATE SESSION!
      dataPath: path.join(__dirname, '.wwebjs_auth')
    }),
    puppeteer: {
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-accelerated-2d-canvas',
        '--no-first-run',
        '--no-zygote',
        '--disable-gpu'
      ]
    }
  });

  device.client = client;

  client.on('qr', async (qr) => {
    try {
      const qrDataUrl = await qrcode.toDataURL(qr, { width: 300, margin: 2 });
      device.status = 'qr_pending';
      device.qr = qrDataUrl;
      if (io) io.emit('qr_code', { deviceId: id, qr: qrDataUrl });
      emitDeviceStatus(id);
    } catch (err) {
      console.error('QR generation error:', err);
    }
  });

  client.on('ready', async () => {
    const info = client.info;
    device.status = 'connected';
    device.info = {
      pushname: info.pushname,
      phone: info.wid.user,
      platform: info.platform
    };
    device.qr = null;
    emitDeviceStatus(id);
    await loadChats(id);
  });

  client.on('authenticated', () => {
    device.status = 'authenticated';
    emitDeviceStatus(id);
  });

  client.on('auth_failure', (msg) => {
    device.status = 'auth_failure';
    emitDeviceStatus(id);
  });

  client.on('disconnected', (reason) => {
    device.status = 'disconnected';
    device.info = null;
    device.qr = null;
    emitDeviceStatus(id);
  });

  client.on('message', async (msg) => {
    await handleIncomingMessage(id, msg);
  });

  client.on('message_create', async (msg) => {
    if (msg.fromMe) {
      await handleIncomingMessage(id, msg);
    }
  });

  client.on('message_ack', (msg, ack) => {
    const chatId = msg.fromMe ? msg.to : msg.from;
    const existingMsg = device.messagesStore.get(chatId)?.find(m => m.id === msg.id._serialized);
    if (existingMsg) {
      existingMsg.ack = ack;
      if (io) {
        io.emit('message_ack', {
          deviceId: id,
          chatId,
          messageId: msg.id._serialized,
          ack
        });
      }
    }
  });

  client.initialize().catch(e => {
    console.error('Failed to init client', e);
    device.status = 'disconnected';
    emitDeviceStatus(id);
  });
}

function emitDeviceStatus(id) {
  if (io) {
    const state = getWhatsAppState(id);
    io.emit('device_status', { deviceId: id, state });
    io.emit('device_list_updated', getAllDevicesState());
  }
}

async function disconnectClient(id) {
  const device = devices.get(id);
  if (!device) return;

  clearPersistedStores(id);

  if (device.client) {
    try {
      await device.client.logout();
      await device.client.destroy();
    } catch (e) {}
    device.client = null;
  }
  
  device.status = 'disconnected';
  device.info = null;
  device.qr = null;
  device.messagesStore.clear();
  device.chatsStore.clear();

  const authPath = path.join(__dirname, `.wwebjs_auth/session-${id}`);
  if (fs.existsSync(authPath)) {
    fs.rmSync(authPath, { recursive: true, force: true });
  }

  emitDeviceStatus(id);
}

async function handleIncomingMessage(deviceId, msg) {
  const device = devices.get(deviceId);
  if (!device || !device.client) return;

  const chatId = msg.fromMe ? msg.to : msg.from;
  if (chatId === 'status@broadcast') return;

  const contact = await msg.getContact().catch(()=>null);
  
  let mediaData = null;
  if (msg.hasMedia) {
    try {
      const media = await msg.downloadMedia();
      if (media) {
        const ext = media.mimetype?.split('/')[1]?.split(';')[0] || 'bin';
        const filename = `${Date.now()}_${Math.random().toString(36).substr(2, 9)}.${ext}`;
        const filepath = path.join(__dirname, 'media', filename);
        fs.writeFileSync(filepath, Buffer.from(media.data, 'base64'));
        mediaData = {
          mimetype: media.mimetype || 'application/octet-stream',
          filename: media.filename || filename,
          url: `/media/${filename}`,
          filesize: media.filesize
        };
      }
    } catch (e) {}
  }

  let quotedMessage = null;
  if (msg.hasQuotedMsg) {
    try {
      const quoted = await msg.getQuotedMessage();
      if (quoted) {
        quotedMessage = {
          id: quoted.id._serialized,
          body: quoted.body,
          type: quoted.type,
          hasMedia: quoted.hasMedia
        };
      }
    } catch (e) {}
  }

  const contactName = contact ? (contact.pushname || contact.name || contact.number) : msg.author || msg.from;

  const messageData = {
    id: msg.id._serialized,
    chatId,
    from: msg.from,
    to: msg.to,
    fromMe: msg.fromMe,
    body: msg.body,
    timestamp: msg.timestamp,
    type: msg.type,
    hasMedia: msg.hasMedia,
    media: mediaData,
    ack: msg.ack,
    contactName,
    quotedMessage
  };

  if (!device.messagesStore.has(chatId)) {
    device.messagesStore.set(chatId, []);
  }
  const messages = device.messagesStore.get(chatId);
  
  if (!messages.find(m => m.id === messageData.id)) {
    messages.push(messageData);
    if (messages.length > 50000) messages.shift();
  }

  const chat = await msg.getChat().catch(()=>null);
  const profilePicUrl = contact ? await device.client.getProfilePicUrl(contact.id._serialized).catch(() => null) : null;
  
  if (chat) {
    const existingChat = device.chatsStore.get(chatId) || null;
    const { phoneNumber, formattedPhoneNumber } = await resolveChatPhoneNumber(device.client, chatId, contact, chat.isGroup);

    device.chatsStore.set(chatId, {
      id: chatId,
      name: chat.name || contactName,
      isGroup: chat.isGroup,
      phoneNumber,
      formattedPhoneNumber,
      pipeline: existingChat?.pipeline || null,
      unreadCount: chat.unreadCount,
      lastMessage: messageData,
      timestamp: msg.timestamp,
      profilePic: profilePicUrl
    });
  }

  schedulePersistDeviceStores(deviceId);

  if (io) {
    io.emit('new_message', { deviceId, message: messageData });
    io.emit('chat_updated', { deviceId, chat: device.chatsStore.get(chatId) });
  }

  if (!msg.fromMe) {
    try {
      const autoResponder = findMatchingAutoResponder(deviceId, msg);
      const aiChatbot = autoResponder ? null : findMatchingAiChatbot(deviceId, msg);
      const responder = autoResponder || aiChatbot;

      if (responder) {
        if (responder.enableTyping !== false) {
          try {
            const chat = await device.client.getChatById(chatId);
            await chat.sendStateTyping();
            await new Promise((resolve) => setTimeout(resolve, 1200));
            await chat.clearState();
          } catch (typingError) {}
        }

        if (autoResponder?.media?.path) {
          const media = MessageMedia.fromFilePath(autoResponder.media.path);
          if (autoResponder.messageMode === 'separate') {
            await msg.reply(media);
            if (autoResponder.replyText) {
              await msg.reply(autoResponder.replyText);
            }
          } else {
            await msg.reply(media, undefined, {
              caption: autoResponder.replyText || undefined
            });
          }
        } else if (autoResponder?.replyText) {
          await msg.reply(autoResponder.replyText);
        }

        if (autoResponder) {
          recordAutoResponse(autoResponder.id, deviceId, msg.from);
        } else if (aiChatbot) {
          const chatHistory = (device.messagesStore.get(chatId) || []).filter((message) => message.id !== messageData.id);
          const aiReply = await generateAiReply(aiChatbot, msg.body, chatHistory);
          if (aiReply) {
            await msg.reply(aiReply);
          }
        }
      }
    } catch (error) {
      console.error('Error processing automated reply:', error.message);
    }
  }
}

async function loadChats(deviceId) {
  const device = devices.get(deviceId);
  if (!device || !device.client) return;

  try {
    let chats = await device.client.getChats();
    chats = chats.filter(c => c.id._serialized !== 'status@broadcast');
    
    let chatIndex = 0;
    for (const chat of chats) {
      const existingChat = device.chatsStore.get(chat.id._serialized) || null;
      const contact = await chat.getContact().catch(()=>null);
      const profilePicUrl = (contact && chatIndex < 100) ? await device.client.getProfilePicUrl(contact.id._serialized).catch(() => null) : null;
      const { phoneNumber, formattedPhoneNumber } = await resolveChatPhoneNumber(device.client, chat.id._serialized, contact, chat.isGroup);
      chatIndex++;
      const lastMsg = chat.lastMessage;

      device.chatsStore.set(chat.id._serialized, {
        id: chat.id._serialized,
        name: chat.name || (contact ? (contact.pushname || contact.name) : null) || chat.id.user,
        isGroup: chat.isGroup,
        phoneNumber,
        formattedPhoneNumber,
        pipeline: existingChat?.pipeline || null,
        unreadCount: chat.unreadCount,
        lastMessage: lastMsg ? {
          body: lastMsg.body,
          timestamp: lastMsg.timestamp,
          fromMe: lastMsg.fromMe,
          type: lastMsg.type,
          hasMedia: lastMsg.hasMedia
        } : null,
        timestamp: lastMsg ? lastMsg.timestamp : 0,
        profilePic: profilePicUrl
      });
    }

    if (io) {
      io.emit('chats_loaded', { deviceId, chats: Array.from(device.chatsStore.values()) });
    }

    schedulePersistDeviceStores(deviceId);
  } catch (e) {
    console.error('Error loading chats:', e.message);
  }
}

module.exports = {
  initWhatsApp,
  createDevice,
  deleteDevice,
  connectClient,
  disconnectClient,
  getWhatsAppState,
  getAllDevicesState,
  getClient,
  getMessagesStore,
  getChatsStore,
  persistDeviceStores
};
