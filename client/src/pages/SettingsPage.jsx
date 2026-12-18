import React, { useEffect, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { BsPhone, BsExclamationTriangle, BsCheckCircle, BsCircle, BsList, BsPlus, BsTrash, BsArrowRepeat, BsPersonCircle, BsShieldLock, BsMeta, BsChatSquareDots } from 'react-icons/bs';
import api from '../services/api';
import Modal from '../components/Modal';
import { launchEmbeddedSignup, launchPagesLogin } from '../services/embeddedSignup';
import { CHANNELS, channelOf, isPageChannel } from '../utils/channels';
import ChannelIcon from '../components/ChannelIcon';
import UsersPanel from '../components/UsersPanel';
import { NeedsDepositTag } from '../components/BillingLock';
import { useEntitlements } from '../services/billing';
import { isAdmin as currentUserIsAdmin, isPlatformOwner as currentUserIsPlatformOwner, isPlatformOperator as currentUserIsPlatformOperator } from '../services/currentUser';

// Meta returns codes such as GREEN or PENDING_REVIEW; show them in sentence case.
function formatStatusCode(value) {
  if (typeof value !== 'string' || value !== value.toUpperCase()) return value;
  const text = value.toLowerCase().replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const SettingsPage = ({ devices, isMobile, toggleSidebar }) => {
  const [loading, setLoading] = useState(false);
  const [newDeviceName, setNewDeviceName] = useState('');
  const [newDeviceChannel, setNewDeviceChannel] = useState('whatsapp');
  const [showAddForm, setShowAddForm] = useState(false);
  const [connectForms, setConnectForms] = useState({});
  // Messenger / Instagram: manual Page token form, and the Page picker after a Facebook login.
  const [pageForms, setPageForms] = useState({});
  const [pagePickers, setPagePickers] = useState({});
  const [connectingId, setConnectingId] = useState(null);
  // Embedded Signup config (no secrets) from /wa-settings/public, readable by any workspace admin.
  const [signupConfig, setSignupConfig] = useState({
    appId: '',
    embeddedSignupConfigId: '',
    graphApiVersion: 'v27.0',
    embeddedSignupReady: false,
    pagesLoginConfigId: '',
    pagesLoginReady: false,
    humanAgentEnabled: false
  });
  const isAdmin = currentUserIsAdmin();
  // The Meta app, AI provider, payments and backups are platform-wide: they
  // live in Ops (/ops/settings, /ops/system). Old ?tab= links point there.
  const isPlatformOwner = currentUserIsPlatformOwner();
  const isPlatformOperator = currentUserIsPlatformOperator();
  const [searchParams] = useSearchParams();
  const legacyTab = searchParams.get('tab');
  const opsSettingsLink = legacyTab === 'backup' ? '/ops/system' : `/ops/settings${legacyTab === 'ai' ? '?tab=ai' : legacyTab === 'payments' ? '?tab=payments' : ''}`;
  const [activeTab, setActiveTab] = useState(() => {
    if (['devices', 'users', 'account'].includes(legacyTab)) return legacyTab;
    return isAdmin ? 'devices' : 'account';
  });
  const { can } = useEntitlements();
  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [savingPassword, setSavingPassword] = useState(false);
  const [pwError, setPwError] = useState('');
  const [modal, setModal] = useState({ isOpen: false, type: 'alert', title: '', message: '', onConfirm: null });

  const closeModal = () => setModal((prev) => ({ ...prev, isOpen: false }));

  useEffect(() => {
    const fetchSignupConfig = async () => {
      try {
        const res = await api.get('/wa-settings/public');
        setSignupConfig((prev) => ({ ...prev, ...res.data }));
      } catch (error) {
        console.error('Error fetching Embedded Signup config:', error);
      }
    };

    // Agents only get the Account tab; workspace admins also manage numbers and users.
    if (currentUserIsAdmin()) fetchSignupConfig();
  }, []);

  const getConnectForm = (id) => connectForms[id] || {
    mode: 'signup', phoneNumberId: '', wabaId: '', accessToken: '', pin: '', coexistence: false
  };

  const updateConnectForm = (id, patch) => {
    setConnectForms((prev) => ({ ...prev, [id]: { ...getConnectForm(id), ...(prev[id] || {}), ...patch } }));
  };

  const showError = (title, error, fallback) => {
    // A billing lock (402) already opened the "needs deposit" dialog.
    if (error?.response?.status === 402) return;
    setModal({
      isOpen: true,
      type: 'danger',
      title,
      message: error?.response?.data?.error || error?.message || fallback,
      onConfirm: closeModal
    });
  };

  const handleManualConnect = async (id) => {
    const form = getConnectForm(id);
    if (!form.phoneNumberId.trim() || !form.accessToken.trim()) {
      showError('Missing details', null, 'Phone number ID and access token are required.');
      return;
    }
    try {
      setConnectingId(id);
      await api.post(`/device/${id}/connect`, {
        phoneNumberId: form.phoneNumberId.trim(),
        wabaId: form.wabaId.trim(),
        accessToken: form.accessToken.trim()
      });
      updateConnectForm(id, { accessToken: '' });
    } catch (error) {
      showError('Connection failed', error, 'Meta rejected these credentials.');
    } finally {
      setConnectingId(null);
    }
  };

  const handleEmbeddedSignup = async (id) => {
    const form = getConnectForm(id);
    if (!form.coexistence && form.pin && !/^\d{6}$/.test(form.pin)) {
      showError('Invalid PIN', null, 'The two-step verification PIN must be exactly 6 digits.');
      return;
    }
    try {
      setConnectingId(id);
      const result = await launchEmbeddedSignup({
        appId: signupConfig.appId,
        configId: signupConfig.embeddedSignupConfigId,
        graphApiVersion: signupConfig.graphApiVersion,
        coexistence: form.coexistence
      });
      await api.post(`/device/${id}/embedded-signup`, {
        code: result.code,
        phoneNumberId: result.phoneNumberId,
        wabaId: result.wabaId,
        coexistence: result.coexistence || form.coexistence,
        pin: form.pin || undefined
      });
    } catch (error) {
      showError('Embedded Signup failed', error, 'Could not finish the Meta signup.');
    } finally {
      setConnectingId(null);
    }
  };

  const getPageForm = (id) => pageForms[id] || { pageAccessToken: '', pageId: '', showManual: false };

  const updatePageForm = (id, patch) => {
    setPageForms((prev) => ({ ...prev, [id]: { ...getPageForm(id), ...(prev[id] || {}), ...patch } }));
  };

  const applyPageConnectResult = (deviceId, data) => {
    setPagePickers((prev) => {
      const next = { ...prev };
      if (data?.needsPageSelection) next[deviceId] = data.pages || [];
      else delete next[deviceId];
      return next;
    });
  };

  const handlePagesLogin = async (device) => {
    try {
      setConnectingId(device.id);
      const { code } = await launchPagesLogin({
        appId: signupConfig.appId,
        configId: signupConfig.pagesLoginConfigId,
        graphApiVersion: signupConfig.graphApiVersion
      });
      const res = await api.post(`/device/${device.id}/connect-meta-page`, { channel: channelOf(device), code });
      applyPageConnectResult(device.id, res.data);
    } catch (error) {
      showError('Facebook login failed', error, 'Could not connect this channel.');
    } finally {
      setConnectingId(null);
    }
  };

  const handlePickPage = async (device, pageId) => {
    try {
      setConnectingId(device.id);
      const res = await api.post(`/device/${device.id}/connect-meta-page`, { channel: channelOf(device), pageId });
      applyPageConnectResult(device.id, res.data);
    } catch (error) {
      showError('Connection failed', error, 'Could not connect this Page.');
    } finally {
      setConnectingId(null);
    }
  };

  const handlePageTokenConnect = async (device) => {
    const form = getPageForm(device.id);
    if (!form.pageAccessToken.trim()) {
      showError('Missing details', null, 'Paste a Page access token first.');
      return;
    }
    try {
      setConnectingId(device.id);
      const res = await api.post(`/device/${device.id}/connect-meta-page`, {
        channel: channelOf(device),
        pageAccessToken: form.pageAccessToken.trim(),
        pageId: form.pageId.trim() || undefined
      });
      applyPageConnectResult(device.id, res.data);
      updatePageForm(device.id, { pageAccessToken: '' });
    } catch (error) {
      showError('Connection failed', error, 'Meta rejected this Page access token.');
    } finally {
      setConnectingId(null);
    }
  };

  const handleRefreshDevice = async (id) => {
    try {
      setConnectingId(id);
      await api.post(`/device/${id}/refresh`);
    } catch (error) {
      showError('Refresh failed', error, 'Could not refresh number info.');
    } finally {
      setConnectingId(null);
    }
  };

  const handleDisconnect = (id) => {
    setModal({
      isOpen: true,
      type: 'confirm',
      title: 'Disconnect channel',
      message: 'Disconnect this channel from the CRM? Chat history is kept. You will need to connect it again to send or receive messages.',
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
      title: 'Delete channel',
      message: 'Permanently delete this channel and its chat history? This cannot be undone.',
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
    if (!newDeviceName.trim()) return;

    try {
      setLoading(true);
      await api.post('/device/create', { name: newDeviceName, channel: newDeviceChannel });
      setNewDeviceName('');
      setNewDeviceChannel('whatsapp');
      setShowAddForm(false);
    } catch (error) {
      console.error('Error adding device:', error);
      setModal({
        isOpen: true,
        type: 'danger',
        title: 'Error',
        message: 'Failed to add channel.',
        onConfirm: closeModal
      });
    } finally {
      setLoading(false);
    }
  };

  const renderInstagramChecklist = (connected) => (
    <div style={{ ...styles.tipBox, marginTop: '1rem', marginBottom: 0 }}>
      <strong>Instagram checklist</strong>
      {[
        ['Professional account (business or creator)', connected],
        ['Linked to a Facebook Page', connected],
        ['"Allow access to messages" is on in the Instagram app (Settings, Messages and story replies, Message controls, Connected tools)', false]
      ].map(([label, done]) => (
        <span key={label} style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start', fontSize: '0.875rem' }}>
          {done
            ? <BsCheckCircle color="var(--success)" style={{ flexShrink: 0, marginTop: '0.2rem' }} aria-label="Done" />
            : <BsCircle color="var(--text-muted)" style={{ flexShrink: 0, marginTop: '0.2rem' }} aria-label="Check this yourself" />}
          {label}
        </span>
      ))}
      {connected && <small style={styles.helpText}>If no DMs arrive within 10 minutes of a test message, turn on "Allow access to messages" first.</small>}
    </div>
  );

  const renderPageConnect = (device) => {
    const channel = channelOf(device);
    const form = getPageForm(device.id);
    const picker = pagePickers[device.id];
    const isInstagram = channel === 'instagram';
    return (
      <div style={{ padding: '0.5rem 0' }}>
        {picker ? (
          <div>
            <p style={{ marginTop: 0, fontWeight: 600 }}>{isInstagram ? 'Pick the Page linked to your Instagram account' : 'Pick a Facebook Page'}</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              {picker.map((page) => {
                const disabled = isInstagram && !page.instagram;
                return (
                  <button
                    key={page.id}
                    type="button"
                    className="btn btn-secondary"
                    style={{ justifyContent: 'flex-start', textAlign: 'left', height: 'auto', padding: '0.6rem 0.75rem' }}
                    disabled={disabled || connectingId === device.id}
                    onClick={() => handlePickPage(device, page.id)}
                  >
                    <span style={{ display: 'flex', flexDirection: 'column' }}>
                      <span style={{ fontWeight: 600 }}>{page.name || page.id}</span>
                      <small className="text-muted">
                        {page.instagram ? `Instagram @${page.instagram.username || page.instagram.id}` : isInstagram ? 'No Instagram account linked' : `Page ID ${page.id}`}
                      </small>
                    </span>
                  </button>
                );
              })}
            </div>
            <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: '0.75rem' }} onClick={() => applyPageConnectResult(device.id, null)}>
              Cancel
            </button>
          </div>
        ) : (
          <div>
            {!signupConfig.pagesLoginReady && (
              <div className="alert alert-warning" style={{ padding: '0.5rem 1rem', marginBottom: '1rem', fontSize: '0.875rem' }}>
                <BsExclamationTriangle size={16} style={{ flexShrink: 0 }} />
                <span style={{ marginLeft: '0.5rem' }}>
                  {isPlatformOwner
                    ? 'Add the Pages login configuration ID in Ops → Platform settings to enable Facebook login. A Page access token works meanwhile.'
                    : 'Facebook login is not set up on this server yet. Use a Page access token, or ask the platform operator.'}
                </span>
              </div>
            )}
            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={() => handlePagesLogin(device)}
              disabled={!signupConfig.pagesLoginReady || connectingId === device.id}
            >
              <BsMeta /> Connect with Facebook
            </button>
            <small style={styles.helpText}>
              {isInstagram
                ? 'Log in with the Facebook account that manages the Page linked to your Instagram professional account, then pick that Page.'
                : 'Log in with Facebook and pick the Page whose inbox you want here.'}
            </small>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ marginTop: '0.75rem' }}
              aria-expanded={form.showManual}
              onClick={() => updatePageForm(device.id, { showManual: !form.showManual })}
            >
              Use a Page access token
            </button>
            {form.showManual && (
              <div style={{ marginTop: '0.75rem' }}>
                <div className="input-group">
                  <label className="input-label" htmlFor={`page-token-${device.id}`}>Page access token</label>
                  <input
                    id={`page-token-${device.id}`}
                    type="password"
                    className="input-field"
                    placeholder="EAA..."
                    value={form.pageAccessToken}
                    onChange={(e) => updatePageForm(device.id, { pageAccessToken: e.target.value })}
                  />
                  <small style={styles.helpText}>
                    A Page token with pages_messaging{isInstagram ? ', instagram_basic and instagram_manage_messages' : ''} and pages_manage_metadata. Tokens from a system user do not expire.
                  </small>
                </div>
                <div className="input-group">
                  <label className="input-label" htmlFor={`page-id-${device.id}`}>Page ID (optional)</label>
                  <input
                    id={`page-id-${device.id}`}
                    type="text"
                    inputMode="numeric"
                    className="input-field"
                    placeholder="Read from the token when empty"
                    value={form.pageId}
                    onChange={(e) => updatePageForm(device.id, { pageId: e.target.value.replace(/\D/g, '') })}
                  />
                </div>
                <button type="button" className="btn btn-secondary btn-block" onClick={() => handlePageTokenConnect(device)} disabled={connectingId === device.id}>
                  Connect {isInstagram ? 'Instagram account' : 'Page'}
                </button>
              </div>
            )}
          </div>
        )}
        {isInstagram && renderInstagramChecklist(false)}
      </div>
    );
  };

  const renderDeviceTab = () => (
    <div style={{ ...styles.grid, gridTemplateColumns: isMobile ? '1fr' : 'repeat(auto-fit, minmax(400px, 1fr))' }}>
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
          <h3 style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', margin: 0 }}>
            <BsChatSquareDots color="var(--brand-primary)" /> Channels
          </h3>
          {!showAddForm && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowAddForm(true)}>
              <BsPlus /> Add channel
            </button>
          )}
        </div>

        {showAddForm && (
          <form onSubmit={handleAddDevice} style={{ marginBottom: '2rem', padding: '1rem', backgroundColor: 'var(--bg-tertiary)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
            <h4 style={{ marginTop: 0, marginBottom: '1rem', fontSize: '1rem' }}>Add a channel</h4>
            <div className="input-group">
              <span className="input-label" id="new-channel-type">Channel</span>
              <div className="seg" role="radiogroup" aria-labelledby="new-channel-type" style={{ display: 'flex', width: '100%' }}>
                {CHANNELS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    role="radio"
                    aria-checked={newDeviceChannel === c.id}
                    aria-pressed={newDeviceChannel === c.id}
                    className="seg-btn"
                    style={{ flex: 1 }}
                    onClick={() => setNewDeviceChannel(c.id)}
                  >
                    <ChannelIcon channel={c.id} title="" /> {c.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="input-group">
              <label className="input-label" htmlFor="new-channel-name">Name</label>
              <input
                id="new-channel-name"
                type="text"
                className="input-field"
                placeholder={newDeviceChannel === 'whatsapp' ? 'e.g. Office WhatsApp' : newDeviceChannel === 'instagram' ? 'e.g. Store Instagram' : 'e.g. Store Facebook Page'}
                value={newDeviceName}
                onChange={(e) => setNewDeviceName(e.target.value)}
                autoFocus
              />
            </div>
            {!can('extra_channel') && devices.some((d) => channelOf(d) === newDeviceChannel && d.status === 'connected') && (
              <p style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', margin: '0 0 1rem', fontSize: '13px', color: 'var(--text-secondary)' }}>
                <NeedsDepositTag feature="extra_channel" /> The trial includes one channel of each type. You can add it now and connect it after a top-up.
              </p>
            )}
            <div style={{ display: 'flex', gap: '1rem' }}>
              <button type="submit" className="btn btn-primary" disabled={loading || !newDeviceName.trim()}>Save</button>
              <button type="button" className="btn btn-secondary" onClick={() => setShowAddForm(false)}>Cancel</button>
            </div>
          </form>
        )}

        {devices.length === 0 && !showAddForm ? (
          <div style={styles.emptyStateContainer}>
            <div style={styles.iconContainer}>
              <BsPhone size={48} color="var(--text-muted)" />
            </div>
            <h3>No channels yet</h3>
            <p className="text-muted" style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
              Add a WhatsApp number, an Instagram account or a Facebook Page to get started.
            </p>
            <button type="button" className="btn btn-primary" onClick={() => setShowAddForm(true)}>
              Add channel
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            {devices.map((device) => (
              <div key={device.id} style={{ border: '1px solid var(--border-color)', borderRadius: '12px', padding: '1.5rem', backgroundColor: device.status === 'connected' ? '#f0fdf4' : 'white' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                  <h4 style={{ margin: 0, fontSize: '1.125rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <ChannelIcon channel={channelOf(device)} size={18} />
                    {device.name}
                  </h4>
                  <button type="button" className="btn btn-danger-ghost btn-icon btn-sm" onClick={() => handleDelete(device.id)} title="Delete channel" aria-label={`Delete ${device.name}`}>
                    <BsTrash />
                  </button>
                </div>

                {device.status === 'connected' || device.status === 'auth_failure' ? (
                  <div>
                    {device.status === 'connected' ? (
                      <div className="alert" style={{ backgroundColor: '#d1fae5', color: '#065f46', border: '1px solid #10b981', padding: '0.5rem 1rem', marginBottom: '1rem' }}>
                        <BsCheckCircle size={18} />
                        <strong style={{ marginLeft: '0.5rem' }}>
                          {{ whatsapp: 'Connected via WhatsApp Cloud API', instagram: 'Connected through the linked Facebook Page', messenger: 'Connected to the Facebook Page' }[channelOf(device)]}
                        </strong>
                      </div>
                    ) : (
                      <div className="alert alert-warning" style={{ padding: '0.5rem 1rem', marginBottom: '1rem', alignItems: 'flex-start' }}>
                        <BsExclamationTriangle size={18} style={{ flexShrink: 0, marginTop: '0.15rem' }} />
                        <span style={{ marginLeft: '0.5rem' }}>
                          <strong>Access token rejected.</strong> {device.error || ''} Reconnect this {channelOf(device) === 'whatsapp' ? 'number' : 'channel'}.
                        </span>
                      </div>
                    )}
                    <div style={styles.infoCard}>
                      {(isPageChannel(channelOf(device)) ? [
                        ...(channelOf(device) === 'instagram' ? [
                          ['Instagram account', device.info?.igUsername ? `@${device.info.igUsername}` : device.info?.igName],
                          ['Instagram account ID', device.info?.igUserId]
                        ] : []),
                        ['Facebook Page', device.info?.pageName],
                        ['Page ID', device.info?.pageId],
                        ['Connected through', device.info?.connectionType === 'facebook_login' ? 'Facebook login' : 'Page access token']
                      ] : [
                        ['Business name', device.info?.verifiedName],
                        ['Phone number', device.info?.displayPhoneNumber],
                        ['Quality rating', formatStatusCode(device.info?.qualityRating)],
                        ['Messaging limit', device.info?.messagingLimitTier],
                        ['Display name status', formatStatusCode(device.info?.nameStatus)],
                        ['Phone number ID', device.info?.phoneNumberId],
                        ['WABA ID', device.info?.wabaId || 'not set (templates disabled)'],
                        ['Connected through', device.info?.connectionType === 'embedded_signup' ? 'Embedded Signup' : 'Manual token']
                      ]).map(([label, value], index, rows) => (
                        <div key={label} style={{ ...styles.infoRow, borderBottom: index === rows.length - 1 ? 'none' : styles.infoRow.borderBottom }}>
                          <span className="text-muted">{label}</span>
                          <span style={{ fontWeight: 600, textAlign: 'right', wordBreak: 'break-all' }}>{value || '-'}</span>
                        </div>
                      ))}
                    </div>
                    {device.status === 'connected' && device.error && (
                      <small style={styles.helpText}>{device.error}</small>
                    )}
                    {channelOf(device) === 'instagram' && renderInstagramChecklist(true)}
                    <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1rem' }}>
                      <button type="button" className="btn btn-secondary" onClick={() => handleRefreshDevice(device.id)} disabled={connectingId === device.id} style={{ flex: 1 }}>
                        <BsArrowRepeat /> Refresh
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-danger-text"
                        onClick={() => handleDisconnect(device.id)}
                        disabled={loading}
                        style={{ flex: 1 }}
                      >
                        Disconnect
                      </button>
                    </div>
                  </div>
                ) : device.status === 'connecting' || connectingId === device.id ? (
                  <div style={styles.emptyStateContainer}>
                    <div className="spinner" style={styles.spinner}></div>
                    <h4>Connecting to Meta...</h4>
                    <p className="text-muted" style={{ fontSize: '0.875rem' }}>
                      {channelOf(device) === 'whatsapp' ? 'Checking the number with the WhatsApp Cloud API.' : 'Checking the Page and subscribing it to webhooks.'}
                    </p>
                  </div>
                ) : isPageChannel(channelOf(device)) ? (
                  renderPageConnect(device)
                ) : (
                  (() => {
                    const form = getConnectForm(device.id);
                    return (
                      <div style={{ padding: '0.5rem 0' }}>
                        <div style={styles.loginMethodRow}>
                          <label style={styles.loginMethodOption}>
                            <input
                              type="radio"
                              name={`connect-mode-${device.id}`}
                              checked={form.mode === 'signup'}
                              onChange={() => updateConnectForm(device.id, { mode: 'signup' })}
                            />
                            Embedded Signup
                          </label>
                          <label style={styles.loginMethodOption}>
                            <input
                              type="radio"
                              name={`connect-mode-${device.id}`}
                              checked={form.mode === 'manual'}
                              onChange={() => updateConnectForm(device.id, { mode: 'manual' })}
                            />
                            Manual token
                          </label>
                        </div>

                        {form.mode === 'signup' ? (
                          <div>
                            {!signupConfig.embeddedSignupReady && (
                              <div className="alert alert-warning" style={{ padding: '0.5rem 1rem', marginBottom: '1rem', fontSize: '0.875rem' }}>
                                <BsExclamationTriangle size={16} style={{ flexShrink: 0 }} />
                                <span style={{ marginLeft: '0.5rem' }}>
                                  {isPlatformOwner
                                    ? 'Fill App ID, app secret and configuration ID in Ops → Platform settings first.'
                                    : 'Embedded Signup is not set up on this server yet. Use a manual token, or ask the platform operator.'}
                                </span>
                              </div>
                            )}
                            <label style={styles.toggleRowForm}>
                              <input
                                type="checkbox"
                                checked={form.coexistence}
                                onChange={(e) => updateConnectForm(device.id, { coexistence: e.target.checked })}
                              />
                              Keep using the WhatsApp Business app on this number (coexistence)
                            </label>
                            {!form.coexistence && (
                              <div className="input-group">
                                <label className="input-label">Two-step verification PIN (6 digits)</label>
                                <input
                                  type="password"
                                  inputMode="numeric"
                                  maxLength={6}
                                  className="input-field"
                                  placeholder="Used to register a new number on Cloud API"
                                  value={form.pin}
                                  onChange={(e) => updateConnectForm(device.id, { pin: e.target.value.replace(/\D/g, '') })}
                                />
                                <small style={styles.helpText}>Choose a new PIN for a fresh number. Skip it if the number is already registered on Cloud API.</small>
                              </div>
                            )}
                            <button
                              type="button"
                              className="btn btn-primary btn-block"
                              onClick={() => handleEmbeddedSignup(device.id)}
                              disabled={!signupConfig.embeddedSignupReady || connectingId === device.id}
                            >
                              <BsMeta /> Connect with Facebook
                            </button>
                            <small style={styles.helpText}>Opens Meta's signup window. Your customer logs in, picks or creates their WhatsApp Business Account and verifies the number.</small>
                          </div>
                        ) : (
                          <div>
                            <div className="input-group">
                              <label className="input-label">Phone number ID</label>
                              <input
                                type="text"
                                className="input-field"
                                placeholder="e.g. 106540352242922"
                                value={form.phoneNumberId}
                                onChange={(e) => updateConnectForm(device.id, { phoneNumberId: e.target.value })}
                              />
                            </div>
                            <div className="input-group">
                              <label className="input-label">WhatsApp Business Account ID</label>
                              <input
                                type="text"
                                className="input-field"
                                placeholder="Needed for templates"
                                value={form.wabaId}
                                onChange={(e) => updateConnectForm(device.id, { wabaId: e.target.value })}
                              />
                            </div>
                            <div className="input-group">
                              <label className="input-label">Access token</label>
                              <input
                                type="password"
                                className="input-field"
                                placeholder="System user token (EAA...)"
                                value={form.accessToken}
                                onChange={(e) => updateConnectForm(device.id, { accessToken: e.target.value })}
                              />
                              <small style={styles.helpText}>Use a permanent system user token with whatsapp_business_messaging and whatsapp_business_management. Temporary tokens from API Setup expire after 24 hours.</small>
                            </div>
                            <button type="button" className="btn btn-primary btn-block" onClick={() => handleManualConnect(device.id)} disabled={connectingId === device.id}>
                              Connect number
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })()
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <h3 style={{ marginBottom: '1.5rem' }}>How channels work</h3>
        <p className="text-muted" style={{ marginBottom: '1rem', lineHeight: '1.6' }}>
          Each channel is one WhatsApp Business number, one Facebook Page or one Instagram professional account, connected through Meta's official APIs. Messages arrive through the webhook; nothing runs a browser on this server.
        </p>
        <div style={styles.tipBox}>
          <strong>24-hour customer service window</strong>
          <span>Free-form replies only work within 24 hours of the customer's last message. On WhatsApp you can send an approved template after that.</span>
        </div>
        <div style={styles.tipBox}>
          <strong>Instagram and Facebook</strong>
          <span>
            No templates or broadcasts. Outside 24 hours you cannot reply
            {signupConfig.humanAgentEnabled ? ', except by hand within 7 days (Human Agent tag).' : ' until the customer writes again.'} The AI assistant and auto responders work the same as on WhatsApp.
          </span>
        </div>
        <div style={styles.tipBox}>
          <strong>Billing</strong>
          <span>Meta charges per template message and, beyond the monthly free tier, for service messages. Add a payment method in WhatsApp Manager for each business account.</span>
        </div>
        <div style={styles.tipBox}>
          <strong>Old chats</strong>
          <span>History from the old QR connection stays readable. Group and @lid conversations from that era cannot be replied to through the Cloud API.</span>
        </div>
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
        title: 'Password berhasil diubah',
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
              <h3 style={{ margin: 0 }}>Change password</h3>
              <p className="text-muted" style={{ margin: '0.35rem 0 0 0', fontSize: '0.875rem' }}>
                Ubah password akun {authUser?.email ? <strong>{authUser.email}</strong> : 'admin'} yang dipakai untuk login.
              </p>
            </div>
          </div>

          <form onSubmit={handleChangePassword}>
            <div className="input-group">
              <label className="input-label" htmlFor="pw-current">Password lama</label>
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
              <label className="input-label" htmlFor="pw-new">Password baru</label>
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
              <label className="input-label" htmlFor="pw-confirm">Konfirmasi password baru</label>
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
                {savingPassword ? 'Menyimpan...' : 'Ubah password'}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={savingPassword}
                onClick={() => { setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' }); setPwError(''); }}
              >
                Reset form
              </button>
            </div>
          </form>
        </div>

        <div className="card">
          <h3 style={{ marginBottom: '1rem' }}>Tips keamanan</h3>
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

  // Links to the old platform tabs (WhatsApp API, AI, Backup, Payments) open Ops.
  if (isPlatformOperator && ['whatsapp', 'ai', 'backup', 'payments'].includes(legacyTab)) {
    return <Navigate to={opsSettingsLink} replace />;
  }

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
            <p className="page-subtitle">Manage channels, users and your account.</p>
          </div>
        </div>
      </div>

      <div style={styles.content}>
        {isPlatformOperator && (
          <div className="alert" role="note" style={{ background: 'var(--z-extra-soft, rgba(166, 61, 134, 0.12))', color: 'var(--text-primary)', border: '1px solid rgba(166, 61, 134, 0.25)', justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <BsShieldLock aria-hidden="true" style={{ color: 'var(--z-extra, #a63d86)', flexShrink: 0 }} />
              The Meta app, AI provider, payments and backups are platform settings. They are in the Ops panel now.
            </span>
            <Link to={opsSettingsLink} className="btn btn-secondary btn-sm">Open platform settings</Link>
          </div>
        )}
        <div className="tabs" role="tablist" aria-label="Settings sections">
          {isAdmin && (
            <>
              <button type="button" role="tab" className="tab" aria-selected={activeTab === 'devices'} onClick={() => setActiveTab('devices')}>
                <BsChatSquareDots /> Channels
              </button>
            </>
          )}
          {isAdmin && (
            <>
              <button type="button" role="tab" className="tab" aria-selected={activeTab === 'users'} onClick={() => setActiveTab('users')}>
                <BsPersonCircle /> Users
              </button>
            </>
          )}
          <button type="button" role="tab" className="tab" aria-selected={activeTab === 'account'} onClick={() => setActiveTab('account')}>
            <BsPersonCircle /> Account
          </button>
        </div>

        {isAdmin && activeTab === 'devices' && renderDeviceTab()}
        {isAdmin && activeTab === 'users' && (
          <UsersPanel
            isMobile={isMobile}
            onError={(message) => setModal({ isOpen: true, type: 'danger', title: 'Users', message, onConfirm: closeModal })}
          />
        )}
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
    padding: '24px var(--page-x) 32px',
    width: '100%'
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
  }
};

export default SettingsPage;
