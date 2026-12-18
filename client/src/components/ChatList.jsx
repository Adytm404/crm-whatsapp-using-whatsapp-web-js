import React, { useEffect, useMemo, useState } from 'react';
import { BsEnvelope, BsList, BsPlus } from 'react-icons/bs';
import api from '../services/api';
import { getCurrentUser, initialsOf } from '../services/currentUser';
import ChannelIcon from './ChannelIcon';
import { channelOf } from '../utils/channels';

const VIEWS = [
  { id: 'all', label: 'All' },
  { id: 'mine', label: 'Mine' },
  { id: 'unassigned', label: 'Unassigned' },
  { id: 'unread', label: 'Unread' }
];

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const renderHighlightedText = (text, query) => {
  const source = String(text || '');
  const trimmedQuery = String(query || '').trim();

  if (!source || !trimmedQuery) {
    return source;
  }

  const regex = new RegExp(`(${escapeRegExp(trimmedQuery)})`, 'ig');
  const parts = source.split(regex);

  return parts.map((part, index) => {
    if (part.toLowerCase() === trimmedQuery.toLowerCase()) {
      return (
        <mark key={`${part}-${index}`} style={styles.highlight}>
          {part}
        </mark>
      );
    }

    return <React.Fragment key={`${part}-${index}`}>{part}</React.Fragment>;
  });
};

// onStartChat is omitted for channels where only the customer can open a conversation (Instagram, Facebook).
const ChatList = ({ chats, activeChat, activeDeviceId, onSelectChat, isMobile, toggleSidebar, onStartChat, users = [] }) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [historySearchChats, setHistorySearchChats] = useState(null);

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

  useEffect(() => {
    const query = searchQuery.trim();

    if (!query || !activeDeviceId) {
      setHistorySearchChats(null);
      return;
    }

    let cancelled = false;
    const timeoutId = window.setTimeout(async () => {
      try {
        const res = await api.get(`/chats/search?deviceId=${encodeURIComponent(activeDeviceId)}&q=${encodeURIComponent(query)}`);
        if (!cancelled) {
          setHistorySearchChats(Array.isArray(res.data) ? res.data : []);
        }
      } catch (error) {
        console.error('Error searching chats:', error);
        if (!cancelled) {
          setHistorySearchChats(filteredChats);
        }
      }
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [activeDeviceId, filteredChats, searchQuery]);

  const [view, setView] = useState('all');
  const me = getCurrentUser();
  const usersById = useMemo(() => Object.fromEntries((users || []).map((u) => [u.id, u])), [users]);
  const searched = searchQuery.trim() ? (historySearchChats || filteredChats) : chats;
  const displayedChats = searched.filter((chat) => {
    if (view === 'mine') return chat.assignedUserId === me.id;
    if (view === 'unassigned') return !chat.assignedUserId;
    if (view === 'unread') return chat.unreadCount > 0;
    return true;
  });
  const counts = {
    mine: chats.filter((c) => c.assignedUserId === me.id).length,
    unassigned: chats.filter((c) => !c.assignedUserId).length,
    unread: chats.filter((c) => c.unreadCount > 0).length
  };

  const getPreviewText = (chat) => {
    if (searchQuery.trim() && chat.searchMatch?.snippet) {
      return chat.searchMatch.snippet;
    }

    if (chat.lastMessage?.hasMedia) {
      return 'Media';
    }

    return chat.lastMessage?.body || '';
  };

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
        {onStartChat && (
          <div style={styles.actionsRow}>
            <button type="button" className="btn btn-secondary btn-icon btn-sm" onClick={onStartChat} title="New chat" aria-label="New chat">
              <BsPlus size={18} />
            </button>
          </div>
        )}
        <div style={styles.searchInputWrapper}>
          <input
            type="text"
            placeholder="Search conversations..."
            style={styles.searchInput}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
        <div className="seg" style={styles.views} role="tablist" aria-label="Filter conversations">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              role="tab"
              aria-selected={view === v.id}
              className="seg-btn"
              style={styles.viewBtn}
              onClick={() => setView(v.id)}
            >
              {v.label}{counts[v.id] ? <span className="tab-count">{counts[v.id]}</span> : null}
            </button>
          ))}
        </div>
      </div>

      <div style={styles.list}>
        {chats.length === 0 ? (
          <div style={styles.empty}>
            <div style={styles.emptyIconContainer}>
              <BsEnvelope color="var(--brand-primary)" size={24} />
            </div>
            <h4 style={styles.emptyTitle}>No conversations yet</h4>
            <p style={styles.emptyText}>New messages will appear here</p>
          </div>
        ) : displayedChats.length === 0 ? (
          <div style={styles.empty}>
            <p style={styles.emptyText}>
              {searchQuery.trim() ? `No chats match "${searchQuery}"` : view === 'mine' ? 'No chats assigned to you' : view === 'unassigned' ? 'Every chat has an owner' : 'No unread chats'}
            </p>
          </div>
        ) : (
          displayedChats.map(chat => (
            <div
              key={chat.id}
              style={{
                ...styles.chatItem,
                ...(activeChat === chat.id ? styles.activeChatItem : {})
              }}
              onClick={() => onSelectChat(chat.id)}
            >
              <div style={styles.avatar}>
                <div style={styles.avatarPlaceholder}>
                  {chat.name.charAt(0).toUpperCase()}
                </div>
                <span style={styles.channelBadge}>
                  <ChannelIcon channel={channelOf(chat)} size={11} />
                </span>
                {chat.assignedUserId && (
                  <span
                    style={styles.assignee}
                    title={`Handled by ${usersById[chat.assignedUserId]?.name || usersById[chat.assignedUserId]?.email || 'someone'}`}
                  >
                    {initialsOf(usersById[chat.assignedUserId]?.name || usersById[chat.assignedUserId]?.email)}
                  </span>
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
                      {chat.lastMessage?.hasMedia && !chat.searchMatch?.snippet ? '📷 ' : ''}
                      {renderHighlightedText(getPreviewText(chat), searchQuery)}
                    </p>
                    {(chat.optedOut || (chat.tags || []).length > 0) && (
                      <span style={styles.tagRow}>
                        {chat.optedOut && <span style={{ ...styles.tag, ...styles.tagStop }}>Opted out</span>}
                        {(chat.tags || []).slice(0, 3).map((tag) => <span key={tag} style={styles.tag}>{tag}</span>)}
                      </span>
                    )}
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
  // Full width, and scrolls sideways instead of overflowing when the counts get long.
  views: { display: 'flex', width: '100%', marginTop: '0.6rem', overflowX: 'auto', scrollbarWidth: 'none' },
  viewBtn: { flex: '1 0 auto' },
  channelBadge: { position: 'absolute', left: '-3px', bottom: '-3px', width: '18px', height: '18px', borderRadius: '50%', background: 'white', display: 'grid', placeItems: 'center', boxShadow: '0 0 0 1px var(--border-color)' },
  assignee: { position: 'absolute', right: '-4px', bottom: '-4px', width: '20px', height: '20px', borderRadius: '50%', background: '#334155', color: 'white', fontSize: '0.55rem', fontWeight: 700, display: 'grid', placeItems: 'center', border: '2px solid white' },
  tagRow: { display: 'flex', gap: '0.25rem', flexWrap: 'wrap', marginTop: '0.2rem' },
  tag: { fontSize: '0.6rem', padding: '0.05rem 0.4rem', borderRadius: '6px', background: '#eef2ff', color: '#3730a3', fontWeight: 600 },
  tagStop: { background: '#fee2e2', color: '#b91c1c' },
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
  highlight: {
    backgroundColor: '#fef08a',
    color: 'inherit',
    padding: 0,
    borderRadius: '2px'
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
    position: 'relative',
    width: '48px',
    height: '48px',
    borderRadius: '50%',
    flexShrink: 0,
    backgroundColor: '#e2e8f0'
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
