import React from 'react';
import { NavLink } from 'react-router-dom';
import { BsChatDots, BsBroadcast, BsGear, BsPhone, BsGrid, BsEnvelope, BsCardText, BsPeople, BsKanban, BsRobot, BsReplyAll, BsCodeSlash, BsX, BsChevronLeft, BsChevronRight } from 'react-icons/bs';
import { MdVerified } from 'react-icons/md';

const Sidebar = ({ devices, activeDeviceId, isMobile, isOpen, onClose, isCollapsed, onToggleCollapse }) => {
  const activeDevice = devices?.find(d => d.id === activeDeviceId);
  const connectedCount = devices?.filter(d => d.status === 'connected').length || 0;
  return (
    <aside className={isMobile ? `sidebar-mobile ${isOpen ? 'open' : ''}` : ''} style={{...styles.sidebar, width: isCollapsed ? '80px' : '260px'}}>
      <div style={styles.header}>
        <div style={{...styles.logoRow, justifyContent: isCollapsed ? 'center' : 'flex-start'}}>
          <div style={styles.logoIcon}>
            <div style={{width: 24, height: 24, backgroundColor: 'var(--brand-primary)', borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center'}}>
               <BsChatDots color="white" size={14} />
            </div>
          </div>
          {!isCollapsed && (
            <div style={styles.logoTitles}>
              <div style={styles.logoTitleRow}>
                <h2 style={styles.logoText}>CRM WA</h2>
                <MdVerified color="#0ea5e9" size={14} />
              </div>
              <span style={styles.logoDesc}>Official WhatsApp Business</span>
            </div>
          )}
        </div>
        {isMobile && (
          <button onClick={onClose} style={styles.closeBtn}>
            <BsX size={24} />
          </button>
        )}
      </div>

      <div style={styles.navSection}>
        {!isCollapsed && <h3 style={styles.sectionTitle}>Global</h3>}
        <nav style={styles.nav}>
          <NavLink
            to="/dashboard"
            style={({ isActive }) => ({
              ...styles.navLink,
              ...(isActive ? styles.navLinkActive : {}),
              justifyContent: isCollapsed ? 'center' : 'flex-start'
            })}
            title="Dashboard"
          >
            <BsGrid size={18} />
            {!isCollapsed && "Dashboard"}
          </NavLink>
          <NavLink
            to="/inbox"
            style={({ isActive }) => ({
              ...styles.navLink,
              ...(isActive ? styles.navLinkActive : {}),
              justifyContent: isCollapsed ? 'center' : 'flex-start'
            })}
            title="Inbox"
          >
            <BsEnvelope size={18} />
            {!isCollapsed && "Inbox"}
          </NavLink>
          <NavLink
            to="/chat-templates"
            style={({ isActive }) => ({
              ...styles.navLink,
              ...(isActive ? styles.navLinkActive : {}),
              justifyContent: isCollapsed ? 'center' : 'flex-start'
            })}
            title="Templates"
          >
            <BsCardText size={18} />
            {!isCollapsed && "Templates"}
          </NavLink>
          <NavLink
            to="/broadcast"
            style={({ isActive }) => ({
              ...styles.navLink,
              ...(isActive ? styles.navLinkActive : {}),
              justifyContent: isCollapsed ? 'center' : 'flex-start'
            })}
            title="Broadcast"
          >
            <BsBroadcast size={18} />
            {!isCollapsed && "Broadcast"}
          </NavLink>
        </nav>
      </div>

      <div style={styles.navSection}>
        {!isCollapsed && <h3 style={styles.sectionTitle}>CRM</h3>}
        <nav style={styles.nav}>
          <div style={{...styles.navLinkDisabled, justifyContent: isCollapsed ? 'center' : 'flex-start'}} title="Customers">
            <BsPeople size={18} />
            {!isCollapsed && "Customers"}
          </div>
          <NavLink
            to="/pipelines"
            style={({ isActive }) => ({
              ...styles.navLink,
              ...(isActive ? styles.navLinkActive : {}),
              justifyContent: isCollapsed ? 'center' : 'flex-start'
            })}
            title="Pipeline"
          >
            <BsKanban size={18} />
            {!isCollapsed && "Pipeline"}
          </NavLink>
        </nav>
      </div>

      <div style={styles.navSection}>
        {!isCollapsed && <h3 style={styles.sectionTitle}>Configuration</h3>}
        <nav style={styles.nav}>
          <NavLink
            to="/ai-chatbot"
            style={({ isActive }) => ({
              ...styles.navLink,
              ...(isActive ? styles.navLinkActive : {}),
              justifyContent: isCollapsed ? 'center' : 'flex-start'
            })}
            title="AI Chatbot"
          >
            <BsRobot size={18} />
            {!isCollapsed && "AI Chatbot"}
          </NavLink>
          <NavLink
            to="/auto-responder"
            style={({ isActive }) => ({
              ...styles.navLink,
              ...(isActive ? styles.navLinkActive : {}),
              justifyContent: isCollapsed ? 'center' : 'flex-start'
            })}
            title="Auto Responder"
          >
            <BsReplyAll size={18} />
            {!isCollapsed && "Auto Responder"}
          </NavLink>
          <NavLink
            to="/settings"
            style={({ isActive }) => ({
              ...styles.navLink,
              ...(isActive ? styles.navLinkActive : {}),
              justifyContent: isCollapsed ? 'center' : 'flex-start'
            })}
            title="Settings"
          >
            <BsGear size={18} />
            {!isCollapsed && "Settings"}
          </NavLink>
        </nav>
      </div>

      <div style={styles.navSection}>
        {!isCollapsed && <h3 style={styles.sectionTitle}>Developers</h3>}
        <nav style={styles.nav}>
          <div style={{...styles.navLinkDisabled, justifyContent: isCollapsed ? 'center' : 'flex-start'}} title="API">
            <BsCodeSlash size={18} />
            {!isCollapsed && "API"}
          </div>
        </nav>
      </div>

      <div style={{ flex: 1, minHeight: '2rem' }}></div>

      {!isMobile && (
        <div style={{ display: 'flex', justifyContent: isCollapsed ? 'center' : 'flex-end', padding: '0 1rem 1rem 1rem' }}>
          <button 
            onClick={onToggleCollapse} 
            style={{ 
              background: 'none', border: 'none', cursor: 'pointer', 
              color: 'var(--text-muted)', padding: '0.5rem', 
              borderRadius: '8px', display: 'flex', 
              backgroundColor: 'var(--bg-tertiary)' 
            }}
          >
            {isCollapsed ? <BsChevronRight size={16} /> : <BsChevronLeft size={16} />}
          </button>
        </div>
      )}

      <div style={{...styles.statusFooter, display: 'flex', flexDirection: 'column', alignItems: isCollapsed ? 'center' : 'flex-start', padding: isCollapsed ? '1rem 0.5rem' : '1.5rem'}}>
        <div style={{...styles.statusIndicator, justifyContent: isCollapsed ? 'center' : 'flex-start'}}>
          <div style={{
            ...styles.statusDot,
            backgroundColor: activeDevice?.status === 'connected' ? '#10b981' : 
                             activeDevice?.status === 'qr_pending' ? '#f59e0b' : '#ef4444'
          }} title={activeDevice ? activeDevice.name : `${connectedCount} Device(s) Connected`} />
          {!isCollapsed && (
            <span style={{...styles.statusText, color: 'var(--text-primary)'}}>
              {activeDevice ? activeDevice.name : `${connectedCount} Device(s) Connected`}
            </span>
          )}
        </div>
        {activeDevice?.info && !isCollapsed && (
          <div style={{...styles.deviceInfo, color: 'var(--text-secondary)'}}>
            <BsPhone size={14} />
            <span>+{activeDevice.info.phone}</span>
          </div>
        )}
      </div>
    </aside>
  );
};

const styles = {
  sidebar: {
    width: '260px',
    backgroundColor: 'var(--sidebar-bg)',
    color: 'var(--sidebar-text)',
    display: 'flex',
    flexDirection: 'column',
    borderRight: '1px solid var(--border-color)',
    height: '100%',
    overflowY: 'auto',
    transition: 'width 0.3s ease'
  },
  header: {
    padding: '1.25rem 1.5rem',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  closeBtn: {
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    color: 'var(--text-secondary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '0.25rem'
  },
  logoRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.75rem'
  },
  logoIcon: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center'
  },
  logoTitles: {
    display: 'flex',
    flexDirection: 'column'
  },
  logoTitleRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px'
  },
  logoText: {
    color: 'var(--text-primary)',
    margin: 0,
    fontSize: '0.9rem',
    fontWeight: 700
  },
  logoDesc: {
    fontSize: '0.65rem',
    color: 'var(--text-secondary)'
  },
  navSection: {
    padding: '1.25rem 1rem 0',
  },
  sectionTitle: {
    fontSize: '0.65rem',
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
    color: 'var(--text-muted)',
    marginBottom: '0.5rem',
    paddingLeft: '0.75rem',
    fontWeight: 600
  },
  nav: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.25rem'
  },
  navLink: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.75rem',
    padding: '0.75rem',
    borderRadius: '8px',
    color: 'var(--sidebar-text)',
    textDecoration: 'none',
    transition: 'all 0.2s',
    fontSize: '0.875rem',
    fontWeight: 500
  },
  navLinkDisabled: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.75rem',
    padding: '0.5rem 0.75rem',
    borderRadius: '6px',
    color: 'var(--text-muted)',
    fontSize: '0.8125rem',
    fontWeight: 500,
    cursor: 'not-allowed',
    opacity: 0.7
  },
  navLinkActive: {
    backgroundColor: 'var(--sidebar-active-bg)',
    color: 'var(--sidebar-active-text)'
  },
  statusFooter: {
    padding: '1.5rem',
    borderTop: '1px solid var(--border-color)',
    backgroundColor: 'var(--bg-secondary)'
  },
  statusIndicator: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    marginBottom: '0.5rem'
  },
  statusDot: {
    width: '8px',
    height: '8px',
    borderRadius: '50%'
  },
  statusText: {
    fontSize: '0.875rem',
    color: 'white',
    fontWeight: 500,
    textTransform: 'capitalize'
  },
  deviceInfo: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    color: 'rgba(255,255,255,0.5)',
    fontSize: '0.75rem'
  }
};

export default Sidebar;
