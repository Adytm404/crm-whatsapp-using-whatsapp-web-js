import React, { useMemo, useState } from 'react';
import { BsEnvelope, BsFilter, BsList, BsPlus } from 'react-icons/bs';

const ChatList = ({ chats, activeChat, onSelectChat, isMobile, toggleSidebar, onStartChat }) => {
  const [searchQuery, setSearchQuery] = useState('');

  const formatTime = (timestamp) => {
    if (!timestamp) return '';
    const date = new Date(timestamp * 1000);
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  const filteredChats = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return chats;
    return chats.filter((chat) => {
      const name = String(chat.name || '').toLowerCase();
      const phone = String(chat.phoneNumber || chat.formattedPhoneNumber || '').toLowerCase();
      const lastBody = String(chat.lastMessage?.body || '').toLowerCase();
      return name.includes(query) || phone.includes(query) || lastBody.includes(query);
    });
  }, [chats, searchQuery]);

  return (
    <div style={{
      ...styles.container,
      ...(isMobile ? { width: '100%', borderRight: 'none' } : {})
    }}>
      <div style={{ ...styles.header, display: isMobile ? 'flex' : 'none' }}>
        {isMobile && (
          <button className="mobile-header-btn" onClick={toggleSidebar} style={{ marginRight: '0.75rem' }}>
            <BsList size={24} />
          </button>
        )}
        <h2 style={styles.title}>Inbox</h2>
      </div>

      <div style={styles.searchContainer}>
        <div style={styles.actionsRow}>
          <button style={styles.newChatBtn} onClick={onStartChat} title="New chat">
            <BsPlus size={18} />
          </button>
        </div>
        <div style={styles.searchInputWrapper}>
          <input
            type="text"
            placeholder="Search conversations..."
            style={styles.searchInput}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
        <div style={styles.filterRow}>
          <div style={styles.filterSelectWrapper}>
            <select style={styles.filterSelect}><option>All</option></select>
          </div>
          <div style={styles.filterSelectWrapper}>
            <select style={styles.filterSelect}><option>All</option></select>
          </div>
          <button style={styles.filterBtn}><BsFilter size={18} /></button>
        </div>
      </div>

      <div style={styles.list}>
        {chats.length === 0 ? (
          <div style={styles.empty}>
            <div style={styles.emptyIconContainer}>
              <BsEnvelope color="var(--brand-primary)" size={24} />
            </div>
            <h4 style={styles.emptyTitle}>No conversations yet</h4>
            <p style={styles.emptyText}>Messages from WhatsApp will appear here</p>
          </div>
        ) : filteredChats.length === 0 ? (
          <div style={styles.empty}>
            <p style={styles.emptyText}>No chats match "{searchQuery}"</p>
          </div>
        ) : (
          filteredChats.map(chat => (
            <div
              key={chat.id}
              style={{
                ...styles.chatItem,
                ...(activeChat === chat.id ? styles.activeChatItem : {})
              }}
              onClick={() => onSelectChat(chat.id)}
            >
              <div style={styles.avatar}>
                {chat.profilePic ? (
                  <img src={chat.profilePic} alt={chat.name} style={styles.avatarImg} />
                ) : (
                  <div style={styles.avatarPlaceholder}>
                    {chat.name.charAt(0).toUpperCase()}
                  </div>
                )}
              </div>

              <div style={styles.chatInfo}>
                <div style={styles.chatHeader}>
                  <h4 style={{ ...styles.chatName, ...(chat.unreadCount > 0 ? { fontWeight: 600 } : {}) }}>{chat.name}</h4>
                  <span style={styles.chatTime}>
                    {formatTime(chat.timestamp)}
                  </span>
                </div>

                <div style={styles.lastMessageContainer}>
                  <div style={styles.lastMessageBlock}>
                    <p style={{
                      ...styles.lastMessage,
                      ...(chat.unreadCount > 0 ? { color: 'var(--text-primary)', fontWeight: 500 } : {})
                    }}>
                      {chat.lastMessage?.hasMedia ? '📷 Media' : chat.lastMessage?.body || ''}
                    </p>
                    {chat.pipeline?.pipelineName ? (
                      <span style={{ ...styles.pipelineBadge, backgroundColor: chat.pipeline.stageColor || '#e2e8f0' }}>
                        {chat.pipeline.pipelineName} • {chat.pipeline.stageName}
                      </span>
                    ) : null}
                  </div>
                  {chat.unreadCount > 0 && (
                    <div style={styles.unreadBadge}>{chat.unreadCount}</div>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};

const styles = {
  container: {
    width: '320px',
    borderRight: '1px solid var(--border-color)',
    display: 'flex',
    flexDirection: 'column',
    backgroundColor: '#fff',
    height: '100%'
  },
  header: {
    display: 'none', // Overridden to 'flex' inline on mobile
    alignItems: 'center',
    padding: '1rem 1.25rem',
    borderBottom: '1px solid var(--border-color)',
    backgroundColor: '#fff'
  },
  title: {
    fontSize: '1rem',
    margin: 0
  },
  searchContainer: {
    padding: '1.25rem 1.25rem 1rem',
    borderBottom: '1px solid var(--border-color)'
  },
  actionsRow: {
    display: 'flex',
    justifyContent: 'flex-end',
    marginBottom: '0.75rem'
  },
  newChatBtn: {
    width: '32px',
    height: '32px',
    borderRadius: '999px',
    border: '1px solid var(--border-color)',
    backgroundColor: '#fff',
    color: 'var(--brand-primary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer'
  },
  searchInputWrapper: {
    marginBottom: '0.75rem',
  },
  searchInput: {
    width: '100%',
    padding: '0.5rem 0.75rem',
    backgroundColor: 'var(--bg-secondary)',
    border: '1px solid var(--border-color)',
    borderRadius: '6px',
    fontSize: '0.8125rem',
    outline: 'none',
    transition: 'all 0.2s'
  },
  filterRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem'
  },
  filterSelectWrapper: {
    flex: 1,
  },
  filterSelect: {
    width: '100%',
    padding: '0.25rem 0.5rem',
    backgroundColor: 'white',
    border: '1px solid var(--border-color)',
    borderRadius: '6px',
    fontSize: '0.8125rem',
    color: 'var(--text-secondary)',
    outline: 'none',
    appearance: 'none', // to style fully later if needed
  },
  filterBtn: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    color: 'var(--text-secondary)'
  },
  list: {
    flex: 1,
    overflowY: 'auto',
  },
  chatItem: {
    display: 'flex',
    padding: '1rem 1.25rem',
    gap: '1rem',
    cursor: 'pointer',
    borderBottom: '1px solid var(--border-color)',
    transition: 'background-color 0.2s',
  },
  activeChatItem: {
    backgroundColor: 'var(--bg-secondary)',
  },
  avatar: {
    width: '48px',
    height: '48px',
    borderRadius: '50%',
    flexShrink: 0,
    backgroundColor: '#e2e8f0',
    overflow: 'hidden'
  },
  avatarImg: {
    width: '100%',
    height: '100%',
    objectFit: 'cover'
  },
  avatarPlaceholder: {
    width: '100%',
    height: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: '1.25rem',
    color: '#64748b',
    fontWeight: 500
  },
  chatInfo: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center'
  },
  chatHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginBottom: '0.25rem'
  },
  chatName: {
    margin: 0,
    fontSize: '0.9375rem',
    fontWeight: 500,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  chatTime: {
    fontSize: '0.75rem',
    color: 'var(--text-muted)'
  },
  lastMessageContainer: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '0.5rem'
  },
  lastMessageBlock: {
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '0.35rem',
    flex: 1
  },
  lastMessage: {
    margin: 0,
    fontSize: '0.875rem',
    color: 'var(--text-secondary)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    flex: 1
  },
  pipelineBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    width: 'fit-content',
    maxWidth: '100%',
    padding: '0.15rem 0.45rem',
    borderRadius: '999px',
    fontSize: '0.7rem',
    color: '#0f172a',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  unreadBadge: {
    backgroundColor: 'var(--brand-primary)',
    color: 'white',
    fontSize: '0.75rem',
    fontWeight: 600,
    padding: '0 0.4rem',
    height: '20px',
    borderRadius: '10px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: '0.5rem'
  },
  empty: {
    padding: '3rem 2rem',
    textAlign: 'center',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center'
  },
  emptyIconContainer: {
    width: '56px',
    height: '56px',
    borderRadius: '50%',
    backgroundColor: 'var(--wa-bubble-sent)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: '1rem'
  },
  emptyTitle: {
    margin: '0 0 0.5rem 0',
    fontSize: '0.9375rem',
    color: 'var(--text-primary)'
  },
  emptyText: {
    margin: 0,
    fontSize: '0.75rem',
    color: 'var(--text-secondary)',
    lineHeight: 1.4
  }
};

export default ChatList;
