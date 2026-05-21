import React, { useEffect, useState } from 'react';
import { BsPhone, BsExclamationTriangle, BsCheckCircle, BsList, BsPlus, BsTrash, BsRobot, BsDatabase, BsDownload, BsUpload, BsClockHistory, BsArrowRepeat, BsPersonCircle, BsShieldLock } from 'react-icons/bs';
import api from '../services/api';
import QRCode from '../components/QRCode';
import Modal from '../components/Modal';

const DEFAULT_TIMEZONE = 'Asia/Jakarta';

const TIMEZONE_OPTIONS = typeof Intl.supportedValuesOf === 'function'
  ? Intl.supportedValuesOf('timeZone')
  : [
      'Asia/Jakarta',
      'Asia/Makassar',
      'Asia/Jayapura',
      'Asia/Singapore',
      'UTC'
    ];

function formatDateTime(value) {
  if (!value) return 'Never';
  return new Date(value).toLocaleString('en-US', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function formatBytes(bytes) {
  const size = Number(bytes) || 0;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

const SettingsPage = ({ devices, isMobile, toggleSidebar }) => {
  const [loading, setLoading] = useState(false);
  const [savingAiSettings, setSavingAiSettings] = useState(false);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [savingBackupSettings, setSavingBackupSettings] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const [runningLocalBackup, setRunningLocalBackup] = useState(false);
  const [downloadingBackupName, setDownloadingBackupName] = useState('');
  const [newDeviceName, setNewDeviceName] = useState('');
  const [newDeviceProvider, setNewDeviceProvider] = useState('web');
  const [newMetaDevice, setNewMetaDevice] = useState({
    phoneNumberId: '',
    businessAccountId: '',
    accessToken: '',
    appSecret: '',
    verifyToken: '',
    businessPhone: ''
  });
  const [showAddForm, setShowAddForm] = useState(false);
  const [loginMethods, setLoginMethods] = useState({});
  const [pairPhones, setPairPhones] = useState({});
  const [activeTab, setActiveTab] = useState('devices');
  const [aiSettings, setAiSettings] = useState({
    baseURL: '',
    apiKey: '',
    model: '',
    timezone: DEFAULT_TIMEZONE
  });
  const [backupSettings, setBackupSettings] = useState({
    localEnabled: false,
    scheduleTime: '02:00',
    retentionCount: 7,
    lastLocalBackupAt: null,
    timezone: DEFAULT_TIMEZONE
  });
  const [localBackups, setLocalBackups] = useState([]);
  const [restoreFile, setRestoreFile] = useState(null);
  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [savingPassword, setSavingPassword] = useState(false);
  const [pwError, setPwError] = useState('');
  const [modal, setModal] = useState({ isOpen: false, type: 'alert', title: '', message: '', onConfirm: null });

  const closeModal = () => setModal((prev) => ({ ...prev, isOpen: false }));

  useEffect(() => {
    const fetchAiSettings = async () => {
      try {
        const res = await api.get('/ai-settings');
        setAiSettings({
          baseURL: res.data?.baseURL || '',
          apiKey: res.data?.apiKey || '',
          model: res.data?.model || '',
          timezone: res.data?.timezone || DEFAULT_TIMEZONE
        });
      } catch (error) {
        console.error('Error fetching AI settings:', error);
      }
    };

    const fetchBackupState = async () => {
      try {
        setLoadingBackups(true);
        const [settingsRes, filesRes] = await Promise.all([
          api.get('/backups/settings'),
          api.get('/backups/files')
        ]);
        setBackupSettings({
          localEnabled: Boolean(settingsRes.data?.localEnabled),
          scheduleTime: settingsRes.data?.scheduleTime || '02:00',
          retentionCount: Number(settingsRes.data?.retentionCount) || 7,
          lastLocalBackupAt: settingsRes.data?.lastLocalBackupAt || null,
          timezone: settingsRes.data?.timezone || DEFAULT_TIMEZONE
        });
        setLocalBackups(Array.isArray(filesRes.data) ? filesRes.data : []);
      } catch (error) {
        console.error('Error fetching backup state:', error);
      } finally {
        setLoadingBackups(false);
      }
    };

    fetchAiSettings();
    fetchBackupState();
  }, []);

  const refreshBackups = async () => {
    try {
      setLoadingBackups(true);
      const [settingsRes, filesRes] = await Promise.all([
        api.get('/backups/settings'),
        api.get('/backups/files')
      ]);
      setBackupSettings({
        localEnabled: Boolean(settingsRes.data?.localEnabled),
        scheduleTime: settingsRes.data?.scheduleTime || '02:00',
        retentionCount: Number(settingsRes.data?.retentionCount) || 7,
        lastLocalBackupAt: settingsRes.data?.lastLocalBackupAt || null,
        timezone: settingsRes.data?.timezone || aiSettings.timezone || DEFAULT_TIMEZONE
      });
      setLocalBackups(Array.isArray(filesRes.data) ? filesRes.data : []);
    } catch (error) {
      console.error('Error refreshing backups:', error);
    } finally {
      setLoadingBackups(false);
    }
  };

  const handleConnect = async (id) => {
    const authMethod = loginMethods[id] === 'pair' ? 'pair' : 'qr';
    const phoneNumber = pairPhones[id]?.trim() || '';

    if (authMethod === 'pair' && !phoneNumber) {
      setModal({
        isOpen: true,
        type: 'alert',
        title: 'Phone Number Required',
        message: 'Enter the WhatsApp phone number before generating a pair code.',
        onConfirm: closeModal
      });
      return;
    }

    try {
      setLoading(true);
      await api.post(`/device/${id}/connect`, { authMethod, phoneNumber });
    } catch (error) {
      console.error('Error connecting:', error);
      setModal({
        isOpen: true,
        type: 'danger',
        title: 'Connection Failed',
        message: error.response?.data?.error || 'Failed to initialize connection.',
        onConfirm: closeModal
      });
    } finally {
      setLoading(false);
    }
  };

  const handleDisconnect = (id) => {
    setModal({
      isOpen: true,
      type: 'confirm',
      title: 'Disconnect Device',
      message: 'Are you sure you want to disconnect this device? You will need to login again to reconnect.',
      onConfirm: async () => {
        closeModal();
        try {
          setLoading(true);
          await api.post(`/device/${id}/disconnect`);
        } catch (error) {
          console.error('Error disconnecting:', error);
          setModal({
            isOpen: true,
            type: 'danger',
            title: 'Error',
            message: 'Failed to disconnect device.',
            onConfirm: closeModal
          });
        } finally {
          setLoading(false);
        }
      }
    });
  };

  const handleDelete = (id) => {
    setModal({
      isOpen: true,
      type: 'danger',
      title: 'Delete Device',
      message: 'Are you sure you want to permanently delete this device? This action cannot be undone.',
      onConfirm: async () => {
        closeModal();
        try {
          setLoading(true);
          await api.delete(`/device/${id}`);
        } catch (error) {
          console.error('Error deleting device:', error);
          setModal({
            isOpen: true,
            type: 'danger',
            title: 'Error',
            message: 'Failed to delete device.',
            onConfirm: closeModal
          });
        } finally {
          setLoading(false);
        }
      }
    });
  };

  const handleAddDevice = async (e) => {
    e.preventDefault();
    if (newDeviceProvider === 'instagram') {
      window.location.href = '/api/instagram/auth/start';
      return;
    }
    if (!newDeviceName.trim()) return;
    if (newDeviceProvider === 'cloud' && (!newMetaDevice.phoneNumberId.trim() || !newMetaDevice.accessToken.trim() || !newMetaDevice.verifyToken.trim())) {
      setModal({
        isOpen: true,
        type: 'alert',
        title: 'Meta Credentials Required',
        message: 'Phone Number ID, access token, and webhook verify token are required for official devices.',
        onConfirm: closeModal
      });
      return;
    }

    try {
      setLoading(true);
      await api.post('/device/create', {
        name: newDeviceName,
        provider: newDeviceProvider,
        ...(newDeviceProvider === 'cloud' ? newMetaDevice : {})
      });
      setNewDeviceName('');
      setNewDeviceProvider('web');
      setNewMetaDevice({ phoneNumberId: '', businessAccountId: '', accessToken: '', appSecret: '', verifyToken: '', businessPhone: '' });
      setShowAddForm(false);
    } catch (error) {
      console.error('Error adding device:', error);
      setModal({
        isOpen: true,
        type: 'danger',
        title: 'Error',
        message: 'Failed to add device.',
        onConfirm: closeModal
      });
    } finally {
      setLoading(false);
    }
  };

  const handleSaveAiSettings = async (event) => {
    event.preventDefault();

    try {
      setSavingAiSettings(true);
      const res = await api.put('/ai-settings', aiSettings);
      setAiSettings({
        baseURL: res.data?.baseURL || '',
        apiKey: res.data?.apiKey || '',
        model: res.data?.model || '',
        timezone: res.data?.timezone || DEFAULT_TIMEZONE
      });
      setModal({
        isOpen: true,
        type: 'success',
        title: 'Saved',
        message: 'AI settings have been updated.',
        onConfirm: closeModal
      });
    } catch (error) {
      setModal({
        isOpen: true,
        type: 'danger',
        title: 'Save Failed',
        message: error.response?.data?.error || 'Failed to save AI settings.',
        onConfirm: closeModal
      });
    } finally {
      setSavingAiSettings(false);
    }
  };

  const handleSaveBackupSettings = async (event) => {
    event.preventDefault();
    try {
      setSavingBackupSettings(true);
      const res = await api.put('/backups/settings', {
        localEnabled: backupSettings.localEnabled,
        scheduleTime: backupSettings.scheduleTime,
        retentionCount: Number(backupSettings.retentionCount)
      });
      setBackupSettings((prev) => ({ ...prev, ...res.data }));
      setModal({
        isOpen: true,
        type: 'success',
        title: 'Saved',
        message: 'Backup settings have been updated.',
        onConfirm: closeModal
      });
      await refreshBackups();
    } catch (error) {
      setModal({
        isOpen: true,
        type: 'danger',
        title: 'Save Failed',
        message: error.response?.data?.error || 'Failed to save backup settings.',
        onConfirm: closeModal
      });
    } finally {
      setSavingBackupSettings(false);
    }
  };

  const downloadBlobResponse = (blob, filename) => {
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  };

  const handleExportBackup = async () => {
    try {
      setExportingBackup(true);
      const res = await api.get('/backups/export', { responseType: 'blob' });
      const disposition = String(res.headers['content-disposition'] || '');
      const match = disposition.match(/filename="?([^";]+)"?/i);
      const filename = match?.[1] || `crm-wa-backup-${Date.now()}.sql`;
      downloadBlobResponse(res.data, filename);
    } catch (error) {
      console.error('Error exporting backup:', error);
      setModal({
        isOpen: true,
        type: 'danger',
        title: 'Export Failed',
        message: 'Failed to export SQL backup.',
        onConfirm: closeModal
      });
    } finally {
      setExportingBackup(false);
    }
  };

  const handleRunLocalBackup = async () => {
    try {
      setRunningLocalBackup(true);
      await api.post('/backups/local-run');
      await refreshBackups();
      setModal({
        isOpen: true,
        type: 'success',
        title: 'Local Backup Created',
        message: 'A new local SQL backup has been created successfully.',
        onConfirm: closeModal
      });
    } catch (error) {
      setModal({
        isOpen: true,
        type: 'danger',
        title: 'Backup Failed',
        message: error.response?.data?.error || 'Failed to create a local backup.',
        onConfirm: closeModal
      });
    } finally {
      setRunningLocalBackup(false);
    }
  };

  const handleDownloadLocalBackup = async (filename) => {
    try {
      setDownloadingBackupName(filename);
      const res = await api.get(`/backups/files/${encodeURIComponent(filename)}`, { responseType: 'blob' });
      downloadBlobResponse(res.data, filename);
    } catch (error) {
      console.error('Error downloading backup file:', error);
      setModal({
        isOpen: true,
        type: 'danger',
        title: 'Download Failed',
        message: 'Failed to download local backup file.',
        onConfirm: closeModal
      });
    } finally {
      setDownloadingBackupName('');
    }
  };

  const executeRestoreBackup = async () => {
    if (!restoreFile) {
      setModal({
        isOpen: true,
        type: 'alert',
        title: 'No File Selected',
        message: 'Choose a SQL backup file before restoring.',
        onConfirm: closeModal
      });
      return;
    }

    try {
      setRestoringBackup(true);
      const formData = new FormData();
      formData.append('file', restoreFile);
      await api.post('/backups/restore', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      setRestoreFile(null);
      await refreshBackups();
      setModal({
        isOpen: true,
        type: 'success',
        title: 'Restore Complete',
        message: 'Backup data has been restored successfully.',
        onConfirm: closeModal
      });
    } catch (error) {
      setModal({
        isOpen: true,
        type: 'danger',
        title: 'Restore Failed',
        message: error.response?.data?.error || 'Failed to restore backup file.',
        onConfirm: closeModal
      });
    } finally {
      setRestoringBackup(false);
    }
  };

  const handleRestoreBackup = () => {
    if (!restoreFile) {
      executeRestoreBackup();
      return;
    }
    setModal({
      isOpen: true,
      type: 'confirm',
      title: 'Restore SQL Backup',
      message: 'This will replace Inbox, Chat Templates, Customers, Pipelines, and Auto Responder data from the selected SQL backup. Continue?',
      onConfirm: async () => {
        closeModal();
        await executeRestoreBackup();
      }
    });
  };

  const renderDeviceTab = () => (
    <div style={{ ...styles.grid, gridTemplateColumns: isMobile ? '1fr' : 'repeat(auto-fit, minmax(400px, 1fr))' }}>
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
          <h3 style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', margin: 0 }}>
            <BsPhone color="var(--brand-primary)" /> WhatsApp Devices
          </h3>
          {!showAddForm && (
            <button className="btn btn-primary" onClick={() => setShowAddForm(true)} style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', padding: '0.5rem 1rem' }}>
              <BsPlus size={18} /> Add Device
            </button>
          )}
        </div>

        {showAddForm && (
          <form onSubmit={handleAddDevice} style={{ marginBottom: '2rem', padding: '1rem', backgroundColor: 'var(--bg-tertiary)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
            <h4 style={{ marginTop: 0, marginBottom: '1rem', fontSize: '1rem' }}>Add New Device</h4>
            <div className="input-group">
              <label className="input-label">Device Tag/Name</label>
              <input
                type="text"
                className="input-field"
                placeholder="e.g. Office WhatsApp"
                value={newDeviceName}
                onChange={(e) => setNewDeviceName(e.target.value)}
                autoFocus
              />
            </div>
            <div className="input-group">
              <label className="input-label">Connection Mode</label>
              <select
                className="input-field"
                value={newDeviceProvider}
                onChange={(e) => setNewDeviceProvider(e.target.value)}
              >
                <option value="web">Unofficial WhatsApp Web</option>
                <option value="cloud">Official Meta Cloud API</option>
                <option value="instagram">Official Instagram</option>
              </select>
              <small style={styles.helpText}>Official devices use your own Meta API credentials and receive messages through the webhook URL below.</small>
            </div>
            {newDeviceProvider === 'cloud' ? (
              <div style={styles.metaFieldsBox}>
                <div className="input-group">
                  <label className="input-label">Phone Number ID *</label>
                  <input className="input-field" value={newMetaDevice.phoneNumberId} onChange={(e) => setNewMetaDevice((prev) => ({ ...prev, phoneNumberId: e.target.value }))} />
                </div>
                <div className="input-group">
                  <label className="input-label">Business Account ID</label>
                  <input className="input-field" value={newMetaDevice.businessAccountId} onChange={(e) => setNewMetaDevice((prev) => ({ ...prev, businessAccountId: e.target.value }))} />
                </div>
                <div className="input-group">
                  <label className="input-label">Access Token *</label>
                  <input type="password" className="input-field" value={newMetaDevice.accessToken} onChange={(e) => setNewMetaDevice((prev) => ({ ...prev, accessToken: e.target.value }))} />
                </div>
                <div className="input-group">
                  <label className="input-label">App Secret</label>
                  <input type="password" className="input-field" value={newMetaDevice.appSecret} onChange={(e) => setNewMetaDevice((prev) => ({ ...prev, appSecret: e.target.value }))} />
                </div>
                <div className="input-group">
                  <label className="input-label">Webhook Verify Token *</label>
                  <input className="input-field" value={newMetaDevice.verifyToken} onChange={(e) => setNewMetaDevice((prev) => ({ ...prev, verifyToken: e.target.value }))} />
                </div>
                <div className="input-group">
                  <label className="input-label">Business Phone Number</label>
                  <input className="input-field" placeholder="6281234567890" value={newMetaDevice.businessPhone} onChange={(e) => setNewMetaDevice((prev) => ({ ...prev, businessPhone: e.target.value }))} />
                </div>
                <div style={styles.webhookBox}>
                  <strong>Webhook Callback URL</strong>
                  <code>{`${window.location.origin}/api/meta/webhook`}</code>
                </div>
              </div>
            ) : null}
            {newDeviceProvider === 'instagram' ? (
              <div style={styles.metaFieldsBox}>
                <p className="text-muted" style={{ marginTop: 0, lineHeight: 1.5 }}>
                  Instagram uses Meta OAuth. Make sure the server has META_APP_ID, META_APP_SECRET, and PUBLIC_BASE_URL configured, then connect an Instagram Business or Creator account linked to a Facebook Page.
                </p>
                <div style={styles.webhookBox}>
                  <strong>Webhook Callback URL</strong>
                  <code>{`${window.location.origin}/api/meta/webhook`}</code>
                </div>
              </div>
            ) : null}
            <div style={{ display: 'flex', gap: '1rem' }}>
              <button type="submit" className="btn btn-primary" disabled={loading || (newDeviceProvider !== 'instagram' && !newDeviceName.trim())}>
                {newDeviceProvider === 'instagram' ? 'Connect Instagram' : 'Save'}
              </button>
              <button type="button" className="btn btn-outline" onClick={() => setShowAddForm(false)}>Cancel</button>
            </div>
          </form>
        )}

        {devices.length === 0 && !showAddForm ? (
          <div style={styles.emptyStateContainer}>
            <div style={styles.iconContainer}>
              <BsPhone size={48} color="var(--text-muted)" />
            </div>
            <h3>No Devices Configured</h3>
            <p className="text-muted" style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
              Add your first WhatsApp device tag to get started.
            </p>
            <button className="btn btn-primary" onClick={() => setShowAddForm(true)} style={{ padding: '0.75rem 1.5rem', fontSize: '1rem' }}>
              Configure Device
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            {devices.map((device) => (
              <div key={device.id} style={{ border: '1px solid var(--border-color)', borderRadius: '12px', padding: '1.5rem', backgroundColor: device.status === 'connected' ? '#f0fdf4' : 'white' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                  <div>
                    <h4 style={{ margin: 0, fontSize: '1.125rem' }}>{device.name}</h4>
                    <span style={styles.providerBadge}>{device.provider === 'instagram' ? 'Official Instagram' : (device.provider === 'cloud' ? 'Official Meta Cloud API' : 'Unofficial WhatsApp Web')}</span>
                  </div>
                  <button className="btn btn-outline" style={{ padding: '0.25rem 0.5rem', color: 'var(--danger)', borderColor: 'var(--danger)' }} onClick={() => handleDelete(device.id)} title="Delete Device">
                    <BsTrash />
                  </button>
                </div>

                {device.status === 'connected' ? (
                  <div>
                    <div className="alert" style={{ backgroundColor: '#d1fae5', color: '#065f46', border: '1px solid #10b981', padding: '0.5rem 1rem', marginBottom: '1rem' }}>
                      <BsCheckCircle size={18} />
                      <strong style={{ marginLeft: '0.5rem' }}>Connected</strong>
                    </div>
                    <div style={styles.infoCard}>
                      <div style={styles.infoRow}>
                        <span className="text-muted">Pushname</span>
                        <span style={{ fontWeight: 600 }}>{device.info?.pushname || '-'}</span>
                      </div>
                      <div style={{ ...styles.infoRow, borderBottom: 'none' }}>
                        <span className="text-muted">Phone Number</span>
                        <span style={{ fontWeight: 600 }}>+{device.info?.phone || '-'}</span>
                      </div>
                    </div>
                    <button
                      className="btn btn-outline"
                      onClick={() => handleDisconnect(device.id)}
                      disabled={loading}
                      style={{ marginTop: '1rem', width: '100%', borderColor: 'var(--danger)', color: 'var(--danger)' }}
                    >
                      Disconnect / Logout
                    </button>
                  </div>
                ) : device.status === 'connecting' ? (
                  <div style={styles.emptyStateContainer}>
                    <div className="spinner" style={styles.spinner}></div>
                    <h4>Initializing...</h4>
                    <p className="text-muted" style={{ fontSize: '0.875rem' }}>Starting WhatsApp client, please wait...</p>
                  </div>
                ) : device.status === 'qr_pending' ? (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                    <div className="alert alert-warning" style={{ width: '100%', padding: '0.5rem 1rem', marginBottom: '1rem' }}>
                      <BsExclamationTriangle size={18} />
                      <span style={{ marginLeft: '0.5rem' }}>Scan the QR Code Below</span>
                    </div>
                    {device.qr ? (
                      <QRCode qrUrl={device.qr} />
                    ) : (
                      <div style={styles.emptyStateContainer}>
                        <div className="spinner" style={styles.spinner}></div>
                        <p className="text-muted" style={{ fontSize: '0.875rem' }}>Generating QR Code...</p>
                      </div>
                    )}
                    <button className="btn btn-outline" onClick={() => handleDisconnect(device.id)} disabled={loading} style={{ marginTop: '1rem', width: '100%' }}>
                      Cancel Connection
                    </button>
                  </div>
                ) : device.status === 'pair_pending' ? (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                    <div className="alert alert-warning" style={{ width: '100%', padding: '0.5rem 1rem', marginBottom: '1rem' }}>
                      <BsExclamationTriangle size={18} />
                      <span style={{ marginLeft: '0.5rem' }}>Enter this pair code on WhatsApp</span>
                    </div>
                    {device.pairCode ? (
                      <div style={styles.pairCodeBox}>{device.pairCode}</div>
                    ) : (
                      <div style={styles.emptyStateContainer}>
                        <div className="spinner" style={styles.spinner}></div>
                        <p className="text-muted" style={{ fontSize: '0.875rem' }}>Generating pair code...</p>
                      </div>
                    )}
                    <p className="text-muted" style={{ marginTop: '0.75rem', marginBottom: 0, fontSize: '0.875rem', textAlign: 'center' }}>
                      WhatsApp mobile: Linked devices &gt; Link a device &gt; Link with phone number instead.
                    </p>
                    <button className="btn btn-outline" onClick={() => handleDisconnect(device.id)} disabled={loading} style={{ marginTop: '1rem', width: '100%' }}>
                      Cancel Connection
                    </button>
                  </div>
                ) : (
                  <div style={{ textAlign: 'center', padding: '1rem 0' }}>
                    <p className="text-muted" style={{ marginBottom: '1rem', fontSize: '0.875rem' }}>
                      {device.provider === 'cloud' || device.provider === 'instagram'
                        ? 'Official device is disabled. Enable it to process webhook messages and send through Meta APIs.'
                        : 'Device is disconnected. Choose QR code or pair code to connect.'}
                    </p>
                    {device.provider !== 'cloud' && device.provider !== 'instagram' ? <div style={styles.loginMethodRow}>
                      <label style={styles.loginMethodOption}>
                        <input
                          type="radio"
                          name={`login-method-${device.id}`}
                          value="qr"
                          checked={(loginMethods[device.id] || 'qr') === 'qr'}
                          onChange={() => setLoginMethods((prev) => ({ ...prev, [device.id]: 'qr' }))}
                        />
                        QR Code
                      </label>
                      <label style={styles.loginMethodOption}>
                        <input
                          type="radio"
                          name={`login-method-${device.id}`}
                          value="pair"
                          checked={loginMethods[device.id] === 'pair'}
                          onChange={() => setLoginMethods((prev) => ({ ...prev, [device.id]: 'pair' }))}
                        />
                        Pair Code
                      </label>
                    </div> : null}
                    {device.provider !== 'cloud' && device.provider !== 'instagram' && loginMethods[device.id] === 'pair' && (
                      <div className="input-group" style={{ textAlign: 'left', marginBottom: '1rem' }}>
                        <label className="input-label">WhatsApp Phone Number</label>
                        <input
                          type="tel"
                          className="input-field"
                          placeholder="e.g. 6281234567890"
                          value={pairPhones[device.id] || ''}
                          onChange={(e) => setPairPhones((prev) => ({ ...prev, [device.id]: e.target.value }))}
                        />
                        <small style={styles.helpText}>Use international format without +. Indonesian 08 numbers are accepted.</small>
                      </div>
                    )}
                    <button className="btn btn-primary" onClick={() => handleConnect(device.id)} disabled={loading} style={{ width: '100%' }}>
                      {device.provider === 'cloud' || device.provider === 'instagram' ? 'Enable Official Device' : ((loginMethods[device.id] || 'qr') === 'pair' ? 'Generate Pair Code' : 'Generate QR Code')}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <h3 style={{ marginBottom: '1.5rem' }}>About Multi-Device</h3>
        <p className="text-muted" style={{ marginBottom: '1rem', lineHeight: '1.6' }}>
          This CRM supports managing multiple WhatsApp accounts concurrently. Each device creates its own isolated browser session securely stored in the backend.
        </p>
        <div className="alert alert-warning" style={{ alignItems: 'flex-start' }}>
          <BsExclamationTriangle size={20} style={{ marginTop: '0.25rem', flexShrink: 0 }} />
          <div>
            <strong style={{ display: 'block', marginBottom: '0.25rem' }}>Important Note on Memory</strong>
            <p style={{ fontSize: '0.875rem', marginTop: 0, marginBottom: 0 }}>
              Each active WhatsApp device instance consumes approximately 150-300MB of RAM. Running too many devices simultaneously on a low-end server may cause crashes.
            </p>
          </div>
        </div>
      </div>
    </div>
  );

  const renderAiSettingsTab = () => (
    <div style={{ ...styles.grid, gridTemplateColumns: isMobile ? '1fr' : 'minmax(0, 2fr) minmax(320px, 1fr)' }}>
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.5rem' }}>
          <BsRobot color="var(--brand-primary)" size={20} />
          <div>
            <h3 style={{ margin: 0 }}>AI Credentials</h3>
            <p className="text-muted" style={{ margin: '0.35rem 0 0 0', fontSize: '0.875rem' }}>
              Configure OpenAI SDK compatible credentials used by the AI chatbot route.
            </p>
          </div>
        </div>

        <form onSubmit={handleSaveAiSettings}>
          <div className="input-group">
            <label className="input-label">Base URL</label>
            <input
              type="text"
              className="input-field"
              placeholder="https://api.openai.com/v1"
              value={aiSettings.baseURL}
              onChange={(e) => setAiSettings((prev) => ({ ...prev, baseURL: e.target.value }))}
            />
            <small style={styles.helpText}>Leave empty to use default OpenAI endpoint, or fill with another OpenAI SDK compatible URL.</small>
          </div>

          <div className="input-group">
            <label className="input-label">API Key</label>
            <input
              type="password"
              className="input-field"
              placeholder="sk-..."
              value={aiSettings.apiKey}
              onChange={(e) => setAiSettings((prev) => ({ ...prev, apiKey: e.target.value }))}
            />
          </div>

          <div className="input-group">
            <label className="input-label">Model</label>
            <input
              type="text"
              className="input-field"
              placeholder="gpt-4o-mini"
              value={aiSettings.model}
              onChange={(e) => setAiSettings((prev) => ({ ...prev, model: e.target.value }))}
            />
          </div>

          <div className="input-group">
            <label className="input-label">Timezone</label>
            <select
              className="input-field"
              value={aiSettings.timezone}
              onChange={(e) => setAiSettings((prev) => ({ ...prev, timezone: e.target.value }))}
            >
              {TIMEZONE_OPTIONS.map((timezone) => (
                <option key={timezone} value={timezone}>{timezone}</option>
              ))}
            </select>
            <small style={styles.helpText}>This timezone is used to evaluate active days and hours in Auto Responder and AI Chatbot.</small>
          </div>

          <div style={{ display: 'flex', gap: '0.75rem' }}>
            <button type="submit" className="btn btn-primary" disabled={savingAiSettings}>
              {savingAiSettings ? 'Saving...' : 'Save AI Settings'}
            </button>
          </div>
        </form>
      </div>

      <div className="card">
        <h3 style={{ marginBottom: '1rem' }}>Usage Notes</h3>
        <div style={styles.tipBox}>
          <strong>Timezone</strong>
          <span>Schedules in Auto Responder and AI Chatbot follow the timezone selected here.</span>
        </div>
        <div style={styles.tipBox}>
          <strong>Supported provider</strong>
          <span>Any LLM provider that is compatible with the OpenAI SDK and chat completion API.</span>
        </div>
        <div style={styles.tipBox}>
          <strong>Used by</strong>
          <span>The new `AI Chatbot` menu reads these credentials when generating WhatsApp replies from the configured knowledge list.</span>
        </div>
        <div style={styles.tipBox}>
          <strong>Recommendation</strong>
          <span>Use a lightweight model for faster chatbot replies and keep knowledge items focused per bot.</span>
        </div>
      </div>
    </div>
  );

  const renderBackupTab = () => (
    <div style={{ ...styles.grid, gridTemplateColumns: isMobile ? '1fr' : 'minmax(0, 1.2fr) minmax(0, 1fr)' }}>
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.5rem' }}>
          <BsDatabase color="var(--brand-primary)" size={20} />
          <div>
            <h3 style={{ margin: 0 }}>Backup & Restore</h3>
            <p className="text-muted" style={{ margin: '0.35rem 0 0 0', fontSize: '0.875rem' }}>
              Export or restore SQL data for Inbox, Chat Templates, Customers, Pipelines, and Auto Responders.
            </p>
          </div>
        </div>

        <div style={styles.backupActionGrid}>
          <div style={styles.backupActionCard}>
            <strong>Export SQL Backup</strong>
            <span style={styles.backupHelp}>Download a portable SQL snapshot of the selected CRM data.</span>
            <button type="button" className="btn btn-primary" onClick={handleExportBackup} disabled={exportingBackup}>
              <BsDownload /> {exportingBackup ? 'Exporting...' : 'Download SQL Backup'}
            </button>
          </div>

          <div style={styles.backupActionCard}>
            <strong>Restore from SQL</strong>
            <span style={styles.backupHelp}>Upload a previously exported SQL backup file and restore the data.</span>
            <input
              type="file"
              accept=".sql"
              className="input-field"
              onChange={(e) => setRestoreFile(e.target.files?.[0] || null)}
            />
            <span style={styles.selectedFileText}>{restoreFile ? restoreFile.name : 'No file selected'}</span>
            <button type="button" className="btn btn-outline" onClick={handleRestoreBackup} disabled={restoringBackup || !restoreFile}>
              <BsUpload /> {restoringBackup ? 'Restoring...' : 'Restore Backup'}
            </button>
          </div>

          <div style={styles.backupActionCard}>
            <strong>Manual Local Backup</strong>
            <span style={styles.backupHelp}>Create a local backup file inside `server/data/backups` right now.</span>
            <button type="button" className="btn btn-outline" onClick={handleRunLocalBackup} disabled={runningLocalBackup}>
              <BsArrowRepeat /> {runningLocalBackup ? 'Creating...' : 'Run Local Backup Now'}
            </button>
          </div>
        </div>
      </div>

      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.5rem' }}>
          <BsClockHistory color="var(--brand-primary)" size={20} />
          <div>
            <h3 style={{ margin: 0 }}>Local Backup Scheduler</h3>
            <p className="text-muted" style={{ margin: '0.35rem 0 0 0', fontSize: '0.875rem' }}>
              Schedule daily local SQL backups using the active timezone from AI Settings.
            </p>
          </div>
        </div>

        <form onSubmit={handleSaveBackupSettings}>
          <label style={styles.toggleRowForm}>
            <input
              type="checkbox"
              checked={backupSettings.localEnabled}
              onChange={(e) => setBackupSettings((prev) => ({ ...prev, localEnabled: e.target.checked }))}
            />
            <span>Enable local backup scheduler</span>
          </label>

          <div className="input-group">
            <label className="input-label">Schedule Time</label>
            <input
              type="time"
              className="input-field"
              value={backupSettings.scheduleTime}
              onChange={(e) => setBackupSettings((prev) => ({ ...prev, scheduleTime: e.target.value }))}
            />
            <small style={styles.helpText}>Timezone: {backupSettings.timezone}</small>
          </div>

          <div className="input-group">
            <label className="input-label">Retention Count</label>
            <input
              type="number"
              min="1"
              max="90"
              className="input-field"
              value={backupSettings.retentionCount}
              onChange={(e) => setBackupSettings((prev) => ({ ...prev, retentionCount: e.target.value }))}
            />
            <small style={styles.helpText}>Older local backups beyond this limit will be deleted automatically.</small>
          </div>

          <div style={styles.tipBox}>
            <strong>Last local backup</strong>
            <span>{formatDateTime(backupSettings.lastLocalBackupAt)}</span>
          </div>

          <button type="submit" className="btn btn-primary" disabled={savingBackupSettings}>
            {savingBackupSettings ? 'Saving...' : 'Save Backup Settings'}
          </button>
        </form>
      </div>

      <div className="card" style={{ gridColumn: '1 / -1' }}>
        <h3 style={{ marginTop: 0, marginBottom: '1rem' }}>Local Backup Files</h3>
        {loadingBackups ? (
          <p className="text-muted">Loading backup files...</p>
        ) : localBackups.length === 0 ? (
          <p className="text-muted">No local backup files yet.</p>
        ) : (
          <div style={styles.backupFileList}>
            {localBackups.map((file) => (
              <div key={file.filename} style={styles.backupFileRow}>
                <div style={{ minWidth: 0 }}>
                  <div style={styles.backupFileName}>{file.filename}</div>
                  <div style={styles.backupFileMeta}>{formatDateTime(file.updatedAt)} · {formatBytes(file.size)}</div>
                </div>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => handleDownloadLocalBackup(file.filename)}
                  disabled={downloadingBackupName === file.filename}
                >
                  <BsDownload /> {downloadingBackupName === file.filename ? 'Downloading...' : 'Download'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setPwError('');
    const { currentPassword, newPassword, confirmPassword } = pwForm;
    if (!currentPassword || !newPassword || !confirmPassword) {
      setPwError('Semua field wajib diisi');
      return;
    }
    if (newPassword.length < 6) {
      setPwError('Password baru minimal 6 karakter');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError('Konfirmasi password tidak cocok dengan password baru');
      return;
    }
    if (newPassword === currentPassword) {
      setPwError('Password baru tidak boleh sama dengan password lama');
      return;
    }
    try {
      setSavingPassword(true);
      await api.post('/auth/change-password', { currentPassword, newPassword });
      setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setModal({
        isOpen: true,
        type: 'success',
        title: 'Password Berhasil Diubah',
        message: 'Password baru sudah aktif. Logout dan login ulang dianjurkan untuk perangkat lain.',
        onConfirm: closeModal
      });
    } catch (error) {
      setPwError(error.response?.data?.error || 'Gagal mengubah password.');
    } finally {
      setSavingPassword(false);
    }
  };

  const renderAccountTab = () => {
    let authUser = null;
    try {
      const raw = localStorage.getItem('auth_user');
      if (raw) authUser = JSON.parse(raw);
    } catch {
      authUser = null;
    }

    return (
      <div style={{ ...styles.grid, gridTemplateColumns: isMobile ? '1fr' : 'minmax(0, 2fr) minmax(280px, 1fr)' }}>
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.5rem' }}>
            <BsShieldLock color="var(--brand-primary)" size={20} />
            <div>
              <h3 style={{ margin: 0 }}>Change Password</h3>
              <p className="text-muted" style={{ margin: '0.35rem 0 0 0', fontSize: '0.875rem' }}>
                Ubah password akun {authUser?.email ? <strong>{authUser.email}</strong> : 'admin'} yang dipakai untuk login.
              </p>
            </div>
          </div>

          <form onSubmit={handleChangePassword}>
            <div className="input-group">
              <label className="input-label" htmlFor="pw-current">Password Lama</label>
              <input
                id="pw-current"
                type="password"
                className="input-field"
                autoComplete="current-password"
                value={pwForm.currentPassword}
                onChange={(e) => setPwForm((prev) => ({ ...prev, currentPassword: e.target.value }))}
                placeholder="Masukkan password sekarang"
              />
            </div>

            <div className="input-group">
              <label className="input-label" htmlFor="pw-new">Password Baru</label>
              <input
                id="pw-new"
                type="password"
                className="input-field"
                autoComplete="new-password"
                value={pwForm.newPassword}
                onChange={(e) => setPwForm((prev) => ({ ...prev, newPassword: e.target.value }))}
                placeholder="Minimal 6 karakter"
              />
            </div>

            <div className="input-group">
              <label className="input-label" htmlFor="pw-confirm">Konfirmasi Password Baru</label>
              <input
                id="pw-confirm"
                type="password"
                className="input-field"
                autoComplete="new-password"
                value={pwForm.confirmPassword}
                onChange={(e) => setPwForm((prev) => ({ ...prev, confirmPassword: e.target.value }))}
                placeholder="Ulangi password baru"
              />
            </div>

            {pwError ? (
              <div className="alert" style={{ backgroundColor: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca', padding: '0.625rem 0.875rem', marginBottom: '1rem', fontSize: '0.85rem' }}>
                <BsExclamationTriangle size={16} style={{ flexShrink: 0 }} />
                <span>{pwError}</span>
              </div>
            ) : null}

            <div style={{ display: 'flex', gap: '0.75rem' }}>
              <button type="submit" className="btn btn-primary" disabled={savingPassword}>
                {savingPassword ? 'Menyimpan...' : 'Ubah Password'}
              </button>
              <button
                type="button"
                className="btn btn-outline"
                disabled={savingPassword}
                onClick={() => { setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' }); setPwError(''); }}
              >
                Reset Form
              </button>
            </div>
          </form>
        </div>

        <div className="card">
          <h3 style={{ marginBottom: '1rem' }}>Tips Keamanan</h3>
          <div style={styles.tipBox}>
            <strong>Minimal 6 karakter</strong>
            <span>Lebih panjang lebih baik. Kombinasikan huruf, angka, dan simbol untuk password yang lebih kuat.</span>
          </div>
          <div style={styles.tipBox}>
            <strong>Jangan share password</strong>
            <span>Akun admin punya akses penuh ke semua device, chat, dan pengaturan AI. Bagikan secara hati-hati.</span>
          </div>
          <div style={styles.tipBox}>
            <strong>Token tetap valid</strong>
            <span>Token login lama tetap aktif sampai expired (7 hari). Logout manual di tiap device kalau ingin invalidate semuanya.</span>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div style={styles.container}>
      <div className="page-header">
        <div style={{ display: 'flex', alignItems: 'center' }}>
          {isMobile && (
            <button className="mobile-header-btn" onClick={toggleSidebar} style={{ marginRight: '1rem' }}>
              <BsList size={28} />
            </button>
          )}
          <div>
            <h1 className="page-title">Settings</h1>
            <p className="page-subtitle">Manage WhatsApp devices, AI provider credentials, and account.</p>
          </div>
        </div>
      </div>

      <div style={{ ...styles.content, padding: isMobile ? '1rem' : '2rem' }}>
        <div style={styles.tabRow}>
          <button className={`btn ${activeTab === 'devices' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveTab('devices')}>
            <BsPhone /> Devices
          </button>
          <button className={`btn ${activeTab === 'ai' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveTab('ai')}>
            <BsRobot /> AI Credentials
          </button>
          <button className={`btn ${activeTab === 'backup' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveTab('backup')}>
            <BsDatabase /> Backup
          </button>
          <button className={`btn ${activeTab === 'account' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveTab('account')}>
            <BsPersonCircle /> Account
          </button>
        </div>

        {activeTab === 'devices' && renderDeviceTab()}
        {activeTab === 'ai' && renderAiSettingsTab()}
        {activeTab === 'backup' && renderBackupTab()}
        {activeTab === 'account' && renderAccountTab()}
      </div>

      <Modal
        isOpen={modal.isOpen}
        type={modal.type}
        title={modal.title}
        message={modal.message}
        onConfirm={modal.onConfirm || closeModal}
        onCancel={closeModal}
      />

      <style>{`
        .spinner {
          width: 24px;
          height: 24px;
          border: 3px solid rgba(34, 197, 94, 0.3);
          border-radius: 50%;
          border-top-color: var(--brand-primary);
          animation: spin 1s ease-in-out infinite;
        }
        @keyframes spin {
          to { transform: rotate(360deg); }
        }
      `}</style>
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
  tabRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '0.75rem',
    marginBottom: '1.5rem'
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(400px, 1fr))',
    gap: '2rem',
    alignItems: 'start'
  },
  infoCard: {
    border: '1px solid var(--border-color)',
    borderRadius: '8px',
    overflow: 'hidden',
    backgroundColor: 'white'
  },
  infoRow: {
    display: 'flex',
    justifyContent: 'space-between',
    padding: '0.75rem 1rem',
    borderBottom: '1px solid var(--border-color)',
    fontSize: '0.875rem'
  },
  emptyStateContainer: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    padding: '2rem 1rem'
  },
  iconContainer: {
    width: '80px',
    height: '80px',
    borderRadius: '50%',
    backgroundColor: 'var(--bg-tertiary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: '1.5rem'
  },
  spinner: {
    marginBottom: '1rem'
  },
  pairCodeBox: {
    padding: '1rem 1.25rem',
    borderRadius: '12px',
    border: '1px solid var(--border-color)',
    backgroundColor: '#f8fafc',
    color: 'var(--text-primary)',
    fontSize: '2rem',
    fontWeight: 800,
    letterSpacing: '0.2em',
    textAlign: 'center'
  },
  loginMethodRow: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '0.75rem',
    marginBottom: '1rem'
  },
  loginMethodOption: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '0.5rem',
    padding: '0.75rem',
    border: '1px solid var(--border-color)',
    borderRadius: '10px',
    cursor: 'pointer',
    backgroundColor: '#fff',
    fontWeight: 600
  },
  helpText: {
    display: 'block',
    marginTop: '0.35rem',
    color: 'var(--text-muted)'
  },
  providerBadge: {
    display: 'inline-flex',
    marginTop: '0.35rem',
    padding: '0.2rem 0.5rem',
    borderRadius: '999px',
    backgroundColor: 'var(--bg-tertiary)',
    color: 'var(--text-secondary)',
    fontSize: '0.75rem',
    fontWeight: 600
  },
  metaFieldsBox: {
    padding: '1rem',
    border: '1px solid var(--border-color)',
    borderRadius: '8px',
    backgroundColor: '#fff',
    marginBottom: '1rem'
  },
  webhookBox: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.35rem',
    padding: '0.75rem',
    borderRadius: '6px',
    backgroundColor: 'var(--bg-secondary)',
    fontSize: '0.8125rem',
    wordBreak: 'break-all'
  },
  toggleRowForm: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    marginBottom: '1rem',
    fontSize: '0.9rem'
  },
  tipBox: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.35rem',
    padding: '0.9rem 1rem',
    borderRadius: '10px',
    backgroundColor: '#f8fafc',
    border: '1px solid var(--border-color)',
    marginBottom: '0.75rem',
    fontSize: '0.875rem'
  },
  backupActionGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
    gap: '1rem'
  },
  backupActionCard: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.75rem',
    padding: '1rem',
    borderRadius: '12px',
    border: '1px solid var(--border-color)',
    backgroundColor: '#fff'
  },
  backupHelp: {
    color: 'var(--text-secondary)',
    fontSize: '0.875rem',
    lineHeight: 1.5
  },
  selectedFileText: {
    color: 'var(--text-muted)',
    fontSize: '0.8125rem'
  },
  backupFileList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.75rem'
  },
  backupFileRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '1rem',
    padding: '0.9rem 1rem',
    borderRadius: '10px',
    border: '1px solid var(--border-color)',
    backgroundColor: '#fff'
  },
  backupFileName: {
    fontWeight: 600,
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  backupFileMeta: {
    marginTop: '0.25rem',
    color: 'var(--text-muted)',
    fontSize: '0.8125rem'
  }
};

export default SettingsPage;
