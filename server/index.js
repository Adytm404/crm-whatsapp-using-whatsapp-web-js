// Before any router exists: async handlers' rejections reach the error handler.
require('./asyncRoutes');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const { initSchema, withAdvisoryLock, DatabaseConfigError } = require('./db');
const { runMigrations } = require('./migrate');
const { importLegacySqliteIfNeeded } = require('./sqliteImport');

// Held while the one-time SQLite import and the data migrations run, so app
// instances booting together do them once ("crm" + 2; schema migrations use + 1).
const BOOT_LOCK_KEY = 0x63726d02;

const { initWhatsApp, getAllDevicesState, shutdownAll } = require('./whatsapp');
const messagesRouter = require('./routes/messages');
const { router: broadcastRouter, initBroadcasts } = require('./routes/broadcast');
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
const waSettingsRouter = require('./routes/waSettings');
const waTemplatesRouter = require('./routes/waTemplates');
const whatsappWebhookRouter = require('./routes/whatsappWebhook');
const { mountLegalPages } = require('./legalPages');
const { requireAuth, socketAuth, requirePlatformRole } = require('./middleware/auth');
const { getPublicWaSettings } = require('./waSettings');
const { getAiSettings } = require('./aiSettings');
const { workspaceRoom, PLATFORM_ROOM } = require('./tenancy');
const usersRouter = require('./routes/users');
const { runsRouter: agentRunsRouter, approvalsRouter, chatAiRouter, assistantRouter } = require('./routes/agent');
const { router: mcpRouter, callbackRouter: mcpCallbackRouter } = require('./routes/mcp');
const knowledgeRouter = require('./routes/knowledge');
const { router: billingRouter, callbackRouter: billingCallbackRouter } = require('./routes/billing');
const { startBillingScheduler } = require('./billing/scheduler');
const { setIo } = require('./realtime');
const { startScheduler } = require('./pipelineScheduler');
const { startBackupScheduler } = require('./backupManager');
const { router: opsRouter } = require('./routes/ops');
const { checkOpsToken } = require('./ops/mfa');
const { submitPublicLead } = require('./ops/leads');
const { activeAnnouncements } = require('./ops/announcements');
const { PLATFORM_ROLES } = require('./tenancy');

const app = express();
const server = http.createServer(app);

// Last-resort guards: a failed Graph API call inside a background task must not take the server down
process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});
process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error);
});

// Extra origins (comma-separated) when the SPA is served from another domain.
const CORS_ORIGINS = [
  'http://localhost:5173',
  'http://localhost:3000',
  ...String(process.env.CORS_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean)
];

const io = new Server(server, {
  cors: {
    origin: CORS_ORIGINS,
    methods: ['GET', 'POST']
  }
});

// Modules that emit outside a request (agent runtime, importer) use this handle.
setIo(io);

// Behind a reverse proxy (Nginx, Cloudflare Tunnel) so req.protocol / req.ip are right.
app.set('trust proxy', true);

// Middleware
app.use(cors({ origin: CORS_ORIGINS }));
// Keep the raw bytes: the Meta webhook signature (X-Hub-Signature-256) is computed over them.
app.use(express.json({
  limit: '5mb',
  verify: (req, _res, buf) => { req.rawBody = buf; }
}));
app.use(express.urlencoded({ extended: true }));

// Static files for uploaded media
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}
// Knowledge source files are private (served to nobody; the importer reads them).
app.use('/uploads/knowledge', (_req, res) => res.status(404).end());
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

// Meta calls this directly — authenticated by the verify token / app-secret signature, not JWT
app.use('/api/whatsapp/webhook', whatsappWebhookRouter);

// OAuth redirect from an MCP provider (browser navigation, no JWT; bound by state).
app.use('/api/mcp/oauth', mcpCallbackRouter);

// Duitku payment callback: no JWT, verified by its HMAC signature + a status check.
app.use('/api/billing/duitku', billingCallbackRouter);

// Landing "Minta akses" form: public, rate-limited per IP, with a honeypot field.
app.post('/api/public/leads', async (req, res) => {
  const { status, body } = await submitPublicLead(req.body || {}, { ip: req.ip });
  res.status(status).json(body);
});

// The pre-Ops platform endpoints below stay for scripts and older clients.
// Once an owner has set up two-factor authentication they need the ops
// step-up token (X-Ops-Token) here too, like in /api/ops.
async function requireOpsStepUpIfEnrolled(req, res, next) {
  try {
    const check = await checkOpsToken(req.user.id, req.get('x-ops-token'));
    if (check.ok || check.code === 'OPS_MFA_ENROLL_REQUIRED') return next();
    return res.status(403).json({ error: 'Use the platform panel (/ops) for this', code: 'OPS_MFA_REQUIRED' });
  } catch (error) {
    return next(error);
  }
}

// Platform admin panel: operators (users with a platform role) + TOTP step-up (routes/ops.js).
app.use('/api/ops', requireAuth, requirePlatformRole(...PLATFORM_ROLES), opsRouter);

// All other /api routes require a valid token
app.use('/api/chats', requireAuth, chatAiRouter);
app.use('/api/chats', requireAuth, messagesRouter);
app.use('/api/broadcast', requireAuth, broadcastRouter);
app.use('/api/device', requireAuth, deviceRouter);
app.use('/api/dashboard', requireAuth, dashboardRouter);
app.use('/api/customers', requireAuth, customersRouter);
app.use('/api/pipelines', requireAuth, pipelineRouter);
app.use('/api/auto-responders', requireAuth, autoResponderRouter);
app.use('/api/chat-templates', requireAuth, chatTemplatesRouter);
// Schedule timezone for auto responder / AI chatbot pages; no credentials.
app.get('/api/ai-settings/public', requireAuth, async (req, res) => {
  const { timezone, apiKey, model } = await getAiSettings();
  res.json({ timezone, configured: Boolean(apiKey && model) });
});
// Platform-wide credentials and whole-DB backups: the platform owner only.
app.use('/api/ai-settings', requireAuth, requirePlatformRole('owner'), requireOpsStepUpIfEnrolled, aiSettingsRouter);
app.use('/api/ai-chatbots', requireAuth, aiChatbotsRouter);
app.use('/api/ai-knowledge-bases', requireAuth, aiKnowledgeBasesRouter);
app.use('/api/pipeline-scheduler', requireAuth, pipelineSchedulerRouter);
app.use('/api/backups', requireAuth, requirePlatformRole('owner'), requireOpsStepUpIfEnrolled, backupsRouter);
// What the browser needs to run Embedded Signup — no secrets, any signed-in user.
app.get('/api/wa-settings/public', requireAuth, async (req, res) => {
  const {
    appId, embeddedSignupConfigId, graphApiVersion, embeddedSignupReady, pagesLoginConfigId, pagesLoginReady, humanAgentEnabled
  } = await getPublicWaSettings();
  res.json({ appId, embeddedSignupConfigId, graphApiVersion, embeddedSignupReady, pagesLoginConfigId, pagesLoginReady, humanAgentEnabled });
});
app.use('/api/whatsapp-settings', requireAuth, requirePlatformRole('owner'), requireOpsStepUpIfEnrolled, waSettingsRouter);
app.use('/api/users', requireAuth, usersRouter);
app.use('/api/wa-templates', requireAuth, waTemplatesRouter);
// AI agents, connections, knowledge, Tanya AI
app.use('/api/agent-runs', requireAuth, agentRunsRouter);
app.use('/api/tool-approvals', requireAuth, approvalsRouter);
app.use('/api/assistant', requireAuth, assistantRouter);
app.use('/api/mcp', requireAuth, mcpRouter);
app.use('/api/knowledge', requireAuth, knowledgeRouter);
// Wallet, top-ups, invoices, feature locks, notifications. Its platform-owner
// routes (Duitku settings, manual top-ups) need the ops step-up once enrolled.
app.use('/api/billing/platform-settings', requireAuth, requirePlatformRole('owner'), requireOpsStepUpIfEnrolled);
app.use('/api/billing/platform', requireAuth, requirePlatformRole('owner'), requireOpsStepUpIfEnrolled);
app.use('/api/billing/topups/manual', requireAuth, requirePlatformRole('owner'), requireOpsStepUpIfEnrolled);
app.use('/api/billing', requireAuth, billingRouter);
// In-app announcement banners (Ops → Announcements) for the caller's workspace.
app.get('/api/announcements', requireAuth, async (req, res) => {
  res.json(await activeAnnouncements(req.user.workspaceId));
});

// Public Privacy Policy / Data Deletion pages (Meta App Review requires their URLs)
mountLegalPages(app);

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

// Errors thrown or rejected by route handlers (see asyncRoutes.js).
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = Number(err.status || err.statusCode) || 500;
  if (status >= 500) console.error(`[api] ${req.method} ${req.originalUrl}:`, err);
  return res.status(status).json({ error: status >= 500 ? 'Internal server error' : err.message, code: err.code || null });
});

// Require a valid token on the Socket.IO handshake
io.use(socketAuth);

// Socket.IO connection
io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);

  // Every event is emitted to a workspace room (see tenancy.js), never to everyone.
  const { workspaceId, platformRole } = socket.user;
  socket.join(workspaceRoom(workspaceId));
  if (platformRole === 'owner') socket.join(PLATFORM_ROOM);
  // A read-only support view ends with its session.
  const impersonationEnds = socket.user.impersonation?.expiresAt;
  if (impersonationEnds) {
    const timer = setTimeout(() => socket.disconnect(true), Math.max(0, impersonationEnds - Date.now()));
    timer.unref();
    socket.on('disconnect', () => clearTimeout(timer));
  }

  // Send current device list status
  socket.emit('device_list_updated', getAllDevicesState(workspaceId));

  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
  });
});

// PORT=0 picks a free port (used by scripts/smoke-tenancy.js).
const PORT = String(process.env.PORT ?? '').trim() !== '' ? Number(process.env.PORT) : 3001;

async function boot() {
  // Schema migrations (server/migrations), then — once, under a lock — the
  // legacy SQLite import and the boot data migrations (migrate.js).
  await initSchema();
  await withAdvisoryLock(BOOT_LOCK_KEY, async () => {
    await importLegacySqliteIfNeeded();
    await runMigrations();
  });

  // Load devices (chats/messages into memory) and verify their credentials.
  await initWhatsApp(io);
  await initBroadcasts(io);

  // Start pipeline auto-assignment scheduler (1h interval)
  startScheduler(io);
  startBackupScheduler();
  // Trial/grace transitions, daily channel meter, top-up reconciliation.
  if (String(process.env.BILLING_SCHEDULER || '').toLowerCase() !== 'off') startBillingScheduler();

  return new Promise((resolve) => {
    server.listen(PORT, () => {
      console.log(`Server running on port ${server.address().port}`);
      resolve(server.address().port);
    });
  });
}

const ready = boot();
ready.catch((error) => {
  if (error instanceof DatabaseConfigError) console.error(`[boot] ${error.message}`);
  else console.error('[boot] startup failed:', error);
  process.exit(1);
});

// Graceful shutdown — flush pending chat/message writes to PostgreSQL first.
let shuttingDown = false;
async function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[shutdown] received ${signal}, flushing pending writes...`);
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

module.exports = { app, server, io, ready };
