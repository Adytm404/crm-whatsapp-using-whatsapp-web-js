import React from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  BsChatDotsFill, BsGrid, BsEnvelope, BsCardText, BsBroadcast, BsFileEarmarkText, BsPeople, BsKanban,
  BsRobot, BsReplyAll, BsGear, BsX, BsLayoutSidebar, BsBoxArrowRight, BsBook, BsPlug, BsStars, BsWallet2, BsShieldLock
} from 'react-icons/bs';
import socket from '../services/socket';
import { resetBilling } from '../services/billing';
import NotificationsBell from './NotificationsBell';
import { getCurrentUser, initialsOf, isAdmin, isPlatformOperator } from '../services/currentUser';
import { clearImpersonation } from '../services/impersonation';
import '../styles/app.css';
import '../styles/ai.css';
import ChannelIcon from './ChannelIcon';
import { channelOf } from '../utils/channels';

const SECTIONS = [
  {
    label: null,
    items: [
      { to: '/dashboard', label: 'Dashboard', icon: <BsGrid aria-hidden="true" /> },
      { to: '/inbox', label: 'Inbox', icon: <BsEnvelope aria-hidden="true" /> },
      { to: '/chat-templates', label: 'Quick replies', icon: <BsCardText aria-hidden="true" /> },
      { to: '/broadcast', label: 'Broadcast', icon: <BsBroadcast aria-hidden="true" /> },
      { to: '/wa-templates', label: 'WhatsApp templates', icon: <BsFileEarmarkText aria-hidden="true" /> }
    ]
  },
  {
    label: 'CRM',
    items: [
      { to: '/customers', label: 'Customers', icon: <BsPeople aria-hidden="true" /> },
      { to: '/pipelines', label: 'Pipeline', icon: <BsKanban aria-hidden="true" /> }
    ]
  },
  {
    label: 'Automation',
    items: [
      { to: '/ai-chatbot', label: 'AI agents', icon: <BsRobot aria-hidden="true" /> },
      { to: '/knowledge', label: 'Knowledge', icon: <BsBook aria-hidden="true" /> },
      { to: '/connections', label: 'Connections', icon: <BsPlug aria-hidden="true" />, adminOnly: true },
      { to: '/auto-responder', label: 'Auto responder', icon: <BsReplyAll aria-hidden="true" /> },
      { to: '/billing', label: 'Billing', icon: <BsWallet2 aria-hidden="true" />, adminOnly: true },
      { to: '/settings', label: 'Settings', icon: <BsGear aria-hidden="true" /> }
    ]
  },
  {
    // Platform team only (users with a platform role).
    label: 'Platform',
    operatorOnly: true,
    items: [
      { to: '/ops', label: 'Ops panel', icon: <BsShieldLock aria-hidden="true" /> }
    ]
  }
];

const STATUS_LABEL = {
  connected: 'Connected',
  connecting: 'Connecting',
  disconnected: 'Disconnected',
  auth_failure: 'Sign-in failed'
};

const Sidebar = ({ devices = [], isMobile, isOpen, onClose, isCollapsed, onToggleCollapse, onAskAi }) => {
  const navigate = useNavigate();
  const user = getCurrentUser();
  const workspaceName = user?.workspace?.name || '';
  const connected = devices.filter((d) => d.status === 'connected').length;

  const handleLogout = () => {
    localStorage.removeItem('auth_token');
    localStorage.removeItem('auth_user');
    sessionStorage.removeItem('ops_token');
    clearImpersonation();
    socket.disconnect();
    resetBilling();
    navigate('/login', { replace: true });
  };

  const className = [
    'z-side',
    isCollapsed ? 'z-side--collapsed' : '',
    isMobile ? `sidebar-mobile${isOpen ? ' open' : ''}` : ''
  ].filter(Boolean).join(' ');

  return (
    <aside className={className} aria-label="Main navigation">
      <div className="z-side__brand">
        {!isCollapsed && (
          <NavLink to="/dashboard" className="z-side__logo">
            <span className="z-side__mark"><BsChatDotsFill /></span>
            <span className="z-side__who">
              Zenhosta CRM
              {workspaceName && <span className="z-side__role z-side__workspace" title={workspaceName}>{workspaceName}</span>}
            </span>
          </NavLink>
        )}
        {isMobile ? (
          <button type="button" className="z-side__icon-btn" onClick={onClose} aria-label="Close menu"><BsX size={20} /></button>
        ) : (
          <button
            type="button"
            className="z-side__icon-btn"
            onClick={onToggleCollapse}
            aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            <BsLayoutSidebar size={16} />
          </button>
        )}
      </div>

      {onAskAi && (
        <div className="z-side__ask">
          <button type="button" className="btn btn-secondary" onClick={onAskAi} title="Tanya AI" aria-label="Open Tanya AI">
            <BsStars aria-hidden="true" style={{ color: 'var(--z-accent)' }} />
            {!isCollapsed && 'Tanya AI'}
          </button>
        </div>
      )}

      {SECTIONS.filter((section) => !section.operatorOnly || isPlatformOperator()).map((section, index) => (
        <nav className="z-nav" key={section.label || index} aria-label={section.label || 'Workspace'}>
          {section.label && <div className="z-nav__label">{section.label}</div>}
          <div className="z-nav__list">
            {section.items.filter((item) => !item.adminOnly || isAdmin()).map(({ to, label, icon }) => (
              <NavLink key={to} to={to} className="z-nav__link" title={isCollapsed ? label : undefined}>
                {icon}
                {!isCollapsed && label}
              </NavLink>
            ))}
          </div>
        </nav>
      ))}

      <div className="z-side__spacer" />

      {!isCollapsed && devices.length > 0 && (
        <div className="z-side__numbers">
          <div className="z-side__numbers-head">
            {connected} of {devices.length} {devices.length === 1 ? 'channel' : 'channels'} connected
          </div>
          {devices.slice(0, 4).map((d) => (
            <div className="z-side__number" key={d.id} title={STATUS_LABEL[d.status] || d.status}>
              <span className={`z-dot z-dot--${d.status}`} aria-hidden="true" />
              <ChannelIcon channel={channelOf(d)} size={12} title="" />
              <span>{d.name}</span>
            </div>
          ))}
        </div>
      )}

      {user?.email && (
        <div className="z-side__user">
          <span className="z-avatar" aria-hidden="true">{initialsOf(user.name || user.email)}</span>
          {!isCollapsed && (
            <div className="z-side__who">
              <div className="z-side__name" title={user.email}>{user.name || user.email}</div>
              <div className="z-side__role">{user.role === 'agent' ? 'Agent' : 'Admin'}</div>
            </div>
          )}
          <NotificationsBell />
          <button type="button" className="z-side__icon-btn" onClick={handleLogout} aria-label="Log out" title="Log out">
            <BsBoxArrowRight size={16} />
          </button>
        </div>
      )}
    </aside>
  );
};

export default Sidebar;
