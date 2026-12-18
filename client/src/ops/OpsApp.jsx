// Platform admin panel (/ops/*), loaded on demand. Only users with a platform
// role get here; everyone must pass a TOTP step-up first (enrolment on the
// first visit). The customer app stays usable whatever happens here.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import {
  BsGrid, BsBuilding, BsCashStack, BsTags, BsPersonLinesFill, BsActivity, BsMegaphone, BsSliders, BsCpu, BsPeople,
  BsX, BsLayoutSidebar, BsArrowLeft, BsShieldLock
} from 'react-icons/bs';
import opsApi, { setOpsToken, errorText } from './opsApi';
import { OpsContext, ROLE_LABEL, can } from './opsUtils';
import { Notice } from './ui';
import MfaGate from './MfaGate';
import Dashboard from './pages/Dashboard';
import Workspaces from './pages/Workspaces';
import WorkspaceDetail from './pages/WorkspaceDetail';
import Finance from './pages/Finance';
import Pricing from './pages/Pricing';
import Leads from './pages/Leads';
import Quality from './pages/Quality';
import Announcements from './pages/Announcements';
import PlatformSettings from './pages/PlatformSettings';
import System from './pages/System';
import Team from './pages/Team';
import '../styles/app.css';
import '../styles/knowledge.css';
import '../styles/billing.css';
import './ops.css';

const NAV = [
  { to: '/ops', end: true, label: 'Dashboard', icon: <BsGrid aria-hidden="true" /> },
  { to: '/ops/workspaces', label: 'Workspaces', icon: <BsBuilding aria-hidden="true" /> },
  { to: '/ops/finance', label: 'Finance', icon: <BsCashStack aria-hidden="true" />, perm: 'financeRead' },
  { to: '/ops/pricing', label: 'Pricing', icon: <BsTags aria-hidden="true" /> },
  { to: '/ops/leads', label: 'Leads', icon: <BsPersonLinesFill aria-hidden="true" />, perm: 'leadsRead' },
  { to: '/ops/quality', label: 'Quality', icon: <BsActivity aria-hidden="true" />, perm: 'quality' },
  { to: '/ops/announcements', label: 'Announcements', icon: <BsMegaphone aria-hidden="true" />, perm: 'announcementsRead' },
  { to: '/ops/settings', label: 'Platform settings', icon: <BsSliders aria-hidden="true" />, perm: 'settings' },
  { to: '/ops/system', label: 'System', icon: <BsCpu aria-hidden="true" />, perm: 'system' },
  { to: '/ops/team', label: 'Team and audit', icon: <BsPeople aria-hidden="true" />, perm: 'team' }
];

function useIsMobile() {
  const [isMobile, setIsMobile] = useState(() => window.innerWidth <= 768);
  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return isMobile;
}

function OpsSidebar({ role, user, isMobile, isOpen, onClose, collapsed, onToggleCollapse, onLock }) {
  const className = ['z-side', collapsed ? 'z-side--collapsed' : '', isMobile ? `sidebar-mobile${isOpen ? ' open' : ''}` : ''].filter(Boolean).join(' ');
  return (
    <aside className={className} aria-label="Ops navigation">
      <div className="z-side__brand">
        {!collapsed && (
          <NavLink to="/ops" end className="z-side__logo">
            <span className="z-side__mark"><BsShieldLock /></span>
            <span className="z-side__who">
              Zenhosta Ops
              <span className="z-side__role z-side__workspace">Platform panel</span>
            </span>
          </NavLink>
        )}
        {isMobile ? (
          <button type="button" className="z-side__icon-btn" onClick={onClose} aria-label="Close menu"><BsX size={20} /></button>
        ) : (
          <button type="button" className="z-side__icon-btn" onClick={onToggleCollapse} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
            <BsLayoutSidebar size={16} />
          </button>
        )}
      </div>
      {!collapsed && (
        <div className="ops-rolebar">
          You are in the <b>platform panel</b> as <b>{ROLE_LABEL[role] || role}</b>. Every change is recorded in the audit log.
        </div>
      )}
      <nav className="z-nav" aria-label="Ops">
        <div className="z-nav__list">
          {NAV.filter((item) => !item.perm || can(role, item.perm)).map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} className="z-nav__link" title={collapsed ? item.label : undefined} onClick={isMobile ? onClose : undefined}>
              {item.icon}
              {!collapsed && item.label}
            </NavLink>
          ))}
        </div>
      </nav>
      <div className="z-side__spacer" />
      <nav className="z-nav" aria-label="Leave Ops" style={{ paddingBottom: 12 }}>
        <div className="z-nav__list">
          <NavLink to="/dashboard" className="z-nav__link" title={collapsed ? 'Back to the CRM' : undefined}>
            <BsArrowLeft aria-hidden="true" />{!collapsed && 'Back to the CRM'}
          </NavLink>
          <button type="button" className="z-nav__link" style={{ border: 0, background: 'none', width: '100%', cursor: 'pointer', font: 'inherit' }} onClick={onLock} title={collapsed ? 'Lock Ops' : undefined}>
            <BsShieldLock aria-hidden="true" />{!collapsed && 'Lock Ops'}
          </button>
        </div>
      </nav>
      {!collapsed && user?.email && (
        <div className="z-side__user">
          <div className="z-side__who">
            <div className="z-side__name" title={user.email}>{user.name || user.email}</div>
            <div className="z-side__role">{ROLE_LABEL[role] || role}</div>
          </div>
        </div>
      )}
    </aside>
  );
}

function OpsShell({ status, onLock }) {
  const isMobile = useIsMobile();
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const role = status.platformRole;
  const openMenu = useCallback(() => setMenuOpen(true), []);
  const context = useMemo(() => ({ role, isMobile, openMenu, user: status.user }), [role, isMobile, openMenu, status.user]);
  const guard = (perm, element) => (can(role, perm) ? element : <Navigate to="/ops" replace />);

  return (
    <OpsContext.Provider value={context}>
      <div className="app-container ops">
        {isMobile && <div className={`sidebar-overlay ${menuOpen ? 'open' : ''}`} onClick={() => setMenuOpen(false)} />}
        <OpsSidebar
          role={role}
          user={status.user}
          isMobile={isMobile}
          isOpen={menuOpen}
          onClose={() => setMenuOpen(false)}
          collapsed={collapsed && !isMobile}
          onToggleCollapse={() => setCollapsed((v) => !v)}
          onLock={onLock}
        />
        <main className="ops-main">
          <Routes>
            <Route index element={<Dashboard />} />
            <Route path="workspaces" element={<Workspaces />} />
            <Route path="workspaces/:id" element={<WorkspaceDetail />} />
            <Route path="finance" element={guard('financeRead', <Finance />)} />
            <Route path="pricing" element={<Pricing />} />
            <Route path="leads" element={guard('leadsRead', <Leads />)} />
            <Route path="quality" element={guard('quality', <Quality />)} />
            <Route path="announcements" element={guard('announcementsRead', <Announcements />)} />
            <Route path="settings" element={guard('settings', <PlatformSettings />)} />
            <Route path="system" element={guard('system', <System />)} />
            <Route path="team" element={guard('team', <Team />)} />
            <Route path="*" element={<Navigate to="/ops" replace />} />
          </Routes>
        </main>
      </div>
    </OpsContext.Provider>
  );
}

const OpsApp = () => {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    opsApi.get('/mfa/status')
      .then((res) => { if (!cancelled) { setStatus(res.data); setError(''); } })
      .catch((err) => {
        if (cancelled) return;
        setError(err?.response?.status === 403 ? 'forbidden' : errorText(err, 'Could not open the platform panel'));
      });
    return () => { cancelled = true; };
  }, [version]);

  useEffect(() => {
    const onRequired = () => setVersion((v) => v + 1);
    window.addEventListener('ops:mfa-required', onRequired);
    return () => window.removeEventListener('ops:mfa-required', onRequired);
  }, []);

  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const lock = useCallback(() => {
    setOpsToken(null);
    setStatus((prev) => (prev ? { ...prev, session: { valid: false } } : prev));
  }, []);

  if (error === 'forbidden') {
    return (
      <div className="ops-gate">
        <div className="z-card ops-gate__card">
          <span className="ops-badge">Ops</span>
          <h1>Platform team only</h1>
          <p className="kn-muted">This area is for the platform team. Your account has no platform role.</p>
          <NavLink to="/dashboard" className="btn btn-primary">Back to the CRM</NavLink>
        </div>
      </div>
    );
  }
  if (error) {
    return (
      <div className="ops-gate">
        <div className="z-card ops-gate__card">
          <span className="ops-badge">Ops</span>
          <Notice tone="danger">{error}</Notice>
          <button type="button" className="btn btn-primary" onClick={refresh}>Try again</button>
        </div>
      </div>
    );
  }
  if (!status) return <div className="ops-gate"><span className="kn-muted">Loading…</span></div>;
  if (!status.session?.valid) {
    return (
      <MfaGate
        status={status}
        onVerified={(token) => {
          setOpsToken(token);
          refresh();
        }}
      />
    );
  }
  return <OpsShell status={status} onLock={lock} />;
};

export default OpsApp;
