// Duitku API client (docs.duitku.com/api/en, signature version 2: every
// signature is HMAC-SHA256 in lowercase hex, keyed with the project API key).
//
//   getPaymentMethods  POST .../merchant/paymentmethod/getpaymentmethod
//                      signature = HMAC(merchantcode + amount + datetime)
//   createInquiry      POST .../merchant/v2/inquiry (paymentMethod chosen first)
//                      signature = HMAC(merchantCode + merchantOrderId + paymentAmount + email + paymentMethod)
//   checkTransaction   POST .../merchant/transactionStatus
//                      signature = HMAC(merchantCode + merchantOrderId)
//   callback (in)      signature = HMAC(merchantCode + amount + merchantOrderId + reference + paymentCode + resultCode + publisherOrderId)
//
// The status check is rate limited by Duitku: call it on a callback and from
// the low-frequency reconciliation job only.
const crypto = require('crypto');

const BASE_URLS = {
  sandbox: 'https://sandbox.duitku.com/webapi/api/merchant',
  production: 'https://passport.duitku.com/webapi/api/merchant'
};
const REQUEST_TIMEOUT_MS = 20000;

// Default expiry per method (minutes). QRIS and OVO are short-lived at Duitku.
const QRIS_METHODS = new Set(['SP', 'NQ', 'GQ', 'SQ', 'DQ', 'LQ', 'IQ']);
function defaultExpiryMinutes(paymentMethod) {
  const code = String(paymentMethod || '').toUpperCase();
  if (QRIS_METHODS.has(code)) return 10;
  if (code === 'OV') return 10;
  return 1440;
}

class DuitkuError extends Error {
  constructor(message, { status = 502, code = 'DUITKU_ERROR', response = null } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.response = response;
  }
}

function hmac(value, apiKey) {
  return crypto.createHmac('sha256', String(apiKey)).update(String(value), 'utf8').digest('hex');
}

function safeEqualHex(a, b) {
  const left = Buffer.from(String(a || '').toLowerCase(), 'utf8');
  const right = Buffer.from(String(b || '').toLowerCase(), 'utf8');
  if (left.length !== right.length || left.length === 0) return false;
  return crypto.timingSafeEqual(left, right);
}

const s = (v) => (v === undefined || v === null ? '' : String(v));

function paymentMethodSignature({ merchantCode, amount, datetime }, apiKey) {
  return hmac(`${s(merchantCode)}${s(amount)}${s(datetime)}`, apiKey);
}

function inquirySignature({ merchantCode, merchantOrderId, paymentAmount, email, paymentMethod }, apiKey) {
  return hmac(`${s(merchantCode)}${s(merchantOrderId)}${s(paymentAmount)}${s(email)}${s(paymentMethod)}`, apiKey);
}

function statusSignature({ merchantCode, merchantOrderId }, apiKey) {
  return hmac(`${s(merchantCode)}${s(merchantOrderId)}`, apiKey);
}

// Callback fields exactly as Duitku posted them (strings).
function callbackSignature(fields, apiKey) {
  return hmac(
    `${s(fields.merchantCode)}${s(fields.amount)}${s(fields.merchantOrderId)}${s(fields.reference)}${s(fields.paymentCode)}${s(fields.resultCode)}${s(fields.publisherOrderId)}`,
    apiKey
  );
}

function verifyCallbackSignature(fields, apiKey) {
  if (!apiKey || !fields?.signature) return false;
  return safeEqualHex(callbackSignature(fields, apiKey), fields.signature);
}

// 'YYYY-MM-DD HH:mm:ss' in Jakarta time (what getpaymentmethod expects).
function duitkuDatetime(ms = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date(ms));
  const get = (type) => parts.find((p) => p.type === type)?.value || '00';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`;
}

function baseUrl(settings) {
  return BASE_URLS[settings.environment] || BASE_URLS.sandbox;
}

function assertConfigured(settings) {
  if (!settings?.merchantCode || !settings?.apiKey) {
    throw new DuitkuError('Online payment is not set up yet. Ask the platform operator.', { status: 503, code: 'PAYMENTS_NOT_CONFIGURED' });
  }
}

async function postJson(url, body) {
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
  } catch (error) {
    throw new DuitkuError(`Duitku could not be reached: ${error.message}`);
  }
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text.slice(0, 500) }; }
  if (!response.ok) {
    const message = data?.Message || data?.message || data?.statusMessage || data?.responseMessage || `HTTP ${response.status}`;
    throw new DuitkuError(`Duitku refused the request: ${message}`, { response: data });
  }
  return data || {};
}

// -> [{ paymentMethod, paymentName, paymentImage, totalFee }]
async function getPaymentMethods(settings, amount, { at = Date.now() } = {}) {
  assertConfigured(settings);
  const datetime = duitkuDatetime(at);
  const body = {
    merchantcode: settings.merchantCode,
    amount: Math.round(amount),
    datetime,
    signature: paymentMethodSignature({ merchantCode: settings.merchantCode, amount: Math.round(amount), datetime }, settings.apiKey)
  };
  const data = await postJson(`${baseUrl(settings)}/paymentmethod/getpaymentmethod`, body);
  if (data.responseCode && data.responseCode !== '00') {
    throw new DuitkuError(`Duitku: ${data.responseMessage || data.responseCode}`, { response: data });
  }
  return (Array.isArray(data.paymentFee) ? data.paymentFee : []).map((m) => ({
    paymentMethod: String(m.paymentMethod || ''),
    paymentName: String(m.paymentName || m.paymentMethod || ''),
    paymentImage: m.paymentImage ? String(m.paymentImage) : null,
    totalFee: Math.round(Number(m.totalFee) || 0)
  })).filter((m) => m.paymentMethod);
}

// input: { merchantOrderId, paymentAmount, paymentMethod, productDetails, email, customerVaName,
//          callbackUrl, returnUrl, expiryPeriod, phoneNumber?, merchantUserInfo? }
async function createInquiry(settings, input) {
  assertConfigured(settings);
  const body = {
    merchantCode: settings.merchantCode,
    paymentAmount: Math.round(input.paymentAmount),
    paymentMethod: input.paymentMethod,
    merchantOrderId: input.merchantOrderId,
    productDetails: input.productDetails,
    email: input.email,
    customerVaName: input.customerVaName,
    callbackUrl: input.callbackUrl,
    returnUrl: input.returnUrl,
    expiryPeriod: input.expiryPeriod,
    signatureVersion: '2'
  };
  if (input.phoneNumber) body.phoneNumber = input.phoneNumber;
  if (input.merchantUserInfo) body.merchantUserInfo = input.merchantUserInfo;
  body.signature = inquirySignature(body, settings.apiKey);
  const data = await postJson(`${baseUrl(settings)}/v2/inquiry`, body);
  if (data.statusCode !== '00') {
    throw new DuitkuError(`Duitku: ${data.statusMessage || data.Message || 'the payment request failed'}`, { response: data });
  }
  return {
    reference: data.reference ? String(data.reference) : null,
    paymentUrl: data.paymentUrl || null,
    vaNumber: data.vaNumber || null,
    qrString: data.qrString || null,
    amount: Math.round(Number(data.amount) || input.paymentAmount),
    raw: data
  };
}

// -> { merchantOrderId, reference, amount, fee, statusCode ('00' paid, '01' in process, '02' failed/expired), statusMessage, raw }
async function checkTransaction(settings, merchantOrderId) {
  assertConfigured(settings);
  const body = {
    merchantCode: settings.merchantCode,
    merchantOrderId,
    signature: statusSignature({ merchantCode: settings.merchantCode, merchantOrderId }, settings.apiKey)
  };
  const data = await postJson(`${baseUrl(settings)}/transactionStatus`, body);
  return {
    merchantOrderId: data.merchantOrderId ? String(data.merchantOrderId) : null,
    reference: data.reference ? String(data.reference) : null,
    amount: Math.round(Number(data.amount) || 0),
    fee: Math.round(Number(data.fee) || 0),
    statusCode: data.statusCode ? String(data.statusCode) : null,
    statusMessage: data.statusMessage || null,
    raw: data
  };
}

module.exports = {
  BASE_URLS,
  DuitkuError,
  hmac,
  safeEqualHex,
  paymentMethodSignature,
  inquirySignature,
  statusSignature,
  callbackSignature,
  verifyCallbackSignature,
  duitkuDatetime,
  defaultExpiryMinutes,
  getPaymentMethods,
  createInquiry,
  checkTransaction
};
