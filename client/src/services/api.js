import axios from 'axios';
import { authToken, getImpersonation, clearImpersonation } from './impersonation';

const api = axios.create({
  baseURL: '/api',
  headers: {
    'Content-Type': 'application/json'
  }
});

api.interceptors.request.use((config) => {
  const token = authToken();
  if (token) {
    config.headers = config.headers || {};
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (err) => {
    // A locked feature (billing): the app shell opens the "needs deposit" dialog.
    if (err?.response?.status === 402 && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('billing:locked', { detail: err.response.data || {} }));
    }
    // Read-only support view: a change was refused, or the view ended.
    if (err?.response?.status === 403 && err.response.data?.code === 'IMPERSONATION_READ_ONLY' && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('impersonation:blocked'));
    }
    const view = getImpersonation();
    if (err?.response?.status === 401 && view) {
      clearImpersonation();
      err.impersonationEnded = true;
      if (typeof window !== 'undefined') window.location.href = `/ops/workspaces/${encodeURIComponent(view.workspaceId || '')}`;
      return Promise.reject(err);
    }
    if (err?.response?.status === 401) {
      localStorage.removeItem('auth_token');
      localStorage.removeItem('auth_user');
      if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
        window.location.href = '/login';
      }
    }
    return Promise.reject(err);
  }
);

export default api;
