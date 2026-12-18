import React, { useEffect, useState } from 'react';
import { BsMegaphone, BsX } from 'react-icons/bs';
import api from '../services/api';
import '../styles/billing.css';

const DISMISSED_KEY = 'dismissed_announcements';
const LEVEL_CLASS = { info: 'bl-banner--info', success: 'bl-banner--trial', warning: 'bl-banner--warn', danger: 'bl-banner--danger' };

function dismissedIds() {
  try {
    return new Set(JSON.parse(localStorage.getItem(DISMISSED_KEY) || '[]'));
  } catch {
    return new Set();
  }
}

// In-app announcements from the platform team (Ops → Announcements).
const AnnouncementBanner = () => {
  const [items, setItems] = useState([]);

  useEffect(() => {
    let cancelled = false;
    api.get('/announcements')
      .then((res) => {
        if (cancelled) return;
        const hidden = dismissedIds();
        setItems((Array.isArray(res.data) ? res.data : []).filter((a) => !hidden.has(a.id)));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  if (!items.length) return null;

  const dismiss = (id) => {
    const hidden = dismissedIds();
    hidden.add(id);
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(Array.from(hidden).slice(-50)));
    setItems((prev) => prev.filter((a) => a.id !== id));
  };

  const top = items[0];
  return (
    <div className={`bl-banner ${LEVEL_CLASS[top.level] || 'bl-banner--info'}`} role="status" style={{ margin: '12px var(--page-x) 0', flex: '0 0 auto' }}>
      <span className="bl-banner__text">
        <BsMegaphone aria-hidden="true" />
        <span><b>{top.title}</b>{top.body ? <span className="bl-banner__meta"> · {top.body}</span> : null}</span>
      </span>
      <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={() => dismiss(top.id)} aria-label="Dismiss announcement"><BsX /></button>
    </div>
  );
};

export default AnnouncementBanner;
