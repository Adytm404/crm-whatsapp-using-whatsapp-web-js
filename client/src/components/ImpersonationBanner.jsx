import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { getImpersonation, clearImpersonation } from '../services/impersonation';
import { nowMs } from '../utils/clock';
import '../styles/impersonation.css';

// Top banner while an operator looks at a workspace through Ops (read-only,
// 30 minutes). Exit ends the session on the server and returns to Ops.
const ImpersonationBanner = () => {
  const view = getImpersonation();
  const [now, setNow] = useState(nowMs);
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    if (!view) return undefined;
    const timer = setInterval(() => setNow(nowMs()), 15000);
    let hide = null;
    const onBlocked = () => {
      setBlocked(true);
      clearTimeout(hide);
      hide = setTimeout(() => setBlocked(false), 4000);
    };
    window.addEventListener('impersonation:blocked', onBlocked);
    return () => {
      clearInterval(timer);
      clearTimeout(hide);
      window.removeEventListener('impersonation:blocked', onBlocked);
    };
  }, [view]);

  if (!view) return null;
  const minutes = Math.max(0, Math.ceil((Number(view.expiresAt) - now) / 60000));

  const exit = async () => {
    try {
      await axios.post(`/api/ops/impersonations/${encodeURIComponent(view.id)}/end`, null, {
        headers: {
          Authorization: `Bearer ${localStorage.getItem('auth_token') || ''}`,
          'X-Ops-Token': sessionStorage.getItem('ops_token') || ''
        }
      });
    } catch {
      // The view expires on its own; leaving is what matters.
    }
    clearImpersonation();
    window.location.href = `/ops/workspaces/${encodeURIComponent(view.workspaceId)}`;
  };

  return (
    <div className="ops-imp-banner" role="status">
      <span>
        Viewing as <b>{view.workspaceName || 'workspace'}</b> (read-only) · {minutes > 0 ? `ends in ${minutes} min` : 'ending'}
      </span>
      {blocked && <span className="ops-imp-banner__note">Changes are blocked in this view.</span>}
      <button type="button" onClick={exit}>Exit</button>
    </div>
  );
};

export default ImpersonationBanner;
