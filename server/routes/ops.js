// Platform admin panel API (/api/ops/*). Mounted in index.js behind
// requireAuth + requirePlatformRole(owner, support, finance, viewer). The MFA
// routes come first; every other route also needs the ops step-up token
// (requireOpsMfa) and its own role list. Every mutating call writes one
// operator_audit_log row (ops/audit.js).
//
// Roles (docs/plan-admin-panel.md section 1):
//   owner    everything
//   support  workspaces, trial, notes, password links, suspend, flags, leads,
//            impersonation, announcements
//   finance  top-ups, adjustments, refunds, reports
//   viewer   read only (dashboard, lists, reports)
const express = require('express');
const { requirePlatformRole } = require('../middleware/auth');
const { getWorkspace } = require('../tenancy');
const { findUserById, findUserByEmail } = require('../auth');
const { one, many, run } = require('../db');
const { writeAudit, listAudit } = require('../ops/audit');
const mfa = require('../ops/mfa');
const { getDashboard } = require('../ops/dashboard');
const workspaces = require('../ops/workspaces');
const finance = require('../ops/finance');
const flags = require('../ops/flags');
const leads = require('../ops/leads');
const { qualityReport } = require('../ops/quality');
const impersonation = require('../ops/impersonation');
const announcements = require('../ops/announcements');
const { createPasswordLink } = require('../ops/passwordReset');
const { listSystemEvents, recentInMemory } = require('../ops/systemLog');
const account = require('../billing/account');
const topups = require('../billing/topups');
const { getRules, saveRules } = require('../billing/rules');
const bonus = require('../billing/bonus');
const { getBillingSettings, publicSettings, saveBillingSettings } = require('../billing/settings');
const { renderInvoice } = require('../billing/invoice');
const { getSchedulerStatus } = require('../billing/scheduler');
const { getBackupSettings, listLocalBackups } = require('../backupManager');
const waSettingsRouter = require('./waSettings');
const aiSettingsRouter = require('./aiSettings');
const backupsRouter = require('./backups');

const ALL = ['owner', 'support', 'finance', 'viewer'];
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const allow = (...roles) => requirePlatformRole(...roles);

function sendError(res, error) {
  const status = Number(error.status || error.statusCode) || 500;
  if (status >= 500 && status !== 502 && status !== 503) console.error('[ops]', error);
  const body = { error: status >= 500 && status !== 502 && status !== 503 ? 'Internal server error' : error.message, code: error.code || null };
  if (error.retryAfterMs) body.retryAfterMs = error.retryAfterMs;
  if (error.flag) body.flag = error.flag;
  res.status(status).json(body);
}

// Wraps a handler: errors become JSON answers.
const handle = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    sendError(res, error);
  }
};

function requireReason(body, min = 5) {
  const reason = String(body?.reason || '').trim();
  if (reason.length < min) {
    const error = new Error(`A reason is required (at least ${min} characters)`);
    error.status = 400;
    error.code = 'REASON_REQUIRED';
    throw error;
  }
  return reason.slice(0, 1000);
}

async function requireWorkspace(id) {
  const workspace = await getWorkspace(id);
  if (!workspace) {
    const error = new Error('Workspace not found');
    error.status = 404;
    error.code = 'NOT_FOUND';
    throw error;
  }
  return workspace;
}

// Ops step-up: X-Ops-Token issued by POST /mfa/verify.
async function requireOpsMfa(req, res, next) {
  try {
    const check = await mfa.checkOpsToken(req.user.id, req.get('x-ops-token'));
    if (!check.ok) {
      return res.status(401).json({
        error: check.code === 'OPS_MFA_ENROLL_REQUIRED' ? 'Set up two-factor authentication to use the platform panel' : 'Enter your authenticator code to continue',
        code: check.code,
        enrolled: check.enrolled
      });
    }
    req.ops = { expiresAt: check.expiresAt };
    next();
  } catch (error) {
    next(error);
  }
}

// Mutations through a mounted legacy router (settings, backups) are audited once they succeed.
function auditMounted(prefix) {
  return (req, res, next) => {
    if (READ_METHODS.has(req.method)) return next();
    res.on('finish', () => {
      if (res.statusCode >= 400) return;
      const suffix = req.path && req.path !== '/' ? req.path.replace(/\//g, '.').replace(/\.+$/, '') : '';
      const payload = req.body && typeof req.body === 'object' && Object.keys(req.body).length ? req.body : (req.file ? { file: req.file.originalname, size: req.file.size } : null);
      writeAudit(req, { action: `${prefix}.${req.method.toLowerCase()}${suffix}`, payload, reason: req.body?.reason || null })
        .catch((error) => console.error('[ops] audit failed:', error.message));
    });
    next();
  };
}

const router = express.Router();

// ---------- MFA (before the step-up) ----------

router.get('/mfa/status', handle(async (req, res) => {
  const status = await mfa.getMfaStatus(req.user.id);
  const session = await mfa.checkOpsToken(req.user.id, req.get('x-ops-token'));
  res.json({
    user: { id: req.user.id, email: req.user.email, name: req.user.name },
    platformRole: req.user.platformRole,
    ...status,
    session: session.ok ? { valid: true, expiresAt: session.expiresAt } : { valid: false }
  });
}));

router.post('/mfa/enroll', handle(async (req, res) => {
  const enrollment = await mfa.startEnrollment(req.user.id);
  await writeAudit(req, { action: 'mfa.enroll_started', target: req.user.id });
  res.json(enrollment);
}));

router.post('/mfa/verify', handle(async (req, res) => {
  try {
    const result = await mfa.verifyCode(req.user.id, req.body?.code);
    await writeAudit(req, { action: result.enrolledNow ? 'mfa.enrolled' : 'mfa.verified', target: req.user.id });
    res.json(result);
  } catch (error) {
    if (error.code === 'MFA_INVALID_CODE' || error.code === 'MFA_LOCKED') {
      await writeAudit(req, { action: 'mfa.failed', target: req.user.id, payload: { code: error.code } }).catch(() => {});
    }
    throw error;
  }
}));

router.use(requireOpsMfa);

router.get('/session', (req, res) => {
  res.json({ user: { id: req.user.id, email: req.user.email, name: req.user.name }, platformRole: req.user.platformRole, expiresAt: req.ops.expiresAt });
});

// ---------- P1 Dashboard ----------

router.get('/dashboard', allow(...ALL), handle(async (req, res) => {
  res.json(await getDashboard());
}));

// ---------- P2/P3 Workspaces ----------

router.get('/workspaces', allow(...ALL), handle(async (req, res) => {
  res.json(await workspaces.listWorkspacesForOps(req.query));
}));

router.get('/workspaces/:id', allow(...ALL), handle(async (req, res) => {
  await requireWorkspace(req.params.id);
  const detail = await workspaces.getWorkspaceDetail(req.params.id);
  detail.impersonations = await impersonation.listImpersonations({ workspaceId: req.params.id, limit: 10 });
  detail.audit = await listAudit({ workspaceId: req.params.id, limit: 30 });
  res.json(detail);
}));

router.post('/workspaces/:id/notes', allow('owner', 'support'), handle(async (req, res) => {
  await requireWorkspace(req.params.id);
  const note = await workspaces.addNote(req.params.id, req.body?.body, req.user);
  await writeAudit(req, { action: 'workspace.note_added', workspaceId: req.params.id, target: String(note.id), payload: { length: note.body.length } });
  res.status(201).json(note);
}));

// ---------- P4 Actions ----------

router.post('/workspaces/:id/trial/extend', allow('owner', 'support'), handle(async (req, res) => {
  await requireWorkspace(req.params.id);
  const reason = requireReason(req.body);
  const result = await workspaces.extendTrial(req.params.id, req.body?.days);
  await writeAudit(req, { action: 'workspace.trial_extended', workspaceId: req.params.id, payload: { days: Number(req.body?.days), ...result }, reason });
  res.json(result);
}));

router.put('/workspaces/:id/trial/quota', allow('owner', 'support'), handle(async (req, res) => {
  await requireWorkspace(req.params.id);
  const reason = requireReason(req.body);
  const result = await workspaces.setTrialQuota(req.params.id, req.body?.quota || {});
  await writeAudit(req, { action: 'workspace.trial_quota_changed', workspaceId: req.params.id, payload: result, reason });
  res.json(result);
}));

const statusActions = {
  suspend: { to: 'suspended', from: ['active'], roles: ['owner', 'support'] },
  unsuspend: { to: 'active', from: ['suspended'], roles: ['owner', 'support'] },
  close: { to: 'closed', from: ['active', 'suspended'], roles: ['owner'] },
  reopen: { to: 'active', from: ['closed'], roles: ['owner'] }
};
for (const [action, spec] of Object.entries(statusActions)) {
  router.post(`/workspaces/:id/${action}`, allow(...spec.roles), handle(async (req, res) => {
    const workspace = await requireWorkspace(req.params.id);
    const reason = requireReason(req.body);
    if (!spec.from.includes(workspace.status)) {
      return res.status(409).json({ error: `The workspace is ${workspace.status}`, code: 'INVALID_STATE' });
    }
    const result = await workspaces.setWorkspaceStatus(req.params.id, spec.to);
    await writeAudit(req, { action: `workspace.${action}`, workspaceId: req.params.id, payload: result, reason });
    res.json(result);
  }));
}

// body: { userId } -> { link, expiresAt, delivered: false }. Never for platform operators.
router.post('/workspaces/:id/password-reset', allow('owner', 'support'), handle(async (req, res) => {
  await requireWorkspace(req.params.id);
  const user = await findUserById(req.body?.userId);
  if (!user || user.workspace_id !== req.params.id) return res.status(404).json({ error: 'User not found in this workspace', code: 'NOT_FOUND' });
  if (user.platform_role) return res.status(403).json({ error: 'Platform team accounts reset their own password', code: 'OPERATOR_ACCOUNT' });
  const link = await createPasswordLink(user.id, { purpose: 'reset', createdBy: req.user.email || req.user.id, req });
  await writeAudit(req, { action: 'workspace.password_link_created', workspaceId: req.params.id, target: user.email, payload: { userId: user.id, expiresAt: link.expiresAt }, reason: req.body?.reason || null });
  res.status(201).json(link);
}));

router.get('/workspaces/:id/export', allow('owner', 'support'), handle(async (req, res) => {
  await requireWorkspace(req.params.id);
  const { buffer, filename, counts } = await workspaces.exportWorkspace(req.params.id);
  await writeAudit(req, { action: 'workspace.exported', workspaceId: req.params.id, payload: { counts, bytes: buffer.length }, reason: req.query.reason || null });
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(buffer);
}));

// body: { enabled: true | false | null, reason }
router.put('/workspaces/:id/flags/:flag', allow('owner', 'support'), handle(async (req, res) => {
  await requireWorkspace(req.params.id);
  const reason = requireReason(req.body);
  const enabled = req.body?.enabled === null ? null : Boolean(req.body?.enabled);
  const rows = await flags.setFlag(req.params.id, req.params.flag, enabled, req.user.email || req.user.id);
  await writeAudit(req, { action: `workspace.flag_${enabled === null ? 'reset' : enabled ? 'on' : 'off'}`, workspaceId: req.params.id, target: req.params.flag, payload: { flag: req.params.flag, enabled }, reason });
  require('../realtime').toWorkspace(req.params.id, 'entitlements_updated', { workspaceId: req.params.id, state: null });
  res.json(rows);
}));

// body: { key: 'metaPaymentMethod', done }
router.put('/workspaces/:id/onboarding', allow('owner', 'support'), handle(async (req, res) => {
  await requireWorkspace(req.params.id);
  const result = await workspaces.setOnboardingItem(req.params.id, req.body?.key, req.body?.done);
  await writeAudit(req, { action: 'workspace.onboarding_updated', workspaceId: req.params.id, payload: { key: req.body?.key, done: Boolean(req.body?.done) } });
  res.json(result);
}));

// ---------- P11 Impersonation ----------

router.post('/workspaces/:id/impersonate', allow('owner', 'support'), handle(async (req, res) => {
  const workspace = await requireWorkspace(req.params.id);
  const reason = requireReason(req.body);
  const { session, token } = await impersonation.startImpersonation({ operator: req.user, workspace, reason, ip: req.ip });
  await writeAudit(req, { action: 'workspace.impersonation_started', workspaceId: workspace.id, target: session.id, payload: { expiresAt: session.expiresAt }, reason });
  res.status(201).json({ session, token });
}));

router.get('/impersonations', allow('owner', 'support'), handle(async (req, res) => {
  res.json(await impersonation.listImpersonations({ workspaceId: req.query.workspaceId || null }));
}));

router.post('/impersonations/:id/end', allow('owner', 'support'), handle(async (req, res) => {
  const session = await impersonation.endImpersonation(req.params.id, req.user.platformRole === 'owner' ? null : req.user.id);
  await writeAudit(req, { action: 'workspace.impersonation_ended', workspaceId: session.workspaceId, target: session.id });
  res.json(session);
}));

// ---------- P5/P6/P7 Finance ----------

const FINANCE_READ = ['owner', 'finance', 'viewer'];
const FINANCE_WRITE = ['owner', 'finance'];

router.get('/finance/topups', allow(...FINANCE_READ), handle(async (req, res) => {
  res.json(await finance.listAllTopups(req.query));
}));

router.get('/finance/payment-events', allow(...FINANCE_READ), handle(async (req, res) => {
  res.json(await finance.listPaymentEvents({ ...req.query, problems: req.query.problems === '1' || req.query.problems === 'true' }));
}));

router.post('/finance/topups/:id/recheck', allow(...FINANCE_WRITE), handle(async (req, res) => {
  const result = await finance.recheckTopupStatus(req.params.id);
  await writeAudit(req, { action: 'finance.topup_rechecked', workspaceId: result.topup?.workspaceId || null, target: req.params.id, payload: { result: result.result } });
  res.json(result);
}));

// body: { workspaceId, amount, note } (note = proof: bank, sender, transfer reference)
router.post('/finance/topups/manual', allow(...FINANCE_WRITE), handle(async (req, res) => {
  const workspace = await requireWorkspace(req.body?.workspaceId);
  const note = String(req.body?.note || '').trim();
  if (note.length < 5) return res.status(400).json({ error: 'Describe the proof of payment (bank, sender, reference)', code: 'REASON_REQUIRED' });
  const topup = await topups.manualTopup({ workspaceId: workspace.id, amount: req.body?.amount, note, actor: req.user.email || req.user.id });
  await writeAudit(req, { action: 'finance.manual_topup', workspaceId: workspace.id, target: topup.id, payload: { amount: topup.amount, merchantOrderId: topup.merchantOrderId }, reason: note });
  res.status(201).json(topup);
}));

for (const kind of ['adjustment', 'refund']) {
  router.post(`/finance/${kind}s`, allow(...FINANCE_WRITE), handle(async (req, res) => {
    const reason = requireReason(req.body);
    const outcome = await finance.requestMoneyAction({ kind, workspaceId: String(req.body?.workspaceId || ''), amount: req.body?.amount, reason, user: req.user });
    await writeAudit(req, {
      action: outcome.pending ? `finance.${kind}_requested` : `finance.${kind}_applied`,
      workspaceId: String(req.body?.workspaceId),
      target: outcome.pending ? outcome.approval.id : String(outcome.result.ledgerId),
      payload: { amount: req.body?.amount, threshold: outcome.threshold, ...(outcome.result || {}) },
      reason
    });
    res.status(outcome.pending ? 202 : 201).json(outcome);
  }));
}

router.get('/finance/approvals', allow(...FINANCE_READ), handle(async (req, res) => {
  res.json(await finance.listApprovals({ status: req.query.status || null }));
}));

router.post('/finance/approvals/:id/approve', allow('owner'), handle(async (req, res) => {
  const decided = await finance.decideApproval(req.params.id, {
    approve: true, user: req.user, note: req.body?.note,
    onDecided: (t, approval) => writeAudit(req, { action: `finance.${approval.kind}_approved`, workspaceId: approval.workspaceId, target: approval.id, payload: { amount: approval.amount, ledgerId: approval.ledgerId, requestedBy: approval.requestedByEmail }, reason: req.body?.note || approval.reason }, t)
  });
  res.json(decided);
}));

// Owners reject; the requester (owner or finance) may cancel their own request.
router.post('/finance/approvals/:id/reject', allow(...FINANCE_WRITE), handle(async (req, res) => {
  const approval = await finance.getApproval(req.params.id);
  if (!approval) return res.status(404).json({ error: 'Approval not found', code: 'NOT_FOUND' });
  if (req.user.platformRole !== 'owner' && approval.requestedBy !== req.user.id) {
    return res.status(403).json({ error: 'Only an owner can reject this request', code: 'PLATFORM_ONLY' });
  }
  const decided = await finance.decideApproval(req.params.id, {
    approve: false, user: req.user, note: req.body?.note,
    onDecided: (t, a) => writeAudit(req, { action: `finance.${a.kind}_${a.status}`, workspaceId: a.workspaceId, target: a.id, payload: { amount: a.amount }, reason: req.body?.note || null }, t)
  });
  res.json(decided);
}));

function currentMonth() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
}

router.get('/finance/report', allow(...FINANCE_READ), handle(async (req, res) => {
  res.json(await finance.monthlyReport(req.query.month || currentMonth()));
}));

router.get('/finance/report.csv', allow(...FINANCE_READ), handle(async (req, res) => {
  const report = await finance.monthlyReport(req.query.month || currentMonth());
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="zenhosta-report-${report.month}.csv"`);
  res.send(finance.reportCsv(report));
}));

router.get('/finance/invoices', allow(...FINANCE_READ), handle(async (req, res) => {
  res.json(await finance.listInvoices({ month: req.query.month || null }));
}));

router.get('/finance/invoices/:topupId', allow(...FINANCE_READ), handle(async (req, res) => {
  const row = await topups.getTopupRow(req.params.topupId);
  if (!row || row.status !== 'paid') return res.status(404).json({ error: 'Invoice not found', code: 'NOT_FOUND' });
  const topup = topups.rowToTopup(row, { includePaymentDetails: false });
  const workspace = await getWorkspace(row.workspace_id);
  const admin = await one("SELECT email FROM users WHERE workspace_id = ? AND role = 'admin' ORDER BY created_at ASC LIMIT 1", [row.workspace_id]);
  res.type('html').set('Cache-Control', 'no-store').send(renderInvoice({ topup, workspace, billedTo: admin?.email || '' }));
}));

// ---------- P8 Prices and rules ----------

router.get('/pricing', allow(...ALL), handle(async (req, res) => {
  const history = (await many('SELECT id, meter, unit_price_idr, effective_from, created_at FROM prices ORDER BY meter ASC, effective_from DESC'))
    .map((r) => ({ id: Number(r.id), meter: r.meter, unitPrice: Number(r.unit_price_idr), effectiveFrom: Number(r.effective_from), createdAt: r.created_at || null }));
  res.json({
    now: Date.now(),
    meters: account.METERS,
    prices: await account.currentPrices(),
    history,
    rules: await getRules(),
    bonusRules: await bonus.listBonusRules(),
    promoCodes: await bonus.listPromoCodes()
  });
}));

// body: { meter, unitPrice, effectiveFrom? (ms or ISO; default now), reason }
router.post('/pricing/prices', allow('owner'), handle(async (req, res) => {
  const reason = requireReason(req.body);
  const meter = String(req.body?.meter || '');
  if (!account.METERS.includes(meter)) return res.status(400).json({ error: 'Unknown meter', code: 'VALIDATION' });
  const unitPrice = Number(req.body?.unitPrice);
  if (!Number.isInteger(unitPrice) || unitPrice < 0 || unitPrice > 10000000) return res.status(400).json({ error: 'Price must be a whole number of rupiah', code: 'VALIDATION' });
  const raw = req.body?.effectiveFrom;
  const effectiveFrom = raw ? (Number.isFinite(Number(raw)) ? Number(raw) : Date.parse(raw)) : Date.now();
  if (!Number.isFinite(effectiveFrom)) return res.status(400).json({ error: 'Effective date is not valid', code: 'VALIDATION' });
  if (effectiveFrom < Date.now() - 5 * 60 * 1000) return res.status(400).json({ error: 'A price cannot start in the past (history is kept as it was)', code: 'VALIDATION' });
  const before = await account.unitPrice(meter, effectiveFrom);
  try {
    await run('INSERT INTO prices (meter, unit_price_idr, effective_from, created_at) VALUES (?, ?, ?, ?)', [meter, unitPrice, effectiveFrom, Date.now()]);
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'A price for this meter already starts at that moment', code: 'CONFLICT' });
    throw error;
  }
  account.clearPriceCache();
  await writeAudit(req, { action: 'pricing.price_added', target: meter, payload: { meter, before, unitPrice, effectiveFrom }, reason });
  res.status(201).json({ meter, unitPrice, effectiveFrom, previous: before });
}));

router.put('/pricing/rules', allow('owner'), handle(async (req, res) => {
  const reason = requireReason(req.body);
  const before = await getRules();
  const { reason: _omit, ...input } = req.body || {};
  const rules = await saveRules(input, req.user.email || req.user.id);
  await writeAudit(req, { action: 'pricing.rules_changed', payload: { before, after: rules }, reason });
  res.json(rules);
}));

router.post('/pricing/bonus-rules', allow('owner'), handle(async (req, res) => {
  const rule = await bonus.saveBonusRule(req.body || {}, req.user.email || req.user.id);
  await writeAudit(req, { action: 'pricing.bonus_rule_added', target: String(rule.id), payload: rule, reason: req.body?.reason || null });
  res.status(201).json(rule);
}));

router.put('/pricing/bonus-rules/:id', allow('owner'), handle(async (req, res) => {
  const rule = await bonus.saveBonusRule(req.body || {}, req.user.email || req.user.id, req.params.id);
  await writeAudit(req, { action: 'pricing.bonus_rule_changed', target: String(rule.id), payload: rule, reason: req.body?.reason || null });
  res.json(rule);
}));

router.delete('/pricing/bonus-rules/:id', allow('owner'), handle(async (req, res) => {
  const removed = await bonus.deleteBonusRule(req.params.id);
  if (!removed) return res.status(404).json({ error: 'Bonus rule not found', code: 'NOT_FOUND' });
  await writeAudit(req, { action: 'pricing.bonus_rule_removed', target: req.params.id });
  res.json({ ok: true });
}));

router.post('/pricing/promo-codes', allow('owner'), handle(async (req, res) => {
  const promo = await bonus.savePromoCode(req.body || {}, req.user.email || req.user.id, { create: true });
  await writeAudit(req, { action: 'pricing.promo_added', target: promo.code, payload: promo, reason: req.body?.reason || null });
  res.status(201).json(promo);
}));

router.put('/pricing/promo-codes/:code', allow('owner'), handle(async (req, res) => {
  const promo = await bonus.savePromoCode({ ...(req.body || {}), code: req.params.code }, req.user.email || req.user.id);
  await writeAudit(req, { action: 'pricing.promo_changed', target: promo.code, payload: promo, reason: req.body?.reason || null });
  res.json(promo);
}));

// ---------- P9 Leads ----------

router.get('/leads', allow('owner', 'support', 'viewer'), handle(async (req, res) => {
  res.json(await leads.listLeads(req.query));
}));

router.post('/leads', allow('owner', 'support'), handle(async (req, res) => {
  const lead = await leads.createLead({ source: 'team', ...(req.body || {}) });
  await writeAudit(req, { action: 'lead.created', target: lead.id, payload: { business: lead.business, source: lead.source } });
  res.status(201).json(lead);
}));

router.put('/leads/:id', allow('owner', 'support'), handle(async (req, res) => {
  const lead = await leads.updateLead(req.params.id, req.body || {});
  await writeAudit(req, { action: 'lead.updated', target: lead.id, workspaceId: lead.workspaceId, payload: { status: lead.status } });
  res.json(lead);
}));

router.post('/leads/:id/convert', allow('owner', 'support'), handle(async (req, res) => {
  const result = await leads.convertLead(req.params.id, req.body || {}, { actor: req.user.email || req.user.id, req });
  await writeAudit(req, { action: 'lead.converted', workspaceId: result.workspace.id, target: result.lead.id, payload: { adminEmail: result.user.email } });
  res.status(201).json(result);
}));

// ---------- P10 Quality ----------

router.get('/quality', allow('owner', 'support', 'viewer'), handle(async (req, res) => {
  res.json(await qualityReport());
}));

// ---------- P14 Announcements ----------

router.get('/announcements', allow('owner', 'support', 'viewer'), handle(async (req, res) => {
  res.json(await announcements.listAnnouncements());
}));

router.post('/announcements', allow('owner', 'support'), handle(async (req, res) => {
  const a = await announcements.createAnnouncement(req.body || {}, req.user.email || req.user.id);
  await writeAudit(req, { action: 'announcement.created', target: a.id, payload: { title: a.title, audience: a.audience, workspaces: a.workspaceIds.length } });
  res.status(201).json(a);
}));

router.put('/announcements/:id', allow('owner', 'support'), handle(async (req, res) => {
  const a = await announcements.updateAnnouncement(req.params.id, req.body || {});
  await writeAudit(req, { action: 'announcement.updated', target: a.id, payload: { title: a.title, audience: a.audience } });
  res.json(a);
}));

router.delete('/announcements/:id', allow('owner', 'support'), handle(async (req, res) => {
  if (!await announcements.deleteAnnouncement(req.params.id)) return res.status(404).json({ error: 'Announcement not found', code: 'NOT_FOUND' });
  await writeAudit(req, { action: 'announcement.deleted', target: req.params.id });
  res.json({ ok: true });
}));

// ---------- P12 Platform settings (owner) ----------

router.use('/settings/whatsapp', allow('owner'), auditMounted('settings.whatsapp'), waSettingsRouter);
router.use('/settings/ai', allow('owner'), auditMounted('settings.ai'), aiSettingsRouter);

router.get('/settings/payments', allow('owner'), handle(async (req, res) => {
  res.json(publicSettings(await getBillingSettings()));
}));

router.put('/settings/payments', allow('owner'), handle(async (req, res) => {
  const settings = publicSettings(await saveBillingSettings(req.body || {}));
  await writeAudit(req, { action: 'settings.payments.put', payload: req.body || {} });
  res.json(settings);
}));

// Legal / company details come from the environment (LEGAL_* variables), read-only here.
router.get('/settings/legal', allow('owner'), (req, res) => {
  res.json({
    source: 'environment',
    entityName: process.env.LEGAL_ENTITY_NAME || '',
    serviceName: process.env.LEGAL_SERVICE_NAME || '',
    contactEmail: process.env.LEGAL_CONTACT_EMAIL || '',
    contactPhone: process.env.LEGAL_CONTACT_PHONE || '',
    address: process.env.LEGAL_ADDRESS || ''
  });
});

// ---------- P13 System (owner) ----------

router.get('/system', allow('owner'), handle(async (req, res) => {
  const migrations = await many('SELECT version, name, applied_at FROM schema_migrations ORDER BY version');
  const backup = await getBackupSettings();
  let pkg = {};
  try { pkg = require('../package.json'); } catch { /* not shipped */ }
  res.json({
    version: process.env.APP_VERSION || pkg.version || null,
    commit: process.env.GIT_COMMIT || process.env.SOURCE_COMMIT || null,
    node: process.version,
    uptimeSeconds: Math.round(process.uptime()),
    startedAt: Date.now() - Math.round(process.uptime() * 1000),
    memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    migrations: migrations.map((m) => ({ version: m.version, name: m.name, appliedAt: m.applied_at })),
    jobs: {
      billing: getSchedulerStatus(),
      pipeline: require('../pipelineScheduler').getGlobalStatus(),
      backup: { enabled: Boolean(backup.localEnabled), scheduleTime: backup.scheduleTime, timezone: backup.timezone, lastRunAt: backup.lastLocalBackupAt || null, files: listLocalBackups().length }
    },
    errors: await listSystemEvents({ limit: Number(req.query.limit) || 100, source: req.query.source || null }),
    recent: recentInMemory().slice(0, 20)
  });
}));

router.post('/system/jobs/reconcile', allow('owner'), handle(async (req, res) => {
  const summary = await topups.reconcilePendingTopups();
  await writeAudit(req, { action: 'system.reconcile_run', payload: summary });
  res.json(summary);
}));

router.use('/system/backups', allow('owner'), auditMounted('system.backups'), backupsRouter);

// ---------- P15 Team and audit (owner) ----------

async function listOperators() {
  const rows = await many(`
    SELECT u.id, u.email, u.name, u.platform_role, u.totp_enabled, u.totp_enabled_at, u.workspace_id, w.name AS workspace_name, u.created_at
    FROM users u LEFT JOIN workspaces w ON w.id = u.workspace_id WHERE u.platform_role IS NOT NULL ORDER BY u.created_at ASC`);
  return rows.map((r) => ({
    id: r.id, email: r.email, name: r.name || null, platformRole: r.platform_role, mfaEnrolled: r.totp_enabled === 1,
    mfaEnrolledAt: r.totp_enabled_at || null, workspaceId: r.workspace_id, workspaceName: r.workspace_name || null, createdAt: r.created_at
  }));
}

router.get('/team', allow('owner'), handle(async (req, res) => {
  res.json(await listOperators());
}));

// body: { userId | email, platformRole: owner|support|finance|viewer|null, reason }
router.put('/team/role', allow('owner'), handle(async (req, res) => {
  const reason = requireReason(req.body);
  const target = req.body?.userId ? await findUserById(req.body.userId) : await findUserByEmail(String(req.body?.email || '').trim().toLowerCase());
  if (!target) return res.status(404).json({ error: 'No account with that e-mail. The person signs up (or is added to a workspace) first.', code: 'NOT_FOUND' });
  const role = req.body?.platformRole === null || req.body?.platformRole === '' ? null : String(req.body?.platformRole);
  if (role !== null && !ALL.includes(role)) return res.status(400).json({ error: 'Role must be owner, support, finance or viewer', code: 'VALIDATION' });
  if (target.platform_role === 'owner' && role !== 'owner') {
    const owners = await one("SELECT COUNT(*) AS n FROM users WHERE platform_role = 'owner'");
    if (Number(owners?.n) <= 1) return res.status(409).json({ error: 'At least one owner must remain', code: 'LAST_OWNER' });
  }
  await run('UPDATE users SET platform_role = ?, ops_epoch = ops_epoch + 1, updated_at = ? WHERE id = ?', [role, Date.now(), target.id]);
  await writeAudit(req, { action: 'team.role_changed', workspaceId: target.workspace_id, target: target.email, payload: { userId: target.id, before: target.platform_role || null, after: role }, reason });
  res.json(await listOperators());
}));

router.post('/team/:userId/reset-mfa', allow('owner'), handle(async (req, res) => {
  const reason = requireReason(req.body);
  const target = await findUserById(req.params.userId);
  if (!target || !target.platform_role) return res.status(404).json({ error: 'Operator not found', code: 'NOT_FOUND' });
  await mfa.resetMfa(target.id);
  await writeAudit(req, { action: 'team.mfa_reset', target: target.email, payload: { userId: target.id }, reason });
  res.json(await listOperators());
}));

router.get('/audit', allow('owner'), handle(async (req, res) => {
  res.json(await listAudit(req.query));
}));

module.exports = { router, requireOpsMfa };
