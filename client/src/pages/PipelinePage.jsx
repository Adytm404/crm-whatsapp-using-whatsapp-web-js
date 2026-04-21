import React, { useEffect, useMemo, useState } from 'react';
import { BsKanban, BsList, BsPhone, BsPlus } from 'react-icons/bs';
import api from '../services/api';
import socket from '../services/socket';

const DEFAULT_STAGE_TEXT = 'New Lead, Follow Up, Won';
const TAB_OVERVIEW = 'overview';
const TAB_CREATE = 'create';
const TAB_DETAIL = 'detail';

const PipelinePage = ({ devices, activeDeviceId, setActiveDeviceId, isMobile, toggleSidebar }) => {
  const [selectedDeviceId, setSelectedDeviceId] = useState(activeDeviceId || '');
  const [pipelines, setPipelines] = useState([]);
  const [selectedPipelineId, setSelectedPipelineId] = useState('');
  const [activeTab, setActiveTab] = useState(TAB_OVERVIEW);
  const [board, setBoard] = useState(null);
  const [loading, setLoading] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createStages, setCreateStages] = useState(DEFAULT_STAGE_TEXT);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const activeDevice = useMemo(
    () => devices.find((device) => device.id === selectedDeviceId),
    [devices, selectedDeviceId]
  );

  const hasConfiguredDevices = devices.length > 0;
  const connectedDevices = useMemo(
    () => devices.filter((device) => device.status === 'connected'),
    [devices]
  );

  useEffect(() => {
    if (!selectedDeviceId && activeDeviceId) {
      setSelectedDeviceId(activeDeviceId);
      return;
    }

    if (!selectedDeviceId && devices.length === 1) {
      setSelectedDeviceId(devices[0].id);
      return;
    }
  }, [devices, activeDeviceId, selectedDeviceId]);

  const fetchPipelines = async (deviceId, preferredPipelineId = '') => {
    if (!deviceId) {
      setPipelines([]);
      setSelectedPipelineId('');
      setBoard(null);
      return;
    }

    setLoading(true);
    setError('');

    try {
      const res = await api.get(`/pipelines?deviceId=${deviceId}`);
      const nextPipelines = Array.isArray(res.data) ? res.data : [];
      setPipelines(nextPipelines);

      const resolvedPipelineId = preferredPipelineId || selectedPipelineId || nextPipelines[0]?.id || '';
      setSelectedPipelineId(resolvedPipelineId);

      if (resolvedPipelineId) {
        const boardRes = await api.get(`/pipelines/board?deviceId=${deviceId}&pipelineId=${resolvedPipelineId}`);
        setBoard(boardRes.data);
      } else {
        setBoard(null);
      }
    } catch (fetchError) {
      console.error('Error fetching pipelines:', fetchError);
      setError(fetchError.response?.data?.error || 'Failed to load pipeline data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedDeviceId) {
      fetchPipelines(selectedDeviceId);
    } else {
      setPipelines([]);
      setSelectedPipelineId('');
      setBoard(null);
    }
  }, [selectedDeviceId]);

  useEffect(() => {
    if (!selectedDeviceId) return;

    const handlePipelineUpdated = (data) => {
      if (data.deviceId !== selectedDeviceId) return;
      fetchPipelines(selectedDeviceId, selectedPipelineId || data.pipelineId || '');
    };

    socket.on('pipeline_updated', handlePipelineUpdated);
    return () => {
      socket.off('pipeline_updated', handlePipelineUpdated);
    };
  }, [selectedDeviceId, selectedPipelineId]);

  const handleSelectDevice = (deviceId) => {
    setSelectedDeviceId(deviceId);
    if (setActiveDeviceId) {
      setActiveDeviceId(deviceId);
    }
  };

  const handleSelectPipeline = async (pipelineId) => {
    setSelectedPipelineId(pipelineId);
    if (!selectedDeviceId || !pipelineId) {
      setBoard(null);
      return;
    }

    try {
      const res = await api.get(`/pipelines/board?deviceId=${selectedDeviceId}&pipelineId=${pipelineId}`);
      setBoard(res.data);
      setActiveTab(TAB_DETAIL);
    } catch (fetchError) {
      console.error('Error loading pipeline board:', fetchError);
      setError(fetchError.response?.data?.error || 'Failed to load pipeline board');
    }
  };

  const handleCreatePipeline = async (event) => {
    event.preventDefault();
    if (!selectedDeviceId || submitting) return;

    const stages = createStages
      .split(',')
      .map((stage) => stage.trim())
      .filter(Boolean)
      .map((stage) => ({ name: stage }));

    try {
      setSubmitting(true);
      setError('');
      const res = await api.post(`/pipelines?deviceId=${selectedDeviceId}`, {
        name: createName,
        stages
      });

      setCreateName('');
      setCreateStages(DEFAULT_STAGE_TEXT);
      await fetchPipelines(selectedDeviceId, res.data.id);
      setActiveTab(TAB_DETAIL);
    } catch (submitError) {
      console.error('Error creating pipeline:', submitError);
      setError(submitError.response?.data?.error || 'Failed to create pipeline');
    } finally {
      setSubmitting(false);
    }
  };

  const handleMoveContact = async (chatId, stageId) => {
    if (!selectedDeviceId || !selectedPipelineId) return;

    try {
      await api.patch(`/pipelines/assign?deviceId=${selectedDeviceId}`, {
        chatId,
        pipelineId: selectedPipelineId,
        stageId
      });
      await fetchPipelines(selectedDeviceId, selectedPipelineId);
    } catch (moveError) {
      console.error('Error moving contact pipeline stage:', moveError);
      setError(moveError.response?.data?.error || 'Failed to move contact');
    }
  };

  if (!selectedDeviceId && devices.length > 1) {
    return (
      <div style={styles.emptyShell}>
        {isMobile && (
          <div style={{ position: 'absolute', top: '1rem', left: '1rem' }}>
            <button className="mobile-header-btn" onClick={toggleSidebar}>
              <BsList size={28} />
            </button>
          </div>
        )}
        <div style={styles.emptyCard}>
          <h2 style={{ marginTop: 0 }}>Select Device</h2>
          <p style={styles.helperText}>Pilih device WhatsApp yang ingin dipakai untuk melihat pipeline kontak.</p>
          <div style={styles.deviceGrid}>
            {devices.map((device) => (
              <button key={device.id} style={styles.deviceButton} onClick={() => handleSelectDevice(device.id)}>
                <BsPhone size={18} color={device.status === 'connected' ? 'var(--brand-primary)' : 'var(--text-muted)'} />
                <div>
                  <div style={{ fontWeight: 600 }}>{device.name}</div>
                  <div style={styles.deviceMeta}>{device.status}</div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (!hasConfiguredDevices) {
    return (
      <div style={styles.emptyShell}>
        {isMobile && (
          <div style={{ position: 'absolute', top: '1rem', left: '1rem' }}>
            <button className="mobile-header-btn" onClick={toggleSidebar}>
              <BsList size={28} />
            </button>
          </div>
        )}
        <div style={styles.emptyCard}>
          <BsKanban size={40} color="var(--brand-primary)" />
          <h2>No Device Configured</h2>
          <p style={styles.helperText}>Tambahkan device WhatsApp di Settings sebelum mengelola pipeline per session.</p>
        </div>
      </div>
    );
  }

  return (
    <div style={styles.container}>
      <div className="page-header">
        <div style={{ display: 'flex', alignItems: 'center' }}>
          {isMobile && (
            <button className="mobile-header-btn" onClick={toggleSidebar} style={{ marginRight: '1rem' }}>
              <BsList size={28} />
            </button>
          )}
          <div>
            <h1 className="page-title">Pipeline</h1>
            <p className="page-subtitle">Kelola pipeline per kontak berdasarkan inbox device aktif.</p>
          </div>
        </div>
      </div>

      <div style={styles.layout}>
        <div className="card" style={styles.sidebarCard}>
          <div className="input-group">
            <label className="input-label">Device Session</label>
            <select className="input-field" value={selectedDeviceId} onChange={(e) => handleSelectDevice(e.target.value)}>
              <option value="">Select a device</option>
              {devices.map((device) => (
                <option key={device.id} value={device.id}>{device.name} {device.status === 'connected' ? '' : '(Offline)'}</option>
              ))}
            </select>
            <span style={styles.inputHint}>Pipeline di halaman ini hanya berlaku untuk session device yang dipilih.</span>
          </div>

          {connectedDevices.length === 0 ? (
            <div style={styles.infoBanner}>Device boleh dipilih walau sedang offline. Kontak akan memakai data chat yang tersimpan.</div>
          ) : null}

          {activeDevice?.status !== 'connected' ? (
            <div style={styles.infoBanner}>Session ini sedang offline. Anda tetap bisa melihat dan mengatur pipeline dari data yang sudah tersimpan.</div>
          ) : null}

          <div style={styles.panelHeader}>
            <h3 style={{ margin: 0 }}>Daftar Pipeline</h3>
          </div>

          <div style={styles.tabRow}>
            <button
              type="button"
              onClick={() => setActiveTab(TAB_OVERVIEW)}
              style={{ ...styles.tabButton, ...(activeTab === TAB_OVERVIEW ? styles.tabButtonActive : {}) }}
            >
              List Pipeline
            </button>
            <button
              type="button"
              onClick={() => setActiveTab(TAB_CREATE)}
              style={{ ...styles.tabButton, ...(activeTab === TAB_CREATE ? styles.tabButtonActive : {}) }}
            >
              Buat Pipeline
            </button>
            <button
              type="button"
              onClick={() => setActiveTab(TAB_DETAIL)}
              style={{ ...styles.tabButton, ...(activeTab === TAB_DETAIL ? styles.tabButtonActive : {}) }}
              disabled={!selectedPipelineId}
            >
              Detail Pipeline
            </button>
          </div>

          {activeTab === TAB_OVERVIEW ? (
            <div style={styles.tabPanel}>
              <div style={styles.pipelineList}>
                {pipelines.length === 0 ? (
                  <div style={styles.emptyInlineState}>Belum ada pipeline untuk session ini.</div>
                ) : (
                  pipelines.map((pipeline) => (
                    <button
                      key={pipeline.id}
                      type="button"
                      onClick={() => handleSelectPipeline(pipeline.id)}
                      style={{
                        ...styles.pipelineButton,
                        ...(selectedPipelineId === pipeline.id ? styles.pipelineButtonActive : {})
                      }}
                    >
                      <div style={{ fontWeight: 600 }}>{pipeline.name}</div>
                      <div style={styles.pipelineMeta}>{pipeline.totalContacts} kontak</div>
                    </button>
                  ))
                )}
              </div>
            </div>
          ) : null}

          {activeTab === TAB_CREATE ? (
            <form onSubmit={handleCreatePipeline} style={{ ...styles.createForm, borderTop: 'none', paddingTop: 0 }}>
              <div style={styles.panelHeader}>
                <h3 style={{ margin: 0 }}>Buat Pipeline</h3>
                <BsPlus color="var(--brand-primary)" />
              </div>
              <div className="input-group">
                <label className="input-label">Nama Pipeline</label>
                <input className="input-field" value={createName} onChange={(e) => setCreateName(e.target.value)} placeholder="Sales April" />
              </div>
              <div className="input-group">
                <label className="input-label">Tahapan</label>
                <input className="input-field" value={createStages} onChange={(e) => setCreateStages(e.target.value)} placeholder={DEFAULT_STAGE_TEXT} />
                <span style={styles.inputHint}>Pisahkan dengan koma.</span>
              </div>
              <button className="btn btn-primary" type="submit" disabled={submitting || !createName.trim()}>
                {submitting ? 'Menyimpan...' : 'Buat Pipeline'}
              </button>
            </form>
          ) : null}

          {activeTab === TAB_DETAIL ? (
            <div style={styles.tabPanel}>
              {board?.pipeline ? (
                <div style={styles.selectedPipelineCard}>
                  <div style={{ fontWeight: 700, fontSize: '1rem' }}>{board.pipeline.name}</div>
                  <div style={styles.pipelineMeta}>{board.columns.reduce((total, column) => total + column.contacts.length, 0)} kontak</div>
                  <div style={styles.stageSummaryList}>
                    {board.pipeline.stages.map((stage) => (
                      <div key={stage.id} style={styles.stageSummaryItem}>
                        <span style={{ ...styles.stageDot, backgroundColor: stage.color }} />
                        <span>{stage.name}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div style={styles.emptyInlineState}>Pilih pipeline dari tab list untuk melihat detail.</div>
              )}
            </div>
          ) : null}
        </div>

        <div style={styles.boardWrapper}>
          {error ? <div style={styles.errorBanner}>{error}</div> : null}
          {loading ? <div className="card" style={styles.emptyBoard}>Memuat pipeline...</div> : null}
          {!loading && activeTab === TAB_CREATE ? (
            <div className="card" style={styles.emptyBoard}>Gunakan tab buat pipeline untuk menambahkan board baru ke session device ini.</div>
          ) : null}
          {!loading && activeTab !== TAB_CREATE && !selectedPipelineId ? (
            <div className="card" style={styles.emptyBoard}>Pilih pipeline dari tab list, lalu lihat detailnya di tab detail pipeline.</div>
          ) : null}
          {!loading && activeTab !== TAB_CREATE && board ? (
            <div style={styles.columns}>
              {board.columns.map((column) => (
                <div key={column.id} className="card" style={styles.columnCard}>
                  <div style={styles.columnHeader}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <span style={{ ...styles.stageDot, backgroundColor: column.color }} />
                      <h3 style={{ margin: 0, fontSize: '1rem' }}>{column.name}</h3>
                    </div>
                    <span style={styles.columnCount}>{column.contacts.length}</span>
                  </div>

                  <div style={styles.contactList}>
                    {column.contacts.length === 0 ? (
                      <div style={styles.emptyStage}>Belum ada kontak di tahap ini.</div>
                    ) : (
                      column.contacts.map((contact) => (
                        <div key={contact.id} style={styles.contactCard}>
                          <div style={{ fontWeight: 600 }}>{contact.name}</div>
                          <div style={styles.contactMeta}>{contact.formattedPhoneNumber || (contact.phoneNumber ? `+${contact.phoneNumber}` : contact.id)}</div>
                          <div style={styles.contactMeta}>{contact.lastMessage?.body || 'Belum ada pesan terakhir'}</div>
                          <select
                            className="input-field"
                            value={contact.pipeline?.stageId || column.id}
                            onChange={(e) => handleMoveContact(contact.id, e.target.value)}
                            style={{ marginTop: '0.75rem' }}
                          >
                            {board.pipeline.stages.map((stage) => (
                              <option key={stage.id} value={stage.id}>{stage.name}</option>
                            ))}
                          </select>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
};

const styles = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    gap: '1.5rem',
    padding: '1.5rem',
    height: '100%',
    overflow: 'auto'
  },
  layout: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
    gap: '1.5rem',
    minHeight: 0
  },
  sidebarCard: {
    padding: '1.25rem',
    height: 'fit-content'
  },
  pipelineList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.75rem',
    marginBottom: '1.25rem'
  },
  pipelineButton: {
    width: '100%',
    textAlign: 'left',
    border: '1px solid var(--border-color)',
    borderRadius: '10px',
    backgroundColor: '#fff',
    padding: '0.875rem',
    cursor: 'pointer'
  },
  pipelineButtonActive: {
    borderColor: 'var(--brand-primary)',
    backgroundColor: 'var(--bg-secondary)'
  },
  pipelineMeta: {
    marginTop: '0.25rem',
    fontSize: '0.8125rem',
    color: 'var(--text-secondary)'
  },
  createForm: {
    borderTop: '1px solid var(--border-color)',
    paddingTop: '1rem'
  },
  tabRow: {
    display: 'flex',
    gap: '0.5rem',
    marginBottom: '1rem',
    flexWrap: 'wrap'
  },
  tabButton: {
    border: '1px solid var(--border-color)',
    backgroundColor: '#fff',
    color: 'var(--text-secondary)',
    borderRadius: '999px',
    padding: '0.45rem 0.8rem',
    fontSize: '0.8125rem',
    cursor: 'pointer'
  },
  tabButtonActive: {
    borderColor: 'var(--brand-primary)',
    backgroundColor: '#eff6ff',
    color: '#1d4ed8'
  },
  tabPanel: {
    minHeight: '180px'
  },
  panelHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: '1rem'
  },
  inputHint: {
    display: 'inline-block',
    marginTop: '0.35rem',
    fontSize: '0.75rem',
    color: 'var(--text-muted)'
  },
  boardWrapper: {
    minWidth: 0
  },
  columns: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
    gap: '1rem'
  },
  columnCard: {
    padding: '1rem',
    display: 'flex',
    flexDirection: 'column',
    minHeight: '420px'
  },
  columnHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: '1rem'
  },
  stageDot: {
    width: '10px',
    height: '10px',
    borderRadius: '50%'
  },
  columnCount: {
    fontSize: '0.8125rem',
    color: 'var(--text-secondary)'
  },
  contactList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.75rem'
  },
  contactCard: {
    border: '1px solid var(--border-color)',
    borderRadius: '10px',
    padding: '0.875rem',
    backgroundColor: '#fff'
  },
  selectedPipelineCard: {
    border: '1px solid var(--border-color)',
    borderRadius: '12px',
    padding: '1rem',
    backgroundColor: 'var(--bg-secondary)'
  },
  stageSummaryList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.5rem',
    marginTop: '1rem'
  },
  stageSummaryItem: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    fontSize: '0.875rem'
  },
  contactMeta: {
    marginTop: '0.35rem',
    fontSize: '0.8125rem',
    color: 'var(--text-secondary)',
    wordBreak: 'break-word'
  },
  emptyBoard: {
    padding: '2rem',
    textAlign: 'center',
    color: 'var(--text-secondary)'
  },
  emptyStage: {
    color: 'var(--text-secondary)',
    fontSize: '0.875rem'
  },
  emptyInlineState: {
    padding: '1rem',
    border: '1px dashed var(--border-color)',
    borderRadius: '10px',
    color: 'var(--text-secondary)',
    fontSize: '0.875rem'
  },
  errorBanner: {
    marginBottom: '1rem',
    padding: '0.875rem 1rem',
    borderRadius: '10px',
    backgroundColor: '#fef2f2',
    color: '#b91c1c',
    border: '1px solid #fecaca'
  },
  infoBanner: {
    marginBottom: '1rem',
    padding: '0.875rem 1rem',
    borderRadius: '10px',
    backgroundColor: '#eff6ff',
    color: '#1d4ed8',
    border: '1px solid #bfdbfe',
    fontSize: '0.875rem'
  },
  emptyShell: {
    height: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    padding: '2rem'
  },
  emptyCard: {
    maxWidth: '520px',
    width: '100%',
    backgroundColor: '#fff',
    borderRadius: '16px',
    padding: '2rem',
    textAlign: 'center',
    boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)'
  },
  helperText: {
    color: 'var(--text-secondary)',
    marginBottom: '1.25rem'
  },
  deviceGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
    gap: '0.75rem'
  },
  deviceButton: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.75rem',
    padding: '0.875rem',
    border: '1px solid var(--border-color)',
    borderRadius: '10px',
    backgroundColor: '#fff',
    cursor: 'pointer',
    textAlign: 'left'
  },
  deviceMeta: {
    fontSize: '0.75rem',
    color: 'var(--text-secondary)',
    textTransform: 'capitalize'
  }
};

export default PipelinePage;
