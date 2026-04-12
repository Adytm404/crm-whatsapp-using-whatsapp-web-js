import React, { useState, useEffect } from 'react';
import { BsGrid, BsChatDots, BsMegaphone, BsPhone, BsList, BsArrowUpRight, BsArrowDownLeft } from 'react-icons/bs';
import api from '../services/api';
import socket from '../services/socket';

const DashboardPage = ({ isMobile, toggleSidebar }) => {
  const [stats, setStats] = useState({
    totalDevices: 0,
    connectedDevices: 0,
    totalChats: 0,
    totalMessagesReceived: 0,
    totalMessagesSent: 0,
    totalBroadcasts: 0,
    broadcastsRunning: 0,
    broadcastsCompleted: 0,
    deviceLogs: []
  });
  const [loading, setLoading] = useState(true);

  const fetchStats = async () => {
    try {
      setLoading(true);
      const res = await api.get('/dashboard/stats');
      setStats(res.data);
    } catch (error) {
      console.error('Failed to fetch dashboard stats:', error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStats();

    // Listen to device statuses to update logs immediately
    const handleDeviceList = () => fetchStats();
    
    socket.on('device_list_updated', handleDeviceList);
    socket.on('device_status', handleDeviceList);
    socket.on('new_message', handleDeviceList);
    socket.on('broadcast_complete', handleDeviceList);

    return () => {
      socket.off('device_list_updated', handleDeviceList);
      socket.off('device_status', handleDeviceList);
      socket.off('new_message', handleDeviceList);
      socket.off('broadcast_complete', handleDeviceList);
    };
  }, []);

  return (
    <div style={styles.container}>
      <div className="page-header">
        <div style={{display: 'flex', alignItems: 'center'}}>
          {isMobile && (
            <button className="mobile-header-btn" onClick={toggleSidebar} style={{marginRight: '1rem'}}>
              <BsList size={28} />
            </button>
          )}
          <div>
            <h1 className="page-title">Dashboard</h1>
            <p className="page-subtitle">Overview of your WhatsApp CRM performance</p>
          </div>
        </div>
        <button className="btn btn-outline" onClick={fetchStats} disabled={loading}>
          {loading ? 'Refreshing...' : 'Refresh Data'}
        </button>
      </div>

      <div style={styles.content}>
        <div style={styles.statsGrid}>
          {/* Card: Total Connected Devices */}
          <div className="card" style={styles.metricCard}>
            <div style={styles.metricIconContainer('rgba(59, 130, 246, 0.1)', '#3b82f6')}>
              <BsPhone size={24} color="#3b82f6" />
            </div>
            <div style={styles.metricData}>
              <h3 style={styles.metricValue}>{stats.connectedDevices} <span style={{fontSize: '1rem', color: 'var(--text-muted)'}}>/ {stats.totalDevices}</span></h3>
              <p style={styles.metricLabel}>Devices Connected</p>
            </div>
          </div>

          {/* Card: Messages Metrics */}
          <div className="card" style={styles.metricCard}>
            <div style={styles.metricIconContainer('rgba(34, 197, 94, 0.1)', 'var(--brand-primary)')}>
              <BsChatDots size={24} color="var(--brand-primary)" />
            </div>
            <div style={styles.metricData}>
              <h3 style={styles.metricValue}>{stats.totalMessagesReceived + stats.totalMessagesSent}</h3>
              <p style={styles.metricLabel}>Total Messages Processed</p>
              <div style={{display: 'flex', gap: '1rem', marginTop: '0.5rem', fontSize: '0.85rem'}}>
                <span style={{color: 'var(--success)', display: 'flex', alignItems: 'center', gap: '0.2rem'}}>
                  <BsArrowDownLeft /> IN: {stats.totalMessagesReceived}
                </span>
                <span style={{color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '0.2rem'}}>
                  <BsArrowUpRight /> OUT: {stats.totalMessagesSent}
                </span>
              </div>
            </div>
          </div>

          {/* Card: Broadcast Metrics */}
          <div className="card" style={styles.metricCard}>
            <div style={styles.metricIconContainer('rgba(245, 158, 11, 0.1)', '#f59e0b')}>
              <BsMegaphone size={24} color="#f59e0b" />
            </div>
            <div style={styles.metricData}>
              <h3 style={styles.metricValue}>{stats.totalBroadcasts}</h3>
              <p style={styles.metricLabel}>Broadcasts Initiated</p>
               <div style={{display: 'flex', gap: '1rem', marginTop: '0.5rem', fontSize: '0.85rem', color: 'var(--text-muted)'}}>
                <span>🏃 Running: {stats.broadcastsRunning}</span>
                <span>✅ Done: {stats.broadcastsCompleted}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="card" style={{marginTop: '2rem'}}>
          <h3 style={{marginBottom: '1.5rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.75rem'}}>
            Connected Device Logs
          </h3>
          
          <div style={{overflowX: 'auto'}}>
            <table style={styles.table}>
              <thead>
                <tr>
                  <th style={styles.th}>Device Tag</th>
                  <th style={styles.th}>Status</th>
                  <th style={styles.th}>Phone Number</th>
                  <th style={styles.th}>Pushname</th>
                  <th style={styles.th}>Platform</th>
                </tr>
              </thead>
              <tbody>
                {stats.deviceLogs.length === 0 ? (
                  <tr>
                    <td colSpan="5" style={{textAlign: 'center', padding: '2rem', color: 'var(--text-muted)'}}>
                      No devices configured yet.
                    </td>
                  </tr>
                ) : (
                  stats.deviceLogs.map(device => (
                    <tr key={device.id} style={styles.tr}>
                      <td style={styles.td}><strong>{device.name}</strong></td>
                      <td style={styles.td}>
                        <span style={styles.statusBadge(device.status)}>
                          {device.status}
                        </span>
                      </td>
                      <td style={styles.td}>{device.info?.phone ? `+${device.info.phone}` : '-'}</td>
                      <td style={styles.td}>{device.info?.pushname || '-'}</td>
                      <td style={styles.td} style={{textTransform: 'capitalize'}}>{device.info?.platform || '-'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

      </div>
    </div>
  );
};

const styles = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    overflowY: 'auto',
    backgroundColor: 'var(--bg-secondary)'
  },
  content: {
    padding: '2rem',
    maxWidth: '1200px',
    margin: '0 auto',
    width: '100%'
  },
  statsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
    gap: '1.5rem'
  },
  metricCard: {
    display: 'flex',
    alignItems: 'center',
    padding: '1.5rem',
    gap: '1.5rem'
  },
  metricIconContainer: (bg, color) => ({
    width: '64px',
    height: '64px',
    borderRadius: '16px',
    backgroundColor: bg,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  }),
  metricData: {
    flex: 1
  },
  metricValue: {
    margin: 0,
    fontSize: '2rem',
    fontWeight: 700,
    lineHeight: 1.2
  },
  metricLabel: {
    margin: 0,
    color: 'var(--text-muted)',
    fontSize: '0.9rem',
    fontWeight: 500
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
    textAlign: 'left'
  },
  th: {
    padding: '1rem',
    color: 'var(--text-secondary)',
    fontWeight: 600,
    borderBottom: '2px solid var(--border-color)',
    backgroundColor: 'var(--bg-tertiary)'
  },
  tr: {
    borderBottom: '1px solid var(--border-color)',
  },
  td: {
    padding: '1rem',
    color: 'var(--text-primary)'
  },
  statusBadge: (status) => {
    let bg = '#f3f4f6';
    let color = '#4b5563';
    
    if (status === 'connected') {
      bg = '#d1fae5';
      color = '#065f46';
    } else if (status === 'qr_pending' || status === 'connecting') {
      bg = '#fef3c7';
      color = '#b45309';
    } else if (status === 'disconnected' || status === 'auth_failure') {
      bg = '#fee2e2';
      color = '#b91c1c';
    }

    return {
      padding: '0.25rem 0.75rem',
      borderRadius: '99px',
      fontSize: '0.75rem',
      fontWeight: 600,
      textTransform: 'uppercase',
      backgroundColor: bg,
      color: color,
      display: 'inline-block'
    };
  }
};

export default DashboardPage;
