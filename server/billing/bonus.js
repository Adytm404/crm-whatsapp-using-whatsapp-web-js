// Top-up bonus rules and promo codes (Ops → Pricing). Both are credited as a
// ledger 'bonus' entry together with the paid top-up (topups.creditTopup), in
// the same transaction, so a top-up earns its bonus exactly once.
const { one, many, run } = require('../db');
const clock = require('./clock');

class PromoError extends Error {
  constructor(message, status = 400, code = 'PROMO_INVALID') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function cleanCode(value) {
  return String(value || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
}

function rowToPromo(row) {
  if (!row) return null;
  return {
    code: row.code,
    kind: row.kind,
    value: Number(row.value),
    maxUses: row.max_uses === null ? null : Number(row.max_uses),
    usedCount: Number(row.used_count) || 0,
    expiresAt: row.expires_at || null,
    active: row.active === 1,
    note: row.note || null,
    createdBy: row.created_by || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at || null
  };
}

function promoUsable(promo, now = clock.now()) {
  if (!promo || !promo.active) return false;
  if (promo.expiresAt && now >= promo.expiresAt) return false;
  if (promo.maxUses !== null && promo.usedCount >= promo.maxUses) return false;
  return true;
}

// For createTopup: the code must exist and still be usable. Returns the clean code or null.
async function validatePromoCode(input) {
  const code = cleanCode(input);
  if (!code) return null;
  const promo = rowToPromo(await one('SELECT * FROM promo_codes WHERE code = ?', [code]));
  if (!promoUsable(promo)) throw new PromoError('This promo code is not valid');
  return code;
}

function promoBonus(promo, amount) {
  if (!promo) return 0;
  if (promo.kind === 'percent') return Math.floor((amount * Math.min(100, Math.max(0, promo.value))) / 100);
  return Math.max(0, promo.value);
}

function rowToRule(row) {
  return {
    id: Number(row.id),
    minAmount: Number(row.min_amount_idr),
    bonusPercent: row.bonus_percent === null ? null : Number(row.bonus_percent),
    bonusAmount: row.bonus_amount_idr === null ? null : Number(row.bonus_amount_idr),
    active: row.active === 1,
    startsAt: row.starts_at || null,
    endsAt: row.ends_at || null,
    note: row.note || null,
    createdBy: row.created_by || null,
    createdAt: row.created_at
  };
}

function ruleBonus(rule, amount) {
  return (rule.bonusAmount || 0) + Math.floor((amount * (rule.bonusPercent || 0)) / 100);
}

// Inside the credit transaction: the bonus for this top-up row (promo use counted here).
async function bonusForTopup(t, topupRow) {
  const amount = Number(topupRow.amount_idr) || 0;
  const now = clock.now();
  const parts = [];
  let total = 0;
  const rules = (await t.many(`
    SELECT * FROM topup_bonus_rules
    WHERE active = 1 AND min_amount_idr <= ? AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at > ?)`,
  [amount, now, now])).map(rowToRule);
  const best = rules.reduce((top, rule) => (!top || ruleBonus(rule, amount) > ruleBonus(top, amount) ? rule : top), null);
  if (best && ruleBonus(best, amount) > 0) {
    total += ruleBonus(best, amount);
    parts.push(`top-up bonus from ${best.minAmount}`);
  }
  if (topupRow.promo_code) {
    const promo = rowToPromo(await t.one('SELECT * FROM promo_codes WHERE code = ? FOR UPDATE', [topupRow.promo_code]));
    if (promoUsable(promo, now)) {
      const value = promoBonus(promo, amount);
      if (value > 0) {
        await t.run('UPDATE promo_codes SET used_count = used_count + 1, updated_at = ? WHERE code = ?', [now, promo.code]);
        total += value;
        parts.push(`promo ${promo.code}`);
      }
    }
  }
  return { amount: total, note: parts.length ? `Bonus: ${parts.join(', ')}` : null };
}

// ---------- Ops CRUD ----------

async function listPromoCodes() {
  return (await many('SELECT * FROM promo_codes ORDER BY created_at DESC')).map(rowToPromo);
}

async function savePromoCode(input = {}, actor = null, { create = false } = {}) {
  const code = cleanCode(input.code);
  if (!code || code.length < 3) throw new PromoError('Code must be 3-32 letters, digits, - or _', 400, 'VALIDATION');
  const kind = input.kind === 'percent' ? 'percent' : 'amount';
  const value = Number(input.value);
  if (!Number.isInteger(value) || value <= 0 || (kind === 'percent' && value > 100) || value > 100000000) {
    throw new PromoError(kind === 'percent' ? 'Percent must be 1-100' : 'Bonus amount must be a positive number of rupiah', 400, 'VALIDATION');
  }
  const maxUses = input.maxUses === null || input.maxUses === undefined || input.maxUses === '' ? null : Number(input.maxUses);
  if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1)) throw new PromoError('Max uses must be a positive whole number', 400, 'VALIDATION');
  const expiresAt = input.expiresAt ? Number(input.expiresAt) || Date.parse(input.expiresAt) : null;
  if (input.expiresAt && !Number.isFinite(expiresAt)) throw new PromoError('Expiry date is not valid', 400, 'VALIDATION');
  const now = Date.now();
  const existing = await one('SELECT code FROM promo_codes WHERE code = ?', [code]);
  if (create && existing) throw new PromoError('This code already exists', 409, 'CONFLICT');
  if (!create && !existing) throw new PromoError('Promo code not found', 404, 'NOT_FOUND');
  await run(`
    INSERT INTO promo_codes (code, kind, value, max_uses, expires_at, active, note, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (code) DO UPDATE SET kind = EXCLUDED.kind, value = EXCLUDED.value, max_uses = EXCLUDED.max_uses,
      expires_at = EXCLUDED.expires_at, active = EXCLUDED.active, note = EXCLUDED.note, updated_at = EXCLUDED.updated_at`,
  [code, kind, value, maxUses, expiresAt, input.active === false ? 0 : 1, String(input.note || '').trim().slice(0, 200) || null, actor, now, now]);
  return rowToPromo(await one('SELECT * FROM promo_codes WHERE code = ?', [code]));
}

async function listBonusRules() {
  return (await many('SELECT * FROM topup_bonus_rules ORDER BY min_amount_idr ASC, id ASC')).map(rowToRule);
}

async function saveBonusRule(input = {}, actor = null, id = null) {
  const minAmount = Number(input.minAmount);
  if (!Number.isInteger(minAmount) || minAmount < 0) throw new PromoError('Minimum top-up must be a whole number of rupiah', 400, 'VALIDATION');
  const bonusPercent = input.bonusPercent === '' || input.bonusPercent === null || input.bonusPercent === undefined ? null : Number(input.bonusPercent);
  const bonusAmount = input.bonusAmount === '' || input.bonusAmount === null || input.bonusAmount === undefined ? null : Number(input.bonusAmount);
  if (bonusPercent !== null && (!Number.isInteger(bonusPercent) || bonusPercent < 0 || bonusPercent > 100)) throw new PromoError('Bonus percent must be 0-100', 400, 'VALIDATION');
  if (bonusAmount !== null && (!Number.isInteger(bonusAmount) || bonusAmount < 0)) throw new PromoError('Bonus amount must be a whole number of rupiah', 400, 'VALIDATION');
  if (!bonusPercent && !bonusAmount) throw new PromoError('Give a bonus percent or a bonus amount', 400, 'VALIDATION');
  const startsAt = input.startsAt ? Number(input.startsAt) || Date.parse(input.startsAt) : null;
  const endsAt = input.endsAt ? Number(input.endsAt) || Date.parse(input.endsAt) : null;
  const note = String(input.note || '').trim().slice(0, 200) || null;
  const active = input.active === false ? 0 : 1;
  if (id) {
    const result = await run(`UPDATE topup_bonus_rules SET min_amount_idr = ?, bonus_percent = ?, bonus_amount_idr = ?, active = ?, starts_at = ?, ends_at = ?, note = ? WHERE id = ?`,
      [minAmount, bonusPercent, bonusAmount, active, startsAt, endsAt, note, Number(id)]);
    if (!result.rowCount) throw new PromoError('Bonus rule not found', 404, 'NOT_FOUND');
    return rowToRule(await one('SELECT * FROM topup_bonus_rules WHERE id = ?', [Number(id)]));
  }
  const row = await one(`
    INSERT INTO topup_bonus_rules (min_amount_idr, bonus_percent, bonus_amount_idr, active, starts_at, ends_at, note, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`, [minAmount, bonusPercent, bonusAmount, active, startsAt, endsAt, note, actor, Date.now()]);
  return rowToRule(row);
}

async function deleteBonusRule(id) {
  return (await run('DELETE FROM topup_bonus_rules WHERE id = ?', [Number(id)])).rowCount > 0;
}

module.exports = {
  PromoError,
  cleanCode,
  validatePromoCode,
  bonusForTopup,
  listPromoCodes,
  savePromoCode,
  listBonusRules,
  saveBonusRule,
  deleteBonusRule
};
