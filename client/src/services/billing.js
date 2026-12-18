// Billing state shared by the whole app: GET /api/billing/status (state, trial,
// feature locks; balance for admins), refreshed on the socket events
// wallet_updated / entitlements_updated, plus the "needs deposit" dialog.
import { useSyncExternalStore } from 'react';
import api from './api';
import socket from './socket';

const REFRESH_DEBOUNCE_MS = 400;
const POLL_MS = 5 * 60 * 1000;

let state = { status: null, error: null };
const listeners = new Set();
let started = false;
let debounce = null;
let poll = null;

function emit() {
  for (const listener of listeners) listener();
}

export async function refreshBilling() {
  try {
    const res = await api.get('/billing/status');
    state = { status: res.data, error: null };
  } catch (error) {
    state = { ...state, error: error?.response?.data?.error || error?.message || 'Could not load billing' };
  }
  emit();
  return state.status;
}

function scheduleRefresh() {
  clearTimeout(debounce);
  debounce = setTimeout(refreshBilling, REFRESH_DEBOUNCE_MS);
}

function start() {
  if (started) return;
  started = true;
  refreshBilling();
  socket.on('wallet_updated', scheduleRefresh);
  socket.on('entitlements_updated', scheduleRefresh);
  socket.on('connect', scheduleRefresh);
  window.addEventListener('billing:locked', onLocked);
  poll = setInterval(refreshBilling, POLL_MS);
}

// On logout: forget the previous user's workspace.
export function resetBilling() {
  started = false;
  clearTimeout(debounce);
  clearInterval(poll);
  socket.off('wallet_updated', scheduleRefresh);
  socket.off('entitlements_updated', scheduleRefresh);
  socket.off('connect', scheduleRefresh);
  window.removeEventListener('billing:locked', onLocked);
  state = { status: null, error: null };
  dialog = null;
  emit();
}

function subscribe(listener) {
  start();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getState = () => state;

export function useBilling() {
  return useSyncExternalStore(subscribe, getState);
}

// can(feature): true until the status says otherwise (no lock flicker while loading).
export function useEntitlements() {
  const { status } = useBilling();
  const entitlements = status?.entitlements || {};
  return {
    status,
    entitlements,
    can: (feature) => entitlements[feature]?.allowed !== false,
    decision: (feature) => entitlements[feature] || null
  };
}

// ---------- "Needs deposit" dialog ----------

// For click handlers: guard() returns true (and opens the dialog) when the feature is locked.
export function useFeatureGate(feature) {
  const { can } = useEntitlements();
  const locked = !can(feature);
  return {
    locked,
    guard: () => {
      if (locked) openDepositDialog(feature);
      return locked;
    }
  };
}

let dialog = null; // { feature, message, code }

export function openDepositDialog(feature, { message = null, code = null } = {}) {
  dialog = { feature: feature || null, message, code };
  emit();
}

export function closeDepositDialog() {
  dialog = null;
  emit();
}

const getDialog = () => dialog;

export function useDepositDialog() {
  return useSyncExternalStore(subscribe, getDialog);
}

// Any 402 from a locked feature opens the dialog (api.js dispatches the event).
function onLocked(event) {
  const data = event?.detail || {};
  if (data.code !== 'needs_deposit' && data.code !== 'READ_ONLY') return;
  openDepositDialog(data.code === 'READ_ONLY' ? 'manual_send' : null, { message: data.error || null, code: data.code });
  scheduleRefresh();
}

// ---------- Formatting ----------

export function formatRupiah(value) {
  const n = Math.round(Number(value) || 0);
  return `${n < 0 ? '-' : ''}Rp${Math.abs(n).toLocaleString('id-ID')}`;
}

export const STATE_LABEL = {
  pending: 'Trial not started',
  trial: 'Trial',
  active: 'Active',
  grace: 'Grace period',
  readonly: 'Read-only',
  suspended: 'Suspended'
};

export const FEATURE_LABEL = {
  ai_reply: 'AI replies',
  assistant: 'Tanya AI',
  draft: 'AI drafts',
  knowledge_import: 'Knowledge import',
  mcp: 'Connections',
  auto_responder: 'Auto responder',
  broadcast: 'Broadcast',
  pipeline_ai: 'AI pipeline sorting',
  extra_channel: 'Another channel',
  manual_send: 'Replying from the inbox'
};
