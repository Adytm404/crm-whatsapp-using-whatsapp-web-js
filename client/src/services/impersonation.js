// Read-only support view (Ops → Workspaces → View as). The view token lives in
// sessionStorage, so it only affects this browser tab; the operator's own
// sign-in (localStorage auth_token) stays untouched underneath.
const KEY = 'imp_session';
const USER_KEY = 'imp_user';

export function getImpersonation() {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) || 'null');
  } catch {
    return null;
  }
}

export function isImpersonating() {
  return Boolean(getImpersonation()?.token);
}

// session: { id, workspaceId, workspaceName, expiresAt }
export function beginImpersonation(token, session) {
  sessionStorage.setItem(KEY, JSON.stringify({ token, ...session }));
  sessionStorage.removeItem(USER_KEY);
}

export function clearImpersonation() {
  sessionStorage.removeItem(KEY);
  sessionStorage.removeItem(USER_KEY);
}

// The token the customer app sends: the view token while a view is open.
export function authToken() {
  return getImpersonation()?.token || localStorage.getItem('auth_token');
}

export function storeSessionUser(user) {
  if (isImpersonating()) sessionStorage.setItem(USER_KEY, JSON.stringify(user));
  else localStorage.setItem('auth_user', JSON.stringify(user));
}

export function impersonatedUser() {
  if (!isImpersonating()) return null;
  try {
    return JSON.parse(sessionStorage.getItem(USER_KEY) || 'null');
  } catch {
    return null;
  }
}
