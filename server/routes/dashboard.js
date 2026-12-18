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

router.get('/stats', (req, res) => {
  try {
    const requestedDeviceId = String(req.query.deviceId || '').trim();
    const allDevices = getAllDevicesState();
    const devices = requestedDeviceId
      ? allDevices.filter((device) => device.id === requestedDeviceId)
      : allDevices;

    if (requestedDeviceId && devices.length === 0) {
      return res.status(404).json({ error: 'Device not found' });
    }

    const dateRange = resolveDateRange(req.query);
    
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

            if (!timestampMs || timestampMs < dateRange.startMs || timestampMs > dateRange.endMs) {
              return;
            }

            chatHasMessageInRange = true;
            if (m.fromMe) periodMessagesSent += 1;
            else periodMessagesReceived += 1;
          });

          if (chatHasMessageInRange) {
            activeChatsInRange += 1;
          }

          if (firstInboundAt !== null && firstInboundAt >= dateRange.startMs && firstInboundAt <= dateRange.endMs) {
            newChatsInRange += 1;
          }
        }
      }
    });

    const activeBroadcasts = getActiveBroadcasts();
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
      deviceLogs: devices.map(d => ({
        id: d.id,
        name: d.name,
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
