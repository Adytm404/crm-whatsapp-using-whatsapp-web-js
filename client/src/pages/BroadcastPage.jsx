import React, { useState, useRef, useEffect } from 'react';
import { BsMegaphone, BsPaperclip, BsX, BsPlay, BsPauseFill, BsList, BsPhone, BsDownload } from 'react-icons/bs';
import api from '../services/api';
import socket from '../services/socket';
import Modal from '../components/Modal';

const BROADCAST_IMPORT_STORAGE_KEY = 'broadcast_import_payload';

function parseNumbers(value) {
  return String(value || '')
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean);
}

function mergeNumbers(existing, incoming) {
  return Array.from(new Set([...parseNumbers(existing), ...incoming.map((item) => String(item || '').trim()).filter(Boolean)]));
}

const BroadcastPage = ({ devices, activeDeviceId, setActiveDeviceId, isMobile, toggleSidebar }) => {
  const [numbers, setNumbers] = useState('');
  const [message, setMessage] = useState('');
  const [file, setFile] = useState(null);
  const [useTemplate, setUseTemplate] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [templateLanguage, setTemplateLanguage] = useState('en_US');
  const [templateBodyParameters, setTemplateBodyParameters] = useState('');
  const [delayMin, setDelayMin] = useState(3);
  const [delayMax, setDelayMax] = useState(8);
  const [enableTyping, setEnableTyping] = useState(true);
  const [isImportingSession, setIsImportingSession] = useState(false);
  
  const [activeBroadcast, setActiveBroadcast] = useState(null);
  const [isSending, setIsSending] = useState(false);
  const [modal, setModal] = useState({ isOpen: false, type: 'alert', title: '', message: '', onConfirm: null });
  
  const fileInputRef = useRef(null);

  const closeModal = () => setModal(prev => ({ ...prev, isOpen: false }));

  useEffect(() => {
    socket.on('broadcast_progress', (data) => {
      setActiveBroadcast(prev => {
        if (!prev || prev.id !== data.broadcastId) return prev;
        const results = data.lastResult
          ? [...(prev.results || []), data.lastResult].slice(-10)
          : (prev.results || []);
        return { ...prev, ...data, results };
      });
    });

    socket.on('broadcast_complete', (data) => {
      setActiveBroadcast(prev => {
        if (!prev || prev.id !== data.broadcastId) return prev;
        return { ...prev, ...data, status: 'completed' };
      });
      setIsSending(false);
    });

    return () => {
      socket.off('broadcast_progress');
      socket.off('broadcast_complete');
    };
  }, []);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(BROADCAST_IMPORT_STORAGE_KEY);
      if (!raw) return;

      const payload = JSON.parse(raw);
      sessionStorage.removeItem(BROADCAST_IMPORT_STORAGE_KEY);

      const importedNumbers = Array.isArray(payload?.numbers) ? payload.numbers : [];
      if (payload?.deviceId && setActiveDeviceId) {
        setActiveDeviceId(payload.deviceId);
      }
      if (importedNumbers.length > 0) {
        setNumbers((prev) => mergeNumbers(prev, importedNumbers).join('\n'));
      }
    } catch (error) {
      console.error('Error restoring imported broadcast numbers:', error);
      sessionStorage.removeItem(BROADCAST_IMPORT_STORAGE_KEY);
    }
  }, [setActiveDeviceId]);

  const handleStartBroadcast = async (e) => {
    e.preventDefault();
    
    const selectedDevice = devices.find(d => d.id === activeDeviceId);
    const isCloudDevice = selectedDevice?.provider === 'cloud';
    if (!numbers.trim() || (useTemplate ? !templateName.trim() : (!message.trim() && !file))) {
      setModal({
        isOpen: true,
        type: 'alert',
        title: 'Validation Error',
        message: useTemplate ? 'Please provide numbers and a template name.' : 'Please provide numbers and a message/file.',
        onConfirm: closeModal
      });
      return;
    }
    if (useTemplate && !isCloudDevice) {
      setModal({
        isOpen: true,
        type: 'alert',
        title: 'Official Device Required',
        message: 'Template broadcast is only available for Official Meta Cloud API devices.',
        onConfirm: closeModal
      });
      return;
    }
    if (!activeDeviceId) {
      setModal({
        isOpen: true,
        type: 'alert',
        title: 'Validation Error',
        message: 'Please select a device to broadcast from.',
        onConfirm: closeModal
      });
      return;
    }

    const numberList = numbers.split('\n')
      .map(n => n.trim())
      .filter(n => n.length > 0);

    if (numberList.length === 0) return;

    try {
      setIsSending(true);
      const formData = new FormData();
      formData.append('numbers', JSON.stringify(numberList));
      formData.append('message', message);
      formData.append('delayMin', delayMin);
      formData.append('delayMax', delayMax);
      formData.append('enableTyping', enableTyping);
      if (useTemplate) {
        formData.append('template', JSON.stringify({
          name: templateName.trim(),
          language: templateLanguage.trim() || 'en_US',
          bodyParameters: templateBodyParameters.split('\n').map((item) => item.trim()).filter(Boolean)
        }));
      }
      
      if (file) {
        formData.append('file', file);
      }

      const res = await api.post(`/broadcast/send?deviceId=${activeDeviceId}`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });

      setActiveBroadcast({
        id: res.data.broadcastId,
        total: res.data.total,
        sent: 0,
        failed: 0,
        pending: res.data.total,
        status: 'running',
        currentNumber: '',
        results: []
      });
      
      // Clear form except numbers
      setMessage('');
      setFile(null);
      if (useTemplate) setTemplateBodyParameters('');
    } catch (error) {
      console.error('Error starting broadcast:', error);
      setModal({
        isOpen: true,
        type: 'danger',
        title: 'Broadcast Error',
        message: 'Failed to start broadcast. Please try again.',
        onConfirm: closeModal
      });
      setIsSending(false);
    }
  };

  const handleImportSessionNumbers = async () => {
    if (!activeDeviceId) {
      setModal({
        isOpen: true,
        type: 'alert',
        title: 'Validation Error',
        message: 'Please select a connected device first.',
        onConfirm: closeModal
      });
      return;
    }

    try {
      setIsImportingSession(true);
      const res = await api.get(`/customers/export?deviceId=${activeDeviceId}`);
      const importedNumbers = Array.isArray(res.data?.numbers) ? res.data.numbers : [];
      const stats = res.data?.stats || {};
      const { customersScanned = 0, unresolvedCount = 0 } = stats;

      if (importedNumbers.length === 0) {
        const detail = customersScanned > 0
          ? `Scanned ${customersScanned} customer${customersScanned === 1 ? '' : 's'} but none had a resolvable phone number.`
          : 'No customers were available for this device yet.';
        setModal({
          isOpen: true,
          type: 'alert',
          title: 'No Numbers Found',
          message: detail,
          onConfirm: closeModal
        });
        return;
      }

      const mergedNumbers = mergeNumbers(numbers, importedNumbers);

      setNumbers(mergedNumbers.join('\n'));

      const detailParts = [
        `${importedNumbers.length} number${importedNumbers.length === 1 ? '' : 's'} imported from device customers.`,
        `Scanned ${customersScanned} customer${customersScanned === 1 ? '' : 's'}`
      ];
      if (unresolvedCount > 0) detailParts.push(`${unresolvedCount} unresolved`);

      setModal({
        isOpen: true,
        type: 'success',
        title: 'Import Complete',
        message: `${detailParts[0]}\n${detailParts.slice(1).join(' · ')}.`,
        onConfirm: closeModal
      });
    } catch (error) {
      console.error('Error importing session numbers:', error);
      setModal({
        isOpen: true,
        type: 'danger',
        title: 'Import Error',
        message: 'Failed to import numbers from the active WhatsApp session.',
        onConfirm: closeModal
      });
    } finally {
      setIsImportingSession(false);
    }
  };

  const handleFileChange = (e) => {
    if (e.target.files && e.target.files[0]) {
      setFile(e.target.files[0]);
    }
  };

  const activeDevice = devices.find(d => d.id === activeDeviceId);
  const isCloudDevice = activeDevice?.provider === 'cloud';

  if (devices.length === 0 || activeDevice?.status !== 'connected') {
    return (
      <div style={styles.disconnectedContainer}>
        {isMobile && (
          <div style={{position: 'absolute', top: '1rem', left: '1rem'}}>
             <button className="mobile-header-btn" onClick={toggleSidebar}>
               <BsList size={28} />
             </button>
          </div>
        )}
        <div style={styles.disconnectedCard}>
          <div style={styles.iconContainer}>
            <BsMegaphone size={48} color="var(--brand-primary)" />
          </div>
          <h2>WhatsApp Not Connected</h2>
          <p className="text-muted" style={{textAlign: 'center', marginBottom: '1.5rem'}}>
            Select a connected device to send broadcast messages.
          </p>
          {devices.length > 1 && (
            <select 
               className="input-field" 
               style={{maxWidth: '300px'}}
               value={activeDeviceId || ''} 
               onChange={(e) => setActiveDeviceId(e.target.value)}
            >
              <option value="">Select a device...</option>
              {devices.map(d => (
                <option key={d.id} value={d.id}>{d.name} ({d.status})</option>
              ))}
            </select>
          )}
        </div>
      </div>
    );
  }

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
            <h1 className="page-title">Broadcast Messages</h1>
            <p className="page-subtitle">Send bulk messages with delay and typing simulation</p>
          </div>
        </div>
      </div>

      <div style={styles.content}>
        <div style={styles.grid}>
          {/* Form */}
          <div className="card">
            <h3 style={{marginBottom: '1.5rem', display: 'flex', alignItems: 'center', gap: '0.5rem'}}>
              <BsMegaphone color="var(--brand-primary)" /> New Broadcast
            </h3>
            
            <form onSubmit={handleStartBroadcast}>
              {devices.length > 1 && (
                <div className="input-group">
                  <label className="input-label">Sender Device</label>
                  <select 
                    className="input-field" 
                    value={activeDeviceId || ''} 
                    onChange={(e) => setActiveDeviceId(e.target.value)}
                    disabled={isSending}
                  >
                    {devices.map(d => (
                       <option key={d.id} value={d.id} disabled={d.status !== 'connected'}>
                         {d.name} {d.status !== 'connected' ? '(Offline)' : ''}
                       </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="input-group">
                <div style={styles.fieldHeader}>
                  <label className="input-label" style={{ marginBottom: 0 }}>Target Numbers (One per line)</label>
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={styles.importButton}
                    onClick={handleImportSessionNumbers}
                    disabled={isSending || isImportingSession || !activeDeviceId}
                  >
                    <BsDownload /> {isImportingSession ? 'Importing...' : 'Import Device Customers'}
                  </button>
                </div>
                <textarea 
                  className="input-field" 
                  rows="6" 
                  placeholder="628123456789&#10;628987654321"
                  value={numbers}
                  onChange={(e) => setNumbers(e.target.value)}
                  disabled={isSending}
                ></textarea>
                <span style={{fontSize: '0.75rem', color: 'var(--text-muted)'}}>
                  Format: Include country code (e.g. 62). Do not use + or spaces.
                </span>
              </div>

              <div className="input-group">
                <label className="input-label">Message Content</label>
                <textarea 
                  className="input-field" 
                  rows="4" 
                  placeholder="Hello, I would like to offer..."
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  disabled={isSending || useTemplate}
                ></textarea>
                {isCloudDevice && (
                  <span style={{fontSize: '0.75rem', color: 'var(--text-muted)'}}>
                    Official Cloud API text/media only works inside the 24-hour customer service window. Use template mode for outbound/broadcast.
                  </span>
                )}
              </div>

              {isCloudDevice && (
                <div style={styles.templateBox}>
                  <label style={{display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', marginBottom: '1rem'}}>
                    <input
                      type="checkbox"
                      checked={useTemplate}
                      onChange={(e) => setUseTemplate(e.target.checked)}
                      disabled={isSending}
                      style={{width: '16px', height: '16px', accentColor: 'var(--brand-primary)'}}
                    />
                    <span>Use Official Template Message</span>
                  </label>
                  {useTemplate && (
                    <>
                      <div className="input-group">
                        <label className="input-label">Template Name</label>
                        <input
                          className="input-field"
                          placeholder="jaspers_market_order_confirmation_v1"
                          value={templateName}
                          onChange={(e) => setTemplateName(e.target.value)}
                          disabled={isSending}
                        />
                      </div>
                      <div className="input-group">
                        <label className="input-label">Language Code</label>
                        <input
                          className="input-field"
                          placeholder="en_US"
                          value={templateLanguage}
                          onChange={(e) => setTemplateLanguage(e.target.value)}
                          disabled={isSending}
                        />
                      </div>
                      <div className="input-group">
                        <label className="input-label">Body Parameters (one per line)</label>
                        <textarea
                          className="input-field"
                          rows="4"
                          placeholder={'John Doe\n123456\nMay 21, 2026'}
                          value={templateBodyParameters}
                          onChange={(e) => setTemplateBodyParameters(e.target.value)}
                          disabled={isSending}
                        />
                      </div>
                    </>
                  )}
                </div>
              )}

              {file && (
                <div style={styles.filePreview}>
                  <div style={styles.fileInfo}>
                    <BsPaperclip size={16} />
                    <span>{file.name}</span>
                  </div>
                  {!isSending && (
                    <button type="button" onClick={() => setFile(null)} style={styles.removeBtn}>
                      <BsX size={20} />
                    </button>
                  )}
                </div>
              )}

              <div style={{marginBottom: '1.5rem'}}>
                <input 
                  type="file" 
                  ref={fileInputRef} 
                  style={{display: 'none'}} 
                  onChange={handleFileChange}
                />
                <button 
                  type="button" 
                  className="btn btn-outline" 
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isSending || useTemplate}
                >
                  <BsPaperclip /> Attach Media
                </button>
              </div>

              <div style={styles.settingsGrid}>
                <div className="input-group">
                  <label className="input-label">Min Delay (seconds)</label>
                  <input 
                    type="number" 
                    className="input-field" 
                    value={delayMin}
                    onChange={(e) => setDelayMin(Number(e.target.value))}
                    min="1"
                    disabled={isSending}
                  />
                </div>
                <div className="input-group">
                  <label className="input-label">Max Delay (seconds)</label>
                  <input 
                    type="number" 
                    className="input-field" 
                    value={delayMax}
                    onChange={(e) => setDelayMax(Number(e.target.value))}
                    min="2"
                    disabled={isSending}
                  />
                </div>
              </div>

              <div style={{marginBottom: '1.5rem'}}>
                <label style={{display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer'}}>
                  <input 
                    type="checkbox" 
                    checked={enableTyping} 
                    onChange={(e) => setEnableTyping(e.target.checked)}
                    disabled={isSending}
                    style={{width: '16px', height: '16px', accentColor: 'var(--brand-primary)'}}
                  />
                  <span>Simulate "Typing..." state before sending</span>
                </label>
              </div>

              <button 
                type="submit" 
                className="btn btn-primary" 
                style={{width: '100%', padding: '0.75rem', fontSize: '1rem'}}
                disabled={isSending || (!numbers.trim() || (useTemplate ? !templateName.trim() : (!message.trim() && !file)))}
              >
                {isSending ? (
                  <><BsPauseFill /> Sending Broadcast...</>
                ) : (
                  <><BsPlay size={20} /> Start Broadcast</>
                )}
              </button>
            </form>
          </div>

          {/* Progress */}
          <div className="card">
            <h3 style={{marginBottom: '1.5rem'}}>Broadcast Status</h3>
            
            {!activeBroadcast ? (
              <div style={styles.emptyStatus}>
                <p className="text-muted">No active broadcast.</p>
                <p className="text-muted" style={{fontSize: '0.875rem'}}>
                  Fill the form to start sending bulk messages.
                </p>
              </div>
            ) : (
              <div>
                <div style={styles.progressHeader}>
                  <span style={{fontWeight: 600, color: activeBroadcast.status === 'completed' ? 'var(--success)' : 'var(--brand-primary)'}}>
                    {activeBroadcast.status === 'completed' ? 'Completed' : 'Running'}
                  </span>
                  <span className="text-muted" style={{fontSize: '0.875rem'}}>
                    {activeBroadcast.sent + activeBroadcast.failed} / {activeBroadcast.total} processed
                  </span>
                </div>
                
                <div style={styles.progressBarBg}>
                  <div 
                    style={{
                      ...styles.progressBarFill, 
                      width: `${((activeBroadcast.sent + activeBroadcast.failed) / activeBroadcast.total) * 100}%`,
                      backgroundColor: activeBroadcast.status === 'completed' ? 'var(--success)' : 'var(--brand-primary)'
                    }}
                  />
                </div>

                {activeBroadcast.status === 'running' && activeBroadcast.currentNumber && (
                  <div style={styles.currentProcessing}>
                    <div className="spinner"></div>
                    <span style={{fontSize: '0.875rem'}}>Processing {activeBroadcast.currentNumber} ...</span>
                  </div>
                )}

                <div style={styles.statsGrid}>
                  <div style={styles.statBox}>
                    <div style={{fontSize: '1.5rem', fontWeight: 700, color: 'var(--success)'}}>
                      {activeBroadcast.sent}
                    </div>
                    <div style={{fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase'}}>Sent</div>
                  </div>
                  <div style={styles.statBox}>
                    <div style={{fontSize: '1.5rem', fontWeight: 700, color: 'var(--danger)'}}>
                      {activeBroadcast.failed}
                    </div>
                    <div style={{fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase'}}>Failed</div>
                  </div>
                  <div style={styles.statBox}>
                    <div style={{fontSize: '1.5rem', fontWeight: 700, color: 'var(--text-secondary)'}}>
                      {activeBroadcast.pending}
                    </div>
                    <div style={{fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase'}}>Pending</div>
                  </div>
                </div>

                {activeBroadcast.results?.some((item) => item.status === 'failed') && (
                  <div style={styles.errorList}>
                    <h4 style={{margin: '0 0 0.75rem'}}>Recent Failures</h4>
                    {activeBroadcast.results.filter((item) => item.status === 'failed').slice(-5).map((item, index) => (
                      <div key={`${item.number}-${item.timestamp}-${index}`} style={styles.errorItem}>
                        <strong>{item.number}</strong>
                        <div>{item.error}</div>
                        {item.errorDetails?.code ? (
                          <small>code={item.errorDetails.code}{item.errorDetails.subcode ? ` subcode=${item.errorDetails.subcode}` : ''}{item.errorDetails.fbtraceId ? ` fbtrace_id=${item.errorDetails.fbtraceId}` : ''}</small>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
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
          width: 16px;
          height: 16px;
          border: 2px solid rgba(245, 158, 11, 0.3);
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
    gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
    gap: '2rem',
    alignItems: 'start'
  },
  settingsGrid: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '1rem'
  },
  fieldHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '0.75rem',
    marginBottom: '0.5rem',
    flexWrap: 'wrap'
  },
  importButton: {
    padding: '0.5rem 0.75rem',
    fontSize: '0.8125rem',
    whiteSpace: 'nowrap'
  },
  filePreview: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '0.75rem',
    backgroundColor: 'var(--bg-tertiary)',
    borderRadius: '8px',
    marginBottom: '1rem',
    border: '1px solid var(--border-color)'
  },
  fileInfo: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    fontSize: '0.875rem',
    fontWeight: 500
  },
  templateBox: {
    marginBottom: '1.5rem',
    padding: '1rem',
    backgroundColor: 'var(--bg-tertiary)',
    border: '1px solid var(--border-color)',
    borderRadius: '8px'
  },
  removeBtn: {
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    color: 'var(--text-muted)',
    display: 'flex'
  },
  emptyStatus: {
    textAlign: 'center',
    padding: '3rem 0'
  },
  progressHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '0.5rem'
  },
  progressBarBg: {
    backgroundColor: 'var(--bg-tertiary)',
    height: '8px',
    borderRadius: '4px',
    overflow: 'hidden',
    marginBottom: '1rem'
  },
  progressBarFill: {
    height: '100%',
    transition: 'width 0.3s, background-color 0.3s'
  },
  currentProcessing: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.75rem',
    padding: '0.75rem',
    backgroundColor: '#fffbeb',
    border: '1px solid #fef3c7',
    borderRadius: '8px',
    marginBottom: '1.5rem',
    color: '#b45309'
  },
  statsGrid: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr 1fr',
    gap: '1rem'
  },
  statBox: {
    padding: '1rem',
    backgroundColor: 'var(--bg-secondary)',
    borderRadius: '8px',
    textAlign: 'center',
    border: '1px solid var(--border-color)'
  },
  errorList: {
    marginTop: '1.5rem',
    padding: '1rem',
    border: '1px solid rgba(239, 68, 68, 0.35)',
    borderRadius: '8px',
    backgroundColor: 'rgba(239, 68, 68, 0.08)'
  },
  errorItem: {
    padding: '0.75rem 0',
    borderTop: '1px solid rgba(239, 68, 68, 0.2)',
    fontSize: '0.875rem',
    wordBreak: 'break-word'
  },
  disconnectedContainer: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '100%',
    backgroundColor: 'var(--bg-secondary)',
    padding: '2rem'
  },
  disconnectedCard: {
    backgroundColor: 'white',
    borderRadius: '16px',
    padding: '3rem',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    maxWidth: '400px',
    boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)'
  },
  iconContainer: {
    width: '80px',
    height: '80px',
    borderRadius: '50%',
    backgroundColor: 'var(--bg-secondary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: '1.5rem'
  }
};

export default BroadcastPage;
