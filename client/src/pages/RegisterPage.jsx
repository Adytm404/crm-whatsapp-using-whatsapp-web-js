import React, { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { BsEye, BsEyeSlash, BsArrowRight } from 'react-icons/bs';
import api from '../services/api';
import socket from '../services/socket';
import AuthLayout from '../components/AuthLayout';

const RegisterPage = () => {
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [enabled, setEnabled] = useState(null); // null = checking

  useEffect(() => {
    api.get('/auth/registration')
      .then((res) => setEnabled(Boolean(res.data?.enabled)))
      .catch(() => setEnabled(false));
  }, []);

  if (localStorage.getItem('auth_token')) {
    return <Navigate to="/dashboard" replace />;
  }

  const update = (key) => (e) => setForm((prev) => ({ ...prev, [key]: e.target.value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.name.trim() || !form.email.trim() || !form.password) {
      setError('Nama, email, dan password wajib diisi');
      return;
    }
    if (form.password.length < 8) {
      setError('Password minimal 8 karakter');
      return;
    }
    if (form.password !== form.confirm) {
      setError('Konfirmasi password tidak sama');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.post('/auth/register', {
        name: form.name.trim(),
        email: form.email.trim().toLowerCase(),
        password: form.password
      });
      localStorage.setItem('auth_token', res.data.token);
      localStorage.setItem('auth_user', JSON.stringify(res.data.user || {}));
      socket.disconnect();
      socket.connect();
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(err?.response?.data?.error || 'Pendaftaran gagal. Coba lagi.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout topText="Sudah punya akun?" topLink="/login" topLinkLabel="Masuk">
      <form className="mk-form" onSubmit={handleSubmit} noValidate>
        <h1>Buat akun baru</h1>
        <p>Mulai kelola chat WhatsApp bisnismu dalam beberapa menit.</p>

        {enabled === false && (
          <div className="mk-alert mk-alert--info">
            Pendaftaran mandiri sedang ditutup. Hubungi admin untuk dibuatkan akun.
          </div>
        )}
        {error && <div className="mk-alert mk-alert--error" role="alert">{error}</div>}

        <fieldset disabled={!enabled} style={{ border: 0, padding: 0, margin: 0 }}>
          <div className="mk-field">
            <label htmlFor="reg-name">Nama lengkap</label>
            <input id="reg-name" className="mk-input" autoComplete="name" value={form.name} onChange={update('name')} placeholder="Nama kamu" />
          </div>

          <div className="mk-field">
            <label htmlFor="reg-email">Email</label>
            <input id="reg-email" className="mk-input" type="email" autoComplete="email" value={form.email} onChange={update('email')} placeholder="nama@bisnis.com" />
          </div>

          <div className="mk-field">
            <label htmlFor="reg-password">Password</label>
            <div className="mk-input-wrap">
              <input
                id="reg-password"
                className="mk-input"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={form.password}
                onChange={update('password')}
                placeholder="Minimal 8 karakter"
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

          <div className="mk-field">
            <label htmlFor="reg-confirm">Ulangi password</label>
            <input
              id="reg-confirm"
              className="mk-input"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              value={form.confirm}
              onChange={update('confirm')}
              placeholder="Ketik ulang password"
            />
          </div>

          <button type="submit" className="mk-btn mk-btn--green mk-btn--block" disabled={submitting || !enabled}>
            {submitting ? 'Membuat akun...' : <>Daftar <BsArrowRight /></>}
          </button>
        </fieldset>

        <p className="mk-hint" style={{ marginTop: '1rem', textAlign: 'center' }}>
          Dengan mendaftar, kamu menyetujui <a href="/privacy" style={{ color: 'var(--mk-green)', fontWeight: 600 }}>Kebijakan Privasi</a> kami.
        </p>
        <div className="mk-form__foot">
          Sudah punya akun? <Link to="/login">Masuk</Link>
        </div>
      </form>
    </AuthLayout>
  );
};

export default RegisterPage;
