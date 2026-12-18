import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BsCheckAll, BsCheck, BsReplyFill, BsArrowLeft, BsInfoCircle, BsX, BsFiles, BsCheckCircle, BsExclamationCircle } from 'react-icons/bs';

const ChatWindow = ({ messages, chat, onReply, isMobile, onBack, pipelines = [], onAssignPipeline, isAssigningPipeline = false }) => {
  const scrollRef = useRef(null);
  const [hoveredMsgId, setHoveredMsgId] = useState(null);
  const [showInfoPanel, setShowInfoPanel] = useState(false);
  const [copied, setCopied] = useState(false);
  const [selectedPipelineId, setSelectedPipelineId] = useState(chat.pipeline?.pipelineId || '');
  const [selectedStageId, setSelectedStageId] = useState(chat.pipeline?.stageId || '');

  const selectedPipeline = useMemo(
    () => pipelines.find((pipeline) => pipeline.id === selectedPipelineId) || null,
    [pipelines, selectedPipelineId]
  );

  useEffect(() => {
    setSelectedPipelineId(chat.pipeline?.pipelineId || '');
    setSelectedStageId(chat.pipeline?.stageId || '');
  }, [chat.id, chat.pipeline?.pipelineId, chat.pipeline?.stageId]);

  useEffect(() => {
    if (!selectedPipeline) {
      if (selectedStageId) {
        setSelectedStageId('');
      }
      return;
    }

    const stageExists = selectedPipeline.stages.some((stage) => stage.id === selectedStageId);
    if (!stageExists) {
      setSelectedStageId(selectedPipeline.stages[0]?.id || '');
    }
  }, [selectedPipeline, selectedStageId]);

  const handleCopy = (text) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  const formatTime = (timestamp) => {
    const date = new Date(timestamp * 1000);
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  const getAckIcon = (ack, error) => {
    if (ack === -1) {
      const reason = [error?.code, error?.title || error?.message].filter(Boolean).join(' — ') || 'Not delivered';
      return <BsExclamationCircle color="var(--danger, #dc2626)" size={14} title={reason} />;
    }
    if (ack >= 4) return <BsCheckAll color="#3b82f6" size={16} />; // Played (voice)
    if (ack === 3) return <BsCheckAll color="#3b82f6" size={16} />; // Read
    if (ack === 2) return <BsCheckAll color="var(--text-muted)" size={16} />; // Delivered
    if (ack === 1) return <BsCheck color="var(--text-muted)" size={16} />; // Sent
    return <span style={{ fontSize: '10px' }}>🕒</span>; // Pending
  };

  // Returns the URL as-is. Server emits relative paths like `/media/foo.jpg`
  // which the browser resolves against the current origin — works in dev (via
  // Vite proxy) and in production (Express serves `/media` from the same
  // origin as the SPA, even when fronted by Nginx Proxy Manager).
  const getMediaUrl = (url) => url;

  const formatWhatsAppText = (text) => {
    if (!text) return { __html: '' };

    // HTML Escape to prevent XSS
    let escaped = text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');

    // WhatsApp Markdown
    escaped = escaped.replace(/```([^`]+)```/g, '<code style="background: rgba(0,0,0,0.05); padding: 2px 4px; border-radius: 4px; font-family: monospace;">$1</code>');
    escaped = escaped.replace(/(^|[\s\W])\*([^*]+)\*([\s\W]|$)/g, '$1<strong>$2</strong>$3');
    escaped = escaped.replace(/(^|[\s\W])_([^_]+)_([\s\W]|$)/g, '$1<em>$2</em>$3');
    escaped = escaped.replace(/(^|[\s\W])~([^~]+)~([\s\W]|$)/g, '$1<del>$2</del>$3');

    return { __html: escaped };
  };

  const displayPhoneNumber = chat.formattedPhoneNumber || (chat.phoneNumber ? `+${chat.phoneNumber}` : '');

  const handleSavePipeline = async () => {
    if (!onAssignPipeline) return;
    await onAssignPipeline(chat.id, selectedPipelineId || null, selectedStageId || null);
  };

  return (
    <div style={{ ...styles.container, position: 'relative', overflow: 'hidden' }}>
      <div style={{ ...styles.header, justifyContent: 'space-between' }}>
        <div style={styles.headerInfo}>
          {isMobile && (
            <button onClick={onBack} style={styles.backButton}>
              <BsArrowLeft size={20} />
            </button>
          )}
          {chat.profilePic ? (
            <img src={chat.profilePic} alt={chat.name} style={styles.avatarImg} />
          ) : (
            <div style={styles.avatarPlaceholder}>
              {chat.name.charAt(0).toUpperCase()}
            </div>
          )}
          <div>
            <h3 style={styles.chatName}>{chat.name}</h3>
            <span style={styles.chatStatus}>
              {chat.isGroup ? 'Group Conversation (read-only)' : 'Direct Message'}
            </span>
            {chat.pipeline?.pipelineName ? (
              <div style={{ ...styles.pipelineSummary, backgroundColor: chat.pipeline.stageColor || '#e2e8f0' }}>
                {chat.pipeline.pipelineName} • {chat.pipeline.stageName}
              </div>
            ) : null}
          </div>
        </div>
        <button
          onClick={() => setShowInfoPanel(true)}
          style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)' }}
          title="Contact Info"
        >
          <BsInfoCircle size={20} />
        </button>
      </div>

      <div className="wa-chat-bg" style={styles.messageArea} ref={scrollRef}>
        {messages.map((msg, idx) => {
          const isMe = msg.fromMe;
          const showSenderName = chat.isGroup && !isMe &&
            (idx === 0 || messages[idx - 1].from !== msg.from);

          return (
            <div
              key={msg.id}
              style={{
                ...styles.messageRow,
                justifyContent: isMe ? 'flex-end' : 'flex-start'
              }}
              onMouseEnter={() => setHoveredMsgId(msg.id)}
              onMouseLeave={() => setHoveredMsgId(null)}
            >
              {!isMe && hoveredMsgId === msg.id && (
                <button
                  style={styles.replyButtonOutside}
                  onClick={() => onReply(msg)}
                  title="Reply"
                >
                  <BsReplyFill size={16} />
                </button>
              )}

              <div style={{
                ...styles.messageBubble,
                backgroundColor: isMe ? 'var(--wa-bubble-sent)' : 'var(--wa-bubble-received)',
                borderTopRightRadius: isMe ? 0 : '12px',
                borderTopLeftRadius: isMe ? '12px' : 0,
              }}>
                {msg.quotedMessage && (
                  <div style={styles.quotedMessageBox}>
                    <div style={styles.quotedMessageBody}>
                      {msg.quotedMessage.hasMedia ? '📷 Media' : (
                        <span dangerouslySetInnerHTML={formatWhatsAppText(msg.quotedMessage.body)} />
                      )}
                    </div>
                  </div>
                )}

                {showSenderName && (
                  <div style={styles.senderName}>{msg.contactName}</div>
                )}

                {msg.hasMedia && (
                  <div style={styles.mediaContainer}>
                    {msg.media ? (
                      msg.media?.mimetype?.startsWith('image/') ? (
                        <img
                          src={getMediaUrl(msg.media.url)}
                          alt="Shared media"
                          style={styles.mediaImage}
                        />
                      ) : (
                        <a href={getMediaUrl(msg.media.url)} target="_blank" rel="noreferrer" style={styles.mediaFile}>
                          📄 {msg.media.filename || 'Download File'}
                        </a>
                      )
                    ) : (
                      <div style={styles.mediaFile}>
                        📄 Attachment (Could not download to server)
                      </div>
                    )}
                  </div>
                )}

                {msg.body && (
                  <div
                    style={styles.messageText}
                    dangerouslySetInnerHTML={formatWhatsAppText(msg.body)}
                  />
                )}

                {isMe && msg.ack === -1 && (
                  <div style={{ fontSize: '0.7rem', color: 'var(--danger, #dc2626)', marginTop: '0.25rem' }}>
                    Failed: {msg.error?.title || msg.error?.message || 'not delivered'}{msg.error?.code ? ` (${msg.error.code})` : ''}
                  </div>
                )}

                <div style={styles.messageMeta}>
                  <span style={styles.messageTime}>{formatTime(msg.timestamp)}</span>
                  {isMe && <span style={styles.messageAck}>{getAckIcon(msg.ack, msg.error)}</span>}
                </div>
              </div>

              {isMe && hoveredMsgId === msg.id && (
                <button
                  style={styles.replyButtonOutside}
                  onClick={() => onReply(msg)}
                  title="Reply"
                >
                  <BsReplyFill size={16} />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Contact Info Sliding Panel */}
      <div style={{
        ...styles.infoPanel,
        transform: showInfoPanel ? 'translateX(0)' : 'translateX(100%)',
        visibility: showInfoPanel ? 'visible' : 'hidden',
      }}>
        <div style={styles.infoPanelHeader}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
            <button onClick={() => setShowInfoPanel(false)} style={styles.closeButton}>
              <BsX size={24} />
            </button>
            <h3 style={{ margin: 0, fontSize: '1.125rem' }}>Contact Info</h3>
          </div>
        </div>
        <div style={styles.infoPanelBody}>
          <div style={styles.infoPanelAvatarContainer}>
            {chat.profilePic ? (
              <img src={chat.profilePic} alt={chat.name} style={styles.infoPanelAvatar} />
            ) : (
              <div style={{ ...styles.avatarPlaceholder, width: '120px', height: '120px', fontSize: '3rem' }}>
                {chat.name.charAt(0).toUpperCase()}
              </div>
            )}
            <h2 style={{ marginTop: '1rem', marginBottom: '0.25rem', fontSize: '1.25rem' }}>{chat.name}</h2>
            <p style={{ color: 'var(--text-secondary)', margin: 0 }}>
              {chat.isGroup ? 'Group Chat' : displayPhoneNumber}
            </p>
          </div>

          <div style={styles.infoPanelSection}>
            <h4 style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', marginBottom: '1rem' }}>About</h4>

            {!chat.isGroup && (
              <div style={styles.infoRow}>
                <div>
                  <div style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', marginBottom: '0.25rem' }}>Phone Number</div>
                  <div style={{ fontWeight: 500, fontSize: '1rem' }}>{displayPhoneNumber}</div>
                </div>
                <button
                  onClick={() => handleCopy(displayPhoneNumber)}
                  style={styles.copyButton}
                  title="Copy Phone Number"
                  disabled={!displayPhoneNumber}
                >
                  {copied ? <BsCheckCircle color="var(--brand-primary)" size={20} /> : <BsFiles size={18} />}
                </button>
              </div>
            )}
            <div style={{ ...styles.infoRow, borderBottom: 'none' }}>
              <div>
                <div style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', marginBottom: '0.25rem' }}>Contact ID</div>
                <div style={{ fontWeight: 400, fontSize: '0.875rem', wordBreak: 'break-all' }}>{chat.id}</div>
              </div>
              <button
                onClick={() => handleCopy(chat.id)}
                style={styles.copyButton}
                title="Copy ID"
              >
                <BsFiles size={18} />
              </button>
            </div>
          </div>

          {!chat.isGroup && (
            <div style={styles.infoPanelSection}>
              <h4 style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', marginBottom: '1rem' }}>Pipeline</h4>
              <div className="input-group" style={{ marginBottom: '0.75rem' }}>
                <label className="input-label">Pipeline</label>
                <select
                  className="input-field"
                  value={selectedPipelineId}
                  onChange={(e) => setSelectedPipelineId(e.target.value)}
                >
                  <option value="">Belum dialokasikan</option>
                  {pipelines.map((pipeline) => (
                    <option key={pipeline.id} value={pipeline.id}>{pipeline.name}</option>
                  ))}
                </select>
              </div>

              <div className="input-group" style={{ marginBottom: '1rem' }}>
                <label className="input-label">Tahap</label>
                <select
                  className="input-field"
                  value={selectedStageId}
                  onChange={(e) => setSelectedStageId(e.target.value)}
                  disabled={!selectedPipeline}
                >
                  {!selectedPipeline ? <option value="">Pilih pipeline dulu</option> : null}
                  {selectedPipeline?.stages.map((stage) => (
                    <option key={stage.id} value={stage.id}>{stage.name}</option>
                  ))}
                </select>
              </div>

              <button
                className="btn btn-primary"
                onClick={handleSavePipeline}
                disabled={isAssigningPipeline || (!!selectedPipelineId && !selectedStageId)}
                style={{ width: '100%' }}
              >
                {isAssigningPipeline ? 'Menyimpan...' : 'Simpan Pipeline'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const styles = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    flex: 1,
    minHeight: 0,
    backgroundColor: 'var(--bg-primary)', // Keeping just in case, but messageArea covers it
  },
  header: {
    padding: '1rem 1.5rem',
    backgroundColor: 'white',
    borderBottom: '1px solid var(--border-color)',
    display: 'flex',
    alignItems: 'center',
    gap: '1rem'
  },
  headerInfo: {
    display: 'flex',
    alignItems: 'center',
    gap: '1rem'
  },
  backButton: {
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    color: 'var(--text-primary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '0.25rem',
    marginRight: '-0.25rem'
  },
  avatarImg: {
    width: '40px',
    height: '40px',
    borderRadius: '50%',
    objectFit: 'cover'
  },
  avatarPlaceholder: {
    width: '40px',
    height: '40px',
    borderRadius: '50%',
    backgroundColor: 'var(--brand-primary)',
    color: 'white',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: '1.25rem',
    fontWeight: 500
  },
  chatName: {
    margin: 0,
    fontSize: '1rem'
  },
  chatStatus: {
    fontSize: '0.75rem',
    color: 'var(--text-secondary)'
  },
  pipelineSummary: {
    marginTop: '0.35rem',
    display: 'inline-flex',
    alignItems: 'center',
    padding: '0.2rem 0.5rem',
    borderRadius: '999px',
    fontSize: '0.7rem',
    color: '#0f172a'
  },
  messageArea: {
    flex: 1,
    overflowY: 'auto',
    padding: '1.5rem',
    display: 'flex',
    flexDirection: 'column',
    gap: '0.5rem'
  },
  messageRow: {
    display: 'flex',
    width: '100%'
  },
  messageBubble: {
    maxWidth: '65%',
    padding: '0.35rem 0.5rem 0.25rem',
    borderRadius: '7.5px',
    boxShadow: '0 1px 0.5px rgba(11,20,26,.13)',
    position: 'relative',
    display: 'flex',
    flexDirection: 'column'
  },
  senderName: {
    fontSize: '0.75rem',
    fontWeight: 600,
    color: 'var(--brand-primary)',
    marginBottom: '0.25rem',
    padding: '0 0.25rem'
  },
  messageText: {
    padding: '0 0.25rem',
    fontSize: '0.9375rem',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    lineHeight: 1.4
  },
  messageMeta: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: '0.25rem',
    marginTop: '0.25rem',
    padding: '0 0.25rem'
  },
  messageTime: {
    fontSize: '0.6875rem',
    color: '#667781'
  },
  messageAck: {
    display: 'flex',
    alignItems: 'center'
  },
  mediaContainer: {
    marginBottom: '0.5rem',
    borderRadius: '8px',
    overflow: 'hidden'
  },
  mediaImage: {
    maxWidth: '100%',
    maxHeight: '300px',
    display: 'block',
    objectFit: 'contain',
    borderRadius: '8px'
  },
  mediaFile: {
    display: 'flex',
    alignItems: 'center',
    padding: '1rem',
    backgroundColor: 'rgba(0,0,0,0.05)',
    borderRadius: '8px',
    textDecoration: 'none',
    color: 'var(--text-primary)',
    fontWeight: 500,
    fontSize: '0.875rem'
  },
  replyButtonOutside: {
    background: 'white',
    border: '1px solid var(--border-color)',
    borderRadius: '50%',
    width: '28px',
    height: '28px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    color: 'var(--text-secondary)',
    alignSelf: 'center',
    margin: '0 0.5rem',
    boxShadow: '0 1px 2px rgba(0,0,0,0.1)',
    transition: 'all 0.2s',
  },
  quotedMessageBox: {
    backgroundColor: 'rgba(0,0,0,0.05)',
    borderLeft: '4px solid var(--brand-primary)',
    padding: '0.5rem',
    borderRadius: '6px',
    marginBottom: '0.5rem',
    fontSize: '0.8125rem',
  },
  quotedMessageBody: {
    color: 'var(--text-secondary)',
    display: '-webkit-box',
    overflow: 'hidden',
    WebkitBoxOrient: 'vertical',
    WebkitLineClamp: 3,
  },
  infoPanel: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    width: '350px',
    maxWidth: '100%',
    backgroundColor: '#f0f2f5',
    boxShadow: '-2px 0 10px rgba(0,0,0,0.1)',
    zIndex: 100,
    display: 'flex',
    flexDirection: 'column',
    transition: 'transform 0.3s cubic-bezier(0, 0, 0.2, 1), visibility 0.3s',
  },
  infoPanelHeader: {
    height: '60px',
    backgroundColor: 'white',
    display: 'flex',
    alignItems: 'center',
    padding: '0 1.5rem',
    borderBottom: '1px solid var(--border-color)',
    flexShrink: 0
  },
  closeButton: {
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    color: 'var(--text-secondary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '0'
  },
  infoPanelBody: {
    flex: 1,
    overflowY: 'auto'
  },
  infoPanelAvatarContainer: {
    backgroundColor: 'white',
    padding: '2rem 1.5rem',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    marginBottom: '0.5rem',
    boxShadow: '0 1px 2px rgba(0,0,0,0.05)'
  },
  infoPanelAvatar: {
    width: '120px',
    height: '120px',
    borderRadius: '50%',
    objectFit: 'cover'
  },
  infoPanelSection: {
    backgroundColor: 'white',
    padding: '1.5rem',
    boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
    marginBottom: '0.5rem'
  },
  infoRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '1rem',
    paddingBottom: '1rem',
    borderBottom: '1px solid #f0f2f5'
  },
  copyButton: {
    background: 'none',
    border: 'none',
    color: 'var(--text-muted)',
    cursor: 'pointer',
    padding: '0.5rem',
    borderRadius: '50%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    transition: 'background-color 0.2s',
  }
};

export default ChatWindow;
