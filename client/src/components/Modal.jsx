import React from 'react';
import { BsExclamationTriangle, BsInfoCircle, BsX } from 'react-icons/bs';

const Modal = ({ isOpen, title, message, type = 'alert', onConfirm, onCancel }) => {
  if (!isOpen) return null;

  return (
    <div style={styles.overlay}>
      <div style={styles.modal}>
        <div style={styles.header}>
          <div style={styles.titleContainer}>
            {type === 'confirm' || type === 'danger' ? (
              <BsExclamationTriangle size={20} color={type === 'danger' ? 'var(--danger)' : 'var(--warning)'} />
            ) : (
              <BsInfoCircle size={20} color="var(--brand-primary)" />
            )}
            <h3 style={styles.title}>{title}</h3>
          </div>
          <button style={styles.closeBtn} onClick={onCancel}>
            <BsX size={24} />
          </button>
        </div>
        
        <div style={styles.body}>
          <p style={styles.message}>{message}</p>
        </div>
        
        <div style={styles.footer}>
          {type !== 'alert' && (
            <button 
              className="btn btn-outline" 
              onClick={onCancel}
              style={{ padding: '0.5rem 1rem' }}
            >
              Cancel
            </button>
          )}
          <button 
            className={type === 'danger' ? 'btn btn-danger' : 'btn btn-primary'} 
            onClick={onConfirm}
            style={{ padding: '0.5rem 1rem' }}
          >
            {type === 'alert' ? 'OK' : 'Confirm'}
          </button>
        </div>
      </div>
    </div>
  );
};

const styles = {
  overlay: {
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 9999,
    padding: '1rem'
  },
  modal: {
    backgroundColor: 'white',
    borderRadius: '12px',
    width: '100%',
    maxWidth: '400px',
    boxShadow: '0 10px 25px rgba(0, 0, 0, 0.1)',
    overflow: 'hidden',
    animation: 'modalSlideIn 0.2s ease-out'
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '1rem 1.25rem',
    borderBottom: '1px solid var(--border-color)'
  },
  titleContainer: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem'
  },
  title: {
    margin: 0,
    fontSize: '1.125rem'
  },
  closeBtn: {
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    color: 'var(--text-muted)',
    display: 'flex'
  },
  body: {
    padding: '1.5rem 1.25rem'
  },
  message: {
    margin: 0,
    color: 'var(--text-secondary)',
    lineHeight: '1.5',
    fontSize: '0.9rem'
  },
  footer: {
    padding: '1rem 1.25rem',
    backgroundColor: 'var(--bg-secondary)',
    display: 'flex',
    justifyContent: 'flex-end',
    gap: '0.75rem',
    borderTop: '1px solid var(--border-color)'
  }
};

export default Modal;
