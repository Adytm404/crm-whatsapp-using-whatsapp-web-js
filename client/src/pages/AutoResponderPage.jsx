import React, { useEffect, useMemo, useState } from 'react';
import { BsClockHistory, BsList, BsPlusLg, BsTrash, BsPencilSquare, BsRobot, BsPaperclip, BsX } from 'react-icons/bs';
import api from '../services/api';
import Modal from '../components/Modal';
import { NeedsDepositTag } from '../components/BillingLock';

const DAY_OPTIONS = [
  { value: 'mon', label: 'Mon' },
  { value: 'tue', label: 'Tue' },
  { value: 'wed', label: 'Wed' },
  { value: 'thu', label: 'Thu' },
  { value: 'fri', label: 'Fri' },
  { value: 'sat', label: 'Sat' },
  { value: 'sun', label: 'Sun' }
];

const EMPTY_FORM = {
  name: '',
  deviceId: '',
  enabled: true,
  enableTyping: true,
  oncePerDayPerUser: false,
  messageMode: 'caption',
  triggerType: 'all',
  keywordsText: '',
  replyText: '',
  scheduleType: 'always',
  days: [],
  startTime: '09:00',
  endTime: '17:00',
  existingMedia: null,
  uploadedFile: null,
  removeMedia: false
};

const DEFAULT_TIMEZONE = 'Asia/Jakarta';

const AutoResponderPage = ({ devices, isMobile, toggleSidebar }) => {
  const [rules, setRules] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [timezone, setTimezone] = useState(DEFAULT_TIMEZONE);
  const [modal, setModal] = useState({ isOpen: false, type: 'alert', title: '', message: '', onConfirm: null });

  const connectedDevices = useMemo(() => devices.filter((device) => device.status === 'connected'), [devices]);
  const hasConfiguredDevices = devices.length > 0;

  const closeModal = () => setModal((prev) => ({ ...prev, isOpen: false }));

  const fetchRules = async () => {
    try {
      setLoading(true);
      const res = await api.get('/auto-responders');
      setRules(Array.isArray(res.data) ? res.data : []);
    } catch (error) {
      console.error('Error fetching auto responders:', error);
      setModal({
        isOpen: true,
        type: 'danger',
        title: 'Load failed',
        message: 'Failed to load auto responder rules.',
        onConfirm: closeModal
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRules();

    api.get('/ai-settings/public')
      .then((res) => setTimezone(res.data?.timezone || DEFAULT_TIMEZONE))
      .catch((error) => console.error('Error fetching timezone setting:', error));
  }, []);

  useEffect(() => {
    if (!form.deviceId && devices.length === 1) {
      setForm((prev) => ({ ...prev, deviceId: devices[0].id }));
    }
  }, [devices, form.deviceId]);

  const resetForm = () => {
    setEditingId(null);
    setShowForm(false);
    setForm({
      ...EMPTY_FORM,
      deviceId: devices.length === 1 ? devices[0].id : ''
    });
  };

  const openCreateForm = () => {
    setEditingId(null);
    setForm({
      ...EMPTY_FORM,
      deviceId: devices.length === 1 ? devices[0].id : ''
    });
    setShowForm(true);
  };

  const openEditForm = (rule) => {
    setEditingId(rule.id);
    setForm({
      name: rule.name || '',
      deviceId: rule.deviceId || '',
      enabled: rule.enabled !== false,
      enableTyping: rule.enableTyping !== false,
      oncePerDayPerUser: rule.oncePerDayPerUser === true,
      messageMode: rule.messageMode || 'caption',
      triggerType: rule.triggerType || 'all',
      keywordsText: Array.isArray(rule.keywords) ? rule.keywords.join(', ') : '',
      replyText: rule.replyText || '',
      scheduleType: rule.scheduleType || 'always',
      days: Array.isArray(rule.days) ? rule.days : [],
      startTime: rule.startTime || '09:00',
      endTime: rule.endTime || '17:00',
      existingMedia: rule.media || null,
      uploadedFile: null,
      removeMedia: false
    });
    setShowForm(true);
  };

  const submitForm = async (event) => {
    event.preventDefault();

    try {
      setSaving(true);
      const payload = new FormData();
      payload.append('name', form.name);
      payload.append('deviceId', form.deviceId);
      payload.append('enabled', String(form.enabled));
      payload.append('enableTyping', String(form.enableTyping));
      payload.append('oncePerDayPerUser', String(form.oncePerDayPerUser));
      payload.append('triggerType', form.triggerType);
      payload.append('keywords', JSON.stringify(form.keywordsText.split(',').map((keyword) => keyword.trim()).filter(Boolean)));
      payload.append('replyText', form.replyText);
      payload.append('messageMode', form.messageMode);
      payload.append('scheduleType', form.scheduleType);
      payload.append('days', JSON.stringify(form.days));
      payload.append('startTime', form.startTime);
      payload.append('endTime', form.endTime);

      const shouldKeepExistingMedia = !!form.existingMedia && !form.removeMedia && !form.uploadedFile;
      payload.append('keepExistingMedia', String(shouldKeepExistingMedia));
      if (shouldKeepExistingMedia) {
        payload.append('existingMedia', JSON.stringify(form.existingMedia));
      }
      if (form.uploadedFile) {
        payload.append('file', form.uploadedFile);
      }

      let res;
      if (editingId) {
        res = await api.put(`/auto-responders/${editingId}`, payload, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });
        setRules((prev) => [res.data, ...prev.filter((rule) => rule.id !== editingId)]);
      } else {
        res = await api.post('/auto-responders', payload, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });
        setRules((prev) => [res.data, ...prev.filter((rule) => rule.id !== res.data.id)]);
      }

      resetForm();
    } catch (error) {
      console.error('Error saving auto responder:', error);
      setModal({
        isOpen: true,
        type: 'danger',
        title: 'Save failed',
        message: error.response?.data?.error || 'Failed to save auto responder rule.',
        onConfirm: closeModal
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (rule) => {
    setModal({
      isOpen: true,
      type: 'danger',
      title: 'Delete auto responder',
      message: `Delete rule "${rule.name}"?`,
      onConfirm: async () => {
        closeModal();
        try {
          await api.delete(`/auto-responders/${rule.id}`);
          setRules((prev) => prev.filter((item) => item.id !== rule.id));
        } catch (error) {
          setModal({
            isOpen: true,
            type: 'danger',
            title: 'Delete failed',
            message: error.response?.data?.error || 'Failed to delete auto responder rule.',
            onConfirm: closeModal
          });
        }
      }
    });
  };

  const handleToggleRule = async (rule) => {
    try {
      const res = await api.put(`/auto-responders/${rule.id}`, { ...rule, enabled: !rule.enabled });
      setRules((prev) => [res.data, ...prev.filter((item) => item.id !== rule.id)]);
    } catch (error) {
      setModal({
        isOpen: true,
        type: 'danger',
        title: 'Update failed',
        message: error.response?.data?.error || 'Failed to update rule status.',
        onConfirm: closeModal
      });
    }
  };

  const toggleDay = (dayValue) => {
    setForm((prev) => ({
      ...prev,
      days: prev.days.includes(dayValue)
        ? prev.days.filter((day) => day !== dayValue)
        : [...prev.days, dayValue]
    }));
  };

  const getDeviceName = (deviceId) => devices.find((device) => device.id === deviceId)?.name || deviceId;

  const formatSchedule = (rule) => {
    if (rule.scheduleType === 'always') return 'Always active';
    if (rule.scheduleType === 'time') return `${rule.startTime} - ${rule.endTime} (${timezone})`;
    if (rule.scheduleType === 'days') return `Days: ${(rule.days || []).join(', ')}`;
    return `${(rule.days || []).join(', ')} • ${rule.startTime} - ${rule.endTime} (${timezone})`;
  };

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
            <h1 className="page-title">Auto responder</h1>
            <p className="page-subtitle">Attach automatic reply rules to the right WhatsApp session and schedule</p>
            <p className="text-muted" style={{ margin: '0.35rem 0 0', fontSize: '0.8125rem' }}>Schedule timezone: {timezone}</p>
          </div>
        </div>
      </div>

      <div style={styles.content}>
        <div style={{ ...styles.layout, gridTemplateColumns: isMobile ? '1fr' : '1.3fr 1fr' }}>
          <div className="card">
            <div style={styles.cardHeader}>
              <div style={styles.cardHeaderText}>
                <h3 style={styles.cardTitle}><BsRobot color="var(--brand-primary)" /> Rules</h3>
                <p className="text-muted" style={{ margin: '0.5rem 0 0 0', fontSize: '0.875rem' }}>
                  Incoming messages only. Each rule is pinned to one device session.
                </p>
              </div>
              <button type="button" className="btn btn-primary btn-sm" onClick={openCreateForm} disabled={!hasConfiguredDevices}>
                <BsPlusLg /> Add rule
              </button>
            </div>

            {!hasConfiguredDevices && (
              <div style={styles.emptyState}>
                <BsClockHistory size={40} color="var(--text-muted)" />
                <h3 style={{ marginBottom: '0.5rem' }}>No device configured</h3>
                <p className="text-muted" style={{ textAlign: 'center' }}>
                  Add a channel in Settings before creating auto responder rules.
                </p>
              </div>
            )}

            {hasConfiguredDevices && connectedDevices.length === 0 && (
              <div style={styles.infoBanner}>
                Rules can be configured now, but they only run while the assigned device session is connected.
              </div>
            )}

            {hasConfiguredDevices && loading && (
              <div style={styles.emptyState}>
                <div className="spinner" style={styles.spinner}></div>
                <p className="text-muted">Loading rules...</p>
              </div>
            )}

            {hasConfiguredDevices && !loading && rules.length === 0 && (
              <div style={styles.emptyState}>
                <BsRobot size={40} color="var(--brand-primary)" />
                <h3 style={{ marginBottom: '0.5rem' }}>No rules yet</h3>
                <p className="text-muted" style={{ textAlign: 'center' }}>
                  Add your first auto responder for greetings, office hours, or keyword-based replies.
                </p>
              </div>
            )}

            <div style={styles.ruleList}>
              {rules.map((rule) => (
                <div key={rule.id} style={{ ...styles.ruleCard, opacity: rule.enabled ? 1 : 0.7 }}>
                  <div style={styles.ruleHeader}>
                    <div>
                      <h4 style={{ margin: 0 }}>{rule.name}</h4>
                      <div style={styles.ruleMeta}>Device: {getDeviceName(rule.deviceId)}</div>
                    </div>
                    <label style={styles.toggleRow}>
                      <input
                        type="checkbox"
                        checked={rule.enabled !== false}
                        onChange={() => handleToggleRule(rule)}
                      />
                      <span>{rule.enabled !== false ? 'Active' : 'Paused'}</span>
                    </label>
                    {rule.enabled !== false && <NeedsDepositTag feature="auto_responder" label="Paused: needs deposit" />}
                  </div>

                  <div style={styles.badgeRow}>
                    <span style={styles.badge}>{rule.triggerType === 'keyword' ? 'Keyword trigger' : 'Every message'}</span>
                    <span style={styles.badge}>{formatSchedule(rule)}</span>
                    <span style={styles.badge}>{rule.enableTyping !== false ? 'Typing on' : 'Typing off'}</span>
                    <span style={styles.badge}>{rule.oncePerDayPerUser ? '1x per user/day' : 'Repeat allowed'}</span>
                    {rule.media ? <span style={styles.badge}>{rule.messageMode === 'separate' ? 'Media + separate text' : 'Media caption'}</span> : null}
                  </div>

                  {rule.triggerType === 'keyword' && rule.keywords?.length > 0 && (
                    <div style={styles.keywordRow}>
                      {rule.keywords.map((keyword) => (
                        <span key={keyword} style={styles.keywordChip}>{keyword}</span>
                      ))}
                    </div>
                  )}

                  <div style={styles.replyPreview}>{rule.replyText}</div>

                  <div style={styles.ruleActions}>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => openEditForm(rule)}>
                      <BsPencilSquare /> Edit
                    </button>
                    <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => handleDelete(rule)}>
                      <BsTrash /> Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="card">
            <h3 style={styles.cardTitle}>{editingId ? 'Edit rule' : 'Rule builder'}</h3>
            {!showForm ? (
              <div style={styles.builderEmpty}>
                <p className="text-muted" style={{ textAlign: 'center' }}>
                  Create a rule to auto reply by schedule, by active day, or when a keyword appears.
                </p>
              </div>
            ) : (
              <form onSubmit={submitForm}>
                <div className="input-group">
                  <label className="input-label">Rule name</label>
                  <input className="input-field" value={form.name} onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))} />
                </div>

                <div className="input-group">
                  <label className="input-label">Device session</label>
                  <select className="input-field" value={form.deviceId} onChange={(e) => setForm((prev) => ({ ...prev, deviceId: e.target.value }))}>
                    <option value="">Select a device</option>
                    {devices.map((device) => (
                      <option key={device.id} value={device.id}>{device.name} {device.status === 'connected' ? '' : '(offline)'}</option>
                    ))}
                  </select>
                </div>

                <div className="input-group">
                  <label className="input-label">Trigger</label>
                  <select className="input-field" value={form.triggerType} onChange={(e) => setForm((prev) => ({ ...prev, triggerType: e.target.value }))}>
                    <option value="all">Reply to every incoming message</option>
                    <option value="keyword">Reply when keyword appears</option>
                  </select>
                </div>

                {form.triggerType === 'keyword' && (
                  <div className="input-group">
                    <label className="input-label">Keywords</label>
                    <input
                      className="input-field"
                      placeholder="pricing, harga, katalog"
                      value={form.keywordsText}
                      onChange={(e) => setForm((prev) => ({ ...prev, keywordsText: e.target.value }))}
                    />
                    <small style={styles.helpText}>Separate multiple keywords with commas.</small>
                  </div>
                )}

                <div className="input-group">
                  <label className="input-label">Schedule type</label>
                  <select className="input-field" value={form.scheduleType} onChange={(e) => setForm((prev) => ({ ...prev, scheduleType: e.target.value }))}>
                    <option value="always">Always active</option>
                    <option value="time">Time range only</option>
                    <option value="days">Specific days only</option>
                    <option value="days_time">Specific days and time</option>
                  </select>
                </div>

                {(form.scheduleType === 'days' || form.scheduleType === 'days_time') && (
                  <div className="input-group">
                    <label className="input-label">Active days</label>
                    <div style={styles.daysGrid}>
                      {DAY_OPTIONS.map((day) => (
                        <label key={day.value} style={styles.dayOption}>
                          <input type="checkbox" checked={form.days.includes(day.value)} onChange={() => toggleDay(day.value)} />
                          <span>{day.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                {(form.scheduleType === 'time' || form.scheduleType === 'days_time') && (
                  <div style={styles.timeGrid}>
                    <div className="input-group">
                      <label className="input-label">Start time</label>
                      <input type="time" className="input-field" value={form.startTime} onChange={(e) => setForm((prev) => ({ ...prev, startTime: e.target.value }))} />
                    </div>
                    <div className="input-group">
                      <label className="input-label">End time</label>
                      <input type="time" className="input-field" value={form.endTime} onChange={(e) => setForm((prev) => ({ ...prev, endTime: e.target.value }))} />
                    </div>
                  </div>
                )}

                <div className="input-group">
                  <label className="input-label">Reply message</label>
                  <textarea
                    className="input-field"
                    rows={6}
                    value={form.replyText}
                    onChange={(e) => setForm((prev) => ({ ...prev, replyText: e.target.value }))}
                    placeholder="Hello, our admin team will reply during office hours."
                    style={{ resize: 'vertical' }}
                  />
                </div>

                <div className="input-group">
                  <label className="input-label">Attachment</label>
                  <label style={styles.uploadBox}>
                    <input
                      type="file"
                      style={{ display: 'none' }}
                      onChange={(e) => setForm((prev) => ({
                        ...prev,
                        uploadedFile: e.target.files?.[0] || null,
                        removeMedia: false
                      }))}
                    />
                    <BsPaperclip size={18} />
                    <span>{form.uploadedFile ? form.uploadedFile.name : 'Choose image or file'}</span>
                  </label>
                  {form.existingMedia && !form.removeMedia && !form.uploadedFile ? (
                    <div style={styles.mediaInfoRow}>
                      <a href={form.existingMedia.url} target="_blank" rel="noreferrer" style={styles.mediaLink}>
                        {form.existingMedia.originalname || form.existingMedia.filename}
                      </a>
                      <button
                        type="button"
                        className="btn btn-danger-ghost btn-icon btn-sm"
                        onClick={() => setForm((prev) => ({ ...prev, removeMedia: true, existingMedia: prev.existingMedia, uploadedFile: null }))}
                        aria-label="Remove attachment"
                        title="Remove attachment"
                      >
                        <BsX />
                      </button>
                    </div>
                  ) : null}
                  {form.uploadedFile ? (
                    <div style={styles.mediaInfoRow}>
                      <span style={styles.mediaName}>{form.uploadedFile.name}</span>
                      <button
                        type="button"
                        className="btn btn-danger-ghost btn-icon btn-sm"
                        onClick={() => setForm((prev) => ({ ...prev, uploadedFile: null }))}
                        aria-label="Remove selected file"
                        title="Remove selected file"
                      >
                        <BsX />
                      </button>
                    </div>
                  ) : null}
                  {form.existingMedia || form.uploadedFile ? (
                    <>
                      <select className="input-field" value={form.messageMode} onChange={(e) => setForm((prev) => ({ ...prev, messageMode: e.target.value }))}>
                        <option value="caption">Send text as caption</option>
                        <option value="separate">Send text as separate message</option>
                      </select>
                      <small style={styles.helpText}>If no attachment is set, the text will be sent as a normal reply.</small>
                    </>
                  ) : null}
                </div>

                <label style={styles.toggleRowForm}>
                  <input type="checkbox" checked={form.enabled} onChange={(e) => setForm((prev) => ({ ...prev, enabled: e.target.checked }))} />
                  <span>Enable this rule after saving</span>
                </label>
                <NeedsDepositTag feature="auto_responder" />

                <label style={styles.toggleRowForm}>
                  <input type="checkbox" checked={form.enableTyping} onChange={(e) => setForm((prev) => ({ ...prev, enableTyping: e.target.checked }))} />
                  <span>Show typing indicator before auto reply</span>
                </label>

                <label style={styles.toggleRowForm}>
                  <input type="checkbox" checked={form.oncePerDayPerUser} onChange={(e) => setForm((prev) => ({ ...prev, oncePerDayPerUser: e.target.checked }))} />
                  <span>Reply only once per user each day</span>
                </label>

                <div style={styles.formActions}>
                  <button type="submit" className="btn btn-primary" disabled={saving || !hasConfiguredDevices}>
                    {saving ? 'Saving...' : editingId ? 'Update rule' : 'Save rule'}
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={resetForm}>
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>

      <Modal
        isOpen={modal.isOpen}
        title={modal.title}
        message={modal.message}
        type={modal.type}
        onConfirm={modal.onConfirm || closeModal}
        onCancel={closeModal}
      />
    </div>
  );
};

const styles = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    overflowY: 'auto'
  },
  content: {
    padding: '24px var(--page-x) 32px'
  },
  layout: {
    display: 'grid',
    gridTemplateColumns: '1.3fr 1fr',
    gap: '1.5rem'
  },
  cardHeader: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: '1rem',
    marginBottom: '1.5rem'
  },
  cardHeaderText: {
    flex: 1,
    minWidth: 0
  },
  cardTitle: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    margin: 0
  },
  emptyState: {
    minHeight: '220px',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '0.75rem'
  },
  infoBanner: {
    marginBottom: '1rem',
    padding: '0.875rem 1rem',
    borderRadius: '10px',
    backgroundColor: '#fff7ed',
    color: '#9a3412',
    border: '1px solid #fdba74',
    fontSize: '0.875rem'
  },
  spinner: {
    width: '32px',
    height: '32px',
    border: '3px solid var(--border-color)',
    borderTopColor: 'var(--brand-primary)',
    borderRadius: '50%',
    animation: 'spin 1s linear infinite'
  },
  ruleList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '1rem'
  },
  ruleCard: {
    border: '1px solid var(--border-color)',
    borderRadius: '12px',
    padding: '1rem',
    backgroundColor: '#fff'
  },
  ruleHeader: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: '1rem'
  },
  ruleMeta: {
    marginTop: '0.35rem',
    fontSize: '0.8125rem',
    color: 'var(--text-secondary)'
  },
  toggleRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    fontSize: '0.875rem'
  },
  badgeRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '0.5rem',
    marginTop: '0.75rem'
  },
  badge: {
    padding: '0.3rem 0.6rem',
    borderRadius: '999px',
    backgroundColor: 'var(--bg-secondary)',
    fontSize: '0.75rem',
    color: 'var(--text-secondary)'
  },
  keywordRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '0.5rem',
    marginTop: '0.75rem'
  },
  keywordChip: {
    padding: '0.25rem 0.55rem',
    borderRadius: '999px',
    backgroundColor: '#dcfce7',
    color: '#166534',
    fontSize: '0.75rem',
    fontWeight: 600
  },
  replyPreview: {
    marginTop: '0.9rem',
    padding: '0.875rem',
    borderRadius: '10px',
    backgroundColor: 'var(--bg-secondary)',
    color: 'var(--text-primary)',
    whiteSpace: 'pre-wrap',
    lineHeight: 1.5,
    fontSize: '0.9rem'
  },
  ruleActions: {
    display: 'flex',
    gap: '0.75rem',
    marginTop: '1rem'
  },
  builderEmpty: {
    minHeight: '280px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center'
  },
  helpText: {
    display: 'block',
    marginTop: '0.35rem',
    color: 'var(--text-muted)'
  },
  uploadBox: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.65rem',
    padding: '0.8rem 0.9rem',
    border: '1px dashed var(--border-color)',
    borderRadius: '10px',
    cursor: 'pointer',
    color: 'var(--text-secondary)',
    marginBottom: '0.75rem'
  },
  mediaInfoRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '0.75rem',
    marginBottom: '0.75rem',
    padding: '0.65rem 0.8rem',
    backgroundColor: 'var(--bg-secondary)',
    borderRadius: '8px'
  },
  mediaLink: {
    color: 'var(--brand-primary)',
    textDecoration: 'none',
    fontSize: '0.875rem'
  },
  mediaName: {
    fontSize: '0.875rem',
    color: 'var(--text-primary)'
  },
  daysGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
    gap: '0.75rem'
  },
  dayOption: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.4rem',
    fontSize: '0.875rem'
  },
  timeGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    gap: '1rem'
  },
  toggleRowForm: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    marginBottom: '1rem',
    fontSize: '0.9rem'
  },
  formActions: {
    display: 'flex',
    gap: '0.75rem'
  }
};

export default AutoResponderPage;
