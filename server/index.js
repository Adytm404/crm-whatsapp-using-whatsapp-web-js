require('./env').loadEnv();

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

const { initWhatsApp, getAllDevicesState, shutdownAll } = require('./whatsapp');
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
const authRouter = require('./routes/auth');
const customersRouter = require('./routes/customers');
const backupsRouter = require('./routes/backups');
const metaWebhookRouter = require('./routes/metaWebhook');
const instagramAuthRouter = require('./routes/instagramAuth');
const { requireAuth, socketAuth } = require('./middleware/auth');
const { startScheduler } = require('./pipelineScheduler');
const { startBackupScheduler } = require('./backupManager');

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
app.use(express.json({
  verify: (req, _res, buf) => {
    if (req.originalUrl?.startsWith('/api/meta/webhook')) {
      req.rawBody = Buffer.from(buf);
    }
  }
}));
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

// Auth routes are public (login), /me and /logout self-protect via requireAuth
app.use('/api/auth', authRouter);
app.use('/api/meta', metaWebhookRouter);
app.use('/api/instagram', instagramAuthRouter);

// All other /api routes require a valid token
app.use('/api/chats', requireAuth, messagesRouter);
app.use('/api/broadcast', requireAuth, broadcastRouter);
app.use('/api/device', requireAuth, deviceRouter);
app.use('/api/dashboard', requireAuth, dashboardRouter);
app.use('/api/customers', requireAuth, customersRouter);
app.use('/api/pipelines', requireAuth, pipelineRouter);
app.use('/api/auto-responders', requireAuth, autoResponderRouter);
app.use('/api/chat-templates', requireAuth, chatTemplatesRouter);
app.use('/api/ai-settings', requireAuth, aiSettingsRouter);
app.use('/api/ai-chatbots', requireAuth, aiChatbotsRouter);
app.use('/api/ai-knowledge-bases', requireAuth, aiKnowledgeBasesRouter);
app.use('/api/pipeline-scheduler', requireAuth, pipelineSchedulerRouter);
app.use('/api/backups', requireAuth, backupsRouter);

// Serve the built React SPA when it exists (production / Docker). In dev the
// client runs separately on Vite (:3000) and hits this server via its proxy,
// so this block is a no-op then.
const CLIENT_DIST = path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(CLIENT_DIST)) {
  app.use(express.static(CLIENT_DIST));
  app.get(/^\/(?!api\/|uploads\/|media\/|socket\.io\/).*/, (_req, res) => {
    res.sendFile(path.join(CLIENT_DIST, 'index.html'));
  });
  console.log(`[server] serving SPA from ${CLIENT_DIST}`);
}

// Require a valid token on the Socket.IO handshake
io.use(socketAuth);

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
startBackupScheduler();

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});

// Graceful shutdown — destroy all WhatsApp clients so Chrome subprocesses
// release their user-data-dir locks before the process exits. Without this,
// Ctrl+C leaves orphaned chrome.exe on Windows and the next `npm run dev`
// fails with "The browser is already running".
let shuttingDown = false;
async function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[shutdown] received ${signal}, closing WhatsApp clients...`);
  try {
    await Promise.race([
      shutdownAll(),
      new Promise((resolve) => setTimeout(resolve, 4000))
    ]);
  } catch (_) {}
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1000).unref();
}
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
