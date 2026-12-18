import React, { useEffect, useMemo, useState } from 'react';
import { BsBook, BsClockHistory, BsList, BsPlus, BsTrash, BsPencilSquare, BsRobot } from 'react-icons/bs';
import api from '../services/api';
import Modal from '../components/Modal';

const DAY_OPTIONS = [
  { value: 'mon', label: 'Mon' },
  { value: 'tue', label: 'Tue' },
  { value: 'wed', label: 'Wed' },
  { value: 'thu', label: 'Thu' },
  { value: 'fri', label: 'Fri' },
  { value: 'sat', label: 'Sat' },
  { value: 'sun', label: 'Sun' }
];

const EMPTY_CHATBOT_FORM = {
  name: '',
  deviceId: '',
  knowledgeBaseId: '',
  enabled: true,
  enableTyping: true,
  triggerType: 'all',
  keywordsText: '',
  historyCount: 0,
  scheduleType: 'always',
  days: [],
  startTime: '09:00',
  endTime: '17:00',
  systemPrompt: '',
  fallbackMessage: ''
};

const EMPTY_KNOWLEDGE_FORM = {
  name: '',
  items: [{ id: 'item_initial', title: '', content: '' }]
};

const DEFAULT_TIMEZONE = 'Asia/Jakarta';

const AiChatbotPage = ({ devices, isMobile, toggleSidebar }) => {
  const [activeTab, setActiveTab] = useState('chatbots');
  const [chatbots, setChatbots] = useState([]);
  const [knowledgeBases, setKnowledgeBases] = useState([]);
  const [loadingChatbots, setLoadingChatbots] = useState(false);
  const [loadingKnowledge, setLoadingKnowledge] = useState(false);
  const [savingChatbot, setSavingChatbot] = useState(false);
  const [savingKnowledge, setSavingKnowledge] = useState(false);
  const [showChatbotForm, setShowChatbotForm] = useState(false);
  const [showKnowledgeForm, setShowKnowledgeForm] = useState(false);
  const [editingChatbotId, setEditingChatbotId] = useState(null);
  const [editingKnowledgeId, setEditingKnowledgeId] = useState(null);
  const [chatbotForm, setChatbotForm] = useState(EMPTY_CHATBOT_FORM);
  const [knowledgeForm, setKnowledgeForm] = useState(EMPTY_KNOWLEDGE_FORM);
  const [timezone, setTimezone] = useState(DEFAULT_TIMEZONE);
  const [modal, setModal] = useState({ isOpen: false, type: 'alert', title: '', message: '', onConfirm: null });

  const connectedDevices = useMemo(() => devices.filter((device) => device.status === 'connected'), [devices]);
  const hasConfiguredDevices = devices.length > 0;

  const closeModal = () => setModal((prev) => ({ ...prev, isOpen: false }));

  const fetchChatbots = async () => {
    try {
      setLoadingChatbots(true);
      const res = await api.get('/ai-chatbots');
      setChatbots(Array.isArray(res.data) ? res.data : []);
    } catch (error) {
      console.error('Error loading AI chatbots:', error);
      setModal({ isOpen: true, type: 'danger', title: 'Load Failed', message: 'Failed to load AI chatbot rules.', onConfirm: closeModal });
    } finally {
      setLoadingChatbots(false);
    }
  };

  const fetchKnowledgeBases = async () => {
    try {
      setLoadingKnowledge(true);
      const res = await api.get('/ai-knowledge-bases');
      setKnowledgeBases(Array.isArray(res.data) ? res.data : []);
    } catch (error) {
      console.error('Error loading AI knowledge bases:', error);
      setModal({ isOpen: true, type: 'danger', title: 'Load Failed', message: 'Failed to load AI knowledge bases.', onConfirm: closeModal });
    } finally {
      setLoadingKnowledge(false);
    }
  };

  useEffect(() => {
    fetchChatbots();
    fetchKnowledgeBases();

    api.get('/ai-settings')
      .then((res) => setTimezone(res.data?.timezone || DEFAULT_TIMEZONE))
      .catch((error) => console.error('Error fetching timezone setting:', error));
  }, []);

  useEffect(() => {
    if (!chatbotForm.deviceId && devices.length === 1) {
      setChatbotForm((prev) => ({ ...prev, deviceId: devices[0].id }));
    }
  }, [devices, chatbotForm.deviceId]);

  const resetChatbotForm = () => {
    setEditingChatbotId(null);
    setShowChatbotForm(false);
    setChatbotForm({
      ...EMPTY_CHATBOT_FORM,
      deviceId: devices.length === 1 ? devices[0].id : ''
    });
  };

  const resetKnowledgeForm = () => {
    setEditingKnowledgeId(null);
    setShowKnowledgeForm(false);
    setKnowledgeForm({
      ...EMPTY_KNOWLEDGE_FORM,
      items: [{ id: `item_${Date.now()}`, title: '', content: '' }]
    });
  };

  const openCreateChatbotForm = () => {
    setEditingChatbotId(null);
    setShowChatbotForm(true);
    setChatbotForm({
      ...EMPTY_CHATBOT_FORM,
      deviceId: devices.length === 1 ? devices[0].id : '',
      knowledgeBaseId: knowledgeBases[0]?.id || ''
    });
  };

  const openEditChatbotForm = (chatbot) => {
    setEditingChatbotId(chatbot.id);
    setShowChatbotForm(true);
    setChatbotForm({
      name: chatbot.name || '',
      deviceId: chatbot.deviceId || '',
      knowledgeBaseId: chatbot.knowledgeBaseId || '',
      enabled: chatbot.enabled !== false,
      enableTyping: chatbot.enableTyping !== false,
      triggerType: chatbot.triggerType || 'all',
      keywordsText: Array.isArray(chatbot.keywords) ? chatbot.keywords.join(', ') : '',
      historyCount: Number(chatbot.historyCount) || 0,
      scheduleType: chatbot.scheduleType || 'always',
      days: Array.isArray(chatbot.days) ? chatbot.days : [],
      startTime: chatbot.startTime || '09:00',
      endTime: chatbot.endTime || '17:00',
      systemPrompt: chatbot.systemPrompt || '',
      fallbackMessage: chatbot.fallbackMessage || ''
    });
  };

  const openCreateKnowledgeForm = () => {
    setEditingKnowledgeId(null);
    setShowKnowledgeForm(true);
    setKnowledgeForm({
      ...EMPTY_KNOWLEDGE_FORM,
      items: [{ id: `item_${Date.now()}`, title: '', content: '' }]
    });
  };

  const openEditKnowledgeForm = (knowledgeBase) => {
    setEditingKnowledgeId(knowledgeBase.id);
    setShowKnowledgeForm(true);
    setKnowledgeForm({
      name: knowledgeBase.name || '',
      items: Array.isArray(knowledgeBase.items) && knowledgeBase.items.length > 0
        ? knowledgeBase.items.map((item, index) => ({
            id: item.id || `item_${index}`,
            title: item.title || '',
            content: item.content || ''
          }))
        : [{ id: `item_${Date.now()}`, title: '', content: '' }]
    });
  };

  const submitChatbotForm = async (event) => {
    event.preventDefault();

    const payload = {
      name: chatbotForm.name,
      deviceId: chatbotForm.deviceId,
      knowledgeBaseId: chatbotForm.knowledgeBaseId,
      enabled: chatbotForm.enabled,
      enableTyping: chatbotForm.enableTyping,
      triggerType: chatbotForm.triggerType,
      keywords: chatbotForm.keywordsText.split(',').map((keyword) => keyword.trim()).filter(Boolean),
      historyCount: chatbotForm.historyCount,
      scheduleType: chatbotForm.scheduleType,
      days: chatbotForm.days,
      startTime: chatbotForm.startTime,
      endTime: chatbotForm.endTime,
      systemPrompt: chatbotForm.systemPrompt,
      fallbackMessage: chatbotForm.fallbackMessage
    };

    try {
      setSavingChatbot(true);
      let res;
      if (editingChatbotId) {
        res = await api.put(`/ai-chatbots/${editingChatbotId}`, payload);
        setChatbots((prev) => [res.data, ...prev.filter((item) => item.id !== editingChatbotId)]);
      } else {
        res = await api.post('/ai-chatbots', payload);
        setChatbots((prev) => [res.data, ...prev.filter((item) => item.id !== res.data.id)]);
      }
      resetChatbotForm();
    } catch (error) {
      setModal({ isOpen: true, type: 'danger', title: 'Save Failed', message: error.response?.data?.error || 'Failed to save AI chatbot.', onConfirm: closeModal });
    } finally {
      setSavingChatbot(false);
    }
  };

  const submitKnowledgeForm = async (event) => {
    event.preventDefault();

    const payload = {
      name: knowledgeForm.name,
      items: knowledgeForm.items.map((item) => ({ id: item.id, title: item.title, content: item.content }))
    };

    try {
      setSavingKnowledge(true);
      let res;
      if (editingKnowledgeId) {
        res = await api.put(`/ai-knowledge-bases/${editingKnowledgeId}`, payload);
        setKnowledgeBases((prev) => [res.data, ...prev.filter((item) => item.id !== editingKnowledgeId)]);
      } else {
        res = await api.post('/ai-knowledge-bases', payload);
        setKnowledgeBases((prev) => [res.data, ...prev.filter((item) => item.id !== res.data.id)]);
      }
      resetKnowledgeForm();
    } catch (error) {
      setModal({ isOpen: true, type: 'danger', title: 'Save Failed', message: error.response?.data?.error || 'Failed to save knowledge base.', onConfirm: closeModal });
    } finally {
      setSavingKnowledge(false);
    }
  };

  const handleDeleteChatbot = (chatbot) => {
    setModal({
      isOpen: true,
      type: 'danger',
      title: 'Delete AI Chatbot',
      message: `Delete chatbot "${chatbot.name}"?`,
      onConfirm: async () => {
        closeModal();
        try {
          await api.delete(`/ai-chatbots/${chatbot.id}`);
          setChatbots((prev) => prev.filter((item) => item.id !== chatbot.id));
        } catch (error) {
          setModal({ isOpen: true, type: 'danger', title: 'Delete Failed', message: error.response?.data?.error || 'Failed to delete AI chatbot.', onConfirm: closeModal });
        }
      }
    });
  };

  const handleDeleteKnowledge = (knowledgeBase) => {
    setModal({
      isOpen: true,
      type: 'danger',
      title: 'Delete Knowledge Base',
      message: `Delete knowledge base "${knowledgeBase.name}"?`,
      onConfirm: async () => {
        closeModal();
        try {
          await api.delete(`/ai-knowledge-bases/${knowledgeBase.id}`);
          setKnowledgeBases((prev) => prev.filter((item) => item.id !== knowledgeBase.id));
        } catch (error) {
          setModal({ isOpen: true, type: 'danger', title: 'Delete Failed', message: error.response?.data?.error || 'Failed to delete knowledge base.', onConfirm: closeModal });
        }
      }
    });
  };

  const handleToggleChatbot = async (chatbot) => {
    try {
      const res = await api.put(`/ai-chatbots/${chatbot.id}`, {
        ...chatbot,
        enabled: !chatbot.enabled,
        knowledgeBaseId: chatbot.knowledgeBaseId || ''
      });
      setChatbots((prev) => [res.data, ...prev.filter((item) => item.id !== chatbot.id)]);
    } catch (error) {
      setModal({ isOpen: true, type: 'danger', title: 'Update Failed', message: error.response?.data?.error || 'Failed to update chatbot status.', onConfirm: closeModal });
    }
  };

  const toggleDay = (dayValue) => {
    setChatbotForm((prev) => ({
      ...prev,
      days: prev.days.includes(dayValue)
        ? prev.days.filter((day) => day !== dayValue)
        : [...prev.days, dayValue]
    }));
  };

  const addKnowledgeItem = () => {
    setKnowledgeForm((prev) => ({
      ...prev,
      items: [...prev.items, { id: `item_${Date.now()}_${prev.items.length}`, title: '', content: '' }]
    }));
  };

  const updateKnowledgeItem = (itemId, field, value) => {
    setKnowledgeForm((prev) => ({
      ...prev,
      items: prev.items.map((item) => item.id === itemId ? { ...item, [field]: value } : item)
    }));
  };

  const removeKnowledgeItem = (itemId) => {
    setKnowledgeForm((prev) => ({
      ...prev,
      items: prev.items.length === 1 ? prev.items : prev.items.filter((item) => item.id !== itemId)
    }));
  };

  const getDeviceName = (deviceId) => devices.find((device) => device.id === deviceId)?.name || deviceId;
  const getKnowledgeBaseName = (knowledgeBaseId) => knowledgeBases.find((item) => item.id === knowledgeBaseId)?.name || 'Legacy Knowledge';

  const formatSchedule = (chatbot) => {
    if (chatbot.scheduleType === 'always') return 'Always active';
    if (chatbot.scheduleType === 'time') return `${chatbot.startTime} - ${chatbot.endTime} (${timezone})`;
    if (chatbot.scheduleType === 'days') return `Days: ${(chatbot.days || []).join(', ')}`;
    return `${(chatbot.days || []).join(', ')} • ${chatbot.startTime} - ${chatbot.endTime} (${timezone})`;
  };

  const formatHistory = (chatbot) => {
    const count = Number(chatbot.historyCount) || 0;
    if (count === 5) return 'Context: 5 last chats';
    if (count === 10) return 'Context: 10 last chats';
    return 'Context: none';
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
            <h1 className="page-title">AI Chatbot</h1>
            <p className="page-subtitle">Manage AI chatbots and knowledge bases separately, then connect each chatbot to the selected knowledge base</p>
            <p className="text-muted" style={{ margin: '0.35rem 0 0', fontSize: '0.8125rem' }}>Schedule timezone: {timezone}</p>
          </div>
        </div>
      </div>

      <div style={styles.content}>
        <div style={styles.tabRow}>
          <button className={`btn ${activeTab === 'chatbots' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveTab('chatbots')}>
            <BsRobot /> Chatbots
          </button>
          <button className={`btn ${activeTab === 'knowledge' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveTab('knowledge')}>
            <BsBook /> Knowledge Base
          </button>
        </div>

        {activeTab === 'chatbots' ? (
          <div style={{ ...styles.layout, gridTemplateColumns: isMobile ? '1fr' : '1.3fr 1fr' }}>
            <div className="card">
              <div style={styles.cardHeader}>
                <div>
                  <h3 style={styles.cardTitle}><BsRobot color="var(--brand-primary)" /> Chatbots</h3>
                  <p className="text-muted" style={{ margin: '0.5rem 0 0 0', fontSize: '0.875rem' }}>
                    Each chatbot selects one knowledge base, device, trigger, schedule, and typing behavior.
                  </p>
                </div>
                <button className="btn btn-primary" onClick={openCreateChatbotForm} disabled={!hasConfiguredDevices || knowledgeBases.length === 0}>
                  <BsPlus /> Add Chatbot
                </button>
              </div>

              {!hasConfiguredDevices && (
                <div style={styles.emptyState}>
                  <BsClockHistory size={40} color="var(--text-muted)" />
                  <h3 style={{ marginBottom: '0.5rem' }}>No Device Configured</h3>
                  <p className="text-muted" style={{ textAlign: 'center' }}>Add a WhatsApp device in Settings before creating AI chatbots.</p>
                </div>
              )}

              {hasConfiguredDevices && knowledgeBases.length === 0 && !loadingKnowledge && (
                <div style={styles.infoBanner}>
                  Create a knowledge base first in the `Knowledge Base` tab so chatbots can select which knowledge to use.
                </div>
              )}

              {hasConfiguredDevices && connectedDevices.length === 0 && (
                <div style={styles.infoBanner}>
                  AI chatbots can be configured now, but they only run while the selected device is connected.
                </div>
              )}

              {loadingChatbots && (
                <div style={styles.emptyState}>
                  <div className="spinner" style={styles.spinner}></div>
                  <p className="text-muted">Loading AI chatbot rules...</p>
                </div>
              )}

              {!loadingChatbots && hasConfiguredDevices && chatbots.length === 0 && (
                <div style={styles.emptyState}>
                  <BsRobot size={40} color="var(--brand-primary)" />
                  <h3 style={{ marginBottom: '0.5rem' }}>No Chatbot Yet</h3>
                  <p className="text-muted" style={{ textAlign: 'center' }}>Create your first AI chatbot after preparing the knowledge base.</p>
                </div>
              )}

              <div style={styles.ruleList}>
                {chatbots.map((chatbot) => (
                  <div key={chatbot.id} style={{ ...styles.ruleCard, opacity: chatbot.enabled ? 1 : 0.7 }}>
                    <div style={styles.ruleHeader}>
                      <div>
                        <h4 style={{ margin: 0 }}>{chatbot.name}</h4>
                        <div style={styles.ruleMeta}>Device: {getDeviceName(chatbot.deviceId)}</div>
                      </div>
                      <label style={styles.toggleRow}>
                        <input type="checkbox" checked={chatbot.enabled !== false} onChange={() => handleToggleChatbot(chatbot)} />
                        <span>{chatbot.enabled !== false ? 'Active' : 'Paused'}</span>
                      </label>
                    </div>

                    <div style={styles.badgeRow}>
                      <span style={styles.badge}>{chatbot.triggerType === 'keyword' ? 'Keyword Trigger' : 'Every Message'}</span>
                      <span style={styles.badge}>{formatSchedule(chatbot)}</span>
                      <span style={styles.badge}>{chatbot.enableTyping !== false ? 'Typing On' : 'Typing Off'}</span>
                      <span style={styles.badge}>{formatHistory(chatbot)}</span>
                      <span style={styles.badge}>Knowledge: {getKnowledgeBaseName(chatbot.knowledgeBaseId)}</span>
                    </div>

                    {chatbot.triggerType === 'keyword' && chatbot.keywords?.length > 0 && (
                      <div style={styles.keywordRow}>
                        {chatbot.keywords.map((keyword) => (
                          <span key={keyword} style={styles.keywordChip}>{keyword}</span>
                        ))}
                      </div>
                    )}

                    {chatbot.systemPrompt ? <div style={styles.replyPreview}>{chatbot.systemPrompt}</div> : null}

                    <div style={styles.ruleActions}>
                      <button className="btn btn-outline" onClick={() => openEditChatbotForm(chatbot)}>
                        <BsPencilSquare /> Edit
                      </button>
                      <button className="btn btn-outline" style={styles.deleteBtn} onClick={() => handleDeleteChatbot(chatbot)}>
                        <BsTrash /> Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="card">
              <h3 style={styles.cardTitle}>{editingChatbotId ? 'Edit AI Chatbot' : 'Chatbot Builder'}</h3>
              {!showChatbotForm ? (
                <div style={styles.builderEmpty}>
                  <p className="text-muted" style={{ textAlign: 'center' }}>
                    Create a chatbot, then choose a knowledge base that has already been created in the `Knowledge Base` tab.
                  </p>
                </div>
              ) : (
                <form onSubmit={submitChatbotForm}>
                  <div className="input-group">
                    <label className="input-label">Chatbot Name</label>
                    <input className="input-field" value={chatbotForm.name} onChange={(e) => setChatbotForm((prev) => ({ ...prev, name: e.target.value }))} />
                  </div>

                  <div className="input-group">
                    <label className="input-label">Device Session</label>
                    <select className="input-field" value={chatbotForm.deviceId} onChange={(e) => setChatbotForm((prev) => ({ ...prev, deviceId: e.target.value }))}>
                      <option value="">Select a device</option>
                      {devices.map((device) => (
                        <option key={device.id} value={device.id}>{device.name} {device.status === 'connected' ? '' : '(Offline)'}</option>
                      ))}
                    </select>
                  </div>

                  <div className="input-group">
                    <label className="input-label">Knowledge Base</label>
                    <select className="input-field" value={chatbotForm.knowledgeBaseId} onChange={(e) => setChatbotForm((prev) => ({ ...prev, knowledgeBaseId: e.target.value }))}>
                      <option value="">Select a knowledge base</option>
                      {knowledgeBases.map((knowledgeBase) => (
                        <option key={knowledgeBase.id} value={knowledgeBase.id}>{knowledgeBase.name}</option>
                      ))}
                    </select>
                  </div>

                  <div className="input-group">
                    <label className="input-label">Chat Context Memory</label>
                    <select className="input-field" value={chatbotForm.historyCount} onChange={(e) => setChatbotForm((prev) => ({ ...prev, historyCount: Number(e.target.value) }))}>
                      <option value={0}>Do not remember context</option>
                      <option value={5}>Remember 5 last chats</option>
                      <option value={10}>Remember 10 last chats</option>
                    </select>
                    <small style={styles.helpText}>Controls how many previous messages from the same chat are sent as AI context before generating the reply.</small>
                  </div>

                  <div className="input-group">
                    <label className="input-label">Trigger</label>
                    <select className="input-field" value={chatbotForm.triggerType} onChange={(e) => setChatbotForm((prev) => ({ ...prev, triggerType: e.target.value }))}>
                      <option value="all">Reply to every incoming message</option>
                      <option value="keyword">Reply when keyword appears</option>
                    </select>
                  </div>

                  {chatbotForm.triggerType === 'keyword' && (
                    <div className="input-group">
                      <label className="input-label">Keywords</label>
                       <input className="input-field" placeholder="pricing, catalog, membership" value={chatbotForm.keywordsText} onChange={(e) => setChatbotForm((prev) => ({ ...prev, keywordsText: e.target.value }))} />
                      <small style={styles.helpText}>Separate multiple keywords with commas.</small>
                    </div>
                  )}

                  <div className="input-group">
                    <label className="input-label">Schedule Type</label>
                    <select className="input-field" value={chatbotForm.scheduleType} onChange={(e) => setChatbotForm((prev) => ({ ...prev, scheduleType: e.target.value }))}>
                      <option value="always">Always active</option>
                      <option value="time">Time range only</option>
                      <option value="days">Specific days only</option>
                      <option value="days_time">Specific days and time</option>
                    </select>
                  </div>

                  {(chatbotForm.scheduleType === 'days' || chatbotForm.scheduleType === 'days_time') && (
                    <div className="input-group">
                      <label className="input-label">Active Days</label>
                      <div style={styles.daysGrid}>
                        {DAY_OPTIONS.map((day) => (
                          <label key={day.value} style={styles.dayOption}>
                            <input type="checkbox" checked={chatbotForm.days.includes(day.value)} onChange={() => toggleDay(day.value)} />
                            <span>{day.label}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {(chatbotForm.scheduleType === 'time' || chatbotForm.scheduleType === 'days_time') && (
                    <div style={styles.timeGrid}>
                      <div className="input-group">
                        <label className="input-label">Start Time</label>
                        <input type="time" className="input-field" value={chatbotForm.startTime} onChange={(e) => setChatbotForm((prev) => ({ ...prev, startTime: e.target.value }))} />
                      </div>
                      <div className="input-group">
                        <label className="input-label">End Time</label>
                        <input type="time" className="input-field" value={chatbotForm.endTime} onChange={(e) => setChatbotForm((prev) => ({ ...prev, endTime: e.target.value }))} />
                      </div>
                    </div>
                  )}

                  <div className="input-group">
                    <label className="input-label">System Prompt</label>
                    <textarea className="input-field" rows={4} value={chatbotForm.systemPrompt} onChange={(e) => setChatbotForm((prev) => ({ ...prev, systemPrompt: e.target.value }))} placeholder="You are a friendly sales assistant for our WhatsApp customers." style={{ resize: 'vertical' }} />
                  </div>

                  <div className="input-group">
                    <label className="input-label">Fallback Message</label>
                    <textarea className="input-field" rows={3} value={chatbotForm.fallbackMessage} onChange={(e) => setChatbotForm((prev) => ({ ...prev, fallbackMessage: e.target.value }))} placeholder="Sorry, I don't have enough information yet. Our admin will follow up shortly." style={{ resize: 'vertical' }} />
                  </div>

                  <label style={styles.toggleRowForm}>
                    <input type="checkbox" checked={chatbotForm.enabled} onChange={(e) => setChatbotForm((prev) => ({ ...prev, enabled: e.target.checked }))} />
                    <span>Enable this chatbot after saving</span>
                  </label>

                  <label style={styles.toggleRowForm}>
                    <input type="checkbox" checked={chatbotForm.enableTyping} onChange={(e) => setChatbotForm((prev) => ({ ...prev, enableTyping: e.target.checked }))} />
                    <span>Show typing indicator before AI reply</span>
                  </label>

                  <div style={styles.formActions}>
                    <button type="submit" className="btn btn-primary" disabled={savingChatbot || !hasConfiguredDevices || knowledgeBases.length === 0}>
                      {savingChatbot ? 'Saving...' : editingChatbotId ? 'Update Chatbot' : 'Save Chatbot'}
                    </button>
                    <button type="button" className="btn btn-outline" onClick={resetChatbotForm}>Cancel</button>
                  </div>
                </form>
              )}
            </div>
          </div>
        ) : (
          <div style={{ ...styles.layout, gridTemplateColumns: isMobile ? '1fr' : '1.2fr 1fr' }}>
            <div className="card">
              <div style={styles.cardHeader}>
                <div>
                  <h3 style={styles.cardTitle}><BsBook color="var(--brand-primary)" /> Knowledge Base</h3>
                  <p className="text-muted" style={{ margin: '0.5rem 0 0 0', fontSize: '0.875rem' }}>
                    Set a knowledge base title, then fill it with several knowledge items. Add new items with the plus button.
                  </p>
                </div>
                <button className="btn btn-primary" onClick={openCreateKnowledgeForm}>
                  <BsPlus /> Add Knowledge Base
                </button>
              </div>

              {loadingKnowledge && (
                <div style={styles.emptyState}>
                  <div className="spinner" style={styles.spinner}></div>
                  <p className="text-muted">Loading knowledge bases...</p>
                </div>
              )}

              {!loadingKnowledge && knowledgeBases.length === 0 && (
                <div style={styles.emptyState}>
                  <BsBook size={40} color="var(--brand-primary)" />
                  <h3 style={{ marginBottom: '0.5rem' }}>No Knowledge Base Yet</h3>
                   <p className="text-muted" style={{ textAlign: 'center' }}>Create a knowledge base, give it a title, then add knowledge items with the plus button.</p>
                </div>
              )}

              <div style={styles.ruleList}>
                {knowledgeBases.map((knowledgeBase) => (
                  <div key={knowledgeBase.id} style={styles.ruleCard}>
                    <div style={styles.ruleHeader}>
                      <div>
                        <h4 style={{ margin: 0 }}>{knowledgeBase.name}</h4>
                        <div style={styles.ruleMeta}>{(knowledgeBase.items || []).length} knowledge item(s)</div>
                      </div>
                    </div>

                    <div style={styles.knowledgePreview}>
                      {(knowledgeBase.items || []).slice(0, 3).map((item) => (
                        <div key={item.id || item.title} style={styles.knowledgeCardMini}>
                          <strong>{item.title || 'Untitled knowledge'}</strong>
                          <span>{item.content}</span>
                        </div>
                      ))}
                    </div>

                    <div style={styles.ruleActions}>
                      <button className="btn btn-outline" onClick={() => openEditKnowledgeForm(knowledgeBase)}>
                        <BsPencilSquare /> Edit
                      </button>
                      <button className="btn btn-outline" style={styles.deleteBtn} onClick={() => handleDeleteKnowledge(knowledgeBase)}>
                        <BsTrash /> Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="card">
              <h3 style={styles.cardTitle}>{editingKnowledgeId ? 'Edit Knowledge Base' : 'Knowledge Builder'}</h3>
              {!showKnowledgeForm ? (
                <div style={styles.builderEmpty}>
                  <p className="text-muted" style={{ textAlign: 'center' }}>
                    Create a new knowledge base, fill in the title, then add knowledge items one by one with the plus button.
                  </p>
                </div>
              ) : (
                <form onSubmit={submitKnowledgeForm}>
                  <div className="input-group">
                    <label className="input-label">Knowledge Base Title</label>
                     <input className="input-field" placeholder="e.g. Product A, Membership FAQ, Shipping Policy" value={knowledgeForm.name} onChange={(e) => setKnowledgeForm((prev) => ({ ...prev, name: e.target.value }))} />
                  </div>

                  <div className="input-group">
                    <div style={styles.knowledgeHeader}>
                      <label className="input-label" style={{ marginBottom: 0 }}>Knowledge Items</label>
                      <button type="button" className="btn btn-outline" onClick={addKnowledgeItem} style={styles.smallButton}>
                        <BsPlus /> Add Item
                      </button>
                    </div>

                    <div style={styles.knowledgeList}>
                      {knowledgeForm.items.map((item, index) => (
                        <div key={item.id} style={styles.knowledgeCard}>
                          <div style={styles.knowledgeCardHeader}>
                            <strong>Item #{index + 1}</strong>
                            <button type="button" style={styles.removeKnowledgeBtn} onClick={() => removeKnowledgeItem(item.id)} disabled={knowledgeForm.items.length === 1}>
                              <BsTrash size={14} />
                            </button>
                          </div>
                           <input className="input-field" placeholder="Knowledge title" value={item.title} onChange={(e) => updateKnowledgeItem(item.id, 'title', e.target.value)} />
                           <textarea className="input-field" rows={4} placeholder="Knowledge content the AI can read" value={item.content} onChange={(e) => updateKnowledgeItem(item.id, 'content', e.target.value)} style={{ resize: 'vertical', marginTop: '0.75rem' }} />
                        </div>
                      ))}
                    </div>
                  </div>

                  <div style={styles.formActions}>
                    <button type="submit" className="btn btn-primary" disabled={savingKnowledge}>
                      {savingKnowledge ? 'Saving...' : editingKnowledgeId ? 'Update Knowledge Base' : 'Save Knowledge Base'}
                    </button>
                    <button type="button" className="btn btn-outline" onClick={resetKnowledgeForm}>Cancel</button>
                  </div>
                </form>
              )}
            </div>
          </div>
        )}
      </div>

      <Modal isOpen={modal.isOpen} title={modal.title} message={modal.message} type={modal.type} onConfirm={modal.onConfirm || closeModal} onCancel={closeModal} />
    </div>
  );
};

const styles = {
  container: { display: 'flex', flexDirection: 'column', height: '100%', overflowY: 'auto' },
  content: { padding: '24px var(--page-x) 32px' },
  tabRow: { display: 'flex', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1.5rem' },
  layout: { display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: '1.5rem' },
  cardHeader: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '1rem', marginBottom: '1.5rem' },
  cardTitle: { display: 'flex', alignItems: 'center', gap: '0.5rem', margin: 0 },
  emptyState: { minHeight: '220px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '0.75rem' },
  infoBanner: { marginBottom: '1rem', padding: '0.875rem 1rem', borderRadius: '10px', backgroundColor: '#eff6ff', color: '#1d4ed8', border: '1px solid #93c5fd', fontSize: '0.875rem' },
  spinner: { width: '32px', height: '32px', border: '3px solid var(--border-color)', borderTopColor: 'var(--brand-primary)', borderRadius: '50%', animation: 'spin 1s linear infinite' },
  ruleList: { display: 'flex', flexDirection: 'column', gap: '1rem' },
  ruleCard: { border: '1px solid var(--border-color)', borderRadius: '12px', padding: '1rem', backgroundColor: '#fff' },
  ruleHeader: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '1rem' },
  ruleMeta: { marginTop: '0.35rem', fontSize: '0.8125rem', color: 'var(--text-secondary)' },
  toggleRow: { display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.875rem' },
  badgeRow: { display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.75rem' },
  badge: { padding: '0.3rem 0.6rem', borderRadius: '999px', backgroundColor: 'var(--bg-secondary)', fontSize: '0.75rem', color: 'var(--text-secondary)' },
  keywordRow: { display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.75rem' },
  keywordChip: { padding: '0.25rem 0.55rem', borderRadius: '999px', backgroundColor: '#dcfce7', color: '#166534', fontSize: '0.75rem', fontWeight: 600 },
  replyPreview: { marginTop: '0.9rem', padding: '0.875rem', borderRadius: '10px', backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)', whiteSpace: 'pre-wrap', lineHeight: 1.5, fontSize: '0.9rem' },
  knowledgePreview: { display: 'flex', flexDirection: 'column', gap: '0.75rem', marginTop: '0.9rem' },
  knowledgeCardMini: { display: 'flex', flexDirection: 'column', gap: '0.35rem', padding: '0.75rem', borderRadius: '10px', backgroundColor: '#f8fafc', border: '1px solid var(--border-color)', fontSize: '0.85rem' },
  ruleActions: { display: 'flex', gap: '0.75rem', marginTop: '1rem' },
  deleteBtn: { color: 'var(--danger)', borderColor: 'var(--danger)' },
  builderEmpty: { minHeight: '280px', display: 'flex', alignItems: 'center', justifyContent: 'center' },
  helpText: { display: 'block', marginTop: '0.35rem', color: 'var(--text-muted)' },
  daysGrid: { display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '0.75rem' },
  dayOption: { display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.875rem' },
  timeGrid: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '1rem' },
  toggleRowForm: { display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem', fontSize: '0.9rem' },
  formActions: { display: 'flex', gap: '0.75rem' },
  knowledgeHeader: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', marginBottom: '0.75rem' },
  knowledgeList: { display: 'flex', flexDirection: 'column', gap: '0.75rem' },
  knowledgeCard: { padding: '0.9rem', border: '1px solid var(--border-color)', borderRadius: '10px', backgroundColor: '#fbfdff' },
  knowledgeCardHeader: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' },
  removeKnowledgeBtn: { background: 'none', border: 'none', color: 'var(--danger)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' },
  smallButton: { padding: '0.45rem 0.75rem', fontSize: '0.8125rem' }
};

export default AiChatbotPage;
