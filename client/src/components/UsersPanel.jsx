import React, { useEffect, useState } from 'react';
import { BsPeople, BsPlus, BsTrash, BsKey } from 'react-icons/bs';
import api from '../services/api';
import { getCurrentUser } from '../services/currentUser';

const ROLE_LABEL = { admin: 'Admin', agent: 'Agent' };
const EMPTY = { name: '', email: '', password: '', role: 'agent' };

// Team accounts (admin only). Admins manage numbers, Meta/AI settings, backups
// and users; agents work the inbox, broadcasts and templates.
const UsersPanel = ({ isMobile, onError }) => {
  const me = getCurrentUser();
  const [users, setUsers] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resetFor, setResetFor] = useState(null);
  const [resetPassword, setResetPassword] = useState('');

  const load = async () => {
    try {
      const res = await api.get('/users');
      setUsers(Array.isArray(res.data) ? res.data : []);
    } catch (error) {
      onError?.(error.response?.data?.error || 'Could not load users');
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = async (fn) => {
    try {
      setBusy(true);
      await fn();
      await load();
    } catch (error) {
      onError?.(error.response?.data?.error || 'Action failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = (e) => {
    e.preventDefault();
    run(async () => {
      await api.post('/users', form);
      setForm(EMPTY);
      setShowForm(false);
    });
  };

  const handleRole = (user, role) => run(() => api.patch(`/users/${user.id}`, { role }));
  const handleDelete = (user) => {
    if (!window.confirm(`Delete ${user.email}? Their chats become unassigned.`)) return;
    run(() => api.delete(`/users/${user.id}`));
  };
  const handleReset = (e) => {
    e.preventDefault();
    run(async () => {
      await api.patch(`/users/${resetFor.id}`, { password: resetPassword });
      setResetFor(null);
      setResetPassword('');
    });
  };

  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', gap: '1rem', flexWrap: 'wrap' }}>
        <div>
          <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}><BsPeople color="var(--brand-primary)" /> Team</h3>
          <p className="text-muted" style={{ margin: '0.35rem 0 0', fontSize: '0.85rem' }}>
            Admins manage numbers, Meta and AI settings, backups and users. Agents handle chats, broadcasts and templates.
          </p>
        </div>
        {!showForm && (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowForm(true)}><BsPlus /> Add user</button>
        )}
      </div>

      {showForm && (
        <form onSubmit={handleCreate} style={styles.box}>
          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '0.75rem' }}>
            <div className="input-group">
              <label className="input-label">Name</label>
              <input className="input-field" value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} />
            </div>
            <div className="input-group">
              <label className="input-label">Email</label>
              <input type="email" required className="input-field" value={form.email} onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))} />
            </div>
            <div className="input-group">
              <label className="input-label">Initial password</label>
              <input type="password" required minLength={8} className="input-field" value={form.password} onChange={(e) => setForm((p) => ({ ...p, password: e.target.value }))} />
              <small className="text-muted">At least 8 characters. Share it privately; they can change it in Settings → Account.</small>
            </div>
            <div className="input-group">
              <label className="input-label">Role</label>
              <select className="input-field" value={form.role} onChange={(e) => setForm((p) => ({ ...p, role: e.target.value }))}>
                <option value="agent">Agent</option>
                <option value="admin">Admin</option>
              </select>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.75rem' }}>
            <button type="submit" className="btn btn-primary" disabled={busy}>Create user</button>
            <button type="button" className="btn btn-secondary" onClick={() => setShowForm(false)}>Cancel</button>
          </div>
        </form>
      )}

      <div style={styles.list}>
        {users.map((user) => (
          <div key={user.id} style={styles.row}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>{user.name || user.email}{user.id === me.id ? ' (you)' : ''}</div>
              <div className="text-muted" style={{ fontSize: '0.8rem', wordBreak: 'break-all' }}>{user.email}</div>
            </div>
            <select
              className="input-field"
              style={{ width: 'auto', marginBottom: 0 }}
              value={user.role}
              disabled={busy || user.id === me.id}
              onChange={(e) => handleRole(user, e.target.value)}
              aria-label={`Role for ${user.email}`}
            >
              {Object.entries(ROLE_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm"
              title="Set a new password"
              aria-label={`Set a new password for ${user.email}`}
              onClick={() => { setResetFor(user); setResetPassword(''); }}
            >
              <BsKey />
            </button>
            <button
              type="button"
              className="btn btn-danger-ghost btn-icon btn-sm"
              title="Delete user"
              aria-label={`Delete ${user.email}`}
              disabled={busy || user.id === me.id}
              onClick={() => handleDelete(user)}
            >
              <BsTrash />
            </button>
          </div>
        ))}
      </div>

      {resetFor && (
        <form onSubmit={handleReset} style={{ ...styles.box, marginTop: '1rem' }}>
          <div className="input-group">
            <label className="input-label">New password for {resetFor.email}</label>
            <input type="password" required minLength={8} autoFocus className="input-field" value={resetPassword} onChange={(e) => setResetPassword(e.target.value)} />
          </div>
          <div style={{ display: 'flex', gap: '0.75rem' }}>
            <button type="submit" className="btn btn-primary" disabled={busy}>Save password</button>
            <button type="button" className="btn btn-secondary" onClick={() => setResetFor(null)}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
};

const styles = {
  box: { padding: '1rem', borderRadius: '10px', background: 'var(--bg-tertiary)', border: '1px solid var(--border-color)', marginBottom: '1rem' },
  list: { display: 'flex', flexDirection: 'column', border: '1px solid var(--border-color)', borderRadius: '10px', overflow: 'hidden' },
  row: { display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.75rem 1rem', borderBottom: '1px solid var(--border-color)', background: 'white', flexWrap: 'wrap' }
};

export default UsersPanel;
