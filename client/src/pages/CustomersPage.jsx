import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BsArrowLeft, BsArrowRight, BsArrowUpRight, BsBroadcast, BsChatDots, BsInbox, BsList, BsPeople, BsPhone, BsSearch, BsX } from 'react-icons/bs';
import api from '../services/api';
import socket from '../services/socket';

const CUSTOMER_LIMIT = 20;
const BROADCAST_IMPORT_STORAGE_KEY = 'broadcast_import_payload';

function buildCustomersUrl(deviceId, search, page) {
  return `/customers?deviceId=${encodeURIComponent(deviceId)}&q=${encodeURIComponent(search.trim())}&page=${page}&limit=${CUSTOMER_LIMIT}`;
}

const DEFAULT_PAGINATION = {
  page: 1,
  limit: CUSTOMER_LIMIT,
  total: 0,
  totalPages: 1,
  hasPrev: false,
  hasNext: false
};

function formatActivity(timestamp) {
  if (!timestamp) return '-';
  const date = new Date(timestamp * 1000);
  return date.toLocaleString([], {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function isRawWaId(value) {
  return /@(c|lid)\.us$/i.test(String(value || '').trim());
}

function displayPhone(customer) {
  return customer?.formattedPhoneNumber || (customer?.phoneNumber ? `+${customer.phoneNumber}` : '-');
}

function getDisplayName(customer) {
  if (customer?.name && !isRawWaId(customer.name)) return customer.name;
  const phone = displayPhone(customer);
  return phone !== '-' ? phone : 'Unnamed customer';
}

function getInitials(customer) {
  const source = getDisplayName(customer);
  const parts = source.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2 && !/^\+?\d+$/.test(parts[0])) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.replace(/[^a-z0-9]/gi, '').slice(-2).toUpperCase() || '?';
}

const CustomersPage = ({ devices, activeDeviceId, setActiveDeviceId, isMobile, toggleSidebar }) => {
  const [selectedDeviceId, setSelectedDeviceId] = useState(activeDeviceId || '');
  const [customers, setCustomers] = useState([]);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState(DEFAULT_PAGINATION);
  const [loading, setLoading] = useState(false);
  const [isImportingToBroadcast, setIsImportingToBroadcast] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();

  const activeDevice = useMemo(
    () => devices.find((device) => device.id === selectedDeviceId),
    [devices, selectedDeviceId]
  );

  const hasConfiguredDevices = devices.length > 0;

  useEffect(() => {
    if (!selectedDeviceId && activeDeviceId) {
      setSelectedDeviceId(activeDeviceId);
      return;
    }

    if (!selectedDeviceId && devices.length === 1) {
      setSelectedDeviceId(devices[0].id);
    }
  }, [devices, activeDeviceId, selectedDeviceId]);

  useEffect(() => {
    if (!selectedDeviceId) {
      setCustomers([]);
      setPagination(DEFAULT_PAGINATION);
      return undefined;
    }

    let cancelled = false;
    const timeoutId = window.setTimeout(async () => {
      try {
        setLoading(true);
        setError('');
        const res = await api.get(buildCustomersUrl(selectedDeviceId, search, page));
        if (!cancelled) {
          setCustomers(Array.isArray(res.data?.data) ? res.data.data : []);
          setPagination(res.data?.pagination || DEFAULT_PAGINATION);
        }
      } catch (fetchError) {
        console.error('Error fetching customers:', fetchError);
        if (!cancelled) {
          setError(fetchError.response?.data?.error || 'Failed to load customers');
          setCustomers([]);
          setPagination(DEFAULT_PAGINATION);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }, search.trim() ? 250 : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [selectedDeviceId, search, page]);

  useEffect(() => {
    if (!selectedDeviceId) return undefined;

    const refresh = (data) => {
      if (data.deviceId !== selectedDeviceId) return;
      api.get(buildCustomersUrl(selectedDeviceId, search, page))
        .then((res) => {
          setCustomers(Array.isArray(res.data?.data) ? res.data.data : []);
          setPagination(res.data?.pagination || DEFAULT_PAGINATION);
        })
        .catch((socketError) => console.error('Error refreshing customers:', socketError));
    };

    socket.on('chat_updated', refresh);
    socket.on('chats_loaded', refresh);

    return () => {
      socket.off('chat_updated', refresh);
      socket.off('chats_loaded', refresh);
    };
  }, [selectedDeviceId, search, page]);

  const handleSelectDevice = (deviceId) => {
    setSelectedDeviceId(deviceId);
    setPage(1);
    if (setActiveDeviceId) setActiveDeviceId(deviceId || null);
  };

  const handleSearchChange = (value) => {
    setSearch(value);
    setPage(1);
  };

  const handleOpenChat = (chatId) => {
    if (!chatId || !selectedDeviceId) return;
    if (setActiveDeviceId) setActiveDeviceId(selectedDeviceId);
    navigate(`/inbox?chatId=${encodeURIComponent(chatId)}`);
  };

  const handleImportToBroadcast = async () => {
    if (!selectedDeviceId) {
      setError('Select a device before importing to Broadcast');
      return;
    }

    try {
      setIsImportingToBroadcast(true);
      setError('');
      const res = await api.get(`/customers/export?deviceId=${encodeURIComponent(selectedDeviceId)}&q=${encodeURIComponent(search.trim())}`);
      const importedNumbers = Array.isArray(res.data?.numbers) ? res.data.numbers : [];

      if (importedNumbers.length === 0) {
        setError('No customer phone numbers are available for this device');
        return;
      }

      sessionStorage.setItem(BROADCAST_IMPORT_STORAGE_KEY, JSON.stringify({
        deviceId: selectedDeviceId,
        numbers: importedNumbers,
        source: 'customers'
      }));

      if (setActiveDeviceId) setActiveDeviceId(selectedDeviceId);
      navigate('/broadcast');
    } catch (importError) {
      console.error('Error importing customers to broadcast:', importError);
      setError(importError.response?.data?.error || 'Failed to import customers to Broadcast');
    } finally {
      setIsImportingToBroadcast(false);
    }
  };

  if (!selectedDeviceId && devices.length > 1) {
    return (
      <div style={styles.emptyShell}>
        {isMobile && (
          <div style={{ position: 'absolute', top: '1rem', left: '1rem' }}>
            <button type="button" className="mobile-header-btn" onClick={toggleSidebar}>
              <BsList size={28} />
            </button>
          </div>
        )}
        <div style={styles.emptyCard}>
          <h2 style={{ marginTop: 0 }}>Select Device</h2>
          <p style={styles.helperText}>Choose a WhatsApp device to view saved customers.</p>
          <div style={styles.deviceGrid}>
            {devices.map((device) => (
              <button key={device.id} style={styles.deviceButton} onClick={() => handleSelectDevice(device.id)}>
                <BsPhone size={18} color={device.status === 'connected' ? 'var(--brand-primary)' : 'var(--text-muted)'} />
                <div>
                  <div style={{ fontWeight: 600 }}>{device.name}</div>
                  <div style={styles.deviceMeta}>{device.status}</div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (!hasConfiguredDevices) {
    return (
      <div style={styles.emptyShell}>
        {isMobile && (
          <div style={{ position: 'absolute', top: '1rem', left: '1rem' }}>
            <button type="button" className="mobile-header-btn" onClick={toggleSidebar}>
              <BsList size={28} />
            </button>
          </div>
        )}
        <div style={styles.emptyCard}>
          <BsPeople size={40} color="var(--brand-primary)" />
          <h2>No Device Configured</h2>
          <p style={styles.helperText}>Add a WhatsApp device in Settings before viewing customers.</p>
        </div>
      </div>
    );
  }

  return (
    <div style={styles.container}>
      <div className="page-header">
        <div style={{ display: 'flex', alignItems: 'center' }}>
          {isMobile && (
            <button type="button" className="mobile-header-btn" onClick={toggleSidebar} style={{ marginRight: '1rem' }}>
              <BsList size={28} />
            </button>
          )}
          <div>
            <h1 className="page-title">Customers</h1>
            <p className="page-subtitle">Saved customer list, separated by WhatsApp device.</p>
          </div>
        </div>
      </div>

      <div style={styles.content}>
        <div className="card" style={styles.toolbar}>
          <div style={styles.toolbarField}>
            <label style={styles.label}>Device</label>
            <select
              className="input-field"
              value={selectedDeviceId}
              onChange={(e) => handleSelectDevice(e.target.value)}
              style={styles.deviceSelect}
            >
              <option value="">Select a device</option>
              {devices.map((device) => (
                <option key={device.id} value={device.id}>{device.name}{device.status === 'connected' ? '' : ' (Offline)'}</option>
              ))}
            </select>
          </div>
          <div style={styles.searchWrap}>
            <BsSearch size={15} color="var(--text-muted)" />
            <input
              type="text"
              value={search}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="Search by name or phone number..."
              style={styles.searchInput}
            />
            {search ? (
              <button type="button" style={styles.clearButton} onClick={() => handleSearchChange('')} aria-label="Clear search">
                <BsX size={16} />
              </button>
            ) : null}
          </div>
          <button
            type="button"
            className="btn btn-outline"
            style={styles.broadcastButton}
            onClick={handleImportToBroadcast}
            disabled={!selectedDeviceId || isImportingToBroadcast}
          >
            <BsBroadcast size={15} /> {isImportingToBroadcast ? 'Importing...' : 'Import to Broadcast'}
          </button>
        </div>

        {activeDevice && activeDevice.status !== 'connected' ? (
          <div style={styles.notice}>
            Device <strong>{activeDevice.name}</strong> is offline. Customer data is still shown from the local database.
          </div>
        ) : null}

        {error ? <div style={styles.errorBanner}>{error}</div> : null}

        <div className="card" style={styles.tableCard}>
          <div style={styles.tableHeader}>
            <div>
              <h2 style={styles.tableTitle}>Customer List</h2>
              <p style={styles.tableSubtitle}>
                {loading
                  ? 'Loading...'
                  : `Showing ${customers.length} customers out of ${pagination.total} total`}
              </p>
            </div>
            <div style={styles.paginationControls}>
              <button
                type="button"
                className="btn btn-outline"
                style={styles.paginationButton}
                onClick={() => setPage((value) => Math.max(1, value - 1))}
                disabled={loading || !pagination.hasPrev}
              >
                <BsArrowLeft size={13} /> Prev
              </button>
              <span style={styles.paginationText}>Page {pagination.page} / {pagination.totalPages}</span>
              <button
                type="button"
                className="btn btn-outline"
                style={styles.paginationButton}
                onClick={() => setPage((value) => value + 1)}
                disabled={loading || !pagination.hasNext}
              >
                Next <BsArrowRight size={13} />
              </button>
            </div>
          </div>

          <div style={styles.tableScroll}>
            <table style={styles.table}>
              <thead>
                <tr>
                  <th style={{ ...styles.th, width: '34%' }}>Customer</th>
                  <th style={styles.th}>Phone Number</th>
                  <th style={styles.th}>Last Message</th>
                  <th style={styles.th}>Last Activity</th>
                  <th style={{ ...styles.th, textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {!loading && customers.length === 0 ? (
                  <tr>
                    <td colSpan="5" style={styles.emptyCell}>
                      <BsInbox size={26} color="var(--text-muted)" />
                      <span>{search ? 'No matching customers found.' : 'No customers have been saved for this device yet.'}</span>
                    </td>
                  </tr>
                ) : null}
                {customers.map((customer) => {
                  const lastBody = customer.lastMessage?.body || (customer.lastMessage?.hasMedia ? 'Media' : '-');
                  const lastFromMe = customer.lastMessage?.fromMe;
                  const displayName = getDisplayName(customer);

                  return (
                    <tr key={customer.chatId} style={styles.tr}>
                      <td style={styles.td}>
                        <div style={styles.customerCell}>
                          <div style={styles.avatar}>
                            {customer.profilePic ? (
                              <img src={customer.profilePic} alt="" style={styles.avatarImg} onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                            ) : (
                              <span>{getInitials(customer)}</span>
                            )}
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <div style={styles.customerName} title={displayName}>{displayName}</div>
                            {customer.pipeline?.pipelineName ? (
                              <div style={styles.pipelineText}>{customer.pipeline.pipelineName} / {customer.pipeline.stageName}</div>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td style={styles.td}>{displayPhone(customer)}</td>
                      <td style={styles.td}>
                        <div style={styles.lastMessage} title={lastBody}>
                          {lastFromMe ? <BsArrowUpRight size={12} color="var(--text-muted)" style={{ flexShrink: 0 }} /> : null}
                          <span style={styles.lastMessageText}>{lastBody}</span>
                        </div>
                      </td>
                      <td style={styles.td}>{formatActivity(customer.timestamp)}</td>
                      <td style={{ ...styles.td, textAlign: 'right' }}>
                        <button
                          type="button"
                          style={styles.messageButton}
                          onClick={() => handleOpenChat(customer.chatId)}
                          title="Buka chat"
                          aria-label="Buka chat"
                        >
                          <BsChatDots size={16} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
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
    height: '100%',
    overflow: 'hidden',
    display: 'flex',
    flexDirection: 'column',
    backgroundColor: 'var(--bg-secondary)'
  },
  content: {
    flex: 1,
    minHeight: 0,
    overflow: 'hidden',
    padding: '24px var(--page-x)',
    display: 'flex',
    flexDirection: 'column',
    gap: '1rem'
  },
  toolbar: {
    padding: '1rem',
    display: 'flex',
    gap: '1rem',
    alignItems: 'flex-end',
    flexWrap: 'wrap'
  },
  toolbarField: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.35rem'
  },
  label: {
    fontSize: '0.75rem',
    fontWeight: 700,
    color: 'var(--text-secondary)',
    textTransform: 'uppercase',
    letterSpacing: '0.04em'
  },
  deviceSelect: {
    minWidth: '220px',
    backgroundColor: '#fff'
  },
  searchWrap: {
    minWidth: '260px',
    flex: 1,
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    padding: '0.625rem 0.75rem',
    border: '1px solid var(--border-color)',
    borderRadius: '10px',
    backgroundColor: '#fff'
  },
  broadcastButton: {
    height: '42px',
    whiteSpace: 'nowrap'
  },
  searchInput: {
    border: 'none',
    outline: 'none',
    flex: 1,
    fontSize: '0.875rem',
    minWidth: 0
  },
  clearButton: {
    border: 'none',
    background: 'transparent',
    color: 'var(--text-muted)',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center'
  },
  notice: {
    padding: '0.875rem 1rem',
    borderRadius: '10px',
    backgroundColor: '#fffbeb',
    border: '1px solid #fde68a',
    color: '#92400e',
    fontSize: '0.875rem'
  },
  errorBanner: {
    padding: '0.875rem 1rem',
    borderRadius: '10px',
    backgroundColor: '#fef2f2',
    border: '1px solid #fecaca',
    color: '#991b1b',
    fontSize: '0.875rem'
  },
  tableCard: {
    padding: 0,
    overflow: 'hidden',
    flex: 1,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column'
  },
  tableHeader: {
    padding: '1rem 1.25rem',
    borderBottom: '1px solid var(--border-color)',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '1rem',
    flexShrink: 0,
    flexWrap: 'wrap'
  },
  tableTitle: {
    margin: 0,
    fontSize: '1rem'
  },
  tableSubtitle: {
    margin: '0.15rem 0 0',
    color: 'var(--text-secondary)',
    fontSize: '0.8125rem'
  },
  paginationControls: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    flexWrap: 'wrap'
  },
  paginationButton: {
    padding: '0.45rem 0.75rem',
    fontSize: '0.8125rem'
  },
  paginationText: {
    color: 'var(--text-secondary)',
    fontSize: '0.8125rem',
    whiteSpace: 'nowrap'
  },
  tableScroll: {
    flex: 1,
    minHeight: 0,
    overflow: 'auto'
  },
  table: {
    width: '100%',
    minWidth: '860px',
    borderCollapse: 'collapse',
    fontSize: '0.875rem'
  },
  th: {
    position: 'sticky',
    top: 0,
    zIndex: 1,
    padding: '0.75rem 1.25rem',
    textAlign: 'left',
    color: 'var(--text-secondary)',
    fontSize: '0.75rem',
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
    backgroundColor: 'var(--bg-secondary)',
    borderBottom: '1px solid var(--border-color)'
  },
  tr: {
    borderBottom: '1px solid var(--border-color)'
  },
  td: {
    padding: '0.875rem 1.25rem',
    color: 'var(--text-primary)',
    verticalAlign: 'middle'
  },
  customerCell: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.75rem',
    minWidth: 0
  },
  avatar: {
    width: '38px',
    height: '38px',
    borderRadius: '999px',
    backgroundColor: '#dcfce7',
    color: 'var(--brand-primary-hover)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontWeight: 700,
    flexShrink: 0,
    overflow: 'hidden'
  },
  avatarImg: {
    width: '100%',
    height: '100%',
    objectFit: 'cover'
  },
  customerName: {
    fontWeight: 700,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    maxWidth: '280px'
  },
  pipelineText: {
    color: 'var(--text-secondary)',
    fontSize: '0.75rem',
    marginTop: '0.125rem',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    maxWidth: '280px'
  },
  lastMessage: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.25rem',
    maxWidth: '320px'
  },
  lastMessageText: {
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  messageButton: {
    width: '34px',
    height: '34px',
    borderRadius: '999px',
    border: '1px solid rgba(34, 197, 94, 0.25)',
    backgroundColor: '#f0fdf4',
    color: 'var(--brand-primary-hover)',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer'
  },
  emptyCell: {
    padding: '3rem 1rem',
    textAlign: 'center',
    color: 'var(--text-secondary)'
  },
  emptyShell: {
    minHeight: '100%',
    backgroundColor: 'var(--bg-secondary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '1.5rem',
    position: 'relative'
  },
  emptyCard: {
    backgroundColor: '#fff',
    border: '1px solid var(--border-color)',
    borderRadius: '16px',
    padding: '2rem',
    width: 'min(560px, 100%)',
    boxShadow: '0 16px 40px rgba(15, 23, 42, 0.08)',
    textAlign: 'center'
  },
  helperText: {
    color: 'var(--text-secondary)',
    margin: '0.5rem 0 1.5rem'
  },
  deviceGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
    gap: '0.75rem'
  },
  deviceButton: {
    border: '1px solid var(--border-color)',
    borderRadius: '12px',
    backgroundColor: '#fff',
    padding: '0.875rem',
    display: 'flex',
    alignItems: 'center',
    gap: '0.75rem',
    textAlign: 'left',
    cursor: 'pointer'
  },
  deviceMeta: {
    color: 'var(--text-muted)',
    fontSize: '0.75rem',
    marginTop: '0.125rem'
  }
};

export default CustomersPage;
