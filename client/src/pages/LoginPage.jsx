import React, { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { BsWhatsapp, BsEye, BsEyeSlash } from 'react-icons/bs';
import api from '../services/api';
import socket from '../services/socket';

const LoginPage = () => {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (localStorage.getItem('auth_token')) {
    return <Navigate to="/dashboard" replace />;
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!email.trim() || !password) {
      setError('Email dan password wajib diisi');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.post('/auth/login', { email: email.trim().toLowerCase(), password });
      const { token, user } = res.data || {};
      if (!token) {
        setError('Login gagal: token tidak diterima');
        return;
      }
      localStorage.setItem('auth_token', token);
      localStorage.setItem('auth_user', JSON.stringify(user || {}));
      socket.disconnect();
      socket.connect();
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(err?.response?.data?.error || 'Login gagal. Coba lagi.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={styles.page}>
      <div style={styles.card} className="card">
        <div style={styles.brand}>
          <div style={styles.brandIcon}>
            <BsWhatsapp size={28} />
          </div>
          <div>
            <h1 style={styles.brandTitle}>CRM Whatsapp</h1>
            <p style={styles.brandSubtitle}>Masuk untuk melanjutkan ke dashboard</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} style={styles.form}>
          <div className="input-group">
            <label className="input-label" htmlFor="login-email">Email</label>
            <input
              id="login-email"
              className="input-field"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@nyandrive.id"
              autoFocus
            />
          </div>

          <div className="input-group">
            <label className="input-label" htmlFor="login-password">Password</label>
            <div style={styles.passwordWrap}>
              <input
                id="login-password"
                className="input-field"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                style={{ flex: 1, paddingRight: '2.75rem' }}
                placeholder="••••••••"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                style={styles.eyeBtn}
                aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
              >
                {showPassword ? <BsEyeSlash size={16} /> : <BsEye size={16} />}
              </button>
            </div>
          </div>

          {error ? <div style={styles.errorBox}>{error}</div> : null}

          <button
            type="submit"
            className="btn btn-primary"
            disabled={submitting}
            style={{ width: '100%', marginTop: '0.5rem' }}
          >
            {submitting ? 'Memproses...' : 'Masuk'}
          </button>

          {import.meta.env.DEV ? (
            <div style={styles.devHint}>
              <strong>Dev mode:</strong> default seed <code>admin@nyandrive.id</code> / <code>admin123</code>
            </div>
          ) : null}
        </form>
      </div>
    </div>
  );
};

const styles = {
  page: {
    minHeight: '100vh',
    width: '100vw',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '1.5rem',
    background: 'linear-gradient(135deg, #f0fdf4 0%, #ecfdf5 100%)'
  },
  card: {
    width: '100%',
    maxWidth: '400px',
    padding: '2rem',
    display: 'flex',
    flexDirection: 'column',
    gap: '1.5rem'
  },
  brand: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.875rem'
  },
  brandIcon: {
    width: 48,
    height: 48,
    borderRadius: 12,
    background: 'var(--brand-primary)',
    color: 'white',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  brandTitle: {
    margin: 0,
    fontSize: '1.25rem'
  },
  brandSubtitle: {
    margin: 0,
    fontSize: '0.85rem',
    color: 'var(--text-secondary)'
  },
  form: {
    display: 'flex',
    flexDirection: 'column'
  },
  passwordWrap: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center'
  },
  eyeBtn: {
    position: 'absolute',
    right: 8,
    border: 'none',
    background: 'transparent',
    color: 'var(--text-muted)',
    cursor: 'pointer',
    padding: '0.5rem',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center'
  },
  errorBox: {
    background: '#fef2f2',
    color: '#b91c1c',
    border: '1px solid #fecaca',
    borderRadius: 8,
    padding: '0.625rem 0.875rem',
    fontSize: '0.85rem',
    marginBottom: '0.5rem'
  },
  devHint: {
    marginTop: '1rem',
    fontSize: '0.75rem',
    color: 'var(--text-muted)',
    background: 'var(--bg-secondary)',
    borderRadius: 8,
    padding: '0.5rem 0.75rem',
    textAlign: 'center'
  }
};

export default LoginPage;
