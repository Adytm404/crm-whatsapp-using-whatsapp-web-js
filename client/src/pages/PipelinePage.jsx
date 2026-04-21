import React, { useEffect, useMemo, useState } from 'react';
import { BsKanban, BsList, BsPhone, BsPlus, BsArrowRepeat, BsLightning, BsTrash, BsPencil, BsCheck2, BsX } from 'react-icons/bs';
import api from '../services/api';
import socket from '../services/socket';

function formatRelative(timestamp) {
  if (!timestamp) return 'never';
  const diffMs = Date.now() - timestamp;
  const absSec = Math.round(Math.abs(diffMs) / 1000);
  if (absSec < 60) return diffMs >= 0 ? `${absSec}s ago` : `in ${absSec}s`;
  const mins = Math.round(absSec / 60);
  if (mins < 60) return diffMs >= 0 ? `${mins} min ago` : `in ${mins} min`;
  const hours = Math.round(mins / 60);
  return diffMs >= 0 ? `${hours}h ago` : `in ${hours}h`;
}

function isRawWaId(value) {
  return /@(c|lid)\.us$/i.test(String(value || '').trim());
}

function displayPhone(contact) {
  if (!contact) return null;
  if (contact.formattedPhoneNumber) return contact.formattedPhoneNumber;
  if (contact.phoneNumber) return `+${contact.phoneNumber}`;
  return null;
}

const DESCRIPTION_HINTS = [
  {
    match: /(new|lead|awal|baru|prospek)/i,
    text: 'misal: Customer baru pertama kali kontak, masih tanya-tanya info awal'
  },
  {
    match: /(follow|tunggu|pending|menunggu)/i,
    text: 'misal: Sudah dikasih info / penawaran, customer belum balas 1-2 hari'
  },
  {
    match: /(nego|negotiation|diskusi|tawar)/i,
    text: 'misal: Sedang nego harga atau diskusi detail paket/produk'
  },
  {
    match: /(qualified|screen|cocok|siap)/i,
    text: 'misal: Customer cocok dengan target profil, siap ditawarkan paket'
  },
  {
    match: /(confirm|paid|bayar|transfer|setor)/i,
    text: 'misal: Customer sudah konfirmasi pembayaran / kirim bukti transfer'
  },
  {
    match: /(won|closed.?won|deal|jadi|selesai|donasi.*masuk)/i,
    text: 'misal: Customer sudah transfer / donasi berhasil diterima'
  },
  {
    match: /(lost|batal|tolak|reject|cancel|hilang)/i,
    text: 'misal: Customer menolak atau sudah 1 minggu tidak respon'
  }
];

const DEFAULT_DESCRIPTION_HINT = 'Jelaskan kondisi chat saat berada di tahap ini — semakin spesifik, AI makin akurat.';

function getDescriptionPlaceholder(stageName) {
  const name = String(stageName || '').trim();
  if (!name) return DEFAULT_DESCRIPTION_HINT;
  const hit = DESCRIPTION_HINTS.find((h) => h.match.test(name));
  return hit ? hit.text : DEFAULT_DESCRIPTION_HINT;
}

const DEFAULT_NEW_STAGES = [
  { name: 'New Lead', description: '' },
  { name: 'Follow Up', description: '' },
  { name: 'Won', description: '' }
];
const DEFAULT_MAX_CHATS = 200;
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
  const [createStages, setCreateStages] = useState(() => DEFAULT_NEW_STAGES.map((s) => ({ ...s })));
  const [createMaxChats, setCreateMaxChats] = useState(DEFAULT_MAX_CHATS);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [schedulerStatus, setSchedulerStatus] = useState(null);
  const [isTriggeringScheduler, setIsTriggeringScheduler] = useState(false);
  const [, forceTick] = useState(0);
  const [isEditingPipeline, setIsEditingPipeline] = useState(false);
  const [editName, setEditName] = useState('');
  const [editStages, setEditStages] = useState([]);
  const [editMaxChats, setEditMaxChats] = useState(DEFAULT_MAX_CHATS);
  const [isSavingEdit, setIsSavingEdit] = useState(false);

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

  useEffect(() => {
    const loadStatus = async () => {
      try {
        const res = await api.get('/pipeline-scheduler/status');
        setSchedulerStatus(res.data);
      } catch (statusError) {
        console.error('Error fetching scheduler status:', statusError);
      }
    };
    loadStatus();

    const handleSchedulerUpdate = (data) => setSchedulerStatus((prev) => ({ ...(prev || {}), ...data }));
    socket.on('pipeline_scheduler_update', handleSchedulerUpdate);

    const tickInterval = setInterval(() => forceTick((v) => v + 1), 30000);

    return () => {
      socket.off('pipeline_scheduler_update', handleSchedulerUpdate);
      clearInterval(tickInterval);
    };
  }, []);

  const handleRefreshScheduler = async () => {
    if (isTriggeringScheduler) return;
    setIsTriggeringScheduler(true);
    setError('');
    try {
      const body = {};
      if (selectedDeviceId) body.deviceId = selectedDeviceId;
      if (selectedPipelineId) body.pipelineId = selectedPipelineId;
      const res = await api.post('/pipeline-scheduler/trigger', body);
      setSchedulerStatus(res.data.status);

      const result = res.data.result || {};
      if (result.skipped) {
        setError(`Auto-assign skipped: ${result.reason || 'unknown reason'}`);
      } else if (result.note && result.totalUpdated === 0) {
        setError(`Auto-assign finished but nothing was updated — ${result.note}`);
      }

      if (selectedDeviceId) {
        fetchPipelines(selectedDeviceId, selectedPipelineId || '');
      }
    } catch (triggerError) {
      console.error('Error triggering pipeline scheduler:', triggerError);
      setError(triggerError.response?.data?.error || 'Failed to trigger pipeline auto-assignment');
    } finally {
      setIsTriggeringScheduler(false);
    }
  };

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
      .map((s) => ({
        name: String(s.name || '').trim(),
        description: String(s.description || '').trim()
      }))
      .filter((s) => s.name.length > 0);

    if (stages.length === 0) {
      setError('Minimal 1 stage dengan nama harus diisi');
      return;
    }

    try {
      setSubmitting(true);
      setError('');
      const res = await api.post(`/pipelines?deviceId=${selectedDeviceId}`, {
        name: createName,
        stages,
        maxChats: Number(createMaxChats) || DEFAULT_MAX_CHATS
      });

      setCreateName('');
      setCreateStages(DEFAULT_NEW_STAGES.map((s) => ({ ...s })));
      setCreateMaxChats(DEFAULT_MAX_CHATS);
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

  const handleStartEdit = () => {
    const selected = pipelines.find((p) => p.id === selectedPipelineId);
    if (!selected) return;
    setEditName(selected.name || '');
    setEditStages((selected.stages || []).map((s) => ({
      name: s.name || '',
      description: s.description || ''
    })));
    setEditMaxChats(Number(selected.maxChats) || DEFAULT_MAX_CHATS);
    setIsEditingPipeline(true);
    setError('');
  };

  const handleCancelEdit = () => {
    setIsEditingPipeline(false);
    setError('');
  };

  const handleSaveEdit = async (event) => {
    event.preventDefault();
    if (!selectedDeviceId || !selectedPipelineId || isSavingEdit) return;

    const stages = editStages
      .map((s) => ({
        name: String(s.name || '').trim(),
        description: String(s.description || '').trim()
      }))
      .filter((s) => s.name.length > 0);

    if (stages.length === 0) {
      setError('Minimal 1 stage dengan nama harus diisi');
      return;
    }

    try {
      setIsSavingEdit(true);
      setError('');
      await api.put(`/pipelines/${selectedPipelineId}?deviceId=${selectedDeviceId}`, {
        name: editName,
        stages,
        maxChats: Number(editMaxChats) || DEFAULT_MAX_CHATS
      });
      await fetchPipelines(selectedDeviceId, selectedPipelineId);
      setIsEditingPipeline(false);
    } catch (saveError) {
      console.error('Error saving pipeline edit:', saveError);
      setError(saveError.response?.data?.error || 'Failed to save pipeline changes');
    } finally {
      setIsSavingEdit(false);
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

      <div style={styles.schedulerBanner}>
        <div style={styles.schedulerLeft}>
          <div style={{ ...styles.schedulerIcon, ...(schedulerStatus?.isRunning ? styles.schedulerIconRunning : {}) }}>
            <BsLightning size={16} />
          </div>
          <div>
            <div style={styles.schedulerTitle}>
              Auto-assign via AI
              {schedulerStatus?.isRunning ? (
                <span style={styles.schedulerPillRunning}>
                  <span style={styles.schedulerDot} />
                  Running
                </span>
              ) : (
                <span style={styles.schedulerPillIdle}>Idle</span>
              )}
            </div>
            <div style={styles.schedulerMeta}>
              {schedulerStatus?.isRunning && schedulerStatus?.currentProgress
                ? `Processing chat ${schedulerStatus.currentProgress.processed}/${schedulerStatus.currentProgress.total}`
                : `Last run: ${formatRelative(schedulerStatus?.lastRunAt)} · Next run: ${formatRelative(schedulerStatus?.nextRunAt)}`}
              {schedulerStatus?.lastResult?.totalUpdated >= 0
                ? ` · Updated ${schedulerStatus.lastResult.totalUpdated} chat${schedulerStatus.lastResult.totalUpdated === 1 ? '' : 's'} last run`
                : ''}
              {schedulerStatus?.lastResult?.note ? ` · ${schedulerStatus.lastResult.note}` : ''}
            </div>
          </div>
        </div>
        <button
          type="button"
          className="btn btn-outline"
          style={styles.schedulerButton}
          onClick={handleRefreshScheduler}
          disabled={isTriggeringScheduler || schedulerStatus?.isRunning}
        >
          <BsArrowRepeat size={14} style={{ ...(isTriggeringScheduler || schedulerStatus?.isRunning ? { animation: 'pipe-spin 1s linear infinite' } : {}) }} />
          {schedulerStatus?.isRunning ? 'Running...' : 'Refresh now'}
        </button>
      </div>
      <style>{`@keyframes pipe-spin { to { transform: rotate(360deg); } }`}</style>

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
                <label className="input-label">Max Chats (1-500)</label>
                <input
                  className="input-field"
                  type="number"
                  min="1"
                  max="500"
                  value={createMaxChats}
                  onChange={(e) => setCreateMaxChats(e.target.value)}
                />
                <span style={styles.inputHint}>Jumlah maksimum chat yang akan di-classify oleh AI tiap run.</span>
              </div>

              <div className="input-group">
                <label className="input-label">Tahapan</label>
                <span style={styles.inputHint}>
                  Tulis nama stage + deskripsi biar LLM paham maksudnya. Contoh description: "customer sudah transfer donasi".
                </span>
              </div>

              {createStages.map((stage, idx) => (
                <div key={`create-stage-${idx}`} style={styles.stageRow}>
                  <div style={styles.stageRowHeader}>
                    <span style={styles.stageIndex}>{idx + 1}</span>
                    <input
                      className="input-field"
                      value={stage.name}
                      placeholder="Nama stage (misal: Follow Up)"
                      onChange={(e) => {
                        const next = [...createStages];
                        next[idx] = { ...next[idx], name: e.target.value };
                        setCreateStages(next);
                      }}
                      style={{ flex: 1 }}
                    />
                    <button
                      type="button"
                      style={styles.stageRemoveBtn}
                      disabled={createStages.length <= 1}
                      onClick={() => setCreateStages(createStages.filter((_, i) => i !== idx))}
                      title="Hapus stage"
                    >
                      <BsTrash size={14} />
                    </button>
                  </div>
                  <textarea
                    className="input-field"
                    value={stage.description}
                    rows={2}
                    maxLength={300}
                    placeholder={getDescriptionPlaceholder(stage.name)}
                    onChange={(e) => {
                      const next = [...createStages];
                      next[idx] = { ...next[idx], description: e.target.value };
                      setCreateStages(next);
                    }}
                    style={{ marginTop: '0.5rem', resize: 'vertical' }}
                  />
                </div>
              ))}

              <button
                type="button"
                className="btn btn-outline"
                style={{ marginBottom: '1rem' }}
                onClick={() => setCreateStages([...createStages, { name: '', description: '' }])}
              >
                <BsPlus /> Tambah Stage
              </button>

              <button className="btn btn-primary" type="submit" disabled={submitting || !createName.trim()}>
                {submitting ? 'Menyimpan...' : 'Buat Pipeline'}
              </button>
            </form>
          ) : null}

          {activeTab === TAB_DETAIL ? (
            <div style={styles.tabPanel}>
              {board?.pipeline ? (
                <div style={styles.selectedPipelineCard}>
                  <div style={styles.detailHeader}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '1rem' }}>{board.pipeline.name}</div>
                      <div style={styles.pipelineMeta}>
                        {board.columns.reduce((total, column) => total + column.contacts.length, 0)} kontak
                        {' · '}
                        Max {Number(board.pipeline.maxChats) || DEFAULT_MAX_CHATS} chats/run
                      </div>
                    </div>
                    {!isEditingPipeline ? (
                      <button type="button" className="btn btn-outline" style={styles.detailEditBtn} onClick={handleStartEdit}>
                        <BsPencil size={12} /> Edit
                      </button>
                    ) : null}
                  </div>

                  {!isEditingPipeline ? (
                    <div style={styles.stageSummaryList}>
                      {board.pipeline.stages.map((stage) => (
                        <div key={stage.id} style={styles.stageSummaryItem}>
                          <span style={{ ...styles.stageDot, backgroundColor: stage.color }} />
                          <div style={{ minWidth: 0 }}>
                            <div>{stage.name}</div>
                            {stage.description ? (
                              <div style={styles.stageSummaryDesc}>{stage.description}</div>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <form onSubmit={handleSaveEdit} style={{ marginTop: '0.75rem' }}>
                      <div className="input-group">
                        <label className="input-label">Nama Pipeline</label>
                        <input className="input-field" value={editName} onChange={(e) => setEditName(e.target.value)} />
                      </div>

                      <div className="input-group">
                        <label className="input-label">Max Chats (1-500)</label>
                        <input
                          className="input-field"
                          type="number"
                          min="1"
                          max="500"
                          value={editMaxChats}
                          onChange={(e) => setEditMaxChats(e.target.value)}
                        />
                      </div>

                      <div className="input-group">
                        <label className="input-label">Tahapan</label>
                      </div>

                      {editStages.map((stage, idx) => (
                        <div key={`edit-stage-${idx}`} style={styles.stageRow}>
                          <div style={styles.stageRowHeader}>
                            <span style={styles.stageIndex}>{idx + 1}</span>
                            <input
                              className="input-field"
                              value={stage.name}
                              placeholder="Nama stage"
                              onChange={(e) => {
                                const next = [...editStages];
                                next[idx] = { ...next[idx], name: e.target.value };
                                setEditStages(next);
                              }}
                              style={{ flex: 1 }}
                            />
                            <button
                              type="button"
                              style={styles.stageRemoveBtn}
                              disabled={editStages.length <= 1}
                              onClick={() => setEditStages(editStages.filter((_, i) => i !== idx))}
                            >
                              <BsTrash size={14} />
                            </button>
                          </div>
                          <textarea
                            className="input-field"
                            value={stage.description}
                            rows={2}
                            maxLength={300}
                            placeholder={getDescriptionPlaceholder(stage.name)}
                            onChange={(e) => {
                              const next = [...editStages];
                              next[idx] = { ...next[idx], description: e.target.value };
                              setEditStages(next);
                            }}
                            style={{ marginTop: '0.5rem', resize: 'vertical' }}
                          />
                        </div>
                      ))}

                      <button
                        type="button"
                        className="btn btn-outline"
                        style={{ marginBottom: '1rem' }}
                        onClick={() => setEditStages([...editStages, { name: '', description: '' }])}
                      >
                        <BsPlus /> Tambah Stage
                      </button>

                      <div style={{ display: 'flex', gap: '0.5rem' }}>
                        <button className="btn btn-primary" type="submit" disabled={isSavingEdit || !editName.trim()}>
                          <BsCheck2 size={14} /> {isSavingEdit ? 'Menyimpan...' : 'Simpan'}
                        </button>
                        <button className="btn btn-outline" type="button" onClick={handleCancelEdit} disabled={isSavingEdit}>
                          <BsX size={14} /> Batal
                        </button>
                      </div>
                    </form>
                  )}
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
                      column.contacts.map((contact) => {
                        const phoneLine = displayPhone(contact);
                        const showName = contact.name && !isRawWaId(contact.name);
                        return (
                        <div key={contact.id} style={styles.contactCard}>
                          <div style={{ fontWeight: 600 }}>{showName ? contact.name : (phoneLine || 'Kontak tanpa nama')}</div>
                          {phoneLine && showName ? <div style={styles.contactMeta}>{phoneLine}</div> : null}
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
                        );
                      })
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
  schedulerBanner: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '1rem',
    padding: '0.9rem 1.1rem',
    backgroundColor: 'white',
    border: '1px solid var(--border-color)',
    borderRadius: '12px',
    flexWrap: 'wrap'
  },
  schedulerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.9rem',
    minWidth: 0,
    flex: 1
  },
  schedulerIcon: {
    width: '36px',
    height: '36px',
    borderRadius: '10px',
    backgroundColor: 'var(--bg-secondary)',
    color: 'var(--brand-primary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  schedulerIconRunning: {
    backgroundColor: 'var(--brand-primary)',
    color: 'white'
  },
  schedulerTitle: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    fontSize: '0.9rem',
    fontWeight: 600,
    color: 'var(--text-primary)'
  },
  schedulerPillRunning: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.3rem',
    padding: '0.1rem 0.5rem',
    borderRadius: '999px',
    fontSize: '0.7rem',
    fontWeight: 600,
    backgroundColor: '#fef3c7',
    color: '#b45309'
  },
  schedulerPillIdle: {
    display: 'inline-flex',
    alignItems: 'center',
    padding: '0.1rem 0.5rem',
    borderRadius: '999px',
    fontSize: '0.7rem',
    fontWeight: 500,
    backgroundColor: 'var(--bg-secondary)',
    color: 'var(--text-secondary)'
  },
  schedulerDot: {
    width: '6px',
    height: '6px',
    borderRadius: '50%',
    backgroundColor: '#d97706',
    animation: 'pipe-spin 1.2s linear infinite'
  },
  schedulerMeta: {
    fontSize: '0.75rem',
    color: 'var(--text-secondary)',
    marginTop: '0.15rem',
    lineHeight: 1.4
  },
  schedulerButton: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.4rem',
    fontSize: '0.8125rem',
    padding: '0.4rem 0.85rem',
    whiteSpace: 'nowrap'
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
    alignItems: 'flex-start',
    gap: '0.5rem',
    fontSize: '0.875rem'
  },
  stageSummaryDesc: {
    fontSize: '0.75rem',
    color: 'var(--text-secondary)',
    marginTop: '0.1rem',
    lineHeight: 1.4
  },
  detailHeader: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: '0.5rem'
  },
  detailEditBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.3rem',
    fontSize: '0.75rem',
    padding: '0.3rem 0.6rem',
    whiteSpace: 'nowrap'
  },
  stageRow: {
    display: 'flex',
    flexDirection: 'column',
    padding: '0.75rem',
    border: '1px solid var(--border-color)',
    borderRadius: '8px',
    marginBottom: '0.65rem',
    backgroundColor: 'var(--bg-secondary)'
  },
  stageRowHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem'
  },
  stageIndex: {
    width: '22px',
    height: '22px',
    borderRadius: '50%',
    backgroundColor: 'var(--brand-primary)',
    color: 'white',
    fontSize: '0.75rem',
    fontWeight: 600,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  stageRemoveBtn: {
    width: '28px',
    height: '28px',
    borderRadius: '6px',
    border: '1px solid var(--border-color)',
    backgroundColor: 'white',
    color: 'var(--danger, #dc2626)',
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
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
