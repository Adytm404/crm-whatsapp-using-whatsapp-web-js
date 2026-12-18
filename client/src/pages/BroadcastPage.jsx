import React, { useState, useEffect, useMemo, useRef } from 'react';
import { BsMegaphone, BsPlay, BsPauseFill, BsList, BsDownload, BsFiletypeCsv, BsClock, BsXCircle } from 'react-icons/bs';
import api from '../services/api';
import socket from '../services/socket';
import Modal from '../components/Modal';
import TemplatePicker from '../components/TemplatePicker';
import { channelOf } from '../utils/channels';
import { NeedsDepositTag } from '../components/BillingLock';
import { useFeatureGate } from '../services/billing';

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

const BroadcastPage = ({ devices: allDevices, activeDeviceId, setActiveDeviceId, isMobile, toggleSidebar }) => {
  const broadcastGate = useFeatureGate('broadcast');
  // Broadcasts are template messages: WhatsApp only (Instagram and Facebook have no templates).
  const devices = useMemo(() => allDevices.filter((d) => channelOf(d) === 'whatsapp'), [allDevices]);
  const [numbers, setNumbers] = useState('');
  const [templateSelection, setTemplateSelection] = useState(null);
  const [pickerKey, setPickerKey] = useState(0);
  const [delayMin, setDelayMin] = useState(1);
  const [delayMax, setDelayMax] = useState(2);
  const [isImportingSession, setIsImportingSession] = useState(false);
  const [scheduleAt, setScheduleAt] = useState('');
  const [history, setHistory] = useState([]);
  const csvInputRef = useRef(null);

  const loadHistory = async (deviceId) => {
    if (!deviceId) return;
    try {
      const res = await api.get(`/broadcast/history?deviceId=${encodeURIComponent(deviceId)}`);
      setHistory(Array.isArray(res.data) ? res.data : []);
    } catch {
      setHistory([]);
    }
  };

  useEffect(() => {
    loadHistory(activeDeviceId);
    const refresh = () => loadHistory(activeDeviceId);
    socket.on('broadcast_complete', refresh);
    return () => socket.off('broadcast_complete', refresh);
  }, [activeDeviceId]);

  // Pull phone numbers out of any CSV/TXT export: every 8-15 digit run counts.
  const handleCsvImport = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    const found = Array.from(text.matchAll(/\+?\d[\d\s().-]{6,20}\d/g))
      .map((m) => m[0].replace(/\D/g, ''))
      .map((d) => (d.startsWith('0') ? `62${d.slice(1)}` : d))
      .filter((d) => /^\d{8,15}$/.test(d));
    const merged = mergeNumbers(numbers, found);
    setNumbers(merged.join('\n'));
    setModal({
      isOpen: true,
      type: found.length ? 'success' : 'alert',
      title: found.length ? 'Numbers imported' : 'No numbers found',
      message: found.length ? `${new Set(found).size} number(s) read from ${file.name}.` : `${file.name} has no phone numbers we could read.`,
      onConfirm: closeModal
    });
  };

  const cancelScheduled = async (id) => {
    try {
      await api.post(`/broadcast/${id}/cancel`);
      loadHistory(activeDeviceId);
    } catch (error) {
      setModal({ isOpen: true, type: 'danger', title: 'Cancel failed', message: error.response?.data?.error || 'Could not cancel', onConfirm: closeModal });
    }
  };
  
  const [activeBroadcast, setActiveBroadcast] = useState(null);
  const [isSending, setIsSending] = useState(false);
  const [modal, setModal] = useState({ isOpen: false, type: 'alert', title: '', message: '', onConfirm: null });


  const closeModal = () => setModal(prev => ({ ...prev, isOpen: false }));

  // Pick the only connected number automatically, like the inbox does.
  useEffect(() => {
    if (activeDeviceId && devices.some((d) => d.id === activeDeviceId)) return;
    const connected = devices.filter((d) => d.status === 'connected');
    if (connected.length === 1) setActiveDeviceId(connected[0].id);
  }, [devices, activeDeviceId, setActiveDeviceId]);

  useEffect(() => {
    socket.on('broadcast_progress', (data) => {
      setActiveBroadcast(prev => {
        if (!prev || prev.id !== data.broadcastId) return prev;
        return { ...prev, ...data };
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
    if (broadcastGate.guard()) return;
    
    if (!numbers.trim() || !templateSelection?.ready) {
      setModal({
        isOpen: true,
        type: 'alert',
        title: 'Validation error',
        message: 'Provide target numbers, choose an approved template and fill all of its variables.',
        onConfirm: closeModal
      });
      return;
    }
    if (!activeDeviceId) {
      setModal({
        isOpen: true,
        type: 'alert',
        title: 'Validation error',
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
      formData.append('templateName', templateSelection.name);
      formData.append('language', templateSelection.language);
      formData.append('params', JSON.stringify(templateSelection.params));
      formData.append('delayMin', delayMin);
      formData.append('delayMax', delayMax);
      if (scheduleAt) formData.append('scheduledAt', String(new Date(scheduleAt).getTime()));
      if (templateSelection.headerFile) {
        formData.append('headerFile', templateSelection.headerFile);
      }

      const res = await api.post(`/broadcast/send?deviceId=${activeDeviceId}`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });

      if (res.data.status === 'scheduled') {
        setIsSending(false);
        setScheduleAt('');
        setPickerKey((key) => key + 1);
        setTemplateSelection(null);
        loadHistory(activeDeviceId);
        setModal({
          isOpen: true,
          type: 'success',
          title: 'Broadcast scheduled',
          message: `${res.data.total} recipient(s) will receive it on ${new Date(res.data.scheduledAt).toLocaleString()}.`,
          onConfirm: closeModal
        });
        return;
      }

      setActiveBroadcast({
        id: res.data.broadcastId,
        total: res.data.total,
        sent: 0,
        failed: 0,
        pending: res.data.total,
        status: 'running',
        currentNumber: ''
      });
      
      // Reset the template form, keep the numbers
      setPickerKey((key) => key + 1);
      setTemplateSelection(null);
    } catch (error) {
      console.error('Error starting broadcast:', error);
      setModal({
        isOpen: true,
        type: 'danger',
        title: 'Broadcast error',
        message: error.response?.data?.error || 'Failed to start broadcast. Please try again.',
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
        title: 'Validation error',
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
          title: 'No numbers found',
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
        title: 'Import complete',
        message: `${detailParts[0]}\n${detailParts.slice(1).join(' · ')}.`,
        onConfirm: closeModal
      });
    } catch (error) {
      console.error('Error importing session numbers:', error);
      setModal({
        isOpen: true,
        type: 'danger',
        title: 'Import error',
        message: 'Failed to import numbers from the active WhatsApp session.',
        onConfirm: closeModal
      });
    } finally {
      setIsImportingSession(false);
    }
  };

  const activeDevice = devices.find(d => d.id === activeDeviceId);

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
          <h2>WhatsApp not connected</h2>
          <p className="text-muted" style={{textAlign: 'center', marginBottom: '1.5rem'}}>
            Select a connected WhatsApp number to send broadcast messages.
          </p>
          {devices.length > 0 && (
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
            <h1 className="page-title">Broadcast</h1>
            <p className="page-subtitle">Send an approved WhatsApp template to many numbers</p>
          </div>
        </div>
      </div>

      <div style={styles.content}>
        <div style={styles.grid}>
          {/* Form */}
          <div className="card">
            <h3 style={{marginBottom: '1.5rem', display: 'flex', alignItems: 'center', gap: '0.5rem'}}>
              <BsMegaphone color="var(--brand-primary)" /> New broadcast
            </h3>
            
            <form onSubmit={handleStartBroadcast}>
              {devices.length > 1 && (
                <div className="input-group">
                  <label className="input-label">Sender device</label>
                  <select 
                    className="input-field" 
                    value={activeDeviceId || ''} 
                    onChange={(e) => setActiveDeviceId(e.target.value)}
                    disabled={isSending}
                  >
                    {devices.map(d => (
                       <option key={d.id} value={d.id} disabled={d.status !== 'connected'}>
                         {d.name} {d.status !== 'connected' ? '(offline)' : ''}
                       </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="input-group">
                <div style={styles.fieldHeader}>
                  <label className="input-label" style={{ marginBottom: 0 }}>Target numbers (one per line)</label>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleImportSessionNumbers}
                    disabled={isSending || isImportingSession || !activeDeviceId}
                  >
                    <BsDownload /> {isImportingSession ? 'Importing...' : 'Import device customers'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => csvInputRef.current?.click()}
                    disabled={isSending}
                  >
                    <BsFiletypeCsv /> Import CSV
                  </button>
                  <input ref={csvInputRef} type="file" accept=".csv,.txt,text/csv,text/plain" style={{ display: 'none' }} onChange={handleCsvImport} />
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
                  Format: include country code (e.g. 62). Do not use + or spaces.
                </span>
              </div>

              <div style={styles.templateNote}>
                Broadcasts must use a template approved by Meta: most recipients haven't messaged you in the last 24 hours. Meta bills each delivered template (marketing rates are higher than utility).
              </div>

              <TemplatePicker key={`${activeDeviceId}-${pickerKey}`} deviceId={activeDeviceId} onChange={setTemplateSelection} />
              <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: '0 0 1rem' }}>
                Type <code>{'{nama}'}</code> in a variable to fill in each contact's first name (or "Kak" when unknown). Contacts who replied STOP are skipped automatically.
              </p>

              <div className="input-group">
                <label className="input-label" style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}><BsClock /> Send later (optional)</label>
                <input
                  type="datetime-local"
                  className="input-field"
                  value={scheduleAt}
                  min={new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)}
                  onChange={(e) => setScheduleAt(e.target.value)}
                  disabled={isSending}
                />
              </div>

              <div style={styles.settingsGrid}>
                <div className="input-group">
                  <label className="input-label">Min delay (seconds)</label>
                  <input 
                    type="number" 
                    className="input-field" 
                    value={delayMin}
                    onChange={(e) => setDelayMin(Number(e.target.value))}
                    min="0"
                    step="0.5"
                    disabled={isSending}
                  />
                </div>
                <div className="input-group">
                  <label className="input-label">Max delay (seconds)</label>
                  <input 
                    type="number" 
                    className="input-field" 
                    value={delayMax}
                    onChange={(e) => setDelayMax(Number(e.target.value))}
                    min="0"
                    step="0.5"
                    disabled={isSending}
                  />
                </div>
              </div>

              {broadcastGate.locked && (
                <p style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', margin: '0 0 12px', fontSize: 13, color: 'var(--text-secondary)' }}>
                  <NeedsDepositTag feature="broadcast" /> Broadcasts start again once the workspace has a balance.
                </p>
              )}
              <button 
                type="submit" 
                className="btn btn-primary btn-lg btn-block"
                disabled={isSending || !numbers.trim() || !templateSelection?.ready}
              >
                {isSending ? (
                  <><BsPauseFill /> Sending broadcast...</>
                ) : (
                  <><BsPlay /> {scheduleAt ? 'Schedule broadcast' : 'Start broadcast'}</>
                )}
              </button>
            </form>
          </div>

          {/* Progress */}
          <div className="card">
            <h3 style={{marginBottom: '1.5rem'}}>Broadcast status</h3>
            
            {!activeBroadcast ? (
              <div style={styles.emptyStatus}>
                <p className="text-muted">No active broadcast</p>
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
                    <div style={{fontSize: '0.8rem', fontWeight: 500, color: 'var(--text-secondary)'}}>Sent</div>
                  </div>
                  <div style={styles.statBox}>
                    <div style={{fontSize: '1.5rem', fontWeight: 700, color: 'var(--danger)'}}>
                      {activeBroadcast.failed}
                    </div>
                    <div style={{fontSize: '0.8rem', fontWeight: 500, color: 'var(--text-secondary)'}}>Failed</div>
                  </div>
                  <div style={styles.statBox}>
                    <div style={{fontSize: '1.5rem', fontWeight: 700, color: 'var(--text-secondary)'}}>
                      {activeBroadcast.pending}
                    </div>
                    <div style={{fontSize: '0.8rem', fontWeight: 500, color: 'var(--text-secondary)'}}>Pending</div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="card" style={{ marginTop: '1.5rem' }}>
          <h3 style={{ marginBottom: '1rem' }}>History</h3>
          {history.length === 0 ? (
            <p className="text-muted" style={{ margin: 0 }}>No broadcasts sent from this number yet</p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={styles.historyTable}>
                <thead>
                  <tr>
                    <th style={styles.th}>Created</th>
                    <th style={styles.th}>Template</th>
                    <th style={styles.th}>Status</th>
                    <th style={styles.th}>Sent</th>
                    <th style={styles.th}>Failed</th>
                    <th style={styles.th}>Skipped</th>
                    <th style={styles.th} />
                  </tr>
                </thead>
                <tbody>
                  {history.map((b) => (
                    <tr key={b.id}>
                      <td style={styles.td}>{new Date(b.createdAt).toLocaleString()}{b.status === 'scheduled' && b.scheduledAt ? <div className="text-muted" style={{ fontSize: '0.72rem' }}>for {new Date(b.scheduledAt).toLocaleString()}</div> : null}</td>
                      <td style={styles.td}>{b.templateName}</td>
                      <td style={styles.td}><span style={{ ...styles.statusPill, ...(STATUS_STYLE[b.status] || {}) }}>{STATUS_LABEL[b.status] || b.status}</span></td>
                      <td style={styles.td}>{b.sent}/{b.total}</td>
                      <td style={styles.td}>{b.failed}</td>
                      <td style={styles.td}>{b.skipped || 0}</td>
                      <td style={styles.td}>
                        {b.status === 'scheduled' && (
                          <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => cancelScheduled(b.id)}>
                            <BsXCircle /> Cancel
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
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

const STATUS_LABEL = {
  completed: 'Completed',
  running: 'Running',
  queued: 'Queued',
  scheduled: 'Scheduled',
  interrupted: 'Interrupted',
  failed: 'Failed',
  cancelled: 'Cancelled'
};

const STATUS_STYLE = {
  completed: { background: '#d1fae5', color: '#065f46' },
  running: { background: '#dbeafe', color: '#1e40af' },
  queued: { background: '#dbeafe', color: '#1e40af' },
  scheduled: { background: '#fef3c7', color: '#92400e' },
  interrupted: { background: '#fee2e2', color: '#991b1b' },
  failed: { background: '#fee2e2', color: '#991b1b' },
  cancelled: { background: '#f3f4f6', color: '#374151' }
};

const styles = {
  historyTable: { width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' },
  th: { textAlign: 'left', padding: '0.5rem', borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)', fontWeight: 500, fontSize: '0.8rem' },
  td: { padding: '0.5rem', borderBottom: '1px solid var(--border-color)', verticalAlign: 'top' },
  statusPill: { padding: '0.1rem 0.5rem', borderRadius: '999px', fontSize: '0.72rem', fontWeight: 600 },
  templateNote: {
    padding: '0.75rem 1rem',
    borderRadius: '10px',
    backgroundColor: '#f0f9ff',
    border: '1px solid #bae6fd',
    color: '#075985',
    fontSize: '0.8rem',
    lineHeight: 1.5,
    marginBottom: '1rem'
  },
  container: {
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    overflowY: 'auto',
    backgroundColor: 'var(--bg-secondary)'
  },
  content: {
    padding: '24px var(--page-x) 32px',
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
