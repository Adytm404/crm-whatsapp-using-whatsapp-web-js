import React, { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import api from '../services/api';
import { storeSessionUser } from '../services/impersonation';

const ProtectedRoute = ({ children }) => {
  const location = useLocation();
  const token = localStorage.getItem('auth_token');
  const [verifying, setVerifying] = useState(Boolean(token));
  const [valid, setValid] = useState(Boolean(token));

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await api.get('/auth/me');
        // Keep the stored user (role included) in step with the server.
        if (res.data?.user) storeSessionUser(res.data.user);
        if (!cancelled) setValid(true);
      } catch (err) {
        if (cancelled || err?.impersonationEnded) return;
        if (err?.response?.status === 401) {
          localStorage.removeItem('auth_token');
          localStorage.removeItem('auth_user');
          setValid(false);
        }
      } finally {
        if (!cancelled) setVerifying(false);
      }
    })();
    return () => { cancelled = true; };
  }, [token]);

  if (!token || !valid) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  if (verifying) {
    return (
      <div style={styles.center}>
        <div style={styles.spinner} />
      </div>
    );
  }

  return children;
};

const styles = {
  center: {
    position: 'fixed',
    inset: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'var(--bg-primary)'
  },
  spinner: {
    width: 28,
    height: 28,
    border: '3px solid var(--border-color)',
    borderTopColor: 'var(--brand-primary)',
    borderRadius: '50%',
    animation: 'spin 0.8s linear infinite'
  }
};

export default ProtectedRoute;
