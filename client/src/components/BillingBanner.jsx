import React from 'react';
import { Link } from 'react-router-dom';
import { BsHourglassSplit, BsExclamationTriangle, BsLockFill, BsInfoCircle, BsWallet2 } from 'react-icons/bs';
import { useBilling } from '../services/billing';
import { isAdmin } from '../services/currentUser';
import '../styles/billing.css';

function formatDay(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

// What the workspace should know about its billing state right now (dashboard,
// billing page). Returns null when there is nothing to say.
export default function BillingBanner({ hideTopUp = false }) {
  const { status } = useBilling();
  if (!status) return null;
  const admin = isAdmin();
  const topUp = admin && !hideTopUp
    ? <Link to="/billing?tab=topup" className="btn btn-primary btn-sm">Top up</Link>
    : null;
  const askAdmin = admin ? '' : ' Ask your workspace admin to top up.';
  const ai = status.trial?.quotas?.aiReplies;

  let tone = null;
  let icon = null;
  let title = null;
  let meta = null;
  let action = topUp;

  switch (status.state) {
    case 'pending':
      tone = 'info';
      icon = <BsInfoCircle aria-hidden="true" />;
      title = 'Connect a channel to start your 7-day trial';
      meta = status.trial?.startsBy ? `Every feature is open during the trial. It starts on ${formatDay(status.trial.startsBy)} at the latest.` : 'Every feature is open during the trial.';
      action = admin ? <Link to="/settings" className="btn btn-primary btn-sm">Connect a channel</Link> : null;
      break;
    case 'trial': {
      const days = status.trial?.daysLeft ?? 0;
      const quotaUsed = ai && ai.used >= ai.limit && status.entitlements?.ai_reply?.allowed === false;
      tone = quotaUsed ? 'warn' : 'trial';
      icon = <BsHourglassSplit aria-hidden="true" />;
      title = quotaUsed ? 'Trial AI replies are used up' : `Trial: ${days} ${days === 1 ? 'day' : 'days'} left`;
      meta = quotaUsed
        ? `Top up to keep the AI answering; the trial still runs until ${formatDay(status.trial?.endsAt)}.${askAdmin}`
        : `AI replies: ${ai?.used ?? 0} of ${ai?.limit ?? 0} used. Meta still bills its own message fees to your business account.`;
      break;
    }
    case 'active':
      if (status.entitlements?.ai_reply?.allowed === false) {
        tone = 'warn';
        icon = <BsWallet2 aria-hidden="true" />;
        title = status.trial?.deniedReason === 'already_claimed' ? 'This business has already used its free trial' : 'Needs deposit';
        meta = `Top up to turn on the AI, automations and broadcasts.${askAdmin}`;
      } else if (admin && status.estimate?.daysLeft !== null && status.estimate?.daysLeft !== undefined && status.estimate.daysLeft < 7) {
        tone = 'warn';
        icon = <BsWallet2 aria-hidden="true" />;
        title = `Balance is enough for about ${status.estimate.daysLeft} ${status.estimate.daysLeft === 1 ? 'day' : 'days'}`;
        meta = 'Top up so the AI does not stop.';
      }
      break;
    case 'grace':
      tone = 'warn';
      icon = <BsExclamationTriangle aria-hidden="true" />;
      title = 'AI and automations are paused';
      meta = `You can still reply by hand until ${formatDay(status.graceUntil)}.${askAdmin || ' Top up to turn everything back on.'}`;
      break;
    case 'readonly':
      tone = 'danger';
      icon = <BsLockFill aria-hidden="true" />;
      title = 'The inbox is read-only';
      meta = `Your chats are kept. Top up to reply to customers again.${askAdmin}`;
      break;
    case 'suspended':
      tone = 'danger';
      icon = <BsLockFill aria-hidden="true" />;
      title = 'This workspace is suspended';
      meta = 'Contact support to reactivate it.';
      action = null;
      break;
    default:
      break;
  }
  if (!tone) return null;

  return (
    <div className={`bl-banner bl-banner--${tone}`} role="status">
      <div className="bl-banner__text">
        {icon}
        <div>
          <div style={{ fontWeight: 500 }}>{title}</div>
          {meta && <div className="bl-banner__meta">{meta}</div>}
        </div>
      </div>
      {action}
    </div>
  );
}
