import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { BsLockFill, BsX } from 'react-icons/bs';
import { useEntitlements, useDepositDialog, openDepositDialog, closeDepositDialog, useBilling } from '../services/billing';
import { isAdmin } from '../services/currentUser';
import '../styles/knowledge.css';
import '../styles/billing.css';

const FEATURE_MESSAGE = {
  ai_reply: 'The AI agents answer customers again once you have a balance.',
  assistant: 'Tanya AI works again once you have a balance.',
  draft: 'AI drafts work again once you have a balance.',
  knowledge_import: 'Importing files with AI works again once you have a balance.',
  mcp: 'Connections work again once you have a balance.',
  auto_responder: 'Auto replies go out again once you have a balance.',
  broadcast: 'Broadcasts start again once you have a balance.',
  pipeline_ai: 'AI pipeline sorting runs again once you have a balance.',
  extra_channel: 'The trial includes one channel of each type. Another channel needs a balance.',
  manual_send: 'The inbox is read-only. Top up to reply to customers again; your chats are kept.'
};

// Lock icon + "Needs deposit" next to a locked feature. Renders nothing when allowed.
export function NeedsDepositTag({ feature, label }) {
  const { can, decision } = useEntitlements();
  if (can(feature)) return null;
  const readOnly = decision(feature)?.reason === 'read_only';
  return (
    <button
      type="button"
      className="bl-lock"
      onClick={(event) => { event.preventDefault(); event.stopPropagation(); openDepositDialog(feature); }}
      title="Why is this locked?"
    >
      <BsLockFill aria-hidden="true" /> {label || (readOnly ? 'Read-only' : 'Needs deposit')}
    </button>
  );
}

// Mounted once in the app shell; opened by NeedsDepositTag, useFeatureGate or any 402.
export function DepositDialog() {
  const dialog = useDepositDialog();
  const { status } = useBilling();
  const navigate = useNavigate();
  useEffect(() => {
    if (!dialog) return undefined;
    const onKey = (event) => { if (event.key === 'Escape') closeDepositDialog(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialog]);
  if (!dialog) return null;
  const admin = isAdmin();
  const feature = dialog.feature;
  const decision = feature ? status?.entitlements?.[feature] : null;
  const quotaUsed = decision?.detail === 'trial_quota';
  const suspended = decision?.reason === 'suspended' || status?.state === 'suspended';
  let message = (feature && FEATURE_MESSAGE[feature]) || dialog.message || 'This feature needs a balance.';
  if (quotaUsed) message = 'The trial quota for this is used up. Top up to keep going; the rest of your trial days still count.';
  if (suspended) message = 'This workspace is suspended. Contact support to reactivate it.';
  const minimum = status?.hasDeposited ? 'Top-ups start at Rp50.000' : 'Deposits start at Rp100.000';

  return (
    <div className="kn-overlay" role="dialog" aria-modal="true" aria-labelledby="bl-dialog-title" onClick={closeDepositDialog}>
      <div className="kn-dialog" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
        <div className="kn-dialog__head">
          <h2 id="bl-dialog-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <BsLockFill aria-hidden="true" style={{ color: 'var(--z-warm)' }} /> {dialog.code === 'READ_ONLY' ? 'Inbox is read-only' : 'Needs deposit'}
          </h2>
          <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={closeDepositDialog} aria-label="Close"><BsX /></button>
        </div>
        <div className="kn-dialog__body">
          <p style={{ margin: 0, fontSize: 14, lineHeight: '21px', color: 'var(--text-primary)' }}>{message}</p>
          {!suspended && (
            <p className="kn-muted" style={{ margin: '8px 0 0' }}>
              {admin ? `${minimum}, and every feature opens right away.` : 'Ask your workspace admin to top up.'}
            </p>
          )}
        </div>
        <div className="kn-dialog__foot">
          {admin && !suspended ? (
            <>
              <button type="button" className="btn btn-secondary" onClick={closeDepositDialog}>Not now</button>
              <button type="button" className="btn btn-primary" onClick={() => { closeDepositDialog(); navigate('/billing?tab=topup'); }}>Top up</button>
            </>
          ) : (
            <button type="button" className="btn btn-primary" onClick={closeDepositDialog}>OK</button>
          )}
        </div>
      </div>
    </div>
  );
}
