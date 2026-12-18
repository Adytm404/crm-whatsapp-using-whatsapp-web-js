import React, { useEffect, useState } from 'react';
import { BsCardText, BsList, BsPlusLg, BsTrash, BsPencilSquare } from 'react-icons/bs';
import api from '../services/api';
import Modal from '../components/Modal';

const EMPTY_FORM = {
  name: '',
  shortcut: '',
  content: '',
  deviceIds: []
};

const ChatTemplatesPage = ({ devices, isMobile, toggleSidebar }) => {
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [modal, setModal] = useState({ isOpen: false, type: 'alert', title: '', message: '', onConfirm: null });

  const closeModal = () => setModal((prev) => ({ ...prev, isOpen: false }));

  const fetchTemplates = async () => {
    try {
      setLoading(true);
      const res = await api.get('/chat-templates');
      setTemplates(Array.isArray(res.data) ? res.data : []);
    } catch (error) {
      setModal({
        isOpen: true,
        type: 'danger',
        title: 'Load failed',
        message: 'Failed to load quick replies.',
        onConfirm: closeModal
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTemplates();
  }, []);

  const resetForm = () => {
    setEditingId(null);
    setShowForm(false);
    setForm(EMPTY_FORM);
  };

  const openEditForm = (template) => {
    setEditingId(template.id);
    setShowForm(true);
    setForm({
      name: template.name || '',
      shortcut: template.shortcut || '',
      content: template.content || '',
      deviceIds: Array.isArray(template.deviceIds) ? template.deviceIds : []
    });
  };

  const toggleDevice = (deviceId) => {
    setForm((prev) => ({
      ...prev,
      deviceIds: prev.deviceIds.includes(deviceId)
        ? prev.deviceIds.filter((id) => id !== deviceId)
        : [...prev.deviceIds, deviceId]
    }));
  };

  const handleSubmit = async (event) => {
    event.preventDefault();

    try {
      setSaving(true);
      const payload = {
        name: form.name,
        shortcut: form.shortcut,
        content: form.content,
        deviceIds: form.deviceIds
      };

      let res;
      if (editingId) {
        res = await api.put(`/chat-templates/${editingId}`, payload);
        setTemplates((prev) => [res.data, ...prev.filter((template) => template.id !== editingId)]);
      } else {
        res = await api.post('/chat-templates', payload);
        setTemplates((prev) => [res.data, ...prev.filter((template) => template.id !== res.data.id)]);
      }

      resetForm();
    } catch (error) {
      setModal({
        isOpen: true,
        type: 'danger',
        title: 'Save failed',
        message: error.response?.data?.error || 'Failed to save quick reply.',
        onConfirm: closeModal
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (template) => {
    setModal({
      isOpen: true,
      type: 'danger',
      title: 'Delete quick reply',
      message: `Delete quick reply "${template.shortcut}"?`,
      onConfirm: async () => {
        closeModal();
        try {
          await api.delete(`/chat-templates/${template.id}`);
          setTemplates((prev) => prev.filter((item) => item.id !== template.id));
        } catch (error) {
          setModal({
            isOpen: true,
            type: 'danger',
            title: 'Delete failed',
            message: error.response?.data?.error || 'Failed to delete quick reply.',
            onConfirm: closeModal
          });
        }
      }
    });
  };

  const getDeviceNames = (deviceIds) => devices.filter((device) => deviceIds.includes(device.id)).map((device) => device.name);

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
            <h1 className="page-title">Quick replies</h1>
            <p className="page-subtitle">Create reusable shortcuts and assign them to one or many WhatsApp sessions</p>
          </div>
        </div>
      </div>

      <div style={styles.content}>
        <div style={{ ...styles.layout, gridTemplateColumns: isMobile ? '1fr' : '1.2fr 1fr' }}>
          <div className="card">
            <div style={styles.cardHeader}>
              <div style={styles.cardHeaderText}>
                <h3 style={styles.cardTitle}><BsCardText color="var(--brand-primary)" /> Quick replies</h3>
                <p className="text-muted" style={{ margin: '0.5rem 0 0 0', fontSize: '0.875rem' }}>
                  Type a shortcut in inbox to bring up matching quick replies for the active device session.
                </p>
              </div>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => { setShowForm(true); setEditingId(null); setForm(EMPTY_FORM); }} disabled={devices.length === 0}>
                <BsPlusLg /> Add quick reply
              </button>
            </div>

            {loading ? <p className="text-muted">Loading quick replies...</p> : null}
            {!loading && templates.length === 0 ? (
              <div style={styles.emptyState}>
                <BsCardText size={40} color="var(--brand-primary)" />
                <p className="text-muted" style={{ textAlign: 'center' }}>No quick replies yet. Add your first shortcut for faster replies.</p>
              </div>
            ) : null}

            <div style={styles.templateList}>
              {templates.map((template) => (
                <div key={template.id} style={styles.templateCard}>
                  <div style={styles.templateHeader}>
                    <div>
                      <div style={styles.shortcut}>{template.shortcut}</div>
                      <div style={styles.templateName}>{template.name}</div>
                    </div>
                    <div style={styles.actions}>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => openEditForm(template)}><BsPencilSquare /> Edit</button>
                      <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => handleDelete(template)}><BsTrash /> Delete</button>
                    </div>
                  </div>
                  <div style={styles.templateBody}>{template.content}</div>
                  <div style={styles.deviceRow}>
                    {getDeviceNames(template.deviceIds || []).map((deviceName) => (
                      <span key={deviceName} style={styles.deviceChip}>{deviceName}</span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="card">
            <h3 style={styles.cardTitle}>{editingId ? 'Edit quick reply' : 'Quick reply builder'}</h3>
            {!showForm ? (
              <div style={styles.emptyState}><p className="text-muted" style={{ textAlign: 'center' }}>Create a shortcut like `/price` or `/address`, then assign it to one or more sessions.</p></div>
            ) : (
              <form onSubmit={handleSubmit}>
                <div className="input-group">
                  <label className="input-label">Quick reply name</label>
                  <input className="input-field" value={form.name} onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))} placeholder="Product price" />
                </div>

                <div className="input-group">
                  <label className="input-label">Shortcut</label>
                  <input className="input-field" value={form.shortcut} onChange={(e) => setForm((prev) => ({ ...prev, shortcut: e.target.value }))} placeholder="/price" />
                </div>

                <div className="input-group">
                  <label className="input-label">Quick reply content</label>
                  <textarea className="input-field" rows={8} value={form.content} onChange={(e) => setForm((prev) => ({ ...prev, content: e.target.value }))} style={{ resize: 'vertical' }} />
                </div>

                <div className="input-group">
                  <label className="input-label">Assigned device sessions</label>
                  <div style={styles.deviceGrid}>
                    {devices.map((device) => (
                      <label key={device.id} style={styles.deviceOption}>
                        <input type="checkbox" checked={form.deviceIds.includes(device.id)} onChange={() => toggleDevice(device.id)} />
                        <span>{device.name}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div style={styles.formActions}>
                  <button type="submit" className="btn btn-primary" disabled={saving || devices.length === 0}>{saving ? 'Saving...' : editingId ? 'Update quick reply' : 'Save quick reply'}</button>
                  <button type="button" className="btn btn-secondary" onClick={resetForm}>Cancel</button>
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
  container: { display: 'flex', flexDirection: 'column', height: '100%', overflowY: 'auto' },
  content: { padding: '24px var(--page-x) 32px' },
  layout: { display: 'grid', gap: '1.5rem' },
  cardHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem', marginBottom: '1.5rem' },
  cardHeaderText: { flex: 1, minWidth: 0 },
  cardTitle: { display: 'flex', alignItems: 'center', gap: '0.5rem', margin: 0 },
  emptyState: { minHeight: '220px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '0.75rem' },
  templateList: { display: 'flex', flexDirection: 'column', gap: '1rem' },
  templateCard: { border: '1px solid var(--border-color)', borderRadius: '12px', padding: '1rem', backgroundColor: '#fff' },
  templateHeader: { display: 'flex', justifyContent: 'space-between', gap: '1rem', alignItems: 'flex-start' },
  shortcut: { fontSize: '0.95rem', fontWeight: 700, color: 'var(--brand-primary)' },
  templateName: { marginTop: '0.25rem', color: 'var(--text-secondary)', fontSize: '0.875rem' },
  templateBody: { marginTop: '0.875rem', backgroundColor: 'var(--bg-secondary)', padding: '0.875rem', borderRadius: '10px', whiteSpace: 'pre-wrap', lineHeight: 1.5 },
  deviceRow: { display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.875rem' },
  deviceChip: { padding: '0.25rem 0.6rem', borderRadius: '999px', backgroundColor: '#dcfce7', color: '#166534', fontSize: '0.75rem', fontWeight: 600 },
  actions: { display: 'flex', gap: '0.75rem' },
  deviceGrid: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.75rem' },
  deviceOption: { display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.875rem' },
  formActions: { display: 'flex', gap: '0.75rem' }
};

export default ChatTemplatesPage;
