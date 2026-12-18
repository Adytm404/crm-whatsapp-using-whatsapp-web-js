import React, { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import ChatList from '../components/ChatList';
import ChatWindow from '../components/ChatWindow';
import MessageInput from '../components/MessageInput';
import TemplatePicker from '../components/TemplatePicker';
import { BsChatSquareDots, BsBell, BsBellSlash, BsEnvelope, BsList, BsPhone, BsX } from 'react-icons/bs';
import { getCurrentUser, initialsOf, isAdmin } from '../services/currentUser';
import { notificationState, requestNotifications } from '../utils/desktopNotifications';
import api from '../services/api';
import socket from '../services/socket';
import ChannelIcon from '../components/ChannelIcon';
import { CHANNELS, channelOf, channelLabel, channelTypesOf } from '../utils/channels';

const HUMAN_AGENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

const InboxPage = ({ devices, activeDeviceId, setActiveDeviceId, isMobile, toggleSidebar }) => {
  const [chats, setChats] = useState([]);
  const [activeChatId, setActiveChatId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loadingChats, setLoadingChats] = useState(false);
  const [replyTo, setReplyTo] = useState(null);
  const [chatTemplates, setChatTemplates] = useState([]);
  const [pipelines, setPipelines] = useState([]);
  const [isStartChatOpen, setIsStartChatOpen] = useState(false);
  const [newChatNumber, setNewChatNumber] = useState('');
  const [startChatError, setStartChatError] = useState('');
  const [isStartingChat, setIsStartingChat] = useState(false);
  const [isAssigningPipeline, setIsAssigningPipeline] = useState(false);
  const [sendError, setSendError] = useState('');
  const [isTemplateOpen, setIsTemplateOpen] = useState(false);
  const [templateSelection, setTemplateSelection] = useState(null);
  const [isSendingTemplate, setIsSendingTemplate] = useState(false);
  const [templateError, setTemplateError] = useState('');
  const [nowTick, setNowTick] = useState(() => Date.now());
  // Inbox picker filter when the workspace has more than one kind of channel.
  const [channelFilter, setChannelFilter] = useState('all');
  // Meta's Human Agent tag (manual Instagram/Facebook replies up to 7 days), set by the platform operator.
  const [humanAgentEnabled, setHumanAgentEnabled] = useState(false);

  useEffect(() => {
    api.get('/wa-settings/public')
      .then((res) => setHumanAgentEnabled(Boolean(res.data?.humanAgentEnabled)))
      .catch(() => {});
  }, []);

  // Re-evaluate the 24-hour window every minute.
  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  const [searchParams, setSearchParams] = useSearchParams();

  // Auto-select if only 1 connected device exists
  useEffect(() => {
    if (devices.length === 1 && !activeDeviceId) {
      setActiveDeviceId(devices[0].id);
    }
  }, [devices, activeDeviceId, setActiveDeviceId]);

  // Deep-link: /inbox?deviceId=<id> switches to that number first (used by the dashboard queue).
  useEffect(() => {
    const targetDeviceId = searchParams.get('deviceId');
    if (!targetDeviceId || devices.length === 0) return;
    if (devices.some((d) => d.id === targetDeviceId) && activeDeviceId !== targetDeviceId) {
      setActiveDeviceId(targetDeviceId);
    }
    const next = new URLSearchParams(searchParams);
    next.delete('deviceId');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, devices, activeDeviceId, setActiveDeviceId]);

  // Deep-link: /inbox?chatId=<id> selects that chat once it appears in the list.
  useEffect(() => {
    const targetChatId = searchParams.get('chatId');
    if (!targetChatId) return;
    if (!activeDeviceId) return;
    if (activeChatId === targetChatId) {
      const next = new URLSearchParams(searchParams);
      next.delete('chatId');
      setSearchParams(next, { replace: true });
      return;
    }
    if (chats.some((c) => c.id === targetChatId)) {
      setActiveChatId(targetChatId);
      const next = new URLSearchParams(searchParams);
      next.delete('chatId');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, activeDeviceId, activeChatId, chats]);

  useEffect(() => {
    if (activeDeviceId) {
      const device = devices.find(d => d.id === activeDeviceId);
      if (device?.status === 'connected') {
        fetchChats(activeDeviceId);
      }
      fetchChatTemplates(activeDeviceId);
      fetchPipelines(activeDeviceId);
    } else {
      setChatTemplates([]);
      setPipelines([]);
    }
  }, [activeDeviceId, devices]);

  useEffect(() => {
    if (!activeDeviceId) return;

    const handleChatsLoaded = (data) => {
      if (data.deviceId !== activeDeviceId) return;
      setChats(data.chats.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)));
      setLoadingChats(false);
    };

    const handleChatUpdated = (data) => {
      if (data.deviceId !== activeDeviceId) return;
      const updatedChat = data.chat;
      setChats(prev => {
        const existing = prev.find(c => c.id === updatedChat.id);
        if (existing) {
          if (activeChatId === updatedChat.id && updatedChat.unreadCount > 0) {
            updatedChat.unreadCount = 0; // Optimistic
          }
          return [updatedChat, ...prev.filter(c => c.id !== updatedChat.id)];
        }
        return [updatedChat, ...prev];
      });
    };

    const handleNewMessage = (data) => {
      if (data.deviceId !== activeDeviceId) return;
      const msg = data.message;

      if (msg.chatId === activeChatId) {
        setMessages(prev => {
          if (prev.find(m => m.id === msg.id)) return prev;
          return [...prev, msg];
        });
      }
    };

    const handleMessageAck = (data) => {
      if (data.deviceId !== activeDeviceId) return;
      if (data.chatId === activeChatId) {
        setMessages(prev => prev.map(m =>
          m.id === data.messageId ? { ...m, ack: data.ack, error: data.error || m.error || null } : m
        ));
      }
    };

    // Instagram/Facebook: a reaction or an unsend changed a stored message.
    const handleMessageUpdated = (data) => {
      if (data.deviceId !== activeDeviceId || data.chatId !== activeChatId) return;
      setMessages(prev => prev.map(m => (m.id === data.message.id ? { ...m, ...data.message } : m)));
    };

    socket.on('chats_loaded', handleChatsLoaded);
    socket.on('chat_updated', handleChatUpdated);
    socket.on('new_message', handleNewMessage);
    socket.on('message_ack', handleMessageAck);
    socket.on('message_updated', handleMessageUpdated);

    return () => {
      socket.off('chats_loaded', handleChatsLoaded);
      socket.off('chat_updated', handleChatUpdated);
      socket.off('new_message', handleNewMessage);
      socket.off('message_ack', handleMessageAck);
      socket.off('message_updated', handleMessageUpdated);
    };
  }, [activeDeviceId, activeChatId]);

  useEffect(() => {
    if (activeChatId && activeDeviceId) {
      setReplyTo(null);
      setSendError('');
      fetchMessages(activeDeviceId, activeChatId);
      api.post(`/chats/${encodeURIComponent(activeChatId)}/seen?deviceId=${activeDeviceId}`).catch(() => {});

      // Clear the unread badge locally, but the server will NOT send a read
      // receipt to WhatsApp — staff reads invisibly.
      setChats(prev => prev.map(c =>
        c.id === activeChatId ? { ...c, unreadCount: 0 } : c
      ));
    }
  }, [activeChatId, activeDeviceId]);

  const fetchChats = async (deviceId) => {
    try {
      setLoadingChats(true);
      const res = await api.get(`/chats?deviceId=${deviceId}`);
      setChats(res.data);
      setLoadingChats(false);
    } catch (error) {
      console.error('Error fetching chats:', error);
      setLoadingChats(false);
    }
  };

  const fetchChatTemplates = async (deviceId) => {
    try {
      const res = await api.get(`/chat-templates?deviceId=${deviceId}`);
      setChatTemplates(Array.isArray(res.data) ? res.data : []);
    } catch (error) {
      console.error('Error fetching chat templates:', error);
      setChatTemplates([]);
    }
  };

  const fetchMessages = async (deviceId, chatId) => {
    try {
      const res = await api.get(`/chats/${encodeURIComponent(chatId)}/messages?deviceId=${deviceId}`);
      setMessages(res.data);
    } catch (error) {
      console.error('Error fetching messages:', error);
    }
  };

  const [teamUsers, setTeamUsers] = useState([]);
  const [notifyState, setNotifyState] = useState(() => notificationState());
  const me = getCurrentUser();

  useEffect(() => {
    api.get('/users/directory').then((res) => setTeamUsers(Array.isArray(res.data) ? res.data : [])).catch(() => {});
  }, []);

  // Assign / pause bot / opt-out / contact profile, from the chat header and info panel.
  const handleUpdateChat = async (chatId, action, payload) => {
    const path = { assign: 'assign', bot: 'bot', optout: 'opt-out', profile: 'profile' }[action];
    try {
      if (action === 'handoff') {
        const res = await api.post(`/chats/${encodeURIComponent(chatId)}/handoff/resolve?deviceId=${activeDeviceId}`, payload);
        setChats((prev) => prev.map((c) => (c.id === chatId ? { ...c, ...res.data } : c)));
        return;
      }
      const res = await api.patch(`/chats/${encodeURIComponent(chatId)}/${path}?deviceId=${activeDeviceId}`, payload);
      setChats((prev) => prev.map((c) => (c.id === chatId ? { ...c, ...res.data } : c)));
    } catch (error) {
      setSendError(error.response?.data?.error || 'Could not update the chat');
    }
  };

  const fetchPipelines = async (deviceId) => {
    try {
      const res = await api.get(`/pipelines?deviceId=${deviceId}`);
      setPipelines(Array.isArray(res.data) ? res.data : []);
    } catch (error) {
      console.error('Error fetching pipelines:', error);
      setPipelines([]);
    }
  };

  const handleAssignPipeline = async (chatId, pipelineId, stageId) => {
    if (!activeDeviceId || isAssigningPipeline) return;

    try {
      setIsAssigningPipeline(true);
      const res = await api.patch(`/pipelines/assign?deviceId=${activeDeviceId}`, {
        chatId,
        pipelineId,
        stageId
      });

      const updatedChat = res.data;
      setChats((prev) => prev.map((chat) => (chat.id === updatedChat.id ? updatedChat : chat)));
      await fetchPipelines(activeDeviceId);
    } catch (error) {
      console.error('Error assigning pipeline:', error);
    } finally {
      setIsAssigningPipeline(false);
    }
  };

  const handleSendMessage = async (text, file) => {
    if (!activeChatId || !activeDeviceId) return false;

    try {
      setSendError('');
      if (file) {
        const formData = new FormData();
        formData.append('file', file);
        if (text) formData.append('caption', text);
        if (replyTo) formData.append('quotedMessageId', replyTo.id);

        await api.post(`/chats/${encodeURIComponent(activeChatId)}/send-media?deviceId=${activeDeviceId}`, formData, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });
      } else {
        const payload = { message: text };
        if (replyTo) payload.quotedMessageId = replyTo.id;

        await api.post(`/chats/${encodeURIComponent(activeChatId)}/send?deviceId=${activeDeviceId}`, payload);
      }
      setReplyTo(null);
      return true;
    } catch (error) {
      console.error('Error sending message:', error);
      setSendError(error.response?.data?.error || 'Message could not be sent');
      // Only WhatsApp has templates to fall back on.
      const device = devices.find((d) => d.id === activeDeviceId);
      if (error.response?.data?.code === 'WINDOW_CLOSED' && channelOf(device) === 'whatsapp') setIsTemplateOpen(true);
      return false;
    }
  };

  const handleSendTemplate = async () => {
    if (!activeChatId || !activeDeviceId || !templateSelection?.ready) return;
    try {
      setIsSendingTemplate(true);
      setTemplateError('');
      const url = `/chats/${encodeURIComponent(activeChatId)}/send-template?deviceId=${activeDeviceId}`;
      if (templateSelection.headerFile) {
        const formData = new FormData();
        formData.append('name', templateSelection.name);
        formData.append('language', templateSelection.language);
        formData.append('params', JSON.stringify(templateSelection.params));
        formData.append('headerFile', templateSelection.headerFile);
        await api.post(url, formData, { headers: { 'Content-Type': 'multipart/form-data' } });
      } else {
        await api.post(url, {
          name: templateSelection.name,
          language: templateSelection.language,
          params: templateSelection.params
        });
      }
      setIsTemplateOpen(false);
      setSendError('');
    } catch (error) {
      setTemplateError(error.response?.data?.error || 'Template could not be sent');
    } finally {
      setIsSendingTemplate(false);
    }
  };

  const handleStartChat = async () => {
    if (!activeDeviceId || isStartingChat) return;

    try {
      setIsStartingChat(true);
      setStartChatError('');
      const res = await api.post(`/chats/start?deviceId=${activeDeviceId}`, { number: newChatNumber });
      const chat = res.data;

      setChats(prev => [chat, ...prev.filter(item => item.id !== chat.id)]);
      setActiveChatId(chat.id);
      setMessages([]);
      setNewChatNumber('');
      setIsStartChatOpen(false);
    } catch (error) {
      setStartChatError(error.response?.data?.error || 'Failed to start chat');
    } finally {
      setIsStartingChat(false);
    }
  };

  const activeChat = chats.find(c => c.id === activeChatId);

  // WhatsApp only allows free-form messages within 24h of the customer's last message.
  const windowClosesAt = useMemo(() => {
    const fromMessages = messages.reduce((max, m) => (!m.fromMe && m.timestamp > max ? m.timestamp : max), 0);
    const lastInbound = Math.max(Number(activeChat?.lastInboundAt) || 0, fromMessages);
    return lastInbound ? (lastInbound + 24 * 60 * 60) * 1000 : null;
  }, [messages, activeChat?.lastInboundAt]);
  const windowOpen = Boolean(windowClosesAt && windowClosesAt > nowTick);
  const humanAgentUntil = humanAgentEnabled && windowClosesAt
    ? windowClosesAt - 24 * 60 * 60 * 1000 + HUMAN_AGENT_WINDOW_MS
    : null;
  const channelTypes = channelTypesOf(devices);
  const pickerDevices = channelFilter === 'all' ? devices : devices.filter((d) => channelOf(d) === channelFilter);

  // If no active device selected and there are multiple options, show selector
  if (!activeDeviceId && devices.length > 1) {
    return (
      <div style={styles.deviceSelectorContainer}>
        {isMobile && (
          <div style={{ position: 'absolute', top: '1rem', left: '1rem' }}>
            <button className="mobile-header-btn" onClick={toggleSidebar}>
              <BsList size={28} />
            </button>
          </div>
        )}
        <div style={styles.deviceSelectorBox}>
          <h2 style={{ marginBottom: '0.5rem' }}>Select inbox</h2>
          <p className="text-muted" style={{ marginBottom: channelTypes.length > 1 ? '1rem' : '2rem' }}>Choose which channel's inbox you want to manage</p>
          {channelTypes.length > 1 && (
            <div className="seg" role="tablist" aria-label="Filter by channel" style={{ marginBottom: '1.5rem' }}>
              {[{ id: 'all', label: 'All' }, ...CHANNELS.filter((c) => channelTypes.includes(c.id))].map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="tab"
                  aria-selected={channelFilter === c.id}
                  className="seg-btn"
                  onClick={() => setChannelFilter(c.id)}
                >
                  {c.id !== 'all' && <ChannelIcon channel={c.id} title="" />}
                  {c.label}
                </button>
              ))}
            </div>
          )}
          <div style={styles.deviceGrid}>
            {pickerDevices.map(device => (
              <button
                key={device.id}
                style={styles.deviceBtn}
                onClick={() => setActiveDeviceId(device.id)}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.5rem' }}>
                  <ChannelIcon channel={channelOf(device)} size={20} />
                  <span style={{ fontWeight: 600, fontSize: '1rem' }}>{device.name}</span>
                </div>
                <div style={{ fontSize: '0.75rem', color: device.status === 'connected' ? 'var(--success)' : 'var(--text-muted)' }}>
                  {device.status === 'connected' ? 'Connected and ready' : 'Disconnected or offline'}
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const activeDevice = devices.find(d => d.id === activeDeviceId);

  if (activeDevice?.status !== 'connected') {
    return (
      <div style={styles.disconnectedContainer}>
        {isMobile && (
          <div style={{ position: 'absolute', top: '1rem', left: '1rem' }}>
            <button className="mobile-header-btn" onClick={toggleSidebar}>
              <BsList size={28} />
            </button>
          </div>
        )}
        <div style={styles.disconnectedCard}>
          <div style={styles.iconContainer}>
            <BsChatSquareDots size={48} color="var(--brand-primary)" />
          </div>
          <h2 style={{ textAlign: 'center' }}>{channelLabel(channelOf(activeDevice))} not connected</h2>
          <p className="text-muted" style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
            Connect this channel in Settings, Channels to view its inbox.
          </p>
          {devices.length > 1 && (
            <button className="btn btn-secondary" onClick={() => setActiveDeviceId(null)}>Switch device</button>
          )}
        </div>
      </div>
    );
  }

  const notifyLabel = notifyState === 'granted' ? 'Desktop notifications are on for new messages'
    : notifyState === 'denied' ? 'Notifications are blocked in this browser. Allow them in the site settings.'
      : notifyState === 'unsupported' ? 'This browser does not support notifications'
        : 'Turn on desktop notifications for new messages';

  return (
    <div style={styles.container}>
      <div className={isMobile && activeChatId ? 'chatlist-mobile-hidden' : (isMobile ? 'chatlist-mobile' : '')}>
        <ChatList
          users={teamUsers}
          chats={chats}
          activeChat={activeChatId}
          activeDeviceId={activeDeviceId}
          onSelectChat={setActiveChatId}
          isMobile={isMobile}
          toggleSidebar={toggleSidebar}
          onStartChat={activeDevice.capabilities?.startChat === false ? undefined : () => {
            setStartChatError('');
            setIsStartChatOpen(true);
          }}
        />
      </div>

      <div
        className={isMobile && !activeChatId ? 'chatwindow-mobile-hidden' : (isMobile ? 'chatwindow-mobile' : '')}
        style={styles.chatArea}
      >
        <div className={isMobile ? 'topbar-mobile' : ''} style={styles.topbar}>
          <div style={{ display: 'flex', alignItems: 'center', flex: 1 }}>
            {isMobile && (
              <button className="mobile-header-btn" onClick={toggleSidebar} style={{ marginRight: '0.75rem' }}>
                <BsList size={24} />
              </button>
            )}
            <ChannelIcon channel={channelOf(activeDevice)} size={16} style={{ marginRight: '0.5rem' }} />
            <span style={{ fontWeight: 600, fontSize: '0.9rem' }}>{activeDevice.info?.verifiedName || activeDevice.info?.displayName || activeDevice.name}</span>
            {activeDevice.info?.displayPhoneNumber && (
              <span className="hide-on-mobile text-muted" style={{ marginLeft: '0.5rem', fontSize: '0.8rem' }}>{activeDevice.info.displayPhoneNumber}</span>
            )}
          </div>

          <div style={styles.topbarIcons}>
            {devices.length > 1 && (
              <button className="btn btn-secondary btn-sm hide-on-mobile" onClick={() => setActiveDeviceId(null)}>
                {activeDevice.name} (switch)
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              style={{ position: 'relative', cursor: notifyState === 'default' ? 'pointer' : 'default' }}
              onClick={async () => setNotifyState(await requestNotifications())}
              title={notifyLabel}
              aria-label={notifyLabel}
            >
              {notifyState === 'granted' ? <BsBell size={16} color="var(--brand-primary)" /> : <BsBellSlash size={16} color="var(--text-secondary)" />}
              {chats.filter((c) => c.unreadCount > 0).length > 0 && (
                <div style={styles.notificationBadge}>{chats.filter((c) => c.unreadCount > 0).length}</div>
              )}
            </button>
            <div style={styles.profileAvatar} title={me.email || ''}>
              {initialsOf(me.name || me.email)}
            </div>
          </div>
        </div>

        {activeChatId && activeChat ? (
          <>
            <ChatWindow
              messages={messages}
              chat={activeChat}
              deviceId={activeDeviceId}
              canDecideApprovals={isAdmin()}
              onReply={setReplyTo}
              isMobile={isMobile}
              onBack={() => setActiveChatId(null)}
              pipelines={pipelines}
              onAssignPipeline={handleAssignPipeline}
              isAssigningPipeline={isAssigningPipeline}
              users={teamUsers}
              onUpdateChat={handleUpdateChat}
            />
            <MessageInput
              key={activeChatId}
              onSendMessage={handleSendMessage}
              replyTo={replyTo}
              onCancelReply={() => setReplyTo(null)}
              templates={chatTemplates}
              windowOpen={windowOpen}
              windowClosesAt={windowClosesAt}
              windowClosingSoon={windowOpen && windowClosesAt - nowTick < 3 * 60 * 60 * 1000}
              sendError={sendError}
              channel={channelOf(activeDevice)}
              channelName={channelLabel(channelOf(activeDevice))}
              humanAgentUntil={humanAgentUntil}
              onDraft={async () => {
                try {
                  setSendError('');
                  const res = await api.post(`/chats/${encodeURIComponent(activeChatId)}/draft?deviceId=${activeDeviceId}`);
                  return res.data?.text || '';
                } catch (error) {
                  setSendError(error.response?.data?.error || 'Could not draft a reply');
                  return '';
                }
              }}
              onOpenTemplatePicker={() => {
                setTemplateError('');
                setIsTemplateOpen(true);
              }}
            />
          </>
        ) : (
          <div style={styles.emptyState}>
            <div style={styles.emptyIconContainer}>
              <BsEnvelope size={32} color="var(--brand-primary)" />
            </div>
            <h2 style={{ fontSize: '1.25rem' }}>OneInbox</h2>
            <p className="text-muted" style={{ textAlign: 'center', fontSize: '0.875rem', maxWidth: '300px' }}>
              Select a conversation from the list to view and reply to messages
            </p>
            <div style={{ display: 'flex', gap: '1rem', marginTop: '1rem', color: 'var(--text-secondary)', fontSize: '0.75rem' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', color: 'var(--brand-primary)' }}>
                <BsChatSquareDots size={12} /> {activeDevice.name}
              </span>
            </div>
          </div>
        )}
      </div>

      {isTemplateOpen && activeChat && (
        <div style={styles.modalOverlay}>
          <div style={{ ...styles.modalCard, maxWidth: '520px', maxHeight: '90vh', overflowY: 'auto' }}>
            <div style={styles.modalHeader}>
              <h3 style={styles.modalTitle}>Send template to {activeChat.name}</h3>
              <button type="button" className="btn btn-ghost btn-icon" onClick={() => setIsTemplateOpen(false)} aria-label="Close" title="Close">
                <BsX size={20} />
              </button>
            </div>
            <div style={styles.modalBody}>
              <TemplatePicker deviceId={activeDeviceId} onChange={setTemplateSelection} />
              {templateError ? <p style={styles.modalError}>{templateError}</p> : null}
            </div>
            <div style={styles.modalFooter}>
              <button className="btn btn-secondary" onClick={() => setIsTemplateOpen(false)}>Cancel</button>
              <button
                className="btn btn-primary"
                onClick={handleSendTemplate}
                disabled={isSendingTemplate || !templateSelection?.ready}
              >
                {isSendingTemplate ? 'Sending...' : 'Send template'}
              </button>
            </div>
          </div>
        </div>
      )}

      {isStartChatOpen && (
        <div style={styles.modalOverlay}>
          <div style={styles.modalCard}>
            <div style={styles.modalHeader}>
              <h3 style={styles.modalTitle}>New chat</h3>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                aria-label="Close"
                title="Close"
                onClick={() => {
                  setIsStartChatOpen(false);
                  setNewChatNumber('');
                  setStartChatError('');
                }}
              >
                <BsX size={20} />
              </button>
            </div>
            <div style={styles.modalBody}>
              <label style={styles.modalLabel} htmlFor="new-chat-number">WhatsApp number</label>
              <input
                id="new-chat-number"
                type="text"
                value={newChatNumber}
                onChange={(e) => setNewChatNumber(e.target.value)}
                placeholder="6281234567890"
                style={styles.modalInput}
              />
              {startChatError ? <p style={styles.modalError}>{startChatError}</p> : null}
            </div>
            <div style={styles.modalFooter}>
              <button
                className="btn btn-secondary"
                onClick={() => {
                  setIsStartChatOpen(false);
                  setNewChatNumber('');
                  setStartChatError('');
                }}
              >
                Cancel
              </button>
              <button
                className="btn btn-primary"
                onClick={handleStartChat}
                disabled={isStartingChat || !newChatNumber.trim()}
              >
                {isStartingChat ? 'Opening...' : 'Open chat'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const styles = {
  container: {
    display: 'flex',
    height: '100%',
    width: '100%',
    overflow: 'hidden'
  },
  chatArea: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    minHeight: 0,
    overflow: 'hidden'
  },
  emptyState: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#efeae2'
  },
  emptyIconContainer: {
    width: '72px',
    height: '72px',
    borderRadius: '50%',
    backgroundColor: 'var(--wa-bubble-sent)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: '1.5rem',
    boxShadow: '0 1px 3px rgba(0,0,0,0.05)'
  },
  topbar: {
    height: '60px',
    borderBottom: '1px solid var(--border-color)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '0 1.5rem',
    backgroundColor: 'white',
    flexShrink: 0
  },
  topbarIcons: {
    display: 'flex',
    alignItems: 'center',
    gap: '1.25rem'
  },
  notificationBadge: {
    position: 'absolute',
    top: '4px',
    right: '4px',
    backgroundColor: 'var(--danger)',
    color: 'white',
    fontSize: '0.6rem',
    fontWeight: 'bold',
    width: '14px',
    height: '14px',
    borderRadius: '50%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center'
  },
  profileAvatar: {
    width: '32px',
    height: '32px',
    borderRadius: '50%',
    backgroundColor: '#1E293B',
    color: 'white',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontWeight: 600,
    fontSize: '0.8125rem',
    cursor: 'pointer'
  },
  disconnectedContainer: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '100%',
    backgroundColor: 'var(--bg-secondary)',
    padding: '2rem',
    position: 'relative'
  },
  disconnectedCard: {
    backgroundColor: 'white',
    borderRadius: '16px',
    padding: '3rem',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    maxWidth: '400px',
    boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)'
  },
  iconContainer: {
    width: '80px',
    height: '80px',
    borderRadius: '50%',
    backgroundColor: 'var(--bg-secondary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: '1.5rem'
  },
  deviceSelectorContainer: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '100%',
    backgroundColor: 'var(--bg-secondary)',
    position: 'relative'
  },
  deviceSelectorBox: {
    backgroundColor: 'white',
    borderRadius: '16px',
    padding: '3rem',
    maxWidth: '600px',
    width: '100%',
    boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)',
    textAlign: 'center'
  },
  deviceGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
    gap: '1rem',
    textAlign: 'left'
  },
  deviceBtn: {
    backgroundColor: 'white',
    border: '1px solid var(--border-color)',
    borderRadius: '8px',
    padding: '1rem',
    cursor: 'pointer',
    transition: 'all 0.2s',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    width: '100%'
  },
  modalOverlay: {
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 9999,
    padding: '1rem'
  },
  modalCard: {
    width: '100%',
    maxWidth: '420px',
    borderRadius: '12px',
    backgroundColor: '#fff',
    boxShadow: '0 10px 25px rgba(0, 0, 0, 0.12)',
    overflow: 'hidden'
  },
  modalHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '1rem 1.25rem',
    borderBottom: '1px solid var(--border-color)'
  },
  modalTitle: {
    margin: 0,
    fontSize: '1rem'
  },
  modalBody: {
    padding: '1rem 1.25rem'
  },
  modalLabel: {
    display: 'block',
    marginBottom: '0.5rem',
    fontSize: '0.875rem',
    fontWeight: 500
  },
  modalInput: {
    width: '100%',
    padding: '0.75rem 0.875rem',
    border: '1px solid var(--border-color)',
    borderRadius: '8px',
    fontSize: '0.875rem',
    outline: 'none'
  },
  modalError: {
    margin: '0.75rem 0 0 0',
    color: 'var(--danger)',
    fontSize: '0.8125rem'
  },
  modalFooter: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: '0.75rem',
    padding: '1rem 1.25rem',
    borderTop: '1px solid var(--border-color)',
    backgroundColor: 'var(--bg-secondary)'
  }
};

export default InboxPage;
