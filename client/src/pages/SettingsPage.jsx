import React, { useState, useEffect } from 'react';
import { BsPhone, BsExclamationTriangle, BsCheckCircle, BsList, BsPlus, BsTrash } from 'react-icons/bs';
import api from '../services/api';
import socket from '../services/socket';
import QRCode from '../components/QRCode';
import Modal from '../components/Modal';

const SettingsPage = ({ devices, isMobile, toggleSidebar }) => {
  const [loading, setLoading] = useState(false);
  const [newDeviceName, setNewDeviceName] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [modal, setModal] = useState({ isOpen: false, type: 'alert', title: '', message: '', onConfirm: null });

  const closeModal = () => setModal(prev => ({ ...prev, isOpen: false }));

  const handleConnect = async (id) => {
    try {
      setLoading(true);
      await api.post(`/device/${id}/connect`);
    } catch (error) {
      console.error('Error connecting:', error);
      setModal({
        isOpen: true,
        type: 'danger',
        title: 'Connection Failed',
        message: 'Failed to initialize connection.',
        onConfirm: closeModal
      });
    } finally {
      setLoading(false);
    }
  };

  const handleDisconnect = (id) => {
    setModal({
      isOpen: true,
      type: 'confirm',
      title: 'Disconnect Device',
      message: 'Are you sure you want to disconnect this device? You will need to scan the QR code again to reconnect.',
      onConfirm: async () => {
        closeModal();
        try {
          setLoading(true);
          await api.post(`/device/${id}/disconnect`);
        } catch (error) {
          console.error('Error disconnecting:', error);
          setModal({
            isOpen: true,
            type: 'danger',
            title: 'Error',
            message: 'Failed to disconnect device.',
            onConfirm: closeModal
          });
        } finally {
          setLoading(false);
        }
      }
    });
  };

  const handleDelete = (id) => {
    setModal({
      isOpen: true,
      type: 'danger',
      title: 'Delete Device',
      message: 'Are you sure you want to permanently delete this device? This action cannot be undone.',
      onConfirm: async () => {
        closeModal();
        try {
          setLoading(true);
          await api.delete(`/device/${id}`);
        } catch (error) {
          console.error('Error deleting device:', error);
          setModal({
            isOpen: true,
            type: 'danger',
            title: 'Error',
            message: 'Failed to delete device.',
            onConfirm: closeModal
          });
        } finally {
          setLoading(false);
        }
      }
    });
  };

  const handleAddDevice = async (e) => {
    e.preventDefault();
    if (!newDeviceName.trim()) return;

    try {
      setLoading(true);
      await api.post('/device/create', { name: newDeviceName });
      setNewDeviceName('');
      setShowAddForm(false);
      // Let socket device_list_updated update the list
    } catch (error) {
      console.error('Error adding device:', error);
      setModal({
        isOpen: true,
        type: 'danger',
        title: 'Error',
        message: 'Failed to add device.',
        onConfirm: closeModal
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={styles.container}>
      <div className="page-header">
        <div style={{display: 'flex', alignItems: 'center'}}>
          {isMobile && (
            <button className="mobile-header-btn" onClick={toggleSidebar} style={{marginRight: '1rem'}}>
              <BsList size={28} />
            </button>
          )}
          <div>
            <h1 className="page-title">Settings</h1>
            <p className="page-subtitle">Manage your connected WhatsApp device(s)</p>
          </div>
        </div>
      </div>

      <div style={{...styles.content, padding: isMobile ? '1rem' : '2rem'}}>
        <div style={{...styles.grid, gridTemplateColumns: isMobile ? '1fr' : 'repeat(auto-fit, minmax(400px, 1fr))'}}>
          <div className="card">
            <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem'}}>
              <h3 style={{display: 'flex', alignItems: 'center', gap: '0.5rem', margin: 0}}>
                <BsPhone color="var(--brand-primary)" /> WhatsApp Devices
              </h3>
              {!showAddForm && (
                <button className="btn btn-primary" onClick={() => setShowAddForm(true)} style={{display: 'flex', alignItems: 'center', gap: '0.25rem', padding: '0.5rem 1rem'}}>
                  <BsPlus size={18} /> Add Device
                </button>
              )}
            </div>

            {showAddForm && (
              <form onSubmit={handleAddDevice} style={{marginBottom: '2rem', padding: '1rem', backgroundColor: 'var(--bg-tertiary)', borderRadius: '8px', border: '1px solid var(--border-color)'}}>
                <h4 style={{marginTop: 0, marginBottom: '1rem', fontSize: '1rem'}}>Add New Device</h4>
                <div className="input-group">
                  <label className="input-label">Device Tag/Name</label>
                  <input 
                    type="text" 
                    className="input-field" 
                    placeholder="e.g. WhatsApp Kantor" 
                    value={newDeviceName}
                    onChange={(e) => setNewDeviceName(e.target.value)}
                    autoFocus
                  />
                </div>
                <div style={{display: 'flex', gap: '1rem'}}>
                  <button type="submit" className="btn btn-primary" disabled={loading || !newDeviceName.trim()}>Save</button>
                  <button type="button" className="btn btn-outline" onClick={() => setShowAddForm(false)}>Cancel</button>
                </div>
              </form>
            )}

            {devices.length === 0 && !showAddForm ? (
               <div style={styles.emptyStateContainer}>
                <div style={styles.iconContainer}>
                  <BsPhone size={48} color="var(--text-muted)" />
                </div>
                <h3>No Devices Configured</h3>
                <p className="text-muted" style={{textAlign: 'center', marginBottom: '1.5rem'}}>
                  Add your first WhatsApp device tag to get started.
                </p>
                <button 
                  className="btn btn-primary" 
                  onClick={() => setShowAddForm(true)}
                  style={{padding: '0.75rem 1.5rem', fontSize: '1rem'}}
                >
                  Configure Device
                </button>
              </div>
            ) : (
              <div style={{display: 'flex', flexDirection: 'column', gap: '1.5rem'}}>
                {devices.map(device => (
                  <div key={device.id} style={{border: '1px solid var(--border-color)', borderRadius: '12px', padding: '1.5rem', backgroundColor: device.status === 'connected' ? '#f0fdf4' : 'white'}}>
                    <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem'}}>
                      <h4 style={{margin: 0, fontSize: '1.125rem'}}>{device.name}</h4>
                      <button className="btn btn-outline" style={{padding: '0.25rem 0.5rem', color: 'var(--danger)', borderColor: 'var(--danger)'}} onClick={() => handleDelete(device.id)} title="Delete Device">
                        <BsTrash />
                      </button>
                    </div>

                    {device.status === 'connected' ? (
                      <div>
                        <div className="alert" style={{backgroundColor: '#d1fae5', color: '#065f46', border: '1px solid #10b981', padding: '0.5rem 1rem', marginBottom: '1rem'}}>
                          <BsCheckCircle size={18} />
                          <strong style={{marginLeft: '0.5rem'}}>Connected</strong>
                        </div>
                        <div style={styles.infoCard}>
                          <div style={styles.infoRow}>
                            <span className="text-muted">Pushname</span>
                            <span style={{fontWeight: 600}}>{device.info?.pushname || '-'}</span>
                          </div>
                          <div style={{...styles.infoRow, borderBottom: 'none'}}>
                            <span className="text-muted">Phone Number</span>
                            <span style={{fontWeight: 600}}>+{device.info?.phone || '-'}</span>
                          </div>
                        </div>
                        <button 
                          className="btn btn-outline" 
                          onClick={() => handleDisconnect(device.id)}
                          disabled={loading}
                          style={{marginTop: '1rem', width: '100%', borderColor: 'var(--danger)', color: 'var(--danger)'}}
                        >
                          Disconnect / Logout
                        </button>
                      </div>
                    ) : device.status === 'connecting' ? (
                      <div style={styles.emptyStateContainer}>
                        <div className="spinner" style={styles.spinner}></div>
                        <h4>Initializing...</h4>
                        <p className="text-muted" style={{fontSize: '0.875rem'}}>Starting WhatsApp client, please wait...</p>
                      </div>
                    ) : device.status === 'qr_pending' ? (
                      <div style={{display: 'flex', flexDirection: 'column', alignItems: 'center'}}>
                        <div className="alert alert-warning" style={{width: '100%', padding: '0.5rem 1rem', marginBottom: '1rem'}}>
                          <BsExclamationTriangle size={18} />
                          <span style={{marginLeft: '0.5rem'}}>Scan the QR Code Below</span>
                        </div>
                        {device.qr ? (
                          <QRCode qrUrl={device.qr} />
                        ) : (
                          <div style={styles.emptyStateContainer}>
                            <div className="spinner" style={styles.spinner}></div>
                            <p className="text-muted" style={{fontSize: '0.875rem'}}>Generating QR Code...</p>
                          </div>
                        )}
                        <button 
                          className="btn btn-outline" 
                          onClick={() => handleDisconnect(device.id)}
                          disabled={loading}
                          style={{marginTop: '1rem', width: '100%'}}
                        >
                          Cancel Connection
                        </button>
                      </div>
                    ) : (
                      <div style={{textAlign: 'center', padding: '1rem 0'}}>
                        <p className="text-muted" style={{marginBottom: '1rem', fontSize: '0.875rem'}}>
                          Device is disconnected. Click below to generate a QR code and connect.
                        </p>
                        <button 
                          className="btn btn-primary" 
                          onClick={() => handleConnect(device.id)}
                          disabled={loading}
                          style={{width: '100%'}}
                        >
                          Connect Device
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card">
            <h3 style={{marginBottom: '1.5rem'}}>About Multi-Device</h3>
            <p className="text-muted" style={{marginBottom: '1rem', lineHeight: '1.6'}}>
              This CRM supports managing multiple WhatsApp accounts concurrently. Each device creates its own isolated browser session securely stored in the backend.
            </p>
            <div className="alert alert-warning" style={{alignItems: 'flex-start'}}>
              <BsExclamationTriangle size={20} style={{marginTop: '0.25rem', flexShrink: 0}} />
              <div>
                <strong style={{display: 'block', marginBottom: '0.25rem'}}>Important Note on Memory</strong>
                <p style={{fontSize: '0.875rem', marginTop: 0, marginBottom: 0}}>
                  Each active WhatsApp device instance consumes approximately 150-300MB of RAM. Running too many devices simultaneously on a low-end server may cause crashes.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
      <Modal 
        isOpen={modal.isOpen}
        type={modal.type}
        title={modal.title}
        message={modal.message}
        onConfirm={modal.onConfirm || closeModal}
        onCancel={closeModal}
      />
      <style>{`
        .spinner {
          width: 24px;
          height: 24px;
          border: 3px solid rgba(34, 197, 94, 0.3);
          border-radius: 50%;
          border-top-color: var(--brand-primary);
          animation: spin 1s ease-in-out infinite;
        }
        @keyframes spin {
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
};

const styles = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    overflowY: 'auto',
    backgroundColor: 'var(--bg-secondary)'
  },
  content: {
    padding: '2rem',
    maxWidth: '1200px',
    margin: '0 auto',
    width: '100%'
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(400px, 1fr))',
    gap: '2rem',
    alignItems: 'start'
  },
  infoCard: {
    border: '1px solid var(--border-color)',
    borderRadius: '8px',
    overflow: 'hidden',
    backgroundColor: 'white'
  },
  infoRow: {
    display: 'flex',
    justifyContent: 'space-between',
    padding: '0.75rem 1rem',
    borderBottom: '1px solid var(--border-color)',
    fontSize: '0.875rem'
  },
  emptyStateContainer: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    padding: '2rem 1rem'
  },
  iconContainer: {
    width: '80px',
    height: '80px',
    borderRadius: '50%',
    backgroundColor: 'var(--bg-tertiary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: '1.5rem'
  },
  spinner: {
    marginBottom: '1rem'
  }
};

export default SettingsPage;
