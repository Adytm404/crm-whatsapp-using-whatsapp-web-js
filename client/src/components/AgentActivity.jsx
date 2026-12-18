import React, { useEffect, useState } from 'react';
import { BsCheckAll, BsClock, BsExclamationCircle, BsShieldExclamation, BsX, BsPersonRaisedHand, BsRobot } from 'react-icons/bs';
import { chipsForRun, handoffReasonLabel } from '../services/agentActivity';
import '../styles/ai.css';

const STATUS_ICON = {
  ok: <BsCheckAll aria-hidden="true" />,
  pending: <BsClock aria-hidden="true" />,
  error: <BsExclamationCircle aria-hidden="true" />,
  warning: <BsShieldExclamation aria-hidden="true" />
};
const STATUS_TEXT = { ok: 'done', pending: 'waiting for approval', error: 'failed', warning: 'check' };

// Row of chips above an AI message. Clicking one opens the run details.
export function AgentChips({ run, approvals, onOpen, align = 'end' }) {
  const chips = chipsForRun(run, approvals);
  if (!chips.length) return null;
  return (
    <div className={`ai-chips ai-chips--${align}`}>
      {chips.map((chip) => (
        <button
          key={chip.key}
          type="button"
          className={`ai-chip ai-chip--${chip.status}`}
          onClick={() => onOpen(run)}
          title={`${chip.label} (${STATUS_TEXT[chip.status]}). Show what the AI did.`}
        >
          <span className="ai-chip__label">{chip.label}</span>
          {STATUS_ICON[chip.status]}
        </button>
      ))}
    </div>
  );
}

function formatValue(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

// Every step of one run: what the model saw, called and decided.
export function RunDetails({ run, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  if (!run) return null;
  return (
    <div className="ai-sheet" role="dialog" aria-modal="true" aria-label="AI activity" onClick={onClose}>
      <div className="ai-sheet__panel" onClick={(e) => e.stopPropagation()}>
        <div className="ai-sheet__head">
          <div>
            <div className="ai-sheet__title">What the AI did</div>
            <div className="ai-sheet__meta">
              {new Date(run.startedAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
              {' · '}{run.status.replace('_', ' ')}
              {run.toolsMode === 'knowledge_only' ? ' · knowledge-only mode' : ''}
              {run.tokensIn ? ` · ${run.tokensIn + run.tokensOut} tokens` : ''}
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={onClose} aria-label="Close"><BsX /></button>
        </div>
        {run.handoffReason && <div className="ai-note ai-note--warm">Handed to the team: {handoffReasonLabel(run.handoffReason)}</div>}
        {run.error && <div className="ai-note ai-note--danger">{run.error}</div>}
        <ol className="ai-steps">
          {(run.steps || []).map((step) => (
            <li key={step.seq} className={`ai-step ai-step--${step.status}`}>
              <div className="ai-step__head">
                <span className="ai-step__kind">{step.kind}</span>
                <span className="ai-step__label">{step.label || step.name}</span>
                {step.durationMs ? <span className="ai-step__ms">{step.durationMs} ms</span> : null}
              </div>
              {step.args && Object.keys(step.args).length > 0 && (
                <dl className="ai-kv">
                  {Object.entries(step.args).map(([key, value]) => (
                    <React.Fragment key={key}><dt>{key}</dt><dd>{formatValue(value)}</dd></React.Fragment>
                  ))}
                </dl>
              )}
              {step.resultSummary && <pre className="ai-step__result">{step.resultSummary}</pre>}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

// Pending tool approvals of the chat (M3). Admins decide; staff see the wait.
export function ApprovalCards({ approvals, canDecide, onDecide }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  const pending = approvals.filter((a) => a.status === 'pending');
  if (!pending.length) return null;
  const decide = async (approval, decision) => {
    setBusy(`${approval.id}:${decision}`);
    setError('');
    try {
      await onDecide(approval.id, decision);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save the decision');
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="ai-approvals">
      {pending.map((approval) => (
        <div key={approval.id} className="ai-approval" role="group" aria-label="Approval needed">
          <div className="ai-approval__head">
            <BsShieldExclamation aria-hidden="true" />
            <span>Approval needed</span>
            <span className="ai-approval__time">{new Date(approval.requestedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
          </div>
          <div className="ai-approval__title">The AI wants to run <b>{approval.toolLabel || approval.tool}</b></div>
          {approval.args && Object.keys(approval.args).length > 0 && (
            <dl className="ai-kv">
              {Object.entries(approval.args).map(([key, value]) => (
                <React.Fragment key={key}><dt>{key}</dt><dd>{formatValue(value)}</dd></React.Fragment>
              ))}
            </dl>
          )}
          {canDecide ? (
            <div className="ai-approval__actions">
              <button type="button" className="btn btn-primary btn-sm" disabled={Boolean(busy)} onClick={() => decide(approval, 'approved')}>
                {busy === `${approval.id}:approved` ? 'Running…' : 'Approve'}
              </button>
              <button type="button" className="btn btn-secondary btn-sm" disabled={Boolean(busy)} onClick={() => decide(approval, 'rejected')}>
                Reject
              </button>
            </div>
          ) : (
            <div className="ai-approval__wait">Waiting for an admin to approve.</div>
          )}
        </div>
      ))}
      {error && <div className="ai-note ai-note--danger">{error}</div>}
    </div>
  );
}

// Banner while the AI has handed the chat to a person (A4).
export function HandoffBanner({ chat, onResolve }) {
  const [busy, setBusy] = useState(false);
  if (!chat?.needsHuman) return null;
  const act = async (resumeBot) => {
    setBusy(true);
    try {
      await onResolve(resumeBot);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="ai-handoff" role="status">
      <BsPersonRaisedHand aria-hidden="true" className="ai-handoff__icon" />
      <div className="ai-handoff__text">
        <b>The AI handed this chat to the team</b>
        <span>{handoffReasonLabel(chat.handoffReason)}{chat.handoffAt ? ` · ${new Date(chat.handoffAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}</span>
      </div>
      <div className="ai-handoff__actions">
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => act(false)}>Mark handled</button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act(true)}><BsRobot aria-hidden="true" /> Resume AI</button>
      </div>
    </div>
  );
}
