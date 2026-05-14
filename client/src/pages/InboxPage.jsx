import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import ChatList from '../components/ChatList';
import ChatWindow from '../components/ChatWindow';
import MessageInput from '../components/MessageInput';
import { BsChatSquareDots, BsSearch, BsBell, BsGlobe, BsEnvelope, BsList, BsPhone, BsArrowRepeat, BsX } from 'react-icons/bs';
import api from '../services/api';
import socket from '../services/socket';

const CHAT_PAGE_SIZE = 200;

const InboxPage = ({ devices, activeDeviceId, setActiveDeviceId, isMobile, toggleSidebar }) => {
  const [chats, setChats] = useState([]);
  const [activeChatId, setActiveChatId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [, setLoadingChats] = useState(false);
  const [replyTo, setReplyTo] = useState(null);
  const [chatTemplates, setChatTemplates] = useState([]);
  const [pipelines, setPipelines] = useState([]);
  const [isStartChatOpen, setIsStartChatOpen] = useState(false);
  const [newChatNumber, setNewChatNumber] = useState('');
  const [startChatError, setStartChatError] = useState('');
  const [isStartingChat, setIsStartingChat] = useState(false);
  const [isAssigningPipeline, setIsAssigningPipeline] = useState(false);
  const [chatPagination, setChatPagination] = useState({ page: 1, hasNext: false });
  const [isLoadingMoreChats, setIsLoadingMoreChats] = useState(false);

  const [searchParams, setSearchParams] = useSearchParams();

  // Auto-select if only 1 connected device exists
  useEffect(() => {
    if (devices.length === 1 && !activeDeviceId) {
      setActiveDeviceId(devices[0].id);
    }
  }, [devices, activeDeviceId, setActiveDeviceId]);

  // Deep-link: /inbox?chatId=<id> selects that chat once it appears in the list.
  useEffect(() => {
    let cancelled = false;
    const targetChatId = searchParams.get('chatId');
    if (!targetChatId) return;
    if (!activeDeviceId) return;

    const clearDeepLink = () => {
      const next = new URLSearchParams(searchParams);
      next.delete('chatId');
      setSearchParams(next, { replace: true });
    };

    if (activeChatId === targetChatId) {
      clearDeepLink();
      return;
    }
    if (chats.some((c) => c.id === targetChatId)) {
      setActiveChatId(targetChatId);
      clearDeepLink();
      return;
    }

    api.get(`/chats/${encodeURIComponent(targetChatId)}?deviceId=${activeDeviceId}`)
      .then((res) => {
        if (cancelled) return;
        const chat = res.data;
        setChats((prev) => [chat, ...prev.filter((item) => item.id !== chat.id)]);
        setActiveChatId(chat.id);
        clearDeepLink();
      })
      .catch((error) => {
        if (!cancelled) console.error('Error fetching deep-linked chat:', error);
      });

    return () => {
      cancelled = true;
    };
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
      fetchChats(activeDeviceId);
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
          m.id === data.messageId ? { ...m, ack: data.ack } : m
        ));
      }
    };

    socket.on('chats_loaded', handleChatsLoaded);
    socket.on('chat_updated', handleChatUpdated);
    socket.on('new_message', handleNewMessage);
    socket.on('message_ack', handleMessageAck);

    return () => {
      socket.off('chats_loaded', handleChatsLoaded);
      socket.off('chat_updated', handleChatUpdated);
      socket.off('new_message', handleNewMessage);
      socket.off('message_ack', handleMessageAck);
    };
  }, [activeDeviceId, activeChatId]);

  useEffect(() => {
    if (activeChatId && activeDeviceId) {
      setReplyTo(null);
      fetchMessages(activeDeviceId, activeChatId);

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
      const res = await api.get(`/chats?deviceId=${deviceId}&limit=${CHAT_PAGE_SIZE}&page=1`);
      const nextChats = Array.isArray(res.data) ? res.data : res.data.data || [];
      setChats(nextChats);
      setChatPagination(Array.isArray(res.data) ? { page: 1, hasNext: false } : {
        page: res.data.pagination?.page || 1,
        hasNext: Boolean(res.data.pagination?.hasNext)
      });
      setLoadingChats(false);
    } catch (error) {
      console.error('Error fetching chats:', error);
      setLoadingChats(false);
    }
  };

  const fetchMoreChats = async () => {
    if (!activeDeviceId || isLoadingMoreChats || !chatPagination.hasNext) return;

    try {
      setIsLoadingMoreChats(true);
      const nextPage = chatPagination.page + 1;
      const res = await api.get(`/chats?deviceId=${activeDeviceId}&limit=${CHAT_PAGE_SIZE}&page=${nextPage}`);
      const nextChats = Array.isArray(res.data) ? res.data : res.data.data || [];
      setChats((prev) => {
        const seen = new Set(prev.map((chat) => chat.id));
        return [...prev, ...nextChats.filter((chat) => !seen.has(chat.id))];
      });
      setChatPagination(Array.isArray(res.data) ? { page: nextPage, hasNext: false } : {
        page: res.data.pagination?.page || nextPage,
        hasNext: Boolean(res.data.pagination?.hasNext)
      });
    } catch (error) {
      console.error('Error fetching more chats:', error);
    } finally {
      setIsLoadingMoreChats(false);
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
      const res = await api.get(`/chats/${encodeURIComponent(chatId)}/messages?deviceId=${deviceId}&limit=100&page=1`);
      setMessages(Array.isArray(res.data) ? res.data : res.data.data || []);
    } catch (error) {
      console.error('Error fetching messages:', error);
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
    if (!activeChatId || !activeDeviceId) return;

    try {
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
    } catch (error) {
      console.error('Error sending message:', error);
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
  const canSwitchDevice = devices.length > 1;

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
          <h2 style={{ marginBottom: '0.5rem' }}>Select Device</h2>
          <p className="text-muted" style={{ marginBottom: '2rem' }}>Choose which WhatsApp inbox you want to manage</p>
          <div style={styles.deviceGrid}>
            {devices.map(device => (
              <button
                key={device.id}
                style={styles.deviceBtn}
                onClick={() => setActiveDeviceId(device.id)}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.5rem' }}>
                  <BsPhone size={20} color={device.status === 'connected' ? 'var(--brand-primary)' : 'var(--text-muted)'} />
                  <span style={{ fontWeight: 600, fontSize: '1rem' }}>{device.name}</span>
                </div>
                <div style={{ fontSize: '0.75rem', color: device.status === 'connected' ? 'var(--success)' : 'var(--text-muted)' }}>
                  {device.status === 'connected' ? 'Connected • Ready' : 'Disconnected / Offline'}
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
          <h2 style={{ textAlign: 'center' }}>WhatsApp Not Connected</h2>
          <p className="text-muted" style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
            Connect your device in the Settings page to view your inbox.
          </p>
          {devices.length > 1 && (
            <button className="btn btn-outline" onClick={() => setActiveDeviceId(null)}>Switch Device</button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div style={styles.container}>
      <div className={isMobile && activeChatId ? 'chatlist-mobile-hidden' : (isMobile ? 'chatlist-mobile' : '')}>
        <ChatList
          chats={chats}
          activeChat={activeChatId}
          activeDeviceId={activeDeviceId}
          onSelectChat={setActiveChatId}
          isMobile={isMobile}
          toggleSidebar={toggleSidebar}
          onSwitchDevice={canSwitchDevice ? () => setActiveDeviceId(null) : null}
          onStartChat={() => {
            setStartChatError('');
            setIsStartChatOpen(true);
          }}
          hasMoreChats={chatPagination.hasNext}
          isLoadingMoreChats={isLoadingMoreChats}
          onLoadMoreChats={fetchMoreChats}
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
            <div className={isMobile ? 'topbarInputWrapper-mobile' : ''} style={styles.topbarInputWrapper}>
              <BsSearch color="var(--text-muted)" size={14} style={{ marginLeft: '0.75rem' }} />
              <input type="text" placeholder="Search" style={styles.topbarInput} />
              <span className="hide-on-mobile" style={styles.topbarShortcut}>⌘ K</span>
            </div>
          </div>

          <div style={styles.topbarIcons}>
            {canSwitchDevice && !isMobile && (
              <button
                className="btn btn-outline hide-on-mobile"
                style={styles.switchDeviceBtn}
                onClick={() => setActiveDeviceId(null)}
                title="Switch device"
              >
                <BsArrowRepeat size={13} />
                {activeDevice.name} (Switch)
              </button>
            )}
            <div style={styles.iconBadgeBtn}>
              <BsBell size={16} color="var(--text-secondary)" />
              <div style={styles.notificationBadge}>1</div>
            </div>
            <div className="hide-on-mobile" style={{ display: 'flex', alignItems: 'center', gap: '1.25rem' }}>
              <BsGlobe size={16} color="var(--text-secondary)" />
              <span style={styles.langText}>EN</span>
            </div>
            <div style={styles.profileAvatar}>
              US
            </div>
          </div>
        </div>

        {activeChatId && activeChat ? (
          <>
            <ChatWindow
              messages={messages}
              chat={activeChat}
              onReply={setReplyTo}
              isMobile={isMobile}
              onBack={() => setActiveChatId(null)}
              onOpenMenu={toggleSidebar}
              onSwitchDevice={canSwitchDevice ? () => setActiveDeviceId(null) : null}
              pipelines={pipelines}
              onAssignPipeline={handleAssignPipeline}
              isAssigningPipeline={isAssigningPipeline}
            />
            <MessageInput key={activeChatId} onSendMessage={handleSendMessage} replyTo={replyTo} onCancelReply={() => setReplyTo(null)} templates={chatTemplates} />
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

      {isStartChatOpen && (
        <div style={styles.modalOverlay}>
          <div style={styles.modalCard}>
            <div style={styles.modalHeader}>
              <h3 style={styles.modalTitle}>New Chat</h3>
              <button
                style={styles.modalCloseBtn}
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
              <label style={styles.modalLabel} htmlFor="new-chat-number">WhatsApp Number</label>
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
                className="btn btn-outline"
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
                {isStartingChat ? 'Opening...' : 'Open Chat'}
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
  topbarInputWrapper: {
    display: 'flex',
    alignItems: 'center',
    backgroundColor: 'var(--bg-secondary)',
    borderRadius: '8px',
    border: '1px solid var(--border-color)',
    width: '300px',
  },
  topbarInput: {
    border: 'none',
    backgroundColor: 'transparent',
    padding: '0.5rem',
    fontSize: '0.8125rem',
    flex: 1,
    outline: 'none',
  },
  topbarShortcut: {
    fontSize: '0.65rem',
    border: '1px solid var(--border-color)',
    borderRadius: '4px',
    padding: '1px 4px',
    color: 'var(--text-muted)',
    marginRight: '0.5rem',
    backgroundColor: 'white'
  },
  topbarIcons: {
    display: 'flex',
    alignItems: 'center',
    gap: '1.25rem'
  },
  switchDeviceBtn: {
    padding: '0.25rem 0.5rem',
    fontSize: '0.75rem'
  },
  iconBadgeBtn: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer'
  },
  notificationBadge: {
    position: 'absolute',
    top: '-4px',
    right: '-4px',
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
  langText: {
    fontSize: '0.8125rem',
    fontWeight: 600,
    color: 'var(--text-secondary)',
    cursor: 'pointer'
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
  modalCloseBtn: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    color: 'var(--text-muted)'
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
