// Ops step-up: enrol an authenticator app on the first visit (QR code +
// otpauth URI + the secret to type by hand), then a 6-digit code each session.
import React, { useState } from 'react';
import { NavLink } from 'react-router-dom';
import QRCode from 'qrcode';
import { BsShieldLock } from 'react-icons/bs';
import opsApi, { errorText } from './opsApi';
import { ROLE_LABEL } from './opsUtils';
import { Notice } from './ui';

function groupSecret(secret) {
  return String(secret || '').replace(/(.{4})/g, '$1 ').trim();
}

const MfaGate = ({ status, onVerified }) => {
  const [enrollment, setEnrollment] = useState(null);
  const [qr, setQr] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const enrolled = status.enrolled;

  const startEnrollment = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await opsApi.post('/mfa/enroll');
      setEnrollment(res.data);
      setQr(await QRCode.toDataURL(res.data.otpauthUri, { margin: 1, width: 400 }));
    } catch (err) {
      setError(errorText(err, 'Could not start the set-up'));
    } finally {
      setBusy(false);
    }
  };

  const verify = async (event) => {
    event.preventDefault();
    const clean = code.replace(/\s/g, '');
    if (!/^\d{6}$/.test(clean)) {
      setError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await opsApi.post('/mfa/verify', { code: clean });
      onVerified(res.data.opsToken);
    } catch (err) {
      setError(errorText(err, 'That code did not work'));
      setCode('');
      setBusy(false);
    }
  };

  const codeForm = (
    <form onSubmit={verify}>
      <div className="input-group">
        <label className="input-label" htmlFor="ops-code">6-digit code</label>
        <input
          id="ops-code"
          className="input-field ops-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ''))}
          autoFocus
        />
      </div>
      <button type="submit" className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Checking…' : enrolled ? 'Open the panel' : 'Finish set-up'}</button>
    </form>
  );

  return (
    <div className="ops-gate ops">
      <div className="z-card ops-gate__card">
        <span className="ops-badge"><BsShieldLock aria-hidden="true" style={{ marginRight: 4 }} />Ops</span>
        {enrolled ? (
          <>
            <h1>Confirm it is you</h1>
            <p className="kn-muted" style={{ marginTop: 0 }}>
              Signed in as {status.user?.email} ({ROLE_LABEL[status.platformRole] || status.platformRole}). Enter the code from your authenticator app. The panel stays open for up to 8 hours in this tab.
            </p>
            <Notice tone="danger">{error}</Notice>
            {codeForm}
          </>
        ) : !enrollment ? (
          <>
            <h1>Set up two-factor authentication</h1>
            <p className="kn-muted" style={{ marginTop: 0 }}>
              The platform panel needs an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, Authy). This is a one-time set-up for {status.user?.email}. The CRM itself keeps working as before.
            </p>
            <Notice tone="danger">{error}</Notice>
            <button type="button" className="btn btn-primary btn-block" onClick={startEnrollment} disabled={busy}>{busy ? 'Preparing…' : 'Set up authenticator'}</button>
          </>
        ) : (
          <>
            <h1>Scan this QR code</h1>
            <p className="kn-muted" style={{ marginTop: 0 }}>Open your authenticator app, add an account and scan the code. Then enter the 6-digit code it shows.</p>
            <div className="ops-gate__qr">{qr && <img src={qr} alt="QR code for your authenticator app" />}</div>
            <dl className="ops-kv" style={{ marginBottom: 16 }}>
              <dt>Account</dt><dd>{enrollment.issuer}: {enrollment.account}</dd>
              <dt>Key (manual entry)</dt><dd className="ops-gate__secret">{groupSecret(enrollment.secret)}</dd>
              <dt>On this phone</dt><dd><a href={enrollment.otpauthUri} className="kn-link" style={{ fontSize: 13 }}>Open in the authenticator app</a></dd>
            </dl>
            <Notice tone="danger">{error}</Notice>
            {codeForm}
          </>
        )}
        <p style={{ margin: '16px 0 0', fontSize: 13 }}><NavLink to="/dashboard" className="kn-link" style={{ fontSize: 13 }}>Back to the CRM</NavLink></p>
      </div>
    </div>
  );
};

export default MfaGate;
