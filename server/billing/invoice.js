// Printable HTML invoice for a paid top-up (GET /api/billing/invoices/:topupId).
// Issued by the operator of this service (LEGAL_ENTITY_NAME / LEGAL_ADDRESS,
// the same values as the legal pages), from our own top-up record.
const { rupiah } = require('./account');

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(ms) {
  if (!ms) return '-';
  return new Date(ms).toLocaleString('en-GB', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' WIB';
}

function invoiceNumber(topup) {
  const day = new Date(topup.paidAt || topup.createdAt).toISOString().slice(0, 10).replace(/-/g, '');
  return `INV/${day}/${topup.merchantOrderId}`;
}

function renderInvoice({ topup, workspace, billedTo }) {
  const entity = escapeHtml(process.env.LEGAL_ENTITY_NAME || 'Zenhosta CRM');
  const address = escapeHtml(process.env.LEGAL_ADDRESS || '');
  const email = escapeHtml(process.env.LEGAL_CONTACT_EMAIL || '');
  const service = escapeHtml(process.env.LEGAL_SERVICE_NAME || 'Zenhosta CRM');
  const method = topup.paymentMethod === 'manual' ? 'Bank transfer (confirmed by the operator)' : `${topup.paymentName || topup.paymentMethod || 'Duitku'} via Duitku`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Invoice ${escapeHtml(invoiceNumber(topup))}</title>
<style>
  :root { color-scheme: light; }
  body { margin: 0; background: #f7f7f5; color: #1c1f1b; font: 14px/1.5 system-ui, -apple-system, 'Segoe UI', sans-serif; }
  .sheet { max-width: 720px; margin: 32px auto; background: #fff; border: 1px solid rgba(28,31,27,.12); border-radius: 12px; padding: 40px; }
  header { display: flex; justify-content: space-between; gap: 24px; flex-wrap: wrap; border-bottom: 1px solid rgba(28,31,27,.12); padding-bottom: 24px; }
  h1 { font-size: 22px; margin: 0 0 4px; letter-spacing: -0.01em; }
  .muted { color: #6f746b; }
  .paid { display: inline-block; padding: 2px 10px; border-radius: 6px; background: #e4f2ea; color: #0e6b47; font-weight: 600; font-size: 12px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin: 24px 0; }
  .label { font-size: 12px; color: #6f746b; margin-bottom: 2px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; font-variant-numeric: tabular-nums; }
  th, td { text-align: left; padding: 10px 0; border-bottom: 1px solid rgba(28,31,27,.08); }
  th:last-child, td:last-child { text-align: right; }
  tfoot td { font-weight: 600; border-bottom: 0; }
  .note { margin-top: 24px; font-size: 12px; color: #6f746b; }
  .actions { max-width: 720px; margin: 0 auto 32px; text-align: right; }
  button { font: inherit; padding: 8px 14px; border-radius: 8px; border: 1px solid rgba(28,31,27,.14); background: #fff; cursor: pointer; }
  @media print { body { background: #fff; } .sheet { border: 0; margin: 0; padding: 0; } .actions { display: none; } }
  @media (max-width: 600px) { .sheet { margin: 0; border-radius: 0; padding: 24px; } .grid { grid-template-columns: 1fr; } }
</style>
</head>
<body>
  <div class="sheet">
    <header>
      <div>
        <h1>Invoice</h1>
        <div class="muted">${escapeHtml(invoiceNumber(topup))}</div>
      </div>
      <div style="text-align:right">
        <strong>${entity}</strong>
        ${address ? `<div class="muted">${address}</div>` : ''}
        ${email ? `<div class="muted">${email}</div>` : ''}
      </div>
    </header>
    <div class="grid">
      <div>
        <div class="label">Billed to</div>
        <div><strong>${escapeHtml(workspace?.name || '')}</strong></div>
        ${billedTo ? `<div class="muted">${escapeHtml(billedTo)}</div>` : ''}
      </div>
      <div>
        <div class="label">Status</div>
        <div><span class="paid">Paid</span></div>
        <div class="label" style="margin-top:8px">Paid on</div>
        <div>${escapeHtml(formatDate(topup.paidAt))}</div>
      </div>
    </div>
    <table>
      <thead><tr><th>Description</th><th>Amount</th></tr></thead>
      <tbody>
        <tr><td>${service} balance top-up<br><span class="muted">Order ${escapeHtml(topup.merchantOrderId)}${topup.reference ? ` · Ref ${escapeHtml(topup.reference)}` : ''}</span></td><td>${escapeHtml(rupiah(topup.amount))}</td></tr>
      </tbody>
      <tfoot><tr><td>Total</td><td>${escapeHtml(rupiah(topup.amount))}</td></tr></tfoot>
    </table>
    <div class="note">
      Payment method: ${escapeHtml(method)}.<br>
      The balance is used for active channels and AI replies and does not expire while the account is active.
      WhatsApp message fees are billed by Meta directly to your business account and are not part of this invoice.
    </div>
  </div>
  <div class="actions"><button type="button" onclick="window.print()">Print or save as PDF</button></div>
</body>
</html>`;
}

module.exports = { renderInvoice, invoiceNumber, escapeHtml };
