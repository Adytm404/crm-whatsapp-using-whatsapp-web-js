import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { BsArrowRight } from 'react-icons/bs';
import AuthLayout from '../components/AuthLayout';

// One-time link from the platform team: a password reset for an existing
// account, or "set your password" for an admin account created from a lead.
const ResetPasswordPage = () => {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(token ? '' : 'This link is incomplete. Ask the team for a new one.');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!token) return undefined;
    let cancelled = false;
    axios.get(`/api/auth/reset-password/${encodeURIComponent(token)}`)
      .then((res) => { if (!cancelled) setInfo(res.data); })
      .catch((err) => { if (!cancelled) setError(err?.response?.data?.error || 'This link is invalid or has expired.'); });
    return () => { cancelled = true; };
  }, [token]);

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    if (password.length < 8) {
      setError('Use at least 8 characters.');
      return;
    }
    if (password !== confirm) {
      setError('The two passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      await axios.post('/api/auth/reset-password', { token, password });
      setDone(true);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not set the password. Try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const invite = info?.purpose === 'invite';

  return (
    <AuthLayout>
      <form className="mk-form" onSubmit={submit} noValidate>
        <h1>{done ? 'Password saved' : invite ? 'Set your password' : 'Choose a new password'}</h1>
        <p>{done ? 'You can sign in with your new password now.' : info ? `For ${info.email}` : error ? '' : 'Checking your link…'}</p>

        {error && <div className="mk-alert mk-alert--error" role="alert">{error}</div>}

        {done ? (
          <Link to="/login" className="mk-btn mk-btn--accent mk-btn--block">Sign in <BsArrowRight /></Link>
        ) : info && (
          <>
            <div className="mk-field">
              <label htmlFor="reset-password">New password</label>
              <input id="reset-password" className="mk-input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
            </div>
            <div className="mk-field">
              <label htmlFor="reset-confirm">Repeat the password</label>
              <input id="reset-confirm" className="mk-input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </div>
            <button type="submit" className="mk-btn mk-btn--accent mk-btn--block" disabled={submitting}>
              {submitting ? 'Saving…' : <>Save password <BsArrowRight /></>}
            </button>
          </>
        )}

        <div className="mk-form__foot"><Link to="/login">Back to sign in</Link></div>
      </form>
    </AuthLayout>
  );
};

export default ResetPasswordPage;
