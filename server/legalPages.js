// Public, server-rendered legal pages required by Meta App Review:
//   /privacy        — Privacy Policy URL
//   /data-deletion  — User data deletion instructions URL
// Operator details come from env so each deployment can show its own:
//   LEGAL_ENTITY_NAME, LEGAL_CONTACT_EMAIL, LEGAL_CONTACT_PHONE, LEGAL_ADDRESS, LEGAL_SERVICE_NAME
const UPDATED = '18 December 2026';

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function details() {
  return {
    entity: escapeHtml(process.env.LEGAL_ENTITY_NAME || 'the operator of this service'),
    email: escapeHtml(process.env.LEGAL_CONTACT_EMAIL || ''),
    phone: escapeHtml(process.env.LEGAL_CONTACT_PHONE || ''),
    address: escapeHtml(process.env.LEGAL_ADDRESS || ''),
    service: escapeHtml(process.env.LEGAL_SERVICE_NAME || 'WhatsApp CRM')
  };
}

function layout(title, body) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; color: #1f2937; line-height: 1.65; margin: 0; background: #f8fafc; }
  main { max-width: 760px; margin: 0 auto; padding: 2.5rem 1.25rem 4rem; background: #fff; min-height: 100vh; box-sizing: border-box; }
  h1 { font-size: 1.75rem; margin: 0 0 .25rem; }
  h2 { font-size: 1.15rem; margin: 2rem 0 .5rem; }
  .muted { color: #6b7280; font-size: .9rem; }
  a { color: #15803d; }
  li { margin-bottom: .35rem; }
</style>
</head>
<body><main>${body}</main></body>
</html>`;
}

function contactLine(email) {
  return email
    ? `email <a href="mailto:${email}">${email}</a>`
    : 'contact the business that invited you to this service';
}

function contactBlock({ entity, email, phone, address }) {
  return [
    `<strong>${entity}</strong>`,
    address,
    email ? `Email: <a href="mailto:${email}">${email}</a>` : '',
    phone ? `Phone / WhatsApp: ${phone}` : ''
  ].filter(Boolean).join('<br>');
}

function privacyPage() {
  const d = details();
  const { entity, email, service } = d;
  return layout(`Privacy Policy — ${service}`, `
<h1>Privacy Policy</h1>
<p class="muted">${service} · operated by ${entity} · last updated ${UPDATED}</p>

<p>${service} is a customer-relationship tool that lets businesses manage their WhatsApp Business conversations through the official WhatsApp Business Platform (Cloud API) provided by Meta. This policy explains what information the service processes, why, and the choices available to you.</p>

<h2>Who we are</h2>
<p>${entity} provides and operates ${service}. Businesses that connect their WhatsApp Business Account ("Business Customers") decide which conversations are handled here and act as the controllers of their customers' data; we process that data on their behalf.</p>

<h2>Information we process</h2>
<ul>
  <li><strong>Business account data</strong>: name, email and hashed password of staff users; the Business Customer's WhatsApp Business Account ID, phone number ID, display name and the access token Meta issues when the account is connected (through Embedded Signup or manually).</li>
  <li><strong>Conversation data</strong>: messages exchanged between a Business Customer and the people who contact them on WhatsApp — text, media files, timestamps, delivery and read statuses, and the sender's WhatsApp phone number, business-scoped user ID and profile name as delivered by Meta's webhook.</li>
  <li><strong>CRM data</strong> that staff add: pipeline stages, quick replies, auto-reply rules, AI chatbot settings and knowledge bases, and message templates submitted to Meta.</li>
  <li><strong>Technical logs</strong> such as IP addresses and error logs, kept for security and troubleshooting.</li>
</ul>

<h2>How we use it</h2>
<ul>
  <li>To deliver the service: show conversations, send the replies and template messages staff choose, run the auto-replies and AI chatbot the Business Customer configured, and report delivery status.</li>
  <li>To keep the service secure, prevent abuse and fix problems.</li>
</ul>
<p>We do not sell personal information and do not use conversation data for advertising.</p>

<h2>Sharing</h2>
<ul>
  <li><strong>Meta Platforms</strong>, to send and receive WhatsApp messages and manage templates through the WhatsApp Business Platform, under Meta's own terms and privacy policy.</li>
  <li><strong>AI providers</strong>, only when a Business Customer turns on the AI chatbot or AI pipeline features: the relevant message text and the business's knowledge base are sent to the AI provider that business configured to generate a reply or classification.</li>
  <li><strong>Infrastructure providers</strong> that host the service (servers and network/CDN), bound by confidentiality.</li>
  <li>Authorities, when required by law.</li>
</ul>

<h2>Retention</h2>
<p>Conversation and CRM data are kept while the Business Customer's account is active. When a Business Customer deletes a connected number from ${service}, its conversations, messages and settings are deleted. Backups roll over within the retention period configured for the deployment (by default 7 daily backups).</p>

<h2>Security</h2>
<p>Data is transmitted over HTTPS, webhooks from Meta are verified with a signature, staff accounts require authentication, and access tokens are stored server-side only and never shown back in the interface.</p>

<h2>Your rights and choices</h2>
<p>If you messaged a business that uses ${service}, contact that business first: they control your conversation data. You can also ${contactLine(email)} to request access, correction or deletion; see the <a href="/data-deletion">data deletion instructions</a>.</p>

<h2>Changes</h2>
<p>We will update this page when our practices change and revise the date above.</p>

<h2>Contact</h2>
<p>${contactBlock(d)}</p>
`);
}

function dataDeletionPage() {
  const d = details();
  const { entity, email, service } = d;
  return layout(`Data Deletion — ${service}`, `
<h1>Data Deletion Instructions</h1>
<p class="muted">${service} · operated by ${entity} · last updated ${UPDATED}</p>

<h2>Businesses using ${service}</h2>
<ol>
  <li>Sign in and open <strong>Settings → Devices</strong>.</li>
  <li>Click <strong>Disconnect</strong> on a number to remove its WhatsApp access token from ${service}, or the <strong>trash icon</strong> to delete the number together with all of its conversations, messages, auto-replies and chatbot settings.</li>
  <li>To close your whole account and delete every staff user and backup, ${contactLine(email)} from your account email. We complete the request within 30 days and confirm by email.</li>
</ol>
<p>You can also remove ${service}'s access from Meta's side: in Meta Business Settings open <strong>Integrations → Connected apps</strong> (or your WhatsApp Business Account's partner settings) and remove the app.</p>

<h2>People who messaged a business</h2>
<p>Conversation data belongs to the business you messaged. Ask that business to delete it. If you cannot reach them, ${contactLine(email)} with the WhatsApp number you used and the business name; we will forward the request and help complete it within 30 days.</p>

<h2>Contact</h2>
<p>${contactBlock(d)}</p>

<p>See also the <a href="/privacy">Privacy Policy</a>.</p>
`);
}

function mountLegalPages(app) {
  app.get('/privacy', (req, res) => res.type('html').send(privacyPage()));
  app.get('/data-deletion', (req, res) => res.type('html').send(dataDeletionPage()));
}

module.exports = { mountLegalPages };
