import React, { useRef, useState, useEffect } from 'react';
import { BsPaperclip, BsSend, BsX, BsReply } from 'react-icons/bs';

const MessageInput = ({ onSendMessage, replyTo, onCancelReply }) => {
  const [message, setMessage] = useState('');
  const [file, setFile] = useState(null);
  const fileInputRef = useRef(null);
  const textInputRef = useRef(null);

  useEffect(() => {
    // Automatically focus when chat is open (component is mounted)
    if (textInputRef.current) {
      textInputRef.current.focus();
    }
  }, []);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!message.trim() && !file) return;

    onSendMessage(message, file);
    setMessage('');
    setFile(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleKeyDown = (e) => {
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

  return (
    <div style={styles.container}>
      {replyTo && (
        <div style={styles.replyPreview}>
          <div style={styles.replyHeader}>
            <BsReply size={14} color="var(--brand-primary)" />
            <span style={styles.replyTitle}>Replying to message</span>
          </div>
          <div style={styles.replyBody}>
            {replyTo.hasMedia ? '📷 Media' : replyTo.body}
          </div>
          <button style={styles.cancelReplyBtn} onClick={onCancelReply}>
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
          <button style={styles.removeFileBtn} onClick={() => setFile(null)}>
            <BsX size={20} />
          </button>
        </div>
      )}
      
      <form onSubmit={handleSubmit} style={styles.inputArea}>
        <input
          type="file"
          ref={fileInputRef}
          style={{ display: 'none' }}
          onChange={handleFileChange}
        />
        <button 
          type="button" 
          style={styles.attachBtn}
          onClick={() => fileInputRef.current?.click()}
        >
          <BsPaperclip size={20} />
        </button>
        
        <textarea
          ref={textInputRef}
          value={message}
          onChange={(e) => {
            setMessage(e.target.value);
            e.target.style.height = 'auto';
            e.target.style.height = (e.target.scrollHeight) + 'px';
          }}
          onKeyDown={handleKeyDown}
          placeholder="Type a message..."
          style={styles.textInput}
          rows="1"
        />
        
        <button 
          type="submit" 
          style={{
            ...styles.sendBtn,
            opacity: (!message.trim() && !file) ? 0.5 : 1
          }}
          disabled={!message.trim() && !file}
        >
          <BsSend size={18} />
        </button>
      </form>
    </div>
  );
};

const styles = {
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
    top: '0.5rem',
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    color: 'var(--text-muted)'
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
  removeFileBtn: {
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    color: 'var(--text-muted)',
    display: 'flex',
    alignItems: 'center'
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
  attachBtn: {
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    color: 'var(--text-secondary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '40px',
    height: '40px',
    borderRadius: '50%',
    transition: 'background-color 0.2s'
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
  sendBtn: {
    backgroundColor: 'var(--brand-primary)',
    color: 'white',
    border: 'none',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '40px',
    height: '40px',
    borderRadius: '50%',
    transition: 'background-color 0.2s'
  }
};

export default MessageInput;
