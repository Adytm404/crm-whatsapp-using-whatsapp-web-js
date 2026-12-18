import React, { useEffect, useMemo, useState } from 'react';
import { BsArrowRepeat } from 'react-icons/bs';
import api from '../services/api';

const PLACEHOLDER_RE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

function fill(text, variables, values) {
  let index = 0;
  return String(text || '').replace(PLACEHOLDER_RE, (whole, key) => {
    const position = variables.indexOf(key);
    const value = values[position >= 0 ? position : index];
    index += 1;
    return value ? value : whole;
  });
}

// Meta category codes (UTILITY, MARKETING) shown in sentence case.
function categoryLabel(value) {
  const text = String(value || '').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function renderTemplatePreview(template, { headerValues = [], bodyValues = [] } = {}) {
  if (!template) return '';
  const parts = [];
  if (template.header?.format === 'TEXT' && template.header.text) {
    parts.push(fill(template.header.text, template.header.variables, headerValues));
  }
  parts.push(fill(template.body.text, template.body.variables, bodyValues));
  if (template.footer) parts.push(template.footer);
  return parts.filter(Boolean).join('\n\n');
}

// Approved WhatsApp templates of the device's WABA, with inputs for every
// variable. Reports the current selection through onChange:
//   { template, name, language, params, headerFile, ready }
const TemplatePicker = ({ deviceId, onChange }) => {
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectedKey, setSelectedKey] = useState('');
  const [headerValues, setHeaderValues] = useState([]);
  const [bodyValues, setBodyValues] = useState([]);
  const [buttonValues, setButtonValues] = useState({});
  const [headerFile, setHeaderFile] = useState(null);

  const load = async (refresh = false) => {
    if (!deviceId) return;
    try {
      setLoading(true);
      setError('');
      const res = await api.get(`/wa-templates?deviceId=${encodeURIComponent(deviceId)}&status=APPROVED${refresh ? '&refresh=1' : ''}`);
      setTemplates(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not load templates');
      setTemplates([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceId]);

  const template = useMemo(
    () => templates.find((t) => `${t.name}|${t.language}` === selectedKey) || null,
    [templates, selectedKey]
  );

  useEffect(() => {
    setHeaderValues([]);
    setBodyValues([]);
    setButtonValues({});
    setHeaderFile(null);
  }, [selectedKey]);

  const needsHeaderFile = ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(template?.header?.format);
  const urlButtons = (template?.buttons || []).filter((b) => b.type === 'URL' && b.variables.length > 0);

  const ready = Boolean(template)
    && template.body.variables.every((_, i) => String(bodyValues[i] || '').trim())
    && (template.header?.variables || []).every((_, i) => String(headerValues[i] || '').trim())
    && urlButtons.every((b) => String(buttonValues[b.index]?.[0] || '').trim())
    && (!needsHeaderFile || Boolean(headerFile));

  useEffect(() => {
    onChange?.({
      template,
      name: template?.name || '',
      language: template?.language || '',
      params: { headerValues, bodyValues, buttonValues },
      headerFile,
      ready
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [template, headerValues, bodyValues, buttonValues, headerFile, ready]);

  const setAt = (setter) => (index, value) => setter((prev) => {
    const next = [...prev];
    next[index] = value;
    return next;
  });

  return (
    <div>
      <div className="input-group">
        <label className="input-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>Approved template</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => load(true)} disabled={loading}>
            <BsArrowRepeat /> {loading ? 'Loading' : 'Refresh'}
          </button>
        </label>
        <select className="input-field" value={selectedKey} onChange={(e) => setSelectedKey(e.target.value)}>
          <option value="">{loading ? 'Loading templates...' : templates.length ? 'Choose a template' : 'No approved templates'}</option>
          {templates.map((t) => (
            <option key={`${t.name}|${t.language}`} value={`${t.name}|${t.language}`}>
              {t.name} ({t.language}) · {categoryLabel(t.category)}
            </option>
          ))}
        </select>
        {error && <small style={{ color: 'var(--danger)', display: 'block', marginTop: '0.35rem' }}>{error}</small>}
        {!error && !loading && templates.length === 0 && (
          <small className="text-muted" style={{ display: 'block', marginTop: '0.35rem' }}>
            Create one on the WA templates page and wait for Meta to approve it.
          </small>
        )}
      </div>

      {template && (
        <>
          {needsHeaderFile && (
            <div className="input-group">
              <label className="input-label">Header {template.header.format.toLowerCase()}</label>
              <input
                type="file"
                className="input-field"
                accept={template.header.format === 'IMAGE' ? 'image/jpeg,image/png' : template.header.format === 'VIDEO' ? 'video/mp4' : undefined}
                onChange={(e) => setHeaderFile(e.target.files?.[0] || null)}
              />
            </div>
          )}

          {(template.header?.variables || []).map((name, i) => (
            <div className="input-group" key={`h-${name}`}>
              <label className="input-label">Header {`{{${name}}}`}</label>
              <input className="input-field" value={headerValues[i] || ''} onChange={(e) => setAt(setHeaderValues)(i, e.target.value)} />
            </div>
          ))}

          {template.body.variables.map((name, i) => (
            <div className="input-group" key={`b-${name}`}>
              <label className="input-label">Body {`{{${name}}}`}</label>
              <input className="input-field" value={bodyValues[i] || ''} onChange={(e) => setAt(setBodyValues)(i, e.target.value)} />
            </div>
          ))}

          {urlButtons.map((button) => (
            <div className="input-group" key={`btn-${button.index}`}>
              <label className="input-label">Button "{button.text}" URL suffix</label>
              <input
                className="input-field"
                placeholder={button.url}
                value={buttonValues[button.index]?.[0] || ''}
                onChange={(e) => setButtonValues((prev) => ({ ...prev, [button.index]: [e.target.value] }))}
              />
            </div>
          ))}

          <div style={styles.preview}>
            <div style={styles.previewLabel}>Preview</div>
            <div style={{ whiteSpace: 'pre-wrap' }}>{renderTemplatePreview(template, { headerValues, bodyValues })}</div>
            {template.buttons.length > 0 && (
              <div style={styles.previewButtons}>
                {template.buttons.map((b) => <span key={b.index} style={styles.previewButton}>{b.text}</span>)}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};

const styles = {
  preview: {
    padding: '0.75rem 1rem',
    borderRadius: '10px',
    backgroundColor: 'var(--wa-bubble-sent, #dcf8c6)',
    fontSize: '0.875rem',
    lineHeight: 1.5
  },
  previewLabel: {
    fontSize: '0.7rem',
    fontWeight: 700,
    color: 'var(--text-muted)',
    marginBottom: '0.35rem'
  },
  previewButtons: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '0.4rem',
    marginTop: '0.6rem'
  },
  // WhatsApp's own quick-reply look, not an app button.
  previewButton: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '28px',
    padding: '0 12px',
    borderRadius: '8px',
    backgroundColor: 'white',
    color: '#0284c7',
    fontSize: '13px',
    fontWeight: 600,
    whiteSpace: 'nowrap'
  }
};

export default TemplatePicker;
