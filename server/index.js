const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const { initSchema } = require('./db');
const { runMigrations } = require('./migrate');

initSchema();
runMigrations();

const { initWhatsApp, getAllDevicesState } = require('./whatsapp');
const messagesRouter = require('./routes/messages');
const { router: broadcastRouter } = require('./routes/broadcast');
const deviceRouter = require('./routes/device');
const dashboardRouter = require('./routes/dashboard');
const pipelineRouter = require('./routes/pipelines');
const autoResponderRouter = require('./routes/autoResponder');
const chatTemplatesRouter = require('./routes/chatTemplates');
const aiSettingsRouter = require('./routes/aiSettings');
const aiChatbotsRouter = require('./routes/aiChatbots');
const aiKnowledgeBasesRouter = require('./routes/aiKnowledgeBases');
const pipelineSchedulerRouter = require('./routes/pipelineScheduler');
const { startScheduler } = require('./pipelineScheduler');

const app = express();
const server = http.createServer(app);

// Prevent whatsapp-web.js unhandled rejections from crashing the server
process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});
process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error);
});

const io = new Server(server, {
  cors: {
    origin: ['http://localhost:5173', 'http://localhost:3000'],
    methods: ['GET', 'POST']
  }
});

// Middleware
app.use(cors({
  origin: ['http://localhost:5173', 'http://localhost:3000']
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Static files for uploaded media
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}
app.use('/uploads', express.static(uploadsDir));

// Static files for received media
const mediaDir = path.join(__dirname, 'media');
if (!fs.existsSync(mediaDir)) {
  fs.mkdirSync(mediaDir, { recursive: true });
}
app.use('/media', express.static(mediaDir));

// Make io accessible to routes
app.set('io', io);

// Routes
app.use('/api/chats', messagesRouter);
app.use('/api/broadcast', broadcastRouter);
app.use('/api/device', deviceRouter);
app.use('/api/dashboard', dashboardRouter);
app.use('/api/pipelines', pipelineRouter);
app.use('/api/auto-responders', autoResponderRouter);
app.use('/api/chat-templates', chatTemplatesRouter);
app.use('/api/ai-settings', aiSettingsRouter);
app.use('/api/ai-chatbots', aiChatbotsRouter);
app.use('/api/ai-knowledge-bases', aiKnowledgeBasesRouter);
app.use('/api/pipeline-scheduler', pipelineSchedulerRouter);

// Socket.IO connection
io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);

  // Send current device list status
  const devices = getAllDevicesState();
  socket.emit('device_list_updated', devices);

  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
  });
});

// Initialize WhatsApp
initWhatsApp(io);

// Start pipeline auto-assignment scheduler (1h interval)
startScheduler(io);

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
