const express = require('express');
const { getAllDevicesState, getChatsStore, getMessagesStore } = require('../whatsapp');
const { getActiveBroadcasts } = require('./broadcast');

const router = express.Router();

router.get('/stats', (req, res) => {
  try {
    const devices = getAllDevicesState();
    
    let totalMessagesReceived = 0;
    let totalMessagesSent = 0;
    let totalChats = 0;

    devices.forEach(device => {
      const chats = getChatsStore(device.id);
      if (chats) {
        totalChats += chats.size;
      }
      
      const msgs = getMessagesStore(device.id);
      if (msgs) {
        for (const chatMsgs of msgs.values()) {
          chatMsgs.forEach(m => {
            if (m.fromMe) totalMessagesSent++;
            else totalMessagesReceived++;
          });
        }
      }
    });

    const activeBroadcasts = getActiveBroadcasts();
    const broadcasts = Array.from(activeBroadcasts.values());
    
    const stats = {
      totalDevices: devices.length,
      connectedDevices: devices.filter(d => d.status === 'connected').length,
      totalChats,
      totalMessagesReceived,
      totalMessagesSent,
      totalBroadcasts: broadcasts.length,
      broadcastsRunning: broadcasts.filter(b => b.status === 'running').length,
      broadcastsCompleted: broadcasts.filter(b => b.status === 'completed').length,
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
