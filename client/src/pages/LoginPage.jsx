import React, { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { BsEye, BsEyeSlash, BsArrowRight } from 'react-icons/bs';
import api from '../services/api';
import socket from '../services/socket';
import AuthLayout from '../components/AuthLayout';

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
    <AuthLayout topText="Belum punya akun?" topLink="/register" topLinkLabel="Daftar">
      <form className="mk-form" onSubmit={handleSubmit} noValidate>
        <h1>Selamat datang kembali</h1>
        <p>Masuk untuk melanjutkan ke dashboard.</p>

        {error && <div className="mk-alert mk-alert--error" role="alert">{error}</div>}

        <div className="mk-field">
          <label htmlFor="login-email">Email</label>
          <input
            id="login-email"
            className="mk-input"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="nama@bisnis.com"
            autoFocus
          />
        </div>

        <div className="mk-field">
          <label htmlFor="login-password">Password</label>
          <div className="mk-input-wrap">
            <input
              id="login-password"
              className="mk-input"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
            />
            <button
              type="button"
              className="mk-eye"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
            >
              {showPassword ? <BsEyeSlash /> : <BsEye />}
            </button>
          </div>
        </div>

        <button type="submit" className="mk-btn mk-btn--green mk-btn--block" disabled={submitting}>
          {submitting ? 'Memproses...' : <>Masuk <BsArrowRight /></>}
        </button>

        <div className="mk-form__foot">
          Belum punya akun? <Link to="/register">Daftar di sini</Link>
        </div>
      </form>
    </AuthLayout>
  );
};

export default LoginPage;
