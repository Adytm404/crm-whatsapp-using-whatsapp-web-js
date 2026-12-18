import React, { useCallback, useEffect, useState } from 'react';
import { BsFileEarmarkText, BsList, BsPlus, BsTrash, BsArrowRepeat, BsX } from 'react-icons/bs';
import api from '../services/api';
import socket from '../services/socket';
import Modal from '../components/Modal';

const STATUS_COLORS = {
  APPROVED: { bg: '#d1fae5', color: '#065f46' },
  PENDING: { bg: '#fef3c7', color: '#92400e' },
  IN_APPEAL: { bg: '#fef3c7', color: '#92400e' },
  REJECTED: { bg: '#fee2e2', color: '#991b1b' },
  PAUSED: { bg: '#e0e7ff', color: '#3730a3' },
  DISABLED: { bg: '#f3f4f6', color: '#374151' }
};

// Meta's codes (APPROVED, IN_APPEAL, UTILITY, ...) shown in sentence case.
function codeLabel(value) {
  const text = String(value || '').toLowerCase().replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const PLACEHOLDER_RE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

function countVariables(text) {
  const names = new Set();
  for (const match of String(text || '').matchAll(PLACEHOLDER_RE)) names.add(match[1]);
  return names.size;
}

const EMPTY_FORM = {
  name: '',
  category: 'UTILITY',
  language: 'id',
  headerFormat: 'NONE',
  headerText: '',
  headerFile: null,
  bodyText: '',
  bodyExamples: [],
  footerText: '',
  buttons: []
};

const WaTemplatesPage = ({ devices, activeDeviceId, setActiveDeviceId, isMobile, toggleSidebar }) => {
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [modal, setModal] = useState({ isOpen: false, type: 'alert', title: '', message: '', onConfirm: null });

  const closeModal = () => setModal((prev) => ({ ...prev, isOpen: false }));
  const connectedDevices = devices.filter((d) => d.status === 'connected');
  const deviceId = activeDeviceId && connectedDevices.some((d) => d.id === activeDeviceId)
    ? activeDeviceId
    : connectedDevices[0]?.id || null;

  const load = useCallback(async (refresh = false) => {
    if (!deviceId) return;
    try {
      setLoading(true);
      setError('');
      const res = await api.get(`/wa-templates?deviceId=${encodeURIComponent(deviceId)}${refresh ? '&refresh=1' : ''}`);
      setTemplates(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not load templates');
      setTemplates([]);
    } finally {
      setLoading(false);
    }
  }, [deviceId]);

  useEffect(() => {
    load(false);
  }, [load]);

  // Meta pushes approval / rejection through the webhook.
  useEffect(() => {
    const handler = () => load(true);
    socket.on('wa_template_updated', handler);
    return () => socket.off('wa_template_updated', handler);
  }, [load]);

  const variableCount = countVariables(form.bodyText);

  const handleCreate = async (e) => {
    e.preventDefault();
    try {
      setSaving(true);
      const { headerFile, ...fields } = form;
      const data = {
        ...fields,
        headerFormat: form.headerFormat === 'NONE' ? 'TEXT' : form.headerFormat,
        headerText: form.headerFormat === 'TEXT' ? form.headerText : '',
        bodyExamples: form.bodyExamples.slice(0, variableCount)
      };
      const url = `/wa-templates?deviceId=${encodeURIComponent(deviceId)}`;
      let res;
      if (['IMAGE', 'VIDEO', 'DOCUMENT'].includes(form.headerFormat)) {
        if (!headerFile) throw Object.assign(new Error('Choose an example file for the header'), { local: true });
        const body = new FormData();
        body.append('data', JSON.stringify(data));
        body.append('headerFile', headerFile);
        res = await api.post(url, body, { headers: { 'Content-Type': 'multipart/form-data' } });
      } else {
        res = await api.post(url, data);
      }
      setShowForm(false);
      setForm(EMPTY_FORM);
      setModal({
        isOpen: true,
        type: 'success',
        title: 'Submitted to Meta',
        message: `Template status: ${codeLabel(res.data.status)}. Meta usually reviews templates within minutes, sometimes up to 24 hours.`,
        onConfirm: closeModal
      });
      load(true);
    } catch (err) {
      setModal({ isOpen: true, type: 'danger', title: 'Template rejected', message: err.response?.data?.error || (err.local ? err.message : 'Could not create template'), onConfirm: closeModal });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (template) => {
    setModal({
      isOpen: true,
      type: 'danger',
      title: 'Delete template',
      message: `Delete "${template.name}" in every language from Meta? The same name cannot be reused for 30 days.`,
      onConfirm: async () => {
        closeModal();
        try {
          await api.delete(`/wa-templates/${encodeURIComponent(template.name)}?deviceId=${encodeURIComponent(deviceId)}`);
          load(true);
        } catch (err) {
          setModal({ isOpen: true, type: 'danger', title: 'Error', message: err.response?.data?.error || 'Could not delete template', onConfirm: closeModal });
        }
      }
    });
  };

  const updateButton = (index, patch) => {
    setForm((prev) => ({ ...prev, buttons: prev.buttons.map((b, i) => (i === index ? { ...b, ...patch } : b)) }));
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
            <h1 className="page-title">WhatsApp templates</h1>
            <p className="page-subtitle">Message templates approved by Meta, for broadcasts and for messaging customers outside the 24-hour window</p>
          </div>
        </div>
      </div>

      <div style={styles.content}>
        {!deviceId ? (
          <div className="card" style={{ textAlign: 'center' }}>
            <BsFileEarmarkText size={40} color="var(--text-muted)" />
            <h3>No connected number</h3>
            <p className="text-muted">Connect a WhatsApp number in Settings to manage its templates.</p>
          </div>
        ) : (
          <>
            <div style={styles.toolbar}>
              {connectedDevices.length > 1 && (
                <select className="input-field" style={{ maxWidth: '260px', marginBottom: 0 }} value={deviceId} onChange={(e) => setActiveDeviceId(e.target.value)}>
                  {connectedDevices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              )}
              <div style={{ flex: 1 }} />
              <button type="button" className="btn btn-secondary" onClick={() => load(true)} disabled={loading}>
                <BsArrowRepeat /> {loading ? 'Loading...' : 'Refresh'}
              </button>
              <button type="button" className="btn btn-primary" onClick={() => setShowForm(true)}>
                <BsPlus /> New template
              </button>
            </div>

            {error && <div className="alert alert-warning" style={{ marginBottom: '1rem' }}>{error}</div>}

            {showForm && (
              <form className="card" onSubmit={handleCreate} style={{ marginBottom: '1.5rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                  <h3 style={{ margin: 0 }}>New template</h3>
                  <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={() => setShowForm(false)} aria-label="Close" title="Close"><BsX /></button>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '2fr 1fr 1fr', gap: '1rem' }}>
                  <div className="input-group">
                    <label className="input-label">Name</label>
                    <input
                      className="input-field"
                      placeholder="order_update"
                      value={form.name}
                      onChange={(e) => setForm((p) => ({ ...p, name: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') }))}
                      required
                    />
                  </div>
                  <div className="input-group">
                    <label className="input-label">Category</label>
                    <select className="input-field" value={form.category} onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}>
                      <option value="UTILITY">Utility</option>
                      <option value="MARKETING">Marketing</option>
                    </select>
                  </div>
                  <div className="input-group">
                    <label className="input-label">Language</label>
                    <select className="input-field" value={form.language} onChange={(e) => setForm((p) => ({ ...p, language: e.target.value }))}>
                      <option value="id">Indonesian (id)</option>
                      <option value="en">English (en)</option>
                      <option value="en_US">English US (en_US)</option>
                    </select>
                  </div>
                </div>

                <div className="input-group">
                  <label className="input-label">Header (optional)</label>
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <select
                      className="input-field"
                      style={{ width: 'auto', marginBottom: 0 }}
                      value={form.headerFormat}
                      onChange={(e) => setForm((p) => ({ ...p, headerFormat: e.target.value, headerFile: null }))}
                    >
                      <option value="NONE">No header</option>
                      <option value="TEXT">Text</option>
                      <option value="IMAGE">Image</option>
                      <option value="VIDEO">Video</option>
                      <option value="DOCUMENT">Document</option>
                    </select>
                    {form.headerFormat === 'TEXT' && (
                      <input className="input-field" style={{ flex: 1, marginBottom: 0 }} maxLength={60} value={form.headerText} onChange={(e) => setForm((p) => ({ ...p, headerText: e.target.value }))} />
                    )}
                    {['IMAGE', 'VIDEO', 'DOCUMENT'].includes(form.headerFormat) && (
                      <input
                        type="file"
                        className="input-field"
                        style={{ flex: 1, marginBottom: 0 }}
                        accept={form.headerFormat === 'IMAGE' ? 'image/jpeg,image/png' : form.headerFormat === 'VIDEO' ? 'video/mp4' : 'application/pdf'}
                        onChange={(e) => setForm((p) => ({ ...p, headerFile: e.target.files?.[0] || null }))}
                      />
                    )}
                  </div>
                  {['IMAGE', 'VIDEO', 'DOCUMENT'].includes(form.headerFormat) && (
                    <small className="text-muted">An example file for Meta's review. When sending, you can attach a different file each time.</small>
                  )}
                </div>

                <div className="input-group">
                  <label className="input-label">Body</label>
                  <textarea
                    className="input-field"
                    rows={5}
                    maxLength={1024}
                    placeholder={'Halo {{1}}, pesanan {{2}} sudah dikirim.'}
                    value={form.bodyText}
                    onChange={(e) => setForm((p) => ({ ...p, bodyText: e.target.value }))}
                    required
                  />
                  <small className="text-muted">Use {'{{1}}'}, {'{{2}}'}… for values you fill in when sending.</small>
                </div>

                {Array.from({ length: variableCount }).map((_, i) => (
                  <div className="input-group" key={i}>
                    <label className="input-label">Example for {`{{${i + 1}}}`}</label>
                    <input
                      className="input-field"
                      value={form.bodyExamples[i] || ''}
                      onChange={(e) => setForm((p) => {
                        const next = [...p.bodyExamples];
                        next[i] = e.target.value;
                        return { ...p, bodyExamples: next };
                      })}
                      required
                    />
                  </div>
                ))}

                <div className="input-group">
                  <label className="input-label">Footer (optional)</label>
                  <input className="input-field" maxLength={60} value={form.footerText} onChange={(e) => setForm((p) => ({ ...p, footerText: e.target.value }))} />
                </div>

                <div className="input-group">
                  <label className="input-label">Buttons (optional)</label>
                  {form.buttons.map((button, index) => (
                    <div key={index} style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.5rem', flexWrap: 'wrap' }}>
                      <select className="input-field" style={{ maxWidth: '150px', marginBottom: 0 }} value={button.type} onChange={(e) => updateButton(index, { type: e.target.value })}>
                        <option value="QUICK_REPLY">Quick reply</option>
                        <option value="URL">Website</option>
                        <option value="PHONE_NUMBER">Call</option>
                      </select>
                      <input className="input-field" style={{ flex: 1, marginBottom: 0 }} placeholder="Button text" maxLength={25} value={button.text} onChange={(e) => updateButton(index, { text: e.target.value })} />
                      {button.type === 'URL' && (
                        <input className="input-field" style={{ flex: 1, marginBottom: 0 }} placeholder="https://example.com" value={button.url || ''} onChange={(e) => updateButton(index, { url: e.target.value })} />
                      )}
                      {button.type === 'PHONE_NUMBER' && (
                        <input className="input-field" style={{ flex: 1, marginBottom: 0 }} placeholder="+6281234567890" value={button.phoneNumber || ''} onChange={(e) => updateButton(index, { phoneNumber: e.target.value })} />
                      )}
                      <button
                        type="button"
                        className="btn btn-danger-ghost btn-icon"
                        onClick={() => setForm((p) => ({ ...p, buttons: p.buttons.filter((_, i) => i !== index) }))}
                        aria-label="Remove button"
                        title="Remove button"
                      >
                        <BsX />
                      </button>
                    </div>
                  ))}
                  {form.buttons.length < 3 && (
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setForm((p) => ({ ...p, buttons: [...p.buttons, { type: 'QUICK_REPLY', text: '' }] }))}>
                      <BsPlus /> Add button
                    </button>
                  )}
                </div>

                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Submitting...' : 'Submit to Meta for review'}
                </button>
              </form>
            )}

            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              {templates.length === 0 ? (
                <p className="text-muted" style={{ padding: '1.5rem', margin: 0 }}>{loading ? 'Loading templates...' : 'No templates yet'}</p>
              ) : (
                templates.map((t) => {
                  const colors = STATUS_COLORS[t.status] || STATUS_COLORS.DISABLED;
                  return (
                    <div key={`${t.id}-${t.language}`} style={styles.row}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                          <strong>{t.name}</strong>
                          <span className="text-muted" style={{ fontSize: '0.8rem' }}>{t.language} · {codeLabel(t.category)}</span>
                          <span style={{ ...styles.badge, backgroundColor: colors.bg, color: colors.color }}>{codeLabel(t.status)}</span>
                          {t.qualityScore && t.qualityScore !== 'UNKNOWN' && (
                            <span className="text-muted" style={{ fontSize: '0.75rem' }}>quality {String(t.qualityScore).toLowerCase()}</span>
                          )}
                        </div>
                        <div style={styles.body}>{t.body.text}</div>
                        {t.rejectedReason && <div style={{ color: 'var(--danger)', fontSize: '0.8rem' }}>Rejected: {t.rejectedReason}</div>}
                      </div>
                      <button type="button" className="btn btn-danger-ghost btn-icon btn-sm" onClick={() => handleDelete(t)} aria-label={`Delete ${t.name}`} title="Delete">
                        <BsTrash />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}
      </div>

      <Modal isOpen={modal.isOpen} type={modal.type} title={modal.title} message={modal.message} onConfirm={modal.onConfirm || closeModal} onCancel={closeModal} />
    </div>
  );
};

const styles = {
  container: { display: 'flex', flexDirection: 'column', height: '100%', overflowY: 'auto', backgroundColor: 'var(--bg-secondary)' },
  content: { padding: '24px var(--page-x) 32px', width: '100%' },
  toolbar: { display: 'flex', gap: '0.75rem', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap' },
  row: { display: 'flex', gap: '1rem', alignItems: 'flex-start', padding: '1rem 1.25rem', borderBottom: '1px solid var(--border-color)' },
  body: { marginTop: '0.35rem', fontSize: '0.875rem', color: 'var(--text-secondary)', whiteSpace: 'pre-wrap' },
  badge: { padding: '0.1rem 0.5rem', borderRadius: '999px', fontSize: '0.75rem', fontWeight: 500 }
};

export default WaTemplatesPage;
