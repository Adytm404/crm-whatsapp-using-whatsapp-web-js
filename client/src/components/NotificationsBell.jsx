import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BsBell, BsX } from 'react-icons/bs';
import api from '../services/api';
import socket from '../services/socket';
import '../styles/knowledge.css';
import '../styles/billing.css';

function timeAgo(ts) {
  const diff = Math.max(0, Date.now() - ts);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

// Bell in the sidebar footer: trial and balance reminders, top-ups (billing_notice).
const NotificationsBell = () => {
  const [data, setData] = useState({ notifications: [], unread: 0 });
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState(null);
  const buttonRef = useRef(null);
  const navigate = useNavigate();

  const load = useCallback(() => {
    api.get('/billing/notifications')
      .then((res) => setData({ notifications: res.data?.notifications || [], unread: res.data?.unread || 0 }))
      .catch(() => {});
  }, []);

  useEffect(() => {
    load();
    socket.on('billing_notice', load);
    return () => socket.off('billing_notice', load);
  }, [load]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => { if (event.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) {
      const width = Math.min(340, window.innerWidth - 24);
      setPosition({ left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)), bottom: Math.max(12, window.innerHeight - rect.top + 8) });
    }
    setOpen(true);
    if (data.unread > 0) {
      api.post('/billing/notifications/read', {})
        .then(() => setData((prev) => ({ ...prev, unread: 0 })))
        .catch(() => {});
    }
  };

  const go = (link) => {
    setOpen(false);
    if (link) navigate(link);
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="z-side__icon-btn bl-bell"
        onClick={toggle}
        aria-label={data.unread ? `Notifications, ${data.unread} unread` : 'Notifications'}
        aria-expanded={open}
        title="Notifications"
      >
        <BsBell size={16} />
        {data.unread > 0 && <span className="bl-bell__count" aria-hidden="true">{data.unread > 9 ? '9+' : data.unread}</span>}
      </button>
      {open && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 69 }} onClick={() => setOpen(false)} aria-hidden="true" />
          <div className="bl-notes" role="dialog" aria-label="Notifications" style={position ? { left: position.left, bottom: position.bottom } : { left: 12, bottom: 72 }}>
            <div className="bl-notes__head">
              Notifications
              <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={() => setOpen(false)} aria-label="Close"><BsX /></button>
            </div>
            {data.notifications.length === 0 ? (
              <div className="bl-notes__empty">Nothing yet. Trial and balance reminders show up here.</div>
            ) : (
              <ul className="bl-notes__list">
                {data.notifications.map((n) => (
                  <li key={n.id} className={`bl-note bl-note--${n.level}${n.readAt ? '' : ' bl-note--unread'}`}>
                    <div className="bl-note__title">{n.title}</div>
                    {n.body && <div className="bl-note__body">{n.body}</div>}
                    <div className="bl-note__time">
                      {timeAgo(n.createdAt)}
                      {n.link && <> · <button type="button" className="kn-link" onClick={() => go(n.link)}>Open</button></>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </>
  );
};

export default NotificationsBell;
