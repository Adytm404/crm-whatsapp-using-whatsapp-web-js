import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BsKanban, BsList, BsPhone, BsPlus, BsArrowRepeat, BsLightning, BsTrash, BsPencil, BsCheck2, BsX, BsSearch, BsChatDots, BsInboxes, BsArrowUpRight, BsFilter, BsSortDown } from 'react-icons/bs';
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

function getInitials(contact) {
  const source = contact?.name && !isRawWaId(contact.name) ? contact.name : contact?.formattedPhoneNumber || contact?.phoneNumber || '';
  const clean = String(source).replace(/[+\-()\s]/g, '').trim();
  if (!clean) return '?';
  const parts = String(source).trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2 && !/^\d+$/.test(parts[0])) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return clean.slice(-2).toUpperCase();
}

function hexToRgba(hex, alpha) {
  if (!hex || typeof hex !== 'string') return `rgba(34, 197, 94, ${alpha})`;
  const m = hex.replace('#', '').match(/^([0-9a-f]{6})$/i);
  if (!m) return `rgba(34, 197, 94, ${alpha})`;
  const r = parseInt(m[1].slice(0, 2), 16);
  const g = parseInt(m[1].slice(2, 4), 16);
  const b = parseInt(m[1].slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

const DESCRIPTION_HINTS = [
  {
    match: /(new|lead|awal|baru|prospek)/i,
    text: 'e.g. The customer just contacted us for the first time and is still asking for basic information'
  },
  {
    match: /(follow|tunggu|pending|menunggu)/i,
    text: 'e.g. Pricing or an offer has been sent, but the customer has not replied in 1-2 days'
  },
  {
    match: /(nego|negotiation|diskusi|tawar)/i,
    text: 'e.g. The customer is negotiating price or discussing product/package details'
  },
  {
    match: /(qualified|screen|cocok|siap)/i,
    text: 'e.g. The customer matches the target profile and is ready for an offer'
  },
  {
    match: /(confirm|paid|bayar|transfer|setor)/i,
    text: 'e.g. The customer has confirmed payment or shared a transfer receipt'
  },
  {
    match: /(won|closed.?won|deal|jadi|selesai|donasi.*masuk)/i,
    text: 'e.g. Payment has been completed and successfully received'
  },
  {
    match: /(lost|batal|tolak|reject|cancel|hilang)/i,
    text: 'e.g. The customer declined or has been unresponsive for over a week'
  }
];

const DEFAULT_DESCRIPTION_HINT = 'Describe the chat condition for this stage. The more specific you are, the more accurate the AI classification becomes.';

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

const PipelinePage = ({ devices, activeDeviceId, setActiveDeviceId, isMobile, toggleSidebar }) => {
  const [selectedDeviceId, setSelectedDeviceId] = useState(activeDeviceId || '');
  const [pipelines, setPipelines] = useState([]);
  const [selectedPipelineId, setSelectedPipelineId] = useState('');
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
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [draggingId, setDraggingId] = useState(null);
  const [hoverColumn, setHoverColumn] = useState(null);
  const [search, setSearch] = useState('');
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [sortBy, setSortBy] = useState('newest');

  const navigate = useNavigate();

  const activeDevice = useMemo(
    () => devices.find((device) => device.id === selectedDeviceId),
    [devices, selectedDeviceId]
  );

  const filteredBoard = useMemo(() => {
    if (!board) return null;
    const q = search.trim().toLowerCase();
    const sortContacts = (list) => {
      const copy = [...list];
      if (sortBy === 'oldest') copy.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
      else if (sortBy === 'name') copy.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
      else copy.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      return copy;
    };
    const matches = (c) => {
      if (onlyUnread && !(Number(c.unreadCount) > 0)) return false;
      if (!q) return true;
      const hay = [c.name, c.phoneNumber, c.formattedPhoneNumber, c.lastMessage?.body]
        .filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    };
    return {
      ...board,
      columns: board.columns.map((col) => ({
        ...col,
        contacts: sortContacts(col.contacts.filter(matches))
      }))
    };
  }, [board, search, onlyUnread, sortBy]);

  const boardSummary = useMemo(() => {
    if (!filteredBoard) return { total: 0, unread: 0, lastActivity: 0 };
    let total = 0;
    let unread = 0;
    let lastActivity = 0;
    for (const col of filteredBoard.columns) {
      for (const c of col.contacts) {
        total += 1;
        if (Number(c.unreadCount) > 0) unread += Number(c.unreadCount);
        if ((c.timestamp || 0) > lastActivity) lastActivity = c.timestamp || 0;
      }
    }
    return { total, unread, lastActivity };
  }, [filteredBoard]);

  const hasConfiguredDevices = devices.length > 0;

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
      setError('At least one named stage is required');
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
      setIsCreateOpen(false);
      await fetchPipelines(selectedDeviceId, res.data.id);
    } catch (submitError) {
      console.error('Error creating pipeline:', submitError);
      setError(submitError.response?.data?.error || 'Failed to create pipeline');
    } finally {
      setSubmitting(false);
    }
  };

  const handleMoveContact = async (chatId, stageId) => {
    if (!selectedDeviceId || !selectedPipelineId) return;

    let sourceStageId = null;
    let contactRef = null;
    for (const col of board?.columns || []) {
      const hit = col.contacts.find((c) => c.id === chatId);
      if (hit) {
        sourceStageId = col.id;
        contactRef = hit;
        break;
      }
    }
    if (sourceStageId === stageId) return;

    const prevBoard = board;
    if (board && contactRef) {
      const targetStage = board.pipeline.stages.find((s) => s.id === stageId);
      const movedContact = targetStage
        ? {
            ...contactRef,
            pipeline: {
              ...(contactRef.pipeline || {}),
              pipelineId: board.pipeline.id,
              pipelineName: board.pipeline.name,
              stageId: targetStage.id,
              stageName: targetStage.name,
              stageColor: targetStage.color,
              assignedAt: Date.now()
            }
          }
        : contactRef;

      setBoard({
        ...board,
        columns: board.columns.map((col) => {
          if (col.id === sourceStageId) {
            return { ...col, contacts: col.contacts.filter((c) => c.id !== chatId) };
          }
          if (col.id === stageId) {
            return { ...col, contacts: [movedContact, ...col.contacts.filter((c) => c.id !== chatId)] };
          }
          return col;
        })
      });
    }

    try {
      await api.patch(`/pipelines/assign?deviceId=${selectedDeviceId}`, {
        chatId,
        pipelineId: selectedPipelineId,
        stageId
      });
      fetchPipelines(selectedDeviceId, selectedPipelineId);
    } catch (moveError) {
      console.error('Error moving contact pipeline stage:', moveError);
      setError(moveError.response?.data?.error || 'Failed to move contact');
      if (prevBoard) setBoard(prevBoard);
    }
  };

  const handleOpenInInbox = (chatId) => {
    if (!chatId || !selectedDeviceId) return;
    if (setActiveDeviceId) setActiveDeviceId(selectedDeviceId);
    navigate(`/inbox?chatId=${encodeURIComponent(chatId)}`);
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
      setError('At least one named stage is required');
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
          <p style={styles.helperText}>Choose the WhatsApp device you want to use to view the contact pipeline.</p>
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
          <p style={styles.helperText}>Add a WhatsApp device in Settings before managing session-based pipelines.</p>
        </div>
      </div>
    );
  }

  return (
    <div style={styles.container} className="page-gutter-children">
      <div className="page-header">
        <div style={{ display: 'flex', alignItems: 'center' }}>
          {isMobile && (
            <button className="mobile-header-btn" onClick={toggleSidebar} style={{ marginRight: '1rem' }}>
              <BsList size={28} />
            </button>
          )}
          <div>
            <h1 className="page-title">Pipeline</h1>
            <p className="page-subtitle">Manage per-contact pipelines based on the active device inbox.</p>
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

      <div style={styles.pipelineToolbar}>
        <div style={styles.toolbarField}>
          <label style={styles.toolbarLabel}>Device</label>
          <select
            className="input-field"
            style={styles.toolbarSelect}
            value={selectedDeviceId}
            onChange={(e) => handleSelectDevice(e.target.value)}
          >
            <option value="">Select a device</option>
            {devices.map((device) => (
              <option key={device.id} value={device.id}>{device.name}{device.status === 'connected' ? '' : ' (Offline)'}</option>
            ))}
          </select>
        </div>
        <div style={styles.toolbarField}>
          <label style={styles.toolbarLabel}>Pipeline</label>
          <select
            className="input-field"
            style={styles.toolbarSelect}
            value={selectedPipelineId}
            onChange={(e) => handleSelectPipeline(e.target.value)}
            disabled={!selectedDeviceId || pipelines.length === 0}
          >
            {pipelines.length === 0 ? (
                <option value="">No pipelines yet</option>
            ) : (
              <>
                <option value="">Select a pipeline</option>
                {pipelines.map((pipeline) => (
                  <option key={pipeline.id} value={pipeline.id}>
                    {pipeline.name} · {pipeline.totalContacts} contacts
                  </option>
                ))}
              </>
            )}
          </select>
        </div>
        <div style={styles.toolbarActions}>
          <button
            type="button"
            className="btn btn-outline"
            style={styles.toolbarBtn}
            onClick={handleStartEdit}
            disabled={!selectedPipelineId}
            title="Edit pipeline"
          >
            <BsPencil size={13} /> Edit
          </button>
          <button
            type="button"
            className="btn btn-primary"
            style={styles.toolbarBtn}
            onClick={() => setIsCreateOpen(true)}
            disabled={!selectedDeviceId}
          >
            <BsPlus size={16} /> New Pipeline
          </button>
        </div>
      </div>

      {activeDevice && activeDevice.status !== 'connected' ? (
        <div style={styles.inlineNotice}>
          Device <strong>{activeDevice.name}</strong> is offline. Pipelines can still be managed from saved data.
        </div>
      ) : null}

      <div style={styles.boardWrapper}>
        {error ? <div style={styles.errorBanner}>{error}</div> : null}
        {loading ? <div className="card" style={styles.emptyBoard}>Loading pipelines...</div> : null}
        {!loading && !selectedDeviceId ? (
          <div className="card" style={styles.emptyBoard}>Select a device in the toolbar to view pipelines.</div>
        ) : null}
        {!loading && selectedDeviceId && !selectedPipelineId ? (
          <div className="card" style={styles.emptyBoard}>
            {pipelines.length === 0
              ? 'No pipelines exist for this device yet. Click "New Pipeline" in the toolbar to create one.'
              : 'Select a pipeline in the toolbar to view the kanban board.'}
          </div>
        ) : null}
        {!loading && filteredBoard ? (
            <>
              <div style={styles.boardSummary}>
                <div style={styles.summaryItem}>
                  <span style={styles.summaryLabel}>Total Contacts</span>
                  <span style={styles.summaryValue}>{boardSummary.total}</span>
                </div>
                <div style={styles.summaryDivider} />
                <div style={styles.summaryItem}>
                  <span style={styles.summaryLabel}>Unread</span>
                  <span style={{ ...styles.summaryValue, color: boardSummary.unread > 0 ? 'var(--danger)' : 'var(--text-primary)' }}>
                    {boardSummary.unread}
                  </span>
                </div>
                <div style={styles.summaryDivider} />
                <div style={styles.summaryItem}>
                  <span style={styles.summaryLabel}>Last Activity</span>
                  <span style={styles.summaryValue}>{boardSummary.lastActivity ? formatRelative(boardSummary.lastActivity * 1000) : '—'}</span>
                </div>
              </div>

              <div style={styles.filterBar}>
                <div style={styles.searchWrap}>
                  <BsSearch size={14} color="var(--text-muted)" />
                  <input
                    type="text"
                    placeholder="Search by name, number, or message content..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    style={styles.searchInput}
                  />
                  {search ? (
                    <button type="button" onClick={() => setSearch('')} style={styles.searchClear} aria-label="Clear">
                      <BsX size={14} />
                    </button>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => setOnlyUnread((v) => !v)}
                  style={{ ...styles.filterChip, ...(onlyUnread ? styles.filterChipActive : {}) }}
                >
                  <BsFilter size={13} /> Only unread
                </button>
                <div style={styles.sortWrap}>
                  <BsSortDown size={13} color="var(--text-secondary)" />
                  <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} style={styles.sortSelect}>
                    <option value="newest">Newest</option>
                    <option value="oldest">Oldest</option>
                    <option value="name">Name A-Z</option>
                  </select>
                </div>
              </div>

              <div style={styles.columns}>
                {filteredBoard.columns.map((column) => {
                  const colUnread = column.contacts.reduce((acc, c) => acc + (Number(c.unreadCount) > 0 ? 1 : 0), 0);
                  const colLastTs = column.contacts.reduce((acc, c) => Math.max(acc, c.timestamp || 0), 0);
                  const isHover = hoverColumn === column.id;
                  return (
                    <div key={column.id} className="card" style={{ ...styles.columnCard, ...(isHover ? styles.columnCardDropHover : {}) }}>
                      <div style={{ ...styles.columnColorBar, backgroundColor: column.color }} />
                      <div style={styles.columnHeader}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0 }}>
                          <span style={{ ...styles.stageDot, backgroundColor: column.color }} />
                          <h3 style={styles.columnTitle} title={column.name}>{column.name}</h3>
                        </div>
                        <span
                          style={{
                            ...styles.columnCountBadge,
                            backgroundColor: hexToRgba(column.color, 0.15),
                            color: column.color
                          }}
                        >
                          {column.contacts.length}
                        </span>
                      </div>
                      <div style={styles.columnSubMeta}>
                        {colUnread > 0 ? `${colUnread} unread · ` : ''}
                        {colLastTs ? `activity ${formatRelative(colLastTs * 1000)}` : 'no activity yet'}
                      </div>

                      <div
                        style={{ ...styles.contactList, ...(isHover ? styles.contactListHover : {}) }}
                        onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (hoverColumn !== column.id) setHoverColumn(column.id); }}
                        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setHoverColumn(null); }}
                        onDrop={(e) => {
                          e.preventDefault();
                          const contactId = e.dataTransfer.getData('text/plain');
                          setHoverColumn(null);
                          setDraggingId(null);
                          if (contactId) handleMoveContact(contactId, column.id);
                        }}
                      >
                        {column.contacts.length === 0 ? (
                          <div style={styles.emptyStageBox}>
                            <BsInboxes size={22} color="var(--text-muted)" />
                            <span style={styles.emptyStageText}>No contacts in this stage yet.</span>
                            {isHover ? <span style={styles.emptyStageDrop}>Drop here to move</span> : null}
                          </div>
                        ) : (
                          column.contacts.map((contact) => {
                            const phoneLine = displayPhone(contact);
                            const showName = contact.name && !isRawWaId(contact.name);
                            const hasUnread = Number(contact.unreadCount) > 0;
                            const isDragging = draggingId === contact.id;
                            const lastMessage = contact.lastMessage?.body || 'No recent message';
                            const lastMsgFromMe = contact.lastMessage?.fromMe;
                            const lastTs = contact.lastMessage?.timestamp || contact.timestamp;
                            return (
                              <div
                                key={contact.id}
                                draggable
                                onDragStart={(e) => {
                                  e.dataTransfer.setData('text/plain', contact.id);
                                  e.dataTransfer.effectAllowed = 'move';
                                  setDraggingId(contact.id);
                                }}
                                onDragEnd={() => { setDraggingId(null); setHoverColumn(null); }}
                                style={{ ...styles.contactCard, ...(isDragging ? styles.contactCardDragging : {}) }}
                              >
                                <div style={styles.contactTop}>
                                  <div style={{ ...styles.avatar, backgroundColor: hexToRgba(column.color, 0.2), color: column.color }}>
                                    {contact.profilePic ? (
                                      <img
                                        src={contact.profilePic}
                                        alt=""
                                        style={styles.avatarImg}
                                        onError={(e) => { e.currentTarget.style.display = 'none'; }}
                                      />
                                    ) : (
                                      <span style={styles.avatarInitials}>{getInitials(contact)}</span>
                                    )}
                                  </div>
                                  <div style={{ minWidth: 0, flex: 1 }}>
                                    <div style={styles.contactName} title={showName ? contact.name : phoneLine}>
                                      {showName ? contact.name : (phoneLine || 'Unnamed contact')}
                                    </div>
                                    {phoneLine && showName ? <div style={styles.contactPhone}>{phoneLine}</div> : null}
                                  </div>
                                  {hasUnread ? (
                                    <span style={styles.unreadBadge} title={`${contact.unreadCount} unread`}>
                                      {contact.unreadCount}
                                    </span>
                                  ) : null}
                                </div>

                                <div style={styles.lastMessageLine}>
                                  {lastMsgFromMe ? <BsArrowUpRight size={11} color="var(--text-muted)" style={{ flexShrink: 0 }} /> : null}
                                  <span style={styles.lastMessageText}>{lastMessage}</span>
                                </div>

                                <div style={styles.contactFooter}>
                                  <span style={styles.contactTime}>{lastTs ? formatRelative(lastTs * 1000) : ''}</span>
                                  <div style={styles.contactActions}>
                                    <button
                                      type="button"
                                      style={styles.contactIconBtn}
                                      onClick={() => handleOpenInInbox(contact.id)}
                                      title="Open in Inbox"
                                      aria-label="Open in Inbox"
                                    >
                                      <BsChatDots size={13} />
                                    </button>
                                    {isMobile ? (
                                      <select
                                        className="input-field"
                                        value={contact.pipeline?.stageId || column.id}
                                        onChange={(e) => handleMoveContact(contact.id, e.target.value)}
                                        style={styles.mobileStageSelect}
                                      >
                                        {board.pipeline.stages.map((stage) => (
                                          <option key={stage.id} value={stage.id}>{stage.name}</option>
                                        ))}
                                      </select>
                                    ) : null}
                                  </div>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : null}
        </div>

        {isCreateOpen ? (
          <div style={styles.modalOverlay} onClick={() => !submitting && setIsCreateOpen(false)}>
            <div className="card" style={styles.modalCard} onClick={(e) => e.stopPropagation()}>
              <div style={styles.modalHeader}>
                <div>
                  <h3 style={{ margin: 0 }}>Create New Pipeline</h3>
                  <div style={styles.modalSubtitle}>Define the stages and descriptions so the AI can classify chats accurately.</div>
                </div>
                <button type="button" style={styles.modalCloseBtn} onClick={() => !submitting && setIsCreateOpen(false)} aria-label="Close">
                  <BsX size={20} />
                </button>
              </div>
              <form onSubmit={handleCreatePipeline} style={styles.modalBody}>
                <div className="input-group">
                  <label className="input-label">Pipeline Name</label>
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
                  <span style={styles.inputHint}>Maximum number of chats the AI will classify per run.</span>
                </div>

                <div className="input-group">
                  <label className="input-label">Stages</label>
                  <span style={styles.inputHint}>
                    Write the stage name and description so the LLM understands the meaning. Example: "customer has completed the donation transfer".
                  </span>
                </div>

                {createStages.map((stage, idx) => (
                  <div key={`create-stage-${idx}`} style={styles.stageRow}>
                    <div style={styles.stageRowHeader}>
                      <span style={styles.stageIndex}>{idx + 1}</span>
                      <input
                        className="input-field"
                        value={stage.name}
                        placeholder="Stage name (e.g. Follow Up)"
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
                        title="Remove stage"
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
                  <BsPlus /> Add Stage
                </button>

                <div style={styles.modalFooter}>
                  <button className="btn btn-outline" type="button" onClick={() => setIsCreateOpen(false)} disabled={submitting}>
                    Cancel
                  </button>
                  <button className="btn btn-primary" type="submit" disabled={submitting || !createName.trim()}>
                    {submitting ? 'Saving...' : 'Create Pipeline'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        ) : null}

        {isEditingPipeline && board?.pipeline ? (
          <div style={styles.modalOverlay} onClick={() => !isSavingEdit && handleCancelEdit()}>
            <div className="card" style={styles.modalCard} onClick={(e) => e.stopPropagation()}>
              <div style={styles.modalHeader}>
                <div>
                  <h3 style={{ margin: 0 }}>Edit Pipeline</h3>
                  <div style={styles.modalSubtitle}>
                    {board.pipeline.name} · {board.columns.reduce((total, column) => total + column.contacts.length, 0)} contacts
                  </div>
                </div>
                <button type="button" style={styles.modalCloseBtn} onClick={handleCancelEdit} disabled={isSavingEdit} aria-label="Close">
                  <BsX size={20} />
                </button>
              </div>
              <form onSubmit={handleSaveEdit} style={styles.modalBody}>
                <div className="input-group">
                  <label className="input-label">Pipeline Name</label>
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
                  <label className="input-label">Stages</label>
                </div>

                {editStages.map((stage, idx) => (
                  <div key={`edit-stage-${idx}`} style={styles.stageRow}>
                    <div style={styles.stageRowHeader}>
                      <span style={styles.stageIndex}>{idx + 1}</span>
                      <input
                        className="input-field"
                        value={stage.name}
                        placeholder="Stage name"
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
                  <BsPlus /> Add Stage
                </button>

                <div style={styles.modalFooter}>
                  <button className="btn btn-outline" type="button" onClick={handleCancelEdit} disabled={isSavingEdit}>
                    Cancel
                  </button>
                  <button className="btn btn-primary" type="submit" disabled={isSavingEdit || !editName.trim()}>
                    <BsCheck2 size={14} /> {isSavingEdit ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        ) : null}
      </div>
    );
};

const styles = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    gap: '1rem',
    padding: '0 0 20px',
    height: '100%',
    minHeight: 0,
    overflow: 'hidden'
  },
  pipelineToolbar: {
    display: 'flex',
    alignItems: 'flex-end',
    gap: '0.75rem',
    padding: '0.875rem 1rem',
    background: 'white',
    border: '1px solid var(--border-color)',
    borderRadius: '12px',
    flexWrap: 'wrap'
  },
  toolbarField: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.25rem',
    minWidth: '180px',
    flex: '1 1 200px'
  },
  toolbarLabel: {
    fontSize: '0.7rem',
    fontWeight: 600,
    color: 'var(--text-muted)',
    textTransform: 'uppercase',
    letterSpacing: '0.03em'
  },
  toolbarSelect: {
    height: '38px',
    padding: '0 0.75rem'
  },
  toolbarActions: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    marginLeft: 'auto'
  },
  toolbarBtn: {
    height: '38px',
    padding: '0 0.875rem',
    fontSize: '0.825rem',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.35rem',
    whiteSpace: 'nowrap'
  },
  inlineNotice: {
    padding: '0.65rem 0.9rem',
    borderRadius: '10px',
    background: '#fff7ed',
    color: '#9a3412',
    border: '1px solid #fed7aa',
    fontSize: '0.8rem'
  },
  modalOverlay: {
    position: 'fixed',
    inset: 0,
    background: 'rgba(15, 23, 42, 0.45)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '1rem',
    zIndex: 1000
  },
  modalCard: {
    width: '100%',
    maxWidth: '560px',
    maxHeight: '85vh',
    display: 'flex',
    flexDirection: 'column',
    padding: 0,
    overflow: 'hidden'
  },
  modalHeader: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: '0.75rem',
    padding: '1rem 1.25rem',
    borderBottom: '1px solid var(--border-color)'
  },
  modalSubtitle: {
    marginTop: '0.25rem',
    fontSize: '0.8rem',
    color: 'var(--text-secondary)'
  },
  modalCloseBtn: {
    width: 32,
    height: 32,
    border: 'none',
    background: 'transparent',
    color: 'var(--text-muted)',
    cursor: 'pointer',
    borderRadius: 6,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  modalBody: {
    padding: '1rem 1.25rem',
    overflow: 'auto',
    flex: 1
  },
  modalFooter: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: '0.5rem',
    paddingTop: '0.5rem',
    borderTop: '1px solid var(--border-color)',
    marginTop: '0.5rem',
    paddingBottom: '0.25rem',
    position: 'sticky',
    bottom: 0,
    background: 'white'
  },
  schedulerBanner: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '1rem',
    padding: '0.65rem 0.9rem',
    backgroundColor: 'white',
    border: '1px solid var(--border-color)',
    borderRadius: '10px',
    flexWrap: 'wrap',
    flexShrink: 0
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
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '1rem',
    flex: 1,
    minHeight: 0,
    overflow: 'hidden',
    position: 'relative'
  },
  boardSummary: {
    display: 'flex',
    alignItems: 'stretch',
    gap: '0',
    padding: '0.625rem 0.875rem',
    background: 'white',
    border: '1px solid var(--border-color)',
    borderRadius: '10px',
    flexWrap: 'wrap',
    flexShrink: 0
  },
  summaryItem: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.2rem',
    padding: '0 1rem',
    flex: 1,
    minWidth: '120px'
  },
  summaryLabel: {
    fontSize: '0.7rem',
    color: 'var(--text-muted)',
    textTransform: 'uppercase',
    letterSpacing: '0.03em',
    fontWeight: 600
  },
  summaryValue: {
    fontSize: '1.05rem',
    fontWeight: 700,
    color: 'var(--text-primary)'
  },
  summaryDivider: {
    width: '1px',
    backgroundColor: 'var(--border-color)'
  },
  filterBar: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    flexWrap: 'wrap',
    flexShrink: 0
  },
  searchWrap: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    background: 'white',
    border: '1px solid var(--border-color)',
    borderRadius: '8px',
    padding: '0 0.625rem',
    flex: 1,
    minWidth: '220px',
    height: '38px'
  },
  searchInput: {
    flex: 1,
    border: 'none',
    outline: 'none',
    fontSize: '0.875rem',
    background: 'transparent',
    color: 'var(--text-primary)',
    fontFamily: 'inherit'
  },
  searchClear: {
    border: 'none',
    background: 'transparent',
    color: 'var(--text-muted)',
    cursor: 'pointer',
    padding: '0.25rem',
    display: 'flex',
    alignItems: 'center'
  },
  filterChip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.35rem',
    padding: '0 0.75rem',
    height: '38px',
    borderRadius: '8px',
    border: '1px solid var(--border-color)',
    background: 'white',
    color: 'var(--text-secondary)',
    cursor: 'pointer',
    fontSize: '0.825rem',
    fontWeight: 500
  },
  filterChipActive: {
    borderColor: 'var(--brand-primary)',
    background: 'var(--sidebar-active-bg)',
    color: 'var(--sidebar-active-text)'
  },
  sortWrap: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.35rem',
    padding: '0 0.625rem',
    height: '38px',
    border: '1px solid var(--border-color)',
    borderRadius: '8px',
    background: 'white'
  },
  sortSelect: {
    border: 'none',
    outline: 'none',
    background: 'transparent',
    fontSize: '0.825rem',
    color: 'var(--text-primary)',
    cursor: 'pointer',
    fontFamily: 'inherit'
  },
  columns: {
    display: 'flex',
    gap: '1rem',
    flex: 1,
    minHeight: 0,
    overflowX: 'auto',
    overflowY: 'hidden',
    paddingBottom: '0.5rem'
  },
  columnCard: {
    padding: '0',
    display: 'flex',
    flexDirection: 'column',
    width: '300px',
    minWidth: '300px',
    maxWidth: '300px',
    height: '100%',
    overflow: 'hidden',
    position: 'relative',
    transition: 'box-shadow 0.15s ease, border-color 0.15s ease'
  },
  columnCardDropHover: {
    borderColor: 'var(--brand-primary)',
    boxShadow: '0 0 0 3px rgba(34, 197, 94, 0.15)'
  },
  columnColorBar: {
    height: '4px',
    width: '100%'
  },
  columnHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '0.875rem 1rem 0.25rem 1rem',
    gap: '0.5rem'
  },
  columnTitle: {
    margin: 0,
    fontSize: '0.95rem',
    fontWeight: 700,
    color: 'var(--text-primary)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  columnSubMeta: {
    padding: '0 1rem 0.75rem 1rem',
    fontSize: '0.7rem',
    color: 'var(--text-muted)',
    borderBottom: '1px solid var(--border-color)'
  },
  stageDot: {
    width: '10px',
    height: '10px',
    borderRadius: '50%',
    flexShrink: 0
  },
  columnCount: {
    fontSize: '0.8125rem',
    color: 'var(--text-secondary)'
  },
  columnCountBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: '26px',
    height: '22px',
    padding: '0 0.5rem',
    borderRadius: '999px',
    fontSize: '0.75rem',
    fontWeight: 700,
    flexShrink: 0
  },
  contactList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.625rem',
    padding: '0.875rem',
    flex: 1,
    minHeight: '100px',
    overflowY: 'auto',
    overflowX: 'hidden',
    transition: 'background-color 0.15s ease'
  },
  contactListHover: {
    backgroundColor: 'rgba(34, 197, 94, 0.04)'
  },
  contactCard: {
    border: '1px solid var(--border-color)',
    borderRadius: '10px',
    padding: '0.75rem',
    backgroundColor: '#fff',
    cursor: 'grab',
    transition: 'box-shadow 0.15s ease, transform 0.15s ease, opacity 0.15s ease',
    display: 'flex',
    flexDirection: 'column',
    gap: '0.5rem'
  },
  contactCardDragging: {
    opacity: 0.5,
    cursor: 'grabbing',
    boxShadow: '0 4px 12px rgba(0, 0, 0, 0.12)'
  },
  contactTop: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.625rem'
  },
  avatar: {
    width: '36px',
    height: '36px',
    borderRadius: '50%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    overflow: 'hidden',
    fontWeight: 700
  },
  avatarImg: {
    width: '100%',
    height: '100%',
    objectFit: 'cover'
  },
  avatarInitials: {
    fontSize: '0.75rem',
    lineHeight: 1
  },
  contactName: {
    fontWeight: 600,
    fontSize: '0.875rem',
    color: 'var(--text-primary)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  contactPhone: {
    marginTop: '0.1rem',
    fontSize: '0.7rem',
    color: 'var(--text-muted)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  unreadBadge: {
    minWidth: '20px',
    height: '20px',
    padding: '0 0.375rem',
    borderRadius: '10px',
    backgroundColor: 'var(--danger)',
    color: 'white',
    fontSize: '0.7rem',
    fontWeight: 700,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  lastMessageLine: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.35rem',
    minWidth: 0
  },
  lastMessageText: {
    fontSize: '0.8rem',
    color: 'var(--text-secondary)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    flex: 1
  },
  contactFooter: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '0.5rem',
    marginTop: '0.25rem'
  },
  contactTime: {
    fontSize: '0.7rem',
    color: 'var(--text-muted)'
  },
  contactActions: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.375rem'
  },
  contactIconBtn: {
    width: '28px',
    height: '28px',
    borderRadius: '6px',
    border: '1px solid var(--border-color)',
    background: 'white',
    color: 'var(--text-secondary)',
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center'
  },
  mobileStageSelect: {
    padding: '0.25rem 0.5rem',
    fontSize: '0.75rem',
    height: '28px'
  },
  emptyStageBox: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '0.35rem',
    padding: '1.5rem 0.75rem',
    border: '1px dashed var(--border-color)',
    borderRadius: '10px',
    color: 'var(--text-muted)',
    textAlign: 'center'
  },
  emptyStageText: {
    fontSize: '0.8125rem'
  },
  emptyStageDrop: {
    fontSize: '0.7rem',
    color: 'var(--brand-primary)',
    fontWeight: 600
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
