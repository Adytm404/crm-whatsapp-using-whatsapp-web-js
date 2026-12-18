// Billing hooks for the channel connect paths (whatsapp.js):
//   assertCanConnectChannel: a second channel of the same type needs balance
//     (the trial covers one channel of each type) -> 402 needs_deposit.
//   channelConnected: starts the trial on the first connected channel and
//     records the business identifiers for "one trial per business".
const { one } = require('../db');
const { checkEntitlement } = require('./entitlements');
const account = require('./account');

const CHANNEL_LABEL = { whatsapp: 'WhatsApp number', messenger: 'Facebook Page', instagram: 'Instagram account' };

async function assertCanConnectChannel(workspaceId, deviceId, channel) {
  if (!workspaceId) return;
  const row = await one(
    'SELECT COUNT(*) AS n FROM devices WHERE workspace_id = ? AND channel = ? AND id <> ? AND connected_at IS NOT NULL',
    [workspaceId, channel, deviceId]
  );
  if (!(Number(row?.n) > 0)) return;
  const decision = await checkEntitlement(workspaceId, 'extra_channel');
  if (decision.allowed) return;
  const label = CHANNEL_LABEL[channel] || 'channel';
  const message = decision.detail === 'trial_channel_limit'
    ? `The trial includes one ${label}. Top up to connect another one.`
    : `Connecting another ${label} needs a deposit.`;
  throw new account.BillingError(message, decision.reason === 'suspended' ? 423 : 402, decision.reason === 'suspended' ? 'WORKSPACE_SUSPENDED' : 'needs_deposit', { reason: decision.reason });
}

// Never throws: a connected channel must not be undone by a billing hiccup.
async function channelConnected(workspaceId, identity = {}) {
  if (!workspaceId) return null;
  try {
    return await account.claimTrial(workspaceId, identity, { reason: 'channel_connected' });
  } catch (error) {
    console.error(`[billing] trial claim after connecting a channel failed (${workspaceId}): ${error.message}`);
    return null;
  }
}

module.exports = { assertCanConnectChannel, channelConnected };
