const express = require('express');
const { getAllDevicesState, getChatsStore, getMessagesStore } = require('../whatsapp');
const { getActiveBroadcasts } = require('./broadcast');

const router = express.Router();

function getLocalDayStart(value) {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
}

function getLocalDayEnd(value) {
  const date = new Date(value);
  date.setHours(23, 59, 59, 999);
  return date;
}

function resolveDateRange(query) {
  const now = new Date();
  const range = String(query.range || 'today').toLowerCase();

  if (range === 'custom') {
    const start = query.startDate ? getLocalDayStart(query.startDate) : getLocalDayStart(now);
    const end = query.endDate ? getLocalDayEnd(query.endDate) : getLocalDayEnd(now);
    return {
      range,
      startMs: start.getTime(),
      endMs: end.getTime(),
      startDate: start.toISOString(),
      endDate: end.toISOString()
    };
  }

  if (range === 'week') {
    const start = getLocalDayStart(now);
    start.setDate(start.getDate() - 6);
    const end = getLocalDayEnd(now);
    return {
      range,
      startMs: start.getTime(),
      endMs: end.getTime(),
      startDate: start.toISOString(),
      endDate: end.toISOString()
    };
  }

  if (range === 'month') {
    const start = getLocalDayStart(now);
    start.setDate(start.getDate() - 29);
    const end = getLocalDayEnd(now);
    return {
      range,
      startMs: start.getTime(),
      endMs: end.getTime(),
      startDate: start.toISOString(),
      endDate: end.toISOString()
    };
  }

  const start = getLocalDayStart(now);
  const end = getLocalDayEnd(now);
  return {
    range: 'today',
    startMs: start.getTime(),
    endMs: end.getTime(),
    startDate: start.toISOString(),
    endDate: end.toISOString()
  };
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MAX_BUCKETS = 92;
const QUEUE_LIMIT = 6;

// Chart buckets: hourly for a single day, daily otherwise (wider for very long custom ranges).
function buildBuckets(dateRange) {
  const span = dateRange.endMs - dateRange.startMs + 1;
  let size = span <= DAY_MS ? HOUR_MS : DAY_MS;
  let count = Math.ceil(span / size);
  if (count > MAX_BUCKETS) {
    size = Math.ceil(count / MAX_BUCKETS) * DAY_MS;
    count = Math.ceil(span / size);
  }
  return {
    unit: size === HOUR_MS ? 'hour' : 'day',
    size,
    points: Array.from({ length: count }, (_, i) => ({ t: dateRange.startMs + i * size, in: 0, out: 0 }))
  };
}

function chatPreview(lastMessage) {
  if (!lastMessage) return '';
  const body = String(lastMessage.body || '').replace(/\s+/g, ' ').trim();
  if (body) return body.length > 90 ? `${body.slice(0, 89)}…` : body;
  return lastMessage.hasMedia ? 'Attachment' : '';
}

router.get('/stats', async (req, res) => {
  try {
    const requestedDeviceId = String(req.query.deviceId || '').trim();
    // Only the caller's workspace: a foreign deviceId is "not found".
    const allDevices = getAllDevicesState(req.user.workspaceId);
    const devices = requestedDeviceId
      ? allDevices.filter((device) => device.id === requestedDeviceId)
      : allDevices;

    if (requestedDeviceId && devices.length === 0) {
      return res.status(404).json({ error: 'Device not found' });
    }

    const dateRange = resolveDateRange(req.query);
    // The previous window of the same length, for "vs previous period" comparisons.
    const spanMs = dateRange.endMs - dateRange.startMs + 1;
    const previous = { startMs: dateRange.startMs - spanMs, endMs: dateRange.startMs - 1 };
    const buckets = buildBuckets(dateRange);
    let previousReceived = 0;
    let previousSent = 0;
    let previousNewChats = 0;
    const waiting = [];
    
    let totalMessagesReceived = 0;
    let totalMessagesSent = 0;
    let totalChats = 0;
    let periodMessagesReceived = 0;
    let periodMessagesSent = 0;
    let newChatsInRange = 0;
    let activeChatsInRange = 0;
    let unreadChats = 0;
    let inactiveDevices = 0;

    devices.forEach(device => {
      const chats = getChatsStore(device.id);
      if (chats) {
        totalChats += chats.size;
        unreadChats += Array.from(chats.values()).filter((chat) => Number(chat.unreadCount) > 0).length;
        // Needs a reply: the customer spoke last and nobody has opened the chat since.
        for (const chat of chats.values()) {
          const last = chat.lastMessage;
          // An AI hand-off always waits for a person, read or not.
          const handedOff = Boolean(chat.needsHuman);
          if (!handedOff && (!last || last.fromMe || !(Number(chat.unreadCount) > 0) || chat.optedOut || chat.isGroup)) continue;
          const sinceSec = Number(chat.lastInboundAt) || Number(last.timestamp) || Number(chat.timestamp) || 0;
          waiting.push({
            id: chat.id,
            deviceId: device.id,
            deviceName: device.name,
            channel: device.channel || 'whatsapp',
            name: chat.name || chat.formattedPhoneNumber || chat.id,
            preview: chatPreview(last),
            unreadCount: Number(chat.unreadCount) || 0,
            assignedUserId: chat.assignedUserId || null,
            waitingSince: handedOff && chat.handoffAt ? chat.handoffAt : (sinceSec ? sinceSec * 1000 : null),
            needsHuman: handedOff,
            handoffReason: handedOff ? chat.handoffReason || 'Handed off by the AI' : null
          });
        }
      }
      if (device.status !== 'connected') inactiveDevices += 1;
      
      const msgs = getMessagesStore(device.id);
      if (msgs) {
        for (const chatMsgs of msgs.values()) {
          let chatHasMessageInRange = false;
          let firstInboundAt = null;

          chatMsgs.forEach(m => {
            if (m.fromMe) totalMessagesSent++;
            else totalMessagesReceived++;

            const timestampMs = Number(m.timestamp) * 1000;
            if (!m.fromMe && firstInboundAt === null && timestampMs) {
              firstInboundAt = timestampMs;
            }

            if (timestampMs >= previous.startMs && timestampMs <= previous.endMs) {
              if (m.fromMe) previousSent += 1;
              else previousReceived += 1;
            }

            if (!timestampMs || timestampMs < dateRange.startMs || timestampMs > dateRange.endMs) {
              return;
            }

            chatHasMessageInRange = true;
            if (m.fromMe) periodMessagesSent += 1;
            else periodMessagesReceived += 1;
            const bucket = buckets.points[Math.floor((timestampMs - dateRange.startMs) / buckets.size)];
            if (bucket) bucket[m.fromMe ? 'out' : 'in'] += 1;
          });

          if (chatHasMessageInRange) {
            activeChatsInRange += 1;
          }

          if (firstInboundAt !== null && firstInboundAt >= dateRange.startMs && firstInboundAt <= dateRange.endMs) {
            newChatsInRange += 1;
          }
          if (firstInboundAt !== null && firstInboundAt >= previous.startMs && firstInboundAt <= previous.endMs) {
            previousNewChats += 1;
          }
        }
      }
    });

    const activeBroadcasts = await getActiveBroadcasts(req.user.workspaceId);
    const broadcasts = Array.from(activeBroadcasts.values())
      .filter((broadcast) => !requestedDeviceId || broadcast.deviceId === requestedDeviceId)
      .filter((broadcast) => !broadcast.createdAt || (broadcast.createdAt >= dateRange.startMs && broadcast.createdAt <= dateRange.endMs));
    
    const stats = {
      selectedDeviceId: requestedDeviceId || null,
      totalDevices: devices.length,
      connectedDevices: devices.filter(d => d.status === 'connected').length,
      totalChats,
      totalMessagesReceived,
      totalMessagesSent,
      periodMessagesReceived,
      periodMessagesSent,
      periodMessagesProcessed: periodMessagesReceived + periodMessagesSent,
      newChatsInRange,
      activeChatsInRange,
      unreadChats,
      inactiveDevices,
      totalBroadcasts: broadcasts.length,
      broadcastsRunning: broadcasts.filter(b => b.status === 'running').length,
      broadcastsCompleted: broadcasts.filter(b => b.status === 'completed').length,
      dateRange,
      previous: {
        messagesReceived: previousReceived,
        messagesSent: previousSent,
        messagesProcessed: previousReceived + previousSent,
        newChats: previousNewChats
      },
      series: { unit: buckets.unit, points: buckets.points },
      waiting: {
        total: waiting.length,
        oldestSince: waiting.reduce((min, c) => (c.waitingSince && (!min || c.waitingSince < min) ? c.waitingSince : min), null),
        chats: waiting
          .sort((a, b) => (a.waitingSince || Infinity) - (b.waitingSince || Infinity))
          .slice(0, QUEUE_LIMIT)
      },
      deviceLogs: devices.map(d => ({
        id: d.id,
        name: d.name,
        channel: d.channel || 'whatsapp',
        status: d.status,
        info: d.info
      }))
    };

    res.json(stats);
  } catch (error) {
    console.error('Error fetching dashboard stats:', error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
