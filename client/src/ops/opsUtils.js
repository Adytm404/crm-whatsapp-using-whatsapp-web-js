// Helpers shared by the Ops pages (no components here: see ui.jsx).
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import opsApi, { errorText } from './opsApi';

export const OpsContext = createContext({ role: null, isMobile: false, openMenu: () => {}, user: null });

export function useOps() {
  return useContext(OpsContext);
}

// Mirrors the server's role checks (routes/ops.js); the server stays the authority.
const PERMISSIONS = {
  workspaceActions: ['owner', 'support'],
  closeWorkspace: ['owner'],
  financeRead: ['owner', 'finance', 'viewer'],
  financeWrite: ['owner', 'finance'],
  approve: ['owner'],
  pricingWrite: ['owner'],
  leadsRead: ['owner', 'support', 'viewer'],
  leadsWrite: ['owner', 'support'],
  quality: ['owner', 'support', 'viewer'],
  announcementsRead: ['owner', 'support', 'viewer'],
  announcementsWrite: ['owner', 'support'],
  settings: ['owner'],
  system: ['owner'],
  team: ['owner']
};

export function can(role, permission) {
  return Boolean(role && PERMISSIONS[permission]?.includes(role));
}

export const ROLE_LABEL = { owner: 'Owner', support: 'Support', finance: 'Finance', viewer: 'Viewer' };

export function formatRupiah(value) {
  const n = Math.round(Number(value) || 0);
  return `${n < 0 ? '-' : ''}Rp${Math.abs(n).toLocaleString('id-ID')}`;
}

export function formatNumber(value) {
  return (Number(value) || 0).toLocaleString('id-ID');
}

export function formatDate(ts, withTime = true) {
  if (!ts) return '—';
  return new Date(Number(ts)).toLocaleString('en-GB', withTime
    ? { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }
    : { day: 'numeric', month: 'short', year: 'numeric' });
}

export function sentence(text) {
  const value = String(text || '').replace(/_/g, ' ');
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : '';
}

// GET helper: { data, error, loaded, reload }. State is only set after the request.
export function useOpsData(path, params) {
  const key = JSON.stringify(params || {});
  const [state, setState] = useState({ data: null, error: null, loaded: false });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!path) return undefined;
    let cancelled = false;
    opsApi.get(path, { params: JSON.parse(key) })
      .then((res) => { if (!cancelled) setState({ data: res.data, error: null, loaded: true }); })
      .catch((err) => { if (!cancelled) setState((prev) => ({ ...prev, error: errorText(err, 'Could not load this'), loaded: true })); });
    return () => { cancelled = true; };
  }, [path, key, version]);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { ...state, reload };
}

export function downloadBlob(blob, filename) {
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
}

export function filenameFrom(res, fallback) {
  const match = String(res.headers?.['content-disposition'] || '').match(/filename="?([^";]+)"?/i);
  return match?.[1] || fallback;
}
