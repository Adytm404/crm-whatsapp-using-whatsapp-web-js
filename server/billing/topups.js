// Top-ups: Duitku invoices (inquiry -> callback -> status check -> credit),
// the hourly reconciliation of pending invoices, and top-ups confirmed by hand
// by the platform operator. The balance only ever grows from a callback whose
// signature verified AND whose status check says paid (or from the
// reconciliation's status check), never from the return URL.
const crypto = require('crypto');
const { one, many, run, tx, jsonStringify } = require('../db');
const clock = require('./clock');
const account = require('./account');
const duitku = require('./duitku');
const { getBillingSettings } = require('./settings');
const { getRules } = require('./rules');
const bonus = require('./bonus');

const RECONCILE_WINDOW_MS = 48 * 60 * 60 * 1000;
const RECONCILE_EVERY_MS = 60 * 60 * 1000;
const MAX_OPEN_INVOICES = 10;
const PRODUCT_DETAILS = 'Top-up saldo Zenhosta CRM';

function rowToTopup(row, { includePaymentDetails = true } = {}) {
  if (!row) return null;
  const out = {
    id: row.id,
    workspaceId: row.workspace_id,
    amount: Number(row.amount_idr),
    fee: Number(row.fee_idr) || 0,
    merchantOrderId: row.merchant_order_id,
    reference: row.duitku_reference || null,
    paymentMethod: row.payment_method || null,
    paymentName: row.payment_name || null,
    status: row.status,
    environment: row.environment || null,
    note: row.note || null,
    promoCode: row.promo_code || null,
    createdAt: row.created_at,
    paidAt: row.paid_at || null,
    expiresAt: row.expires_at || null
  };
  if (includePaymentDetails && row.status === 'pending') {
    out.paymentUrl = row.payment_url || null;
    out.vaNumber = row.va_number || null;
    out.qrString = row.qr_string || null;
  }
  return out;
}

async function logEvent({ topupId = null, merchantOrderId = null, source, payload = null, verification = null, detail = null, ip = null }) {
  try {
    const row = await one(`
      INSERT INTO payment_events (topup_id, merchant_order_id, source, payload_json, verification, detail, remote_ip, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    [topupId, merchantOrderId, source, payload ? jsonStringify(payload) : null, verification, detail ? String(detail).slice(0, 500) : null, ip, clock.now()]);
    return row?.id || null;
  } catch (error) {
    console.error(`[billing] payment event not logged: ${error.message}`);
    return null;
  }
}

async function setEventVerification(id, verification, detail = null) {
  if (!id) return;
  await run('UPDATE payment_events SET verification = ?, detail = COALESCE(?, detail) WHERE id = ?', [verification, detail ? String(detail).slice(0, 500) : null, id]).catch(() => {});
}

function newMerchantOrderId(prefix = 'ZH') {
  const time = clock.now().toString(36).toUpperCase();
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${time}${rand}`;
}

async function minimumTopup(workspaceId) {
  const acc = await account.getAccount(workspaceId);
  const rules = await getRules();
  return { minimum: acc?.hasDeposited ? rules.minTopup : rules.minFirstTopup, first: !acc?.hasDeposited };
}

function parseAmount(value) {
  const amount = Number(String(value ?? '').replace(/[^\d]/g, ''));
  return Number.isSafeInteger(amount) ? amount : NaN;
}

async function validateAmount(workspaceId, value) {
  const amount = parseAmount(value);
  const { minimum: min, first } = await minimumTopup(workspaceId);
  if (!Number.isFinite(amount) || amount < min) {
    throw new account.BillingError(`The minimum ${first ? 'first deposit' : 'top-up'} is ${account.rupiah(min)}`, 400, 'AMOUNT_TOO_LOW', { minimum: min });
  }
  if (amount > account.MAX_TOPUP_IDR) {
    throw new account.BillingError(`The maximum top-up is ${account.rupiah(account.MAX_TOPUP_IDR)}`, 400, 'AMOUNT_TOO_HIGH');
  }
  return amount;
}

async function listPaymentMethods(workspaceId, amountInput) {
  const amount = await validateAmount(workspaceId, amountInput);
  const settings = await getBillingSettings({ withSecret: true });
  const methods = await duitku.getPaymentMethods(settings, amount);
  return { amount, methods };
}

// body: { amount, paymentMethod } -> topup with paymentUrl / vaNumber / qrString
async function createTopup({ workspace, user, amount: amountInput, paymentMethod, promoCode = null }) {
  const workspaceId = workspace.id;
  const amount = await validateAmount(workspaceId, amountInput);
  const promo = await bonus.validatePromoCode(promoCode);
  const method = String(paymentMethod || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{1,4}$/.test(method)) throw new account.BillingError('Choose a payment method', 400, 'VALIDATION');
  const settings = await getBillingSettings({ withSecret: true });
  if (!settings.configured) throw new duitku.DuitkuError('Online payment is not set up yet. Ask the platform operator.', { status: 503, code: 'PAYMENTS_NOT_CONFIGURED' });

  const open = await one("SELECT COUNT(*) AS n FROM topups WHERE workspace_id = ? AND status = 'pending' AND created_at > ?", [workspaceId, clock.now() - 24 * 60 * 60 * 1000]);
  if ((open?.n || 0) >= MAX_OPEN_INVOICES) throw new account.BillingError('Too many unpaid invoices. Pay or let one expire first.', 429, 'TOO_MANY_INVOICES');

  const methods = await duitku.getPaymentMethods(settings, amount);
  const chosen = methods.find((m) => m.paymentMethod.toUpperCase() === method);
  if (!chosen) throw new account.BillingError('This payment method is not available for this amount', 400, 'METHOD_UNAVAILABLE');

  const id = `tp_${crypto.randomUUID()}`;
  const merchantOrderId = newMerchantOrderId();
  const now = clock.now();
  const expiryMinutes = duitku.defaultExpiryMinutes(method);
  await run(`
    INSERT INTO topups (id, workspace_id, amount_idr, fee_idr, merchant_order_id, payment_method, payment_name, status, environment, created_by, created_at, expires_at, updated_at, promo_code)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)`,
  [id, workspaceId, amount, chosen.totalFee, merchantOrderId, method, chosen.paymentName, settings.environment, user?.email || user?.id || null, now, now + expiryMinutes * 60 * 1000, now, promo]);

  let inquiry;
  try {
    inquiry = await duitku.createInquiry(settings, {
      merchantOrderId,
      paymentAmount: amount,
      paymentMethod: method,
      productDetails: PRODUCT_DETAILS,
      email: user?.email || '',
      customerVaName: String(workspace.name || 'Zenhosta CRM').replace(/[^\w .-]/g, '').trim().slice(0, 20) || 'Zenhosta CRM',
      callbackUrl: settings.callbackUrl,
      returnUrl: settings.returnUrl,
      expiryPeriod: expiryMinutes,
      merchantUserInfo: workspaceId
    });
  } catch (error) {
    await run("UPDATE topups SET status = 'failed', updated_at = ? WHERE id = ?", [clock.now(), id]);
    await logEvent({ topupId: id, merchantOrderId, source: 'inquiry', payload: error.response || null, verification: 'failed', detail: error.message });
    throw error;
  }
  await logEvent({ topupId: id, merchantOrderId, source: 'inquiry', payload: inquiry.raw, verification: 'ok' });
  await run('UPDATE topups SET duitku_reference = ?, payment_url = ?, va_number = ?, qr_string = ?, updated_at = ? WHERE id = ?',
    [inquiry.reference, inquiry.paymentUrl, inquiry.vaNumber, inquiry.qrString, clock.now(), id]);
  return getTopup(workspaceId, id);
}

async function getTopup(workspaceId, id) {
  return rowToTopup(await one('SELECT * FROM topups WHERE id = ? AND workspace_id = ?', [String(id), workspaceId]));
}

async function getTopupByOrder(workspaceId, merchantOrderId) {
  return rowToTopup(await one('SELECT * FROM topups WHERE merchant_order_id = ? AND workspace_id = ?', [String(merchantOrderId), workspaceId]));
}

async function getTopupRow(id) {
  return one('SELECT * FROM topups WHERE id = ?', [String(id)]);
}

async function listTopups(workspaceId, { limit = 50 } = {}) {
  return (await many('SELECT * FROM topups WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?', [workspaceId, Math.min(200, Math.max(1, Number(limit) || 50))]))
    .map((row) => rowToTopup(row));
}

// Marks a top-up paid and credits the wallet, exactly once (topup row locked).
// -> { credited: true, topup } | { duplicate: true, topup }
async function creditTopup(topupId, { reference = null, actor = 'duitku', note = null } = {}) {
  const row = await getTopupRow(topupId);
  if (!row) throw new account.BillingError('Top-up not found', 404, 'NOT_FOUND');
  return account.withAccount(row.workspace_id, async (t, acc, effects) => {
    const locked = await t.one('SELECT * FROM topups WHERE id = ? FOR UPDATE', [topupId]);
    if (locked.status === 'paid') return { duplicate: true, topup: rowToTopup(locked) };
    const now = clock.now();
    await t.run("UPDATE topups SET status = 'paid', paid_at = ?, duitku_reference = COALESCE(?, duitku_reference), updated_at = ? WHERE id = ?",
      [now, reference, now, topupId]);
    await account.creditInTx(t, acc, effects, {
      type: 'topup', amount: Number(locked.amount_idr), refType: 'topup', refId: topupId,
      note: note || (locked.payment_method === 'manual' ? 'Manual top-up' : `Duitku ${locked.payment_name || locked.payment_method || ''}`.trim()), actor
    });
    // Bonus rules and promo code (Ops → Pricing), credited once with the top-up.
    const extra = await bonus.bonusForTopup(t, locked);
    if (extra.amount > 0) {
      await account.creditInTx(t, acc, effects, { type: 'bonus', amount: extra.amount, refType: 'topup_bonus', refId: topupId, note: extra.note, actor: 'system' });
    }
    const paid = rowToTopup({ ...locked, status: 'paid', paid_at: now, duitku_reference: reference || locked.duitku_reference });
    effects.topups.push(paid);
    await account.queueNotice(t, acc, effects, {
      kind: 'topup_paid', level: 'success', title: `Top-up of ${account.rupiah(locked.amount_idr)} received`,
      body: acc.state === 'trial'
        ? `Your balance is ${account.rupiah(acc.balance)}. Your trial keeps running; the balance is used once it ends (or past the trial quota).`
        : `Your balance is ${account.rupiah(acc.balance)}.`,
      link: '/billing', adminOnly: true, dedupeKey: `topup:${topupId}`
    });
    return { credited: true, topup: paid };
  });
}

async function markTopup(topupId, status, extra = {}) {
  const row = await getTopupRow(topupId);
  if (!row || row.status !== 'pending') return null;
  await run(`UPDATE topups SET status = ?, last_checked_at = COALESCE(?, last_checked_at), updated_at = ? WHERE id = ? AND status = 'pending'`,
    [status, extra.checkedAt || null, clock.now(), topupId]);
  const updated = rowToTopup({ ...row, status });
  require('../realtime').toWorkspace(row.workspace_id, 'topup_updated', { workspaceId: row.workspace_id, topup: updated });
  return updated;
}

// Status check + credit when Duitku says paid for exactly this amount.
async function confirmWithStatusCheck(row, settings, { eventId = null } = {}) {
  let status;
  try {
    status = await duitku.checkTransaction(settings, row.merchant_order_id);
  } catch (error) {
    await setEventVerification(eventId, 'status_check_failed', error.message);
    await logEvent({ topupId: row.id, merchantOrderId: row.merchant_order_id, source: 'status_check', payload: error.response || null, verification: 'error', detail: error.message });
    return { result: 'status_check_failed' };
  }
  const now = clock.now();
  await run('UPDATE topups SET last_checked_at = ? WHERE id = ?', [now, row.id]);
  const matches = status.statusCode === '00'
    && status.merchantOrderId === row.merchant_order_id
    && Number(status.amount) === Number(row.amount_idr);
  await logEvent({ topupId: row.id, merchantOrderId: row.merchant_order_id, source: 'status_check', payload: status.raw, verification: matches ? 'paid' : `status_${status.statusCode || 'unknown'}` });
  if (matches) {
    const credit = await creditTopup(row.id, { reference: status.reference || row.duitku_reference, actor: 'duitku' });
    await setEventVerification(eventId, credit.duplicate ? 'duplicate' : 'credited');
    return { result: credit.duplicate ? 'duplicate' : 'credited', topup: credit.topup };
  }
  if (status.statusCode === '02') {
    const expired = row.expires_at && now >= row.expires_at;
    await markTopup(row.id, expired ? 'expired' : 'failed', { checkedAt: now });
    await setEventVerification(eventId, 'not_paid', status.statusMessage);
    return { result: expired ? 'expired' : 'failed' };
  }
  await setEventVerification(eventId, 'status_mismatch', `status ${status.statusCode}, amount ${status.amount}, order ${status.merchantOrderId}`);
  return { result: 'status_mismatch' };
}

// POST /api/billing/duitku/callback (public, form-encoded).
// -> { httpStatus, result }: 400 for a bad signature, 200 for every verified call.
async function handleCallback(fields = {}, { ip = null } = {}) {
  const body = Object.fromEntries(Object.entries(fields || {}).map(([k, v]) => [k, Array.isArray(v) ? String(v[0]) : String(v ?? '')]));
  const merchantOrderId = body.merchantOrderId || null;
  const eventId = await logEvent({ merchantOrderId, source: 'callback', payload: body, verification: 'received', ip });
  const settings = await getBillingSettings({ withSecret: true });
  if (!settings.configured) {
    await setEventVerification(eventId, 'not_configured');
    return { httpStatus: 400, result: 'not_configured' };
  }
  if (!duitku.verifyCallbackSignature(body, settings.apiKey)) {
    await setEventVerification(eventId, 'bad_signature');
    return { httpStatus: 400, result: 'bad_signature' };
  }
  if (body.merchantCode !== settings.merchantCode) {
    await setEventVerification(eventId, 'merchant_mismatch');
    return { httpStatus: 200, result: 'merchant_mismatch' };
  }
  const row = merchantOrderId ? await one('SELECT * FROM topups WHERE merchant_order_id = ?', [merchantOrderId]) : null;
  if (!row) {
    await setEventVerification(eventId, 'not_found');
    return { httpStatus: 200, result: 'not_found' };
  }
  await run('UPDATE payment_events SET topup_id = ? WHERE id = ?', [row.id, eventId]).catch(() => {});
  if (Number(body.amount) !== Number(row.amount_idr)) {
    await setEventVerification(eventId, 'amount_mismatch', `callback ${body.amount}, invoice ${row.amount_idr}`);
    return { httpStatus: 200, result: 'amount_mismatch' };
  }
  if (row.status === 'paid') {
    await setEventVerification(eventId, 'duplicate');
    return { httpStatus: 200, result: 'duplicate' };
  }
  const outcome = await confirmWithStatusCheck(row, settings, { eventId });
  return { httpStatus: 200, result: outcome.result };
}

// Ops → Finance "Re-check with Duitku" for one pending invoice (the caller rate-limits).
async function recheckTopup(topupId) {
  const row = await getTopupRow(topupId);
  if (!row) throw new account.BillingError('Top-up not found', 404, 'NOT_FOUND');
  if (row.payment_method === 'manual') throw new account.BillingError('Manual top-ups are not checked with Duitku', 400, 'MANUAL_TOPUP');
  if (row.status !== 'pending') return { result: `already_${row.status}`, topup: rowToTopup(row, { includePaymentDetails: false }) };
  const settings = await getBillingSettings({ withSecret: true });
  if (!settings.configured) throw new duitku.DuitkuError('Duitku is not set up', { status: 503, code: 'PAYMENTS_NOT_CONFIGURED' });
  const outcome = await confirmWithStatusCheck(row, settings);
  return { result: outcome.result, topup: rowToTopup(await getTopupRow(topupId), { includePaymentDetails: false }) };
}

// Hourly: pending Duitku invoices younger than 48 h, each checked at most once
// an hour; expired after expires_at, and anything older than 48 h is closed.
async function reconcilePendingTopups({ force = false } = {}) {
  const settings = await getBillingSettings({ withSecret: true });
  const now = clock.now();
  const summary = { checked: 0, credited: 0, expired: 0, failed: 0 };
  const stale = await many("SELECT id FROM topups WHERE status = 'pending' AND payment_method <> 'manual' AND created_at <= ?", [now - RECONCILE_WINDOW_MS]);
  for (const row of stale) {
    if (await markTopup(row.id, 'expired')) summary.expired += 1;
  }
  if (!settings.configured) return summary;
  const due = await many(`
    SELECT * FROM topups
    WHERE status = 'pending' AND payment_method <> 'manual' AND created_at > ? AND (last_checked_at IS NULL OR last_checked_at <= ?)
    ORDER BY created_at ASC LIMIT 100`, [now - RECONCILE_WINDOW_MS, force ? now : now - RECONCILE_EVERY_MS]);
  for (const row of due) {
    summary.checked += 1;
    const outcome = await confirmWithStatusCheck(row, settings);
    if (outcome.result === 'credited') summary.credited += 1;
    else if (outcome.result === 'expired') summary.expired += 1;
    else if (outcome.result === 'failed') summary.failed += 1;
    else if (row.expires_at && now >= row.expires_at && outcome.result !== 'status_check_failed' && outcome.result !== 'duplicate') {
      if (await markTopup(row.id, 'expired', { checkedAt: now })) summary.expired += 1;
    }
  }
  return summary;
}

// Platform owner: a bank transfer confirmed by hand. Recorded as a paid top-up
// (so it gets an invoice) and a ledger 'topup' entry with the operator as actor.
async function manualTopup({ workspaceId, amount: amountInput, note, actor }) {
  const amount = parseAmount(amountInput);
  if (!Number.isFinite(amount) || amount <= 0) throw new account.BillingError('Amount must be a positive number of rupiah', 400, 'VALIDATION');
  if (amount > account.MAX_TOPUP_IDR) throw new account.BillingError(`The maximum top-up is ${account.rupiah(account.MAX_TOPUP_IDR)}`, 400, 'AMOUNT_TOO_HIGH');
  if (!await account.getAccount(workspaceId)) throw new account.BillingError('Workspace not found', 404, 'NOT_FOUND');
  const id = `tp_${crypto.randomUUID()}`;
  const now = clock.now();
  const cleanNote = String(note || '').trim().slice(0, 200) || null;
  await tx(async (t) => {
    await t.run(`
      INSERT INTO topups (id, workspace_id, amount_idr, fee_idr, merchant_order_id, payment_method, payment_name, status, created_by, note, created_at, updated_at)
      VALUES (?, ?, ?, 0, ?, 'manual', 'Manual transfer', 'pending', ?, ?, ?, ?)`,
    [id, workspaceId, amount, newMerchantOrderId('ZH-M'), actor || null, cleanNote, now, now]);
  });
  const credit = await creditTopup(id, { actor: actor || 'operator', note: cleanNote ? `Manual top-up: ${cleanNote}` : 'Manual top-up' });
  return credit.topup;
}

module.exports = {
  rowToTopup,
  validateAmount,
  minimumTopup,
  listPaymentMethods,
  createTopup,
  getTopup,
  getTopupByOrder,
  getTopupRow,
  listTopups,
  creditTopup,
  handleCallback,
  reconcilePendingTopups,
  manualTopup,
  recheckTopup,
  logEvent
};
