import React, { useRef, useState, useEffect } from 'react';
import { BsPaperclip, BsSend, BsX, BsReply, BsCardText, BsFileEarmarkText, BsClock, BsStars } from 'react-icons/bs';

function extractTemplateQuery(value, cursorPosition) {
  const safeValue = String(value || '');
  const end = typeof cursorPosition === 'number' ? cursorPosition : safeValue.length;
  const beforeCursor = safeValue.slice(0, end);
  const match = beforeCursor.match(/(^|\s)(\/?[a-zA-Z0-9_-]{1,40})$/);
  if (!match) {
    return null;
  }

  const token = match[2] || '';
  if (!token) {
    return null;
  }

  return {
    token,
    tokenStart: end - token.length,
    tokenEnd: end
  };
}

// windowOpen: whether the 24-hour customer service window is open for this
// chat. When it is closed, WhatsApp chats can only get an approved template;
// Instagram/Facebook chats can get a manual reply until humanAgentUntil (Meta's
// Human Agent tag, when enabled) and nothing after that.
const MessageInput = ({
  onSendMessage, replyTo, onCancelReply, templates = [], windowOpen = true, windowClosesAt = null, windowClosingSoon = false,
  onOpenTemplatePicker, sendError = '', channel = 'whatsapp', channelName = 'WhatsApp', humanAgentUntil = null, onDraft = null
}) => {
  const [message, setMessage] = useState('');
  const [drafting, setDrafting] = useState(false);
  // T2: fill the composer with an AI draft; the person edits and sends it.
  const handleDraft = async () => {
    if (!onDraft || drafting) return;
    setDrafting(true);
    try {
      const text = await onDraft();
      if (text) {
        setMessage(text);
        requestAnimationFrame(() => {
          const el = textInputRef.current;
          if (!el) return;
          el.style.height = 'auto';
          el.style.height = `${el.scrollHeight}px`;
          el.focus();
        });
      }
    } finally {
      setDrafting(false);
    }
  };
  const [file, setFile] = useState(null);
  const [templateState, setTemplateState] = useState({ query: '', tokenStart: 0, tokenEnd: 0, selectedIndex: 0 });
  const [isTyping, setIsTyping] = useState(false);
  const [isSending, setIsSending] = useState(false);
  // Guards against a second Enter/click while the first send is still in flight
  // (the draft is only cleared once the server confirms, so it would be sent twice).
  const sendingRef = useRef(false);
  const fileInputRef = useRef(null);
  const textInputRef = useRef(null);
  const typingTimeoutRef = useRef(null);

  useEffect(() => {
    // Automatically focus when chat is open (component is mounted)
    if (textInputRef.current) {
      textInputRef.current.focus();
    }
  }, []);

  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }
    };
  }, []);

  const markTyping = () => {
    setIsTyping(true);
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }
    typingTimeoutRef.current = setTimeout(() => {
      setIsTyping(false);
    }, 1500);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!message.trim() && !file) return;
    if (sendingRef.current) return;

    sendingRef.current = true;
    setIsSending(true);
    let ok;
    try {
      ok = await onSendMessage(message, file);
    } finally {
      sendingRef.current = false;
      setIsSending(false);
    }
    if (ok === false) return; // keep the draft so the user can retry
    setMessage('');
    setFile(null);
    setIsTyping(false);
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }
    setTemplateState({ query: '', tokenStart: 0, tokenEnd: 0, selectedIndex: 0 });
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const normalizedQuery = templateState.query.replace(/^\//, '').toLowerCase();
  const matchingTemplates = normalizedQuery
    ? templates.filter((template) => {
        const shortcut = String(template.shortcut || '').replace(/^\//, '').toLowerCase();
        const name = String(template.name || '').toLowerCase();
        return shortcut.includes(normalizedQuery) || name.includes(normalizedQuery);
      }).slice(0, 6)
    : [];

  const applyTemplate = (template) => {
    const prefix = message.slice(0, templateState.tokenStart);
    const suffix = message.slice(templateState.tokenEnd);
    const needsLeadingSpace = prefix && !/\s$/.test(prefix);
    const nextMessage = `${prefix}${needsLeadingSpace ? ' ' : ''}${template.content}${suffix}`;
    setMessage(nextMessage);
    setTemplateState({ query: '', tokenStart: 0, tokenEnd: 0, selectedIndex: 0 });

    requestAnimationFrame(() => {
      if (textInputRef.current) {
        textInputRef.current.focus();
        const caretPosition = (prefix + (needsLeadingSpace ? ' ' : '') + template.content).length;
        textInputRef.current.selectionStart = caretPosition;
        textInputRef.current.selectionEnd = caretPosition;
        textInputRef.current.style.height = 'auto';
        textInputRef.current.style.height = `${textInputRef.current.scrollHeight}px`;
      }
    });
  };

  const handleKeyDown = (e) => {
    if (matchingTemplates.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setTemplateState((prev) => ({ ...prev, selectedIndex: (prev.selectedIndex + 1) % matchingTemplates.length }));
        return;
      }

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setTemplateState((prev) => ({ ...prev, selectedIndex: (prev.selectedIndex - 1 + matchingTemplates.length) % matchingTemplates.length }));
        return;
      }

      if (e.key === 'Tab') {
        e.preventDefault();
        applyTemplate(matchingTemplates[templateState.selectedIndex] || matchingTemplates[0]);
        return;
      }
    }

    if (e.key === 'Enter') {
      if (e.shiftKey || e.ctrlKey) {
        if (e.ctrlKey) {
          e.preventDefault();
          const { selectionStart, selectionEnd } = e.target;
          const newValue = message.substring(0, selectionStart) + '\n' + message.substring(selectionEnd);
          setMessage(newValue);
          setTimeout(() => {
            if (e.target) {
              e.target.selectionStart = e.target.selectionEnd = selectionStart + 1;
              e.target.style.height = 'auto';
              e.target.style.height = (e.target.scrollHeight) + 'px';
            }
          }, 0);
        }
      } else {
        if (matchingTemplates.length > 0) {
          e.preventDefault();
          applyTemplate(matchingTemplates[templateState.selectedIndex] || matchingTemplates[0]);
          return;
        }
        e.preventDefault();
        handleSubmit(e);
        if (e.target) {
          e.target.style.height = 'auto'; // Reset height on send
        }
      }
    }
  };

  const handleFileChange = (e) => {
    if (e.target.files && e.target.files[0]) {
      setFile(e.target.files[0]);
    }
  };

  const pageChannel = channel !== 'whatsapp';
  const humanAgentOpen = Boolean(pageChannel && !windowOpen && humanAgentUntil && humanAgentUntil > Date.now());

  if (!windowOpen && pageChannel && !humanAgentOpen) {
    return (
      <div style={styles.container}>
        <div style={styles.windowClosedBar}>
          <BsClock size={18} color="#b45309" style={{ flexShrink: 0 }} />
          <div style={{ flex: '1 1 220px', minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: '0.875rem' }}>24-hour reply window is closed</div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              {channelName} only allows replies within 24 hours of the customer's last message, and has no templates. You can reply again after they message you.
            </div>
          </div>
        </div>
        {sendError && <div style={styles.sendError}>{sendError}</div>}
      </div>
    );
  }

  if (!windowOpen && !pageChannel) {
    return (
      <div style={styles.container}>
        <div style={styles.windowClosedBar}>
          <BsClock size={18} color="#b45309" style={{ flexShrink: 0 }} />
          <div style={{ flex: '1 1 220px', minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: '0.875rem' }}>24-hour reply window is closed</div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              The customer hasn't messaged in the last 24 hours. Start the conversation with an approved template.
            </div>
          </div>
          <button type="button" className="btn btn-primary" onClick={onOpenTemplatePicker}>
            <BsFileEarmarkText /> Send template
          </button>
        </div>
        {sendError && <div style={styles.sendError}>{sendError}</div>}
      </div>
    );
  }

  return (
    <div style={styles.container}>
      {sendError && <div style={styles.sendError}>{sendError}</div>}
      {humanAgentOpen && (
        <div style={styles.windowHint}>
          <BsClock size={12} /> Outside the 24-hour window. You can reply by hand until {new Date(humanAgentUntil).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} (Human Agent). Bots stay quiet.
        </div>
      )}
      {windowClosingSoon && windowClosesAt && (
        <div style={styles.windowHint}>
          <BsClock size={12} /> Reply window closes at {new Date(windowClosesAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </div>
      )}
      {replyTo && (
        <div style={styles.replyPreview}>
          <div style={styles.replyHeader}>
            <BsReply size={14} color="var(--brand-primary)" />
            <span style={styles.replyTitle}>Replying to message</span>
          </div>
          <div style={styles.replyBody}>
            {replyTo.hasMedia ? '📷 Media' : replyTo.body}
          </div>
          <button type="button" className="btn btn-ghost btn-icon btn-sm" style={styles.cancelReplyBtn} onClick={onCancelReply} aria-label="Cancel reply" title="Cancel reply">
            <BsX size={18} />
          </button>
        </div>
      )}

      {file && (
        <div style={styles.filePreview}>
          <div style={styles.fileInfo}>
            <BsPaperclip size={16} color="var(--text-secondary)" />
            <span style={styles.fileName}>{file.name}</span>
          </div>
          <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={() => setFile(null)} aria-label="Remove file" title="Remove file">
            <BsX size={20} />
          </button>
        </div>
      )}

      {matchingTemplates.length > 0 && (
        <div style={styles.templateDropdown}>
          {matchingTemplates.map((template, index) => (
            <button
              key={template.id}
              type="button"
              style={{
                ...styles.templateOption,
                ...(index === templateState.selectedIndex ? styles.templateOptionActive : {})
              }}
              onMouseDown={(e) => {
                e.preventDefault();
                applyTemplate(template);
              }}
            >
              <div style={styles.templateShortcutRow}>
                <BsCardText size={14} color="var(--brand-primary)" />
                <span style={styles.templateShortcut}>{template.shortcut}</span>
              </div>
              <div style={styles.templateLabel}>{template.name}</div>
              <div style={styles.templateSnippet}>{template.content}</div>
            </button>
          ))}
        </div>
      )}
      
      {isTyping && (
        <div style={styles.typingIndicator}>
          <span style={styles.typingLabel}>Typing</span>
          <span style={styles.typingDot} />
          <span style={{ ...styles.typingDot, animationDelay: '0.15s' }} />
          <span style={{ ...styles.typingDot, animationDelay: '0.3s' }} />
        </div>
      )}

      <style>{`
        @keyframes mi-typing-bounce {
          0%, 60%, 100% { transform: translateY(0); opacity: 0.4; }
          30% { transform: translateY(-4px); opacity: 1; }
        }
      `}</style>

      <form onSubmit={handleSubmit} style={styles.inputArea}>
        <input
          type="file"
          ref={fileInputRef}
          style={{ display: 'none' }}
          onChange={handleFileChange}
        />
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          onClick={() => fileInputRef.current?.click()}
          aria-label="Attach file"
          title="Attach file"
        >
          <BsPaperclip size={20} />
        </button>
        {onOpenTemplatePicker && (
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onOpenTemplatePicker}
            title="Send a WhatsApp template"
            aria-label="Send a WhatsApp template"
          >
            <BsFileEarmarkText size={19} />
          </button>
        )}
        
        {onDraft && (
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={handleDraft}
            disabled={drafting}
            title={drafting ? 'Drafting a reply…' : 'Draft a reply with AI'}
            aria-label="Draft a reply with AI"
          >
            <BsStars size={18} style={drafting ? { color: 'var(--brand-primary)' } : undefined} />
          </button>
        )}

        <textarea
          ref={textInputRef}
          value={message}
          onChange={(e) => {
            setMessage(e.target.value);
            if (e.target.value.trim()) {
              markTyping();
            } else {
              setIsTyping(false);
            }
            const nextState = extractTemplateQuery(e.target.value, e.target.selectionStart);
            setTemplateState(nextState ? {
              query: nextState.token,
              tokenStart: nextState.tokenStart,
              tokenEnd: nextState.tokenEnd,
              selectedIndex: 0
            } : { query: '', tokenStart: 0, tokenEnd: 0, selectedIndex: 0 });
            e.target.style.height = 'auto';
            e.target.style.height = (e.target.scrollHeight) + 'px';
          }}
          onClick={(e) => {
            const nextState = extractTemplateQuery(e.target.value, e.target.selectionStart);
            setTemplateState(nextState ? {
              query: nextState.token,
              tokenStart: nextState.tokenStart,
              tokenEnd: nextState.tokenEnd,
              selectedIndex: 0
            } : { query: '', tokenStart: 0, tokenEnd: 0, selectedIndex: 0 });
          }}
          onKeyDown={handleKeyDown}
                    placeholder={drafting ? 'Drafting a reply with AI…' : 'Type a message...'}
          style={styles.textInput}
          rows="1"
        />
        
        <button
          type="submit"
          className="btn btn-primary btn-icon"
          style={styles.sendBtn}
          disabled={isSending || (!message.trim() && !file)}
          aria-label="Send"
          title="Send"
        >
          <BsSend size={18} />
        </button>
      </form>
    </div>
  );
};

const styles = {
  windowClosedBar: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.75rem',
    padding: '0.75rem 1rem',
    borderRadius: '10px',
    backgroundColor: '#fffbeb',
    border: '1px solid #fcd34d',
    flexWrap: 'wrap'
  },
  sendError: {
    margin: '0 0 0.5rem 0',
    padding: '0.5rem 0.75rem',
    borderRadius: '8px',
    backgroundColor: '#fef2f2',
    border: '1px solid #fecaca',
    color: '#b91c1c',
    fontSize: '0.8rem'
  },
  windowHint: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.35rem',
    marginBottom: '0.4rem',
    fontSize: '0.75rem',
    color: '#b45309'
  },
  container: {
    backgroundColor: 'var(--bg-secondary)',
    padding: '1rem',
    borderTop: '1px solid var(--border-color)',
    display: 'flex',
    flexDirection: 'column'
  },
  replyPreview: {
    display: 'flex',
    flexDirection: 'column',
    position: 'relative',
    backgroundColor: 'var(--bg-tertiary)',
    padding: '0.5rem 1rem',
    borderRadius: '8px 8px 0 0',
    borderLeft: '4px solid var(--brand-primary)',
    marginBottom: '-0.5rem',
    paddingBottom: '1rem',
    border: '1px solid var(--border-color)'
  },
  replyHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    marginBottom: '0.25rem'
  },
  replyTitle: {
    fontSize: '0.75rem',
    fontWeight: 600,
    color: 'var(--brand-primary)'
  },
  replyBody: {
    fontSize: '0.875rem',
    color: 'var(--text-secondary)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    paddingRight: '1.5rem'
  },
  cancelReplyBtn: {
    position: 'absolute',
    right: '0.5rem',
    top: '0.5rem'
  },
  filePreview: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'white',
    padding: '0.5rem 1rem',
    borderRadius: '8px',
    marginBottom: '0.5rem',
    border: '1px solid var(--border-color)'
  },
  templateDropdown: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.35rem',
    marginBottom: '0.5rem',
    backgroundColor: 'white',
    border: '1px solid var(--border-color)',
    borderRadius: '12px',
    padding: '0.5rem',
    boxShadow: '0 8px 24px rgba(15, 23, 42, 0.08)',
    maxHeight: '260px',
    overflowY: 'auto'
  },
  templateOption: {
    textAlign: 'left',
    background: 'none',
    border: 'none',
    borderRadius: '10px',
    padding: '0.65rem 0.75rem',
    cursor: 'pointer'
  },
  templateOptionActive: {
    backgroundColor: 'var(--bg-secondary)'
  },
  templateShortcutRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.45rem'
  },
  templateShortcut: {
    color: 'var(--brand-primary)',
    fontWeight: 700,
    fontSize: '0.875rem'
  },
  templateLabel: {
    marginTop: '0.25rem',
    color: 'var(--text-primary)',
    fontSize: '0.8125rem',
    fontWeight: 600
  },
  templateSnippet: {
    marginTop: '0.2rem',
    color: 'var(--text-secondary)',
    fontSize: '0.8125rem',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  fileInfo: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem'
  },
  fileName: {
    fontSize: '0.875rem',
    color: 'var(--text-primary)',
    maxWidth: '200px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap'
  },
  inputArea: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.75rem',
    backgroundColor: 'white',
    padding: '0.5rem',
    borderRadius: '24px',
    border: '1px solid var(--border-color)'
  },
  textInput: {
    flex: 1,
    border: 'none',
    outline: 'none',
    fontSize: '0.9375rem',
    padding: '0.5rem',
    fontFamily: 'inherit',
    resize: 'none',
    maxHeight: '120px',
    lineHeight: '1.5',
    backgroundColor: 'transparent'
  },
  // Round like WhatsApp's send button; size and colour come from .btn-primary.
  sendBtn: {
    borderRadius: '50%'
  },
  typingIndicator: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.3rem',
    padding: '0.25rem 0.75rem',
    marginBottom: '0.4rem',
    alignSelf: 'flex-start',
    backgroundColor: 'white',
    border: '1px solid var(--border-color)',
    borderRadius: '999px',
    fontSize: '0.75rem',
    color: 'var(--text-secondary)',
    boxShadow: '0 2px 6px rgba(15, 23, 42, 0.05)'
  },
  typingLabel: {
    marginRight: '0.25rem',
    fontWeight: 500
  },
  typingDot: {
    width: '5px',
    height: '5px',
    borderRadius: '50%',
    backgroundColor: 'var(--brand-primary)',
    display: 'inline-block',
    animation: 'mi-typing-bounce 1s infinite ease-in-out'
  }
};

export default MessageInput;
