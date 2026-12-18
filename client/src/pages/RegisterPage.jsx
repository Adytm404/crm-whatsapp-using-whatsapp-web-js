import React, { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { BsEye, BsEyeSlash, BsArrowRight } from 'react-icons/bs';
import api from '../services/api';
import socket from '../services/socket';
import AuthLayout from '../components/AuthLayout';
import { ACCESS_LINK, CONTACT_EMAIL, useRegistrationOpen } from '../utils/publicAccess';

const RegisterPage = () => {
  const navigate = useNavigate();
  const [form, setForm] = useState({ businessName: '', name: '', email: '', password: '', confirm: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const enabled = useRegistrationOpen(); // null while checking

  if (localStorage.getItem('auth_token')) {
    return <Navigate to="/dashboard" replace />;
  }

  const update = (key) => (e) => setForm((prev) => ({ ...prev, [key]: e.target.value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.businessName.trim() || !form.name.trim() || !form.email.trim() || !form.password) {
      setError('Nama bisnis, nama, email, dan password wajib diisi');
      return;
    }
    if (form.businessName.trim().length > 80) {
      setError('Nama bisnis maksimal 80 karakter');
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
        businessName: form.businessName.trim(),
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

  if (enabled === null) {
    return <AuthLayout><p className="mk-hint" role="status">Memeriksa pendaftaran…</p></AuthLayout>;
  }

  // Sign-up is closed: say so and give the one way forward, instead of a disabled form.
  if (!enabled) {
    return (
      <AuthLayout>
        <div className="mk-form">
          <h1>Pendaftaran belum dibuka</h1>
          <p>Akun Zenhosta CRM saat ini dibuatkan oleh tim kami. Kirim pesan lewat WhatsApp, kami siapkan akun untuk bisnismu.</p>
          <div className="mk-form__actions">
            <a href={ACCESS_LINK} target="_blank" rel="noopener noreferrer" className="mk-btn mk-btn--accent mk-btn--block">
              Minta akses lewat WhatsApp <BsArrowRight />
            </a>
            <a href={`mailto:${CONTACT_EMAIL}`} className="mk-btn mk-btn--quiet mk-btn--block">Kirim email ke {CONTACT_EMAIL}</a>
          </div>
          <div className="mk-form__foot">
            Sudah punya akun? <Link to="/login">Masuk</Link>
          </div>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <form className="mk-form" onSubmit={handleSubmit} noValidate>
        <h1>Buat akun</h1>
        <p>Kelola chat WhatsApp bisnismu dari satu inbox.</p>

        {error && <div className="mk-alert mk-alert--error" role="alert">{error}</div>}

        <div className="mk-field">
          <label htmlFor="reg-business">Nama bisnis</label>
          <input
            id="reg-business"
            className="mk-input"
            autoComplete="organization"
            maxLength={80}
            required
            value={form.businessName}
            onChange={update('businessName')}
          />
        </div>

        <div className="mk-field">
          <label htmlFor="reg-name">Nama lengkap</label>
          <input id="reg-name" className="mk-input" autoComplete="name" value={form.name} onChange={update('name')} />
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
              aria-describedby="reg-password-hint"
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
          <span id="reg-password-hint" className="mk-hint">Minimal 8 karakter</span>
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
          />
        </div>

        <button type="submit" className="mk-btn mk-btn--accent mk-btn--block" disabled={submitting}>
          {submitting ? 'Membuat akun…' : <>Buat akun <BsArrowRight /></>}
        </button>

        <p className="mk-hint mk-form__legal">
          Dengan membuat akun, kamu menyetujui <a href="/privacy">Kebijakan Privasi</a> kami.
        </p>
        <div className="mk-form__foot">
          Sudah punya akun? <Link to="/login">Masuk</Link>
        </div>
      </form>
    </AuthLayout>
  );
};

export default RegisterPage;
