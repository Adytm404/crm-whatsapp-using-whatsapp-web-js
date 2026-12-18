import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BsStars, BsX, BsSend, BsTrash } from 'react-icons/bs';
import api from '../services/api';
import { NeedsDepositTag } from './BillingLock';
import '../styles/ai.css';

const SUGGESTIONS = [
  'Siapa saja yang belum dibalas lebih dari 2 jam?',
  'Chat mana yang diserahkan AI ke tim, dan kenapa?',
  'Ringkas jumlah chat per tahap pipeline.'
];

// Answers may contain internal links like [Rina](/inbox?deviceId=…&chatId=…).
// Only same-app paths become links; everything else stays plain text.
function AnswerText({ text, onNavigate }) {
  const parts = [];
  const re = /\[([^\]]+)\]\((\/[^)\s]+)\)/g;
  let last = 0;
  let match;
  const source = String(text || '').replace(/\*\*([^*]+)\*\*/g, '$1');
  while ((match = re.exec(source))) {
    if (match.index > last) parts.push(source.slice(last, match.index));
    const [, label, href] = match;
    parts.push(
      <a key={`${match.index}-${href}`} href={href} onClick={(e) => { e.preventDefault(); onNavigate(href); }}>{label}</a>
    );
    last = match.index + match[0].length;
  }
  if (last < source.length) parts.push(source.slice(last));
  return <>{parts}</>;
}

// T1: "Tanya AI" slide-over for the team, available on every page.
const AssistantPanel = ({ open, onClose }) => {
  const navigate = useNavigate();
  const [messages, setMessages] = useState([]);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const logRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const focusTimer = setTimeout(() => inputRef.current?.focus(), 50);
    return () => {
      window.removeEventListener('keydown', onKey);
      clearTimeout(focusTimer);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [messages, busy]);

  if (!open) return null;

  const ask = async (text) => {
    const q = String(text ?? question).trim();
    if (!q || busy) return;
    const history = messages.map(({ role, content }) => ({ role, content }));
    setMessages((prev) => [...prev, { role: 'user', content: q }]);
    setQuestion('');
    setError('');
    setBusy(true);
    try {
      const res = await api.post('/assistant/ask', { question: q, history });
      setMessages((prev) => [...prev, { role: 'assistant', content: res.data?.answer || '', steps: res.data?.steps || [] }]);
    } catch (err) {
      setError(err.response?.data?.error || 'Tanya AI could not answer right now');
    } finally {
      setBusy(false);
    }
  };

  const goTo = (href) => {
    navigate(href);
    onClose();
  };

  return (
    <div className="ai-sheet" role="dialog" aria-modal="true" aria-label="Tanya AI" onClick={onClose}>
      <div className="ai-sheet__panel tanya__panel" onClick={(e) => e.stopPropagation()}>
        <div className="tanya__head">
          <div className="tanya__title"><BsStars aria-hidden="true" /> Tanya AI <NeedsDepositTag feature="assistant" /></div>
          <div style={{ display: 'flex', gap: 4 }}>
            {messages.length > 0 && (
              <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={() => { setMessages([]); setError(''); }} aria-label="Clear conversation" title="Clear conversation">
                <BsTrash />
              </button>
            )}
            <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={onClose} aria-label="Close"><BsX /></button>
          </div>
        </div>
        <div className="tanya__log" ref={logRef}>
          {messages.length === 0 && (
            <>
              <p className="text-muted" style={{ fontSize: 14 }}>
                Ask about your chats, pipeline, customers, knowledge or connected systems. Tanya AI only reads data; it never messages customers.
              </p>
              <div className="tanya__suggest">
                {SUGGESTIONS.map((s) => (
                  <button key={s} type="button" className="btn btn-secondary btn-sm" onClick={() => ask(s)}>{s}</button>
                ))}
              </div>
            </>
          )}
          {messages.map((m, i) => (
            <div key={i} className={`tanya__msg tanya__msg--${m.role}`}>
              {m.role === 'assistant' ? <AnswerText text={m.content} onNavigate={goTo} /> : m.content}
              {m.steps?.length > 0 && (
                <div className="tanya__steps">
                  {m.steps.map((s, j) => <span key={j} className={`ai-chip ai-chip--${s.status === 'ok' ? 'ok' : 'error'}`}>{s.label}</span>)}
                </div>
              )}
            </div>
          ))}
          {busy && <div className="tanya__msg tanya__msg--assistant text-muted">Looking it up…</div>}
          {error && <div className="ai-note ai-note--danger">{error}</div>}
        </div>
        <form className="tanya__form" onSubmit={(e) => { e.preventDefault(); ask(); }}>
          <textarea
            ref={inputRef}
            className="input-field"
            rows={1}
            value={question}
            placeholder="Ask a question…"
            aria-label="Question for Tanya AI"
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                ask();
              }
            }}
          />
          <button type="submit" className="btn btn-primary btn-icon" disabled={busy || !question.trim()} aria-label="Ask"><BsSend /></button>
        </form>
      </div>
    </div>
  );
};

export default AssistantPanel;
