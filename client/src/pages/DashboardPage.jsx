import React, { useMemo, useState, useEffect } from 'react';
import { BsChatDots, BsMegaphone, BsPhone, BsList, BsArrowUpRight, BsArrowDownLeft, BsCalendarRange, BsInbox } from 'react-icons/bs';
import api from '../services/api';
import socket from '../services/socket';

const getTodayInputValue = () => new Date().toISOString().slice(0, 10);

const formatDateLabel = (value) => {
  if (!value) return '-';
  return new Date(value).toLocaleDateString('en-US', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
};

const DashboardPage = ({ devices, isMobile, toggleSidebar }) => {
  const [stats, setStats] = useState({
    selectedDeviceId: null,
    totalDevices: 0,
    connectedDevices: 0,
    totalChats: 0,
    totalMessagesReceived: 0,
    totalMessagesSent: 0,
    periodMessagesReceived: 0,
    periodMessagesSent: 0,
    periodMessagesProcessed: 0,
    newChatsInRange: 0,
    activeChatsInRange: 0,
    unreadChats: 0,
    inactiveDevices: 0,
    totalBroadcasts: 0,
    broadcastsRunning: 0,
    broadcastsCompleted: 0,
    dateRange: null,
    deviceLogs: []
  });
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState('today');
  const [startDate, setStartDate] = useState(getTodayInputValue());
  const [endDate, setEndDate] = useState(getTodayInputValue());
  const [selectedDeviceId, setSelectedDeviceId] = useState('all');

  const deviceOptions = useMemo(() => [{ id: 'all', name: 'All Devices', status: 'all' }, ...devices], [devices]);

  const fetchStats = async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams({ range });
      if (selectedDeviceId !== 'all') {
        params.set('deviceId', selectedDeviceId);
      }
      if (range === 'custom') {
        params.set('startDate', startDate);
        params.set('endDate', endDate);
      }
      const res = await api.get(`/dashboard/stats?${params.toString()}`);
      setStats(res.data);
    } catch (error) {
      console.error('Failed to fetch dashboard stats:', error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStats();
  }, [range, startDate, endDate, selectedDeviceId]);

  useEffect(() => {
    // Realtime refresh should respect the currently selected date range.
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
  }, [range, startDate, endDate, selectedDeviceId]);

  const periodLabel = stats.dateRange
    ? `${formatDateLabel(stats.dateRange.startDate)} - ${formatDateLabel(stats.dateRange.endDate)}`
    : '-';

  const metricCards = [
    {
      key: 'devices',
      icon: <BsPhone size={24} color="#3b82f6" />,
      bg: 'rgba(59, 130, 246, 0.1)',
      value: <>{stats.connectedDevices} <span style={{ fontSize: '1rem', color: 'var(--text-muted)' }}>/ {stats.totalDevices}</span></>,
      label: 'WhatsApp Numbers Active',
      detail: stats.inactiveDevices ? `Need attention: ${stats.inactiveDevices} (Settings → Devices)` : 'All numbers working'
    },
    {
      key: 'processed',
      icon: <BsChatDots size={24} color="var(--brand-primary)" />,
      bg: 'rgba(34, 197, 94, 0.1)',
      value: stats.periodMessagesProcessed,
      label: 'Messages in Range',
      split: [
        { icon: <BsArrowDownLeft />, text: `IN: ${stats.periodMessagesReceived}`, color: 'var(--success)' },
        { icon: <BsArrowUpRight />, text: `OUT: ${stats.periodMessagesSent}`, color: 'var(--text-secondary)' }
      ]
    },
    {
      key: 'newChats',
      icon: <BsInbox size={24} color="#8b5cf6" />,
      bg: 'rgba(139, 92, 246, 0.12)',
      value: stats.newChatsInRange,
      label: 'New Chats in Range',
      detail: `Active chats: ${stats.activeChatsInRange}`
    },
    {
      key: 'unread',
      icon: <BsCalendarRange size={24} color="#ef4444" />,
      bg: 'rgba(239, 68, 68, 0.12)',
      value: stats.unreadChats,
      label: 'Unread Chats Now',
      detail: `Total chats: ${stats.totalChats}`
    },
    {
      key: 'broadcasts',
      icon: <BsMegaphone size={24} color="#f59e0b" />,
      bg: 'rgba(245, 158, 11, 0.1)',
      value: stats.totalBroadcasts,
      label: 'Broadcasts in Range',
      detail: `Running: ${stats.broadcastsRunning} • Done: ${stats.broadcastsCompleted}`
    }
  ];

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
        <div className="card" style={styles.filterCard}>
          <div style={styles.filterHeader}>
            <div>
              <h3 style={styles.sectionTitle}>Report Filter</h3>
              <p style={styles.sectionHint}>Choose a reporting period to inspect chat and message trends.</p>
            </div>
            <div style={styles.periodBadge}>{periodLabel}</div>
          </div>

          <div style={styles.rangeActions}>
            {[
               { key: 'today', label: 'Today' },
               { key: 'week', label: '1 Week' },
               { key: 'month', label: '1 Month' },
              { key: 'custom', label: 'Custom' }
            ].map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() => setRange(option.key)}
                style={styles.rangeButton(range === option.key)}
              >
                {option.label}
              </button>
            ))}
          </div>

          <div style={styles.deviceFilterRow}>
            <label style={styles.dateField}>
              <span style={styles.dateLabel}>Device Scope</span>
              <select
                className="input-field"
                value={selectedDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
                style={styles.deviceSelect}
              >
                {deviceOptions.map((device) => (
                  <option key={device.id} value={device.id}>
                    {device.name}{device.id !== 'all' && device.status !== 'connected' ? ' (Offline)' : ''}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {range === 'custom' && (
            <div style={styles.customRangeRow}>
              <label style={styles.dateField}>
                <span style={styles.dateLabel}>Start date</span>
                <input type="date" value={startDate} max={endDate} onChange={(e) => setStartDate(e.target.value)} style={styles.dateInput} />
              </label>
              <label style={styles.dateField}>
                <span style={styles.dateLabel}>End date</span>
                <input type="date" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} style={styles.dateInput} />
              </label>
            </div>
          )}
        </div>

        <div style={styles.statsGrid}>
          {metricCards.map((card) => (
            <div key={card.key} className="card" style={styles.metricCard}>
              <div style={styles.metricIconContainer(card.bg)}>
                {card.icon}
              </div>
              <div style={styles.metricData}>
                <h3 style={styles.metricValue}>{card.value}</h3>
                <p style={styles.metricLabel}>{card.label}</p>
                {card.split ? (
                  <div style={styles.metricSplitRow}>
                    {card.split.map((item) => (
                      <span key={item.text} style={{ ...styles.metricSplitText, color: item.color }}>
                        {item.icon} {item.text}
                      </span>
                    ))}
                  </div>
                ) : (
                  <div style={styles.metricDetail}>{card.detail}</div>
                )}
              </div>
            </div>
          ))}
        </div>

        <div style={styles.reportGrid}>
          <div className="card" style={styles.reportCard}>
            <h3 style={styles.sectionTitle}>Period Summary</h3>
            <div style={styles.summaryList}>
              <div style={styles.summaryItem}><span>Period</span><strong>{periodLabel}</strong></div>
              <div style={styles.summaryItem}><span>New incoming chats</span><strong>{stats.newChatsInRange}</strong></div>
              <div style={styles.summaryItem}><span>Active chats</span><strong>{stats.activeChatsInRange}</strong></div>
              <div style={styles.summaryItem}><span>Incoming messages</span><strong>{stats.periodMessagesReceived}</strong></div>
              <div style={styles.summaryItem}><span>Outgoing messages</span><strong>{stats.periodMessagesSent}</strong></div>
            </div>
          </div>

          <div className="card" style={styles.reportCard}>
            <h3 style={styles.sectionTitle}>All-Time Snapshot</h3>
            <div style={styles.summaryList}>
              <div style={styles.summaryItem}><span>Total saved chats</span><strong>{stats.totalChats}</strong></div>
              <div style={styles.summaryItem}><span>Total incoming messages</span><strong>{stats.totalMessagesReceived}</strong></div>
              <div style={styles.summaryItem}><span>Total outgoing messages</span><strong>{stats.totalMessagesSent}</strong></div>
              <div style={styles.summaryItem}><span>Active broadcasts</span><strong>{stats.broadcastsRunning}</strong></div>
              <div style={styles.summaryItem}><span>Completed broadcasts</span><strong>{stats.broadcastsCompleted}</strong></div>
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
                      <td style={{...styles.td, textTransform: 'capitalize'}}>{device.info?.platform || '-'}</td>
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
  filterCard: {
    marginBottom: '1.5rem',
    padding: '1.25rem 1.5rem'
  },
  filterHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: '1rem',
    marginBottom: '1rem',
    flexWrap: 'wrap'
  },
  sectionTitle: {
    margin: 0,
    fontSize: '1rem'
  },
  sectionHint: {
    margin: '0.35rem 0 0',
    color: 'var(--text-muted)',
    fontSize: '0.875rem'
  },
  periodBadge: {
    borderRadius: '999px',
    padding: '0.5rem 0.85rem',
    backgroundColor: 'var(--bg-secondary)',
    color: 'var(--text-secondary)',
    fontSize: '0.8125rem',
    fontWeight: 600
  },
  rangeActions: {
    display: 'flex',
    gap: '0.75rem',
    flexWrap: 'wrap'
  },
  rangeButton: (active) => ({
    border: active ? '1px solid var(--brand-primary)' : '1px solid var(--border-color)',
    backgroundColor: active ? 'rgba(34, 197, 94, 0.08)' : '#fff',
    color: active ? 'var(--brand-primary)' : 'var(--text-secondary)',
    padding: '0.55rem 0.9rem',
    borderRadius: '10px',
    fontSize: '0.875rem',
    fontWeight: 600,
    cursor: 'pointer'
  }),
  customRangeRow: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
    gap: '1rem',
    marginTop: '1rem'
  },
  deviceFilterRow: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 280px))',
    gap: '1rem',
    marginTop: '1rem'
  },
  dateField: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.4rem'
  },
  dateLabel: {
    fontSize: '0.8125rem',
    color: 'var(--text-secondary)',
    fontWeight: 600
  },
  dateInput: {
    border: '1px solid var(--border-color)',
    borderRadius: '8px',
    padding: '0.65rem 0.75rem',
    fontSize: '0.875rem'
  },
  deviceSelect: {
    backgroundColor: '#fff'
  },
  statsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
    gap: '1.5rem'
  },
  reportGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
    gap: '1.5rem',
    marginTop: '1.5rem'
  },
  reportCard: {
    padding: '1.25rem 1.5rem'
  },
  summaryList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.85rem',
    marginTop: '1rem'
  },
  summaryItem: {
    display: 'flex',
    justifyContent: 'space-between',
    gap: '1rem',
    paddingBottom: '0.75rem',
    borderBottom: '1px solid var(--border-color)',
    color: 'var(--text-secondary)',
    fontSize: '0.9rem'
  },
  metricCard: {
    display: 'flex',
    alignItems: 'center',
    padding: '1.5rem',
    gap: '1.5rem'
  },
  metricIconContainer: (bg) => ({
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
  metricSplitRow: {
    display: 'flex',
    gap: '1rem',
    marginTop: '0.5rem',
    fontSize: '0.85rem',
    flexWrap: 'wrap'
  },
  metricSplitText: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.2rem'
  },
  metricDetail: {
    marginTop: '0.5rem',
    fontSize: '0.85rem',
    color: 'var(--text-secondary)'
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
    } else if (status === 'connecting') {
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
