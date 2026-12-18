// API client for /api/ops: the operator's own sign-in (never a support-view
// token) plus the ops step-up token from the TOTP check (sessionStorage, this
// tab only, 8 hours at most).
import axios from 'axios';

const OPS_KEY = 'ops_token';

export function getOpsToken() {
  return sessionStorage.getItem(OPS_KEY);
}

export function setOpsToken(token) {
  if (token) sessionStorage.setItem(OPS_KEY, token);
  else sessionStorage.removeItem(OPS_KEY);
}

const opsApi = axios.create({ baseURL: '/api/ops' });

opsApi.interceptors.request.use((config) => {
  config.headers = config.headers || {};
  const token = localStorage.getItem('auth_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  const ops = getOpsToken();
  if (ops) config.headers['X-Ops-Token'] = ops;
  return config;
});

opsApi.interceptors.response.use(
  (res) => res,
  (err) => {
    const status = err?.response?.status;
    const code = err?.response?.data?.code;
    if (status === 401 && String(code || '').startsWith('OPS_MFA')) {
      // The step-up expired or was revoked: show the code screen again.
      setOpsToken(null);
      window.dispatchEvent(new CustomEvent('ops:mfa-required'));
    } else if (status === 401) {
      localStorage.removeItem('auth_token');
      localStorage.removeItem('auth_user');
      setOpsToken(null);
      window.location.href = '/login';
    }
    return Promise.reject(err);
  }
);

export function errorText(error, fallback = 'Something went wrong') {
  return error?.response?.data?.error || error?.message || fallback;
}

export default opsApi;
