import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BsList, BsArrowRight, BsCheckAll, BsPersonFill, BsHourglassSplit, BsChatDots, BsArrowLeftRight, BsMegaphone
} from 'react-icons/bs';
import api from '../services/api';
import socket from '../services/socket';
import { isAdmin } from '../services/currentUser';
import ChannelIcon from '../components/ChannelIcon';
import BillingBanner from '../components/BillingBanner';
import { channelOf } from '../utils/channels';
import '../styles/app.css';
import { handoffReasonLabel } from '../services/agentActivity';

const RANGES = [
  { key: 'today', label: 'Today', title: 'Today', compare: 'yesterday' },
  { key: 'week', label: '7 days', title: 'Last 7 days', compare: 'previous 7 days' },
  { key: 'month', label: '30 days', title: 'Last 30 days', compare: 'previous 30 days' },
  { key: 'custom', label: 'Custom', title: 'Custom range', compare: 'previous period' }
];

const STATUS_LABEL = {
  connected: 'Connected',
  connecting: 'Connecting',
  disconnected: 'Disconnected',
  auth_failure: 'Sign-in failed'
};

const QUALITY_LABEL = { GREEN: 'High', YELLOW: 'Medium', RED: 'Low' };

const todayInput = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const fmtDay = (ms, opts) => new Date(ms).toLocaleDateString('en-GB', opts);
const fmtNumber = (n) => Number(n || 0).toLocaleString('en-GB');

function formatRange(range) {
  if (!range) return '';
  const start = new Date(range.startDate);
  const end = new Date(range.endDate);
  if (start.toDateString() === end.toDateString()) {
    return fmtDay(start, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  }
  const sameYear = start.getFullYear() === end.getFullYear();
  const sameMonth = sameYear && start.getMonth() === end.getMonth();
  const left = fmtDay(start, sameMonth ? { day: 'numeric' } : sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
  return `${left} – ${fmtDay(end, { day: 'numeric', month: 'short', year: 'numeric' })}`;
}

function formatChange(current, previous, compareLabel) {
  const diff = Number(current || 0) - Number(previous || 0);
  if (diff === 0) return `Same as ${compareLabel}`;
  return `${diff > 0 ? '+' : '−'}${fmtNumber(Math.abs(diff))} vs ${compareLabel}`;
}

function formatWait(sinceMs, now) {
  if (!sinceMs) return '';
  const minutes = Math.max(0, Math.floor((now - sinceMs) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}

// Initials from the words that start with a letter; numbers-only names get a person icon.
// The tint is picked from the name so a customer keeps the same color everywhere.
const AVATAR_TONES = ['cool', 'extra', 'accent', 'warm'];
function Avatar({ name }) {
  const words = String(name || '').split(/[^\p{L}]+/u).filter(Boolean);
  const initials = words.slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const hash = Array.from(String(name || '')).reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
  const tone = AVATAR_TONES[hash % AVATAR_TONES.length];
  return <span className={`z-avatar z-avatar--${tone}`} aria-hidden="true">{initials || <BsPersonFill />}</span>;
}

function niceMax(value) {
  const raw = Math.max(value, 4) / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw);
  return step * 4;
}

// Messages per hour or day: incoming carries the accent, outgoing stays neutral.
function MessagesChart({ series, now }) {
  const wrapRef = useRef(null);
  const [size, setSize] = useState({ width: 640, height: 240 });
  const [hover, setHover] = useState(null);
  const points = series?.points || [];
  const unit = series?.unit || 'day';

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    const observer = new ResizeObserver(([entry]) => setSize({
      width: Math.max(280, Math.round(entry.contentRect.width)),
      height: Math.max(200, Math.round(entry.contentRect.height))
    }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const { width, height } = size;
  const pad = { top: 16, right: 12, bottom: 28, left: 40 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const max = niceMax(points.reduce((m, p) => Math.max(m, p.in, p.out), 0));
  const x = (i) => pad.left + (points.length <= 1 ? innerW / 2 : (i * innerW) / (points.length - 1));
  const y = (v) => pad.top + innerH - (v / max) * innerH;
  // Buckets that have not happened yet (later today) keep their axis slot but get no line.
  const drawn = Math.max(1, points.filter((p) => p.t <= now).length);
  const line = (key) => points.slice(0, drawn).map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[key]).toFixed(1)}`).join(' ');
  const area = points.length ? `${line('in')} L${x(drawn - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z` : '';
  const empty = points.every((p) => !p.in && !p.out);

  // As many axis labels as fit (about one per 64px); hours snap to 1, 2, 3, 4, 6 or 12.
  const fit = Math.max(2, Math.floor(innerW / 64));
  const needed = Math.max(1, Math.ceil(points.length / fit));
  const labelEvery = unit === 'hour' ? [1, 2, 3, 4, 6, 12].find((n) => n >= needed) || 12 : needed;
  const axisLabel = (t) => (unit === 'hour'
    ? `${String(new Date(t).getHours()).padStart(2, '0')}:00`
    : fmtDay(t, { day: 'numeric', month: 'short' }));
  const tipLabel = (t) => (unit === 'hour'
    ? `${axisLabel(t)}–${String((new Date(t).getHours() + 1) % 24).padStart(2, '0')}:00`
    : fmtDay(t, { weekday: 'short', day: 'numeric', month: 'short' }));

  const onMove = (event) => {
    if (!points.length) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const px = ((event.clientX - rect.left) / rect.width) * width;
    const i = Math.round(((px - pad.left) / innerW) * (points.length - 1));
    setHover(Math.min(drawn - 1, Math.max(0, i)));
  };

  const ticks = [0, 1, 2, 3, 4].map((k) => (max / 4) * k);
  const hovered = hover != null ? points[hover] : null;

  return (
    <div className="z-chart" ref={wrapRef}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width={width}
        height={height}
        role="img"
        aria-label={`Messages per ${unit}: ${points.reduce((s, p) => s + p.in, 0)} incoming, ${points.reduce((s, p) => s + p.out, 0)} outgoing`}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        {ticks.map((v) => (
          <g key={v}>
            <line className="z-chart__grid" x1={pad.left} x2={width - pad.right} y1={y(v)} y2={y(v)} />
            <text className="z-chart__axis" x={pad.left - 8} y={y(v) + 4} textAnchor="end">{fmtNumber(v)}</text>
          </g>
        ))}
        {points.map((p, i) => (i % labelEvery === 0 ? (
          <text key={p.t} className="z-chart__axis" x={x(i)} y={height - 8} textAnchor={i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'}>{axisLabel(p.t)}</text>
        ) : null))}
        {!empty && <path className="z-chart__area" d={area} />}
        <path className="z-chart__out" d={line('out')} />
        <path className="z-chart__in" d={line('in')} />
        {hovered && (
          <g>
            <line className="z-chart__cursor" x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + innerH} />
            <circle cx={x(hover)} cy={y(hovered.out)} r="3.5" fill="#fff" stroke="var(--z-cool)" strokeWidth="1.75" />
            <circle cx={x(hover)} cy={y(hovered.in)} r="4" fill="#fff" stroke="var(--z-accent)" strokeWidth="2" />
          </g>
        )}
      </svg>
      {hovered && (
        <div className="z-tip" style={{ left: `${Math.min(Math.max((x(hover) / width) * 100, 12), 88)}%` }}>
          <b>{tipLabel(hovered.t)}</b><br />
          <span>Incoming</span> {fmtNumber(hovered.in)} · <span>Outgoing</span> {fmtNumber(hovered.out)}
        </div>
      )}
      {empty && <div className="z-chart__empty">No messages in this period</div>}
    </div>
  );
}

function WaitingQueue({ waiting, multipleNumbers, now }) {
  const chats = waiting?.chats || [];
  if (!chats.length) {
    return (
      <div className="z-empty">
        <BsCheckAll aria-hidden="true" />
        <b>All caught up</b>
        <span>No customer is waiting for a reply right now.</span>
      </div>
    );
  }
  const rest = (waiting.total || 0) - chats.length;
  return (
    <>
      <ul className="z-queue">
        {chats.map((chat) => {
          const late = chat.waitingSince && now - chat.waitingSince > 60 * 60 * 1000;
          return (
            <li key={`${chat.deviceId}:${chat.id}`}>
              <Link to={`/inbox?deviceId=${encodeURIComponent(chat.deviceId)}&chatId=${encodeURIComponent(chat.id)}`}>
                <Avatar name={chat.name} />
                <span className="z-queue__name">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                    <ChannelIcon channel={channelOf(chat)} size={12} />
                    {chat.name}
                  </span>
                  {multipleNumbers && <small>{chat.deviceName}</small>}
                </span>
                <span className={`z-queue__wait${late ? ' z-queue__wait--late' : ''}`} title="Waiting for a reply">
                  {formatWait(chat.waitingSince, now)}
                </span>
                {chat.needsHuman ? (
                  <span className="z-queue__preview z-queue__handoff" title={chat.preview || ''}>
                    AI hand-off: {handoffReasonLabel(chat.handoffReason)}
                  </span>
                ) : (
                  <span className="z-queue__preview">{chat.preview || 'New message'}</span>
                )}
                {chat.unreadCount > 0
                  ? <span className="z-queue__count" aria-label={`${chat.unreadCount} unread`}>{chat.unreadCount}</span>
                  : <span aria-hidden="true" />}
              </Link>
            </li>
          );
        })}
      </ul>
      {rest > 0 && <div className="z-queue__more">and {rest} more in the inbox</div>}
    </>
  );
}

const EMPTY_STATS = {
  totalDevices: 0, connectedDevices: 0, totalChats: 0, totalMessagesReceived: 0, totalMessagesSent: 0,
  periodMessagesReceived: 0, periodMessagesSent: 0, periodMessagesProcessed: 0, newChatsInRange: 0,
  activeChatsInRange: 0, unreadChats: 0, totalBroadcasts: 0, broadcastsRunning: 0, broadcastsCompleted: 0,
  dateRange: null, previous: null, series: null, waiting: null, deviceLogs: []
};

const DashboardPage = ({ devices = [], isMobile, toggleSidebar }) => {
  const [stats, setStats] = useState(EMPTY_STATS);
  const [loaded, setLoaded] = useState(false);
  const [range, setRange] = useState('today');
  const [startDate, setStartDate] = useState(todayInput());
  const [endDate, setEndDate] = useState(todayInput());
  const [deviceId, setDeviceId] = useState('all');
  const [now, setNow] = useState(() => Date.now());

  const fetchStats = useCallback(async () => {
    try {
      const params = new URLSearchParams({ range });
      if (deviceId !== 'all') params.set('deviceId', deviceId);
      if (range === 'custom') {
        params.set('startDate', startDate);
        params.set('endDate', endDate);
      }
      const res = await api.get(`/dashboard/stats?${params.toString()}`);
      setStats({ ...EMPTY_STATS, ...res.data });
      setNow(Date.now());
    } catch (error) {
      console.error('Failed to fetch dashboard stats:', error);
    } finally {
      setLoaded(true);
    }
  }, [range, startDate, endDate, deviceId]);

  useEffect(() => { fetchStats(); }, [fetchStats]);

  // Live updates, batched so a busy inbox does not refetch on every single message.
  useEffect(() => {
    let timer = null;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(fetchStats, 1000);
    };
    const events = ['device_list_updated', 'device_status', 'new_message', 'chat_updated', 'broadcast_complete'];
    events.forEach((e) => socket.on(e, refresh));
    return () => {
      clearTimeout(timer);
      events.forEach((e) => socket.off(e, refresh));
    };
  }, [fetchStats]);

  // Waiting times tick forward without a refetch.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(id);
  }, []);

  const rangeMeta = RANGES.find((r) => r.key === range) || RANGES[0];
  const previous = stats.previous || {};
  const waiting = stats.waiting || { total: stats.unreadChats, chats: [] };
  const admin = isAdmin();
  const deviceOptions = useMemo(() => devices.map((d) => ({
    id: d.id,
    label: d.status === 'connected' ? d.name : `${d.name} · ${(STATUS_LABEL[d.status] || d.status).toLowerCase()}`
  })), [devices]);

  const statCards = [
    {
      key: 'waiting',
      label: 'Waiting for a reply',
      icon: <BsHourglassSplit />,
      tone: 'warm',
      value: fmtNumber(waiting.total),
      highlight: waiting.total > 0,
      meta: waiting.total > 0 && waiting.oldestSince
        ? <>Oldest has waited <b>{formatWait(waiting.oldestSince, now)}</b></>
        : 'Nobody is waiting'
    },
    {
      key: 'new',
      label: 'New chats',
      icon: <BsChatDots />,
      tone: 'cool',
      value: fmtNumber(stats.newChatsInRange),
      meta: formatChange(stats.newChatsInRange, previous.newChats, rangeMeta.compare)
    },
    {
      key: 'messages',
      label: 'Messages',
      icon: <BsArrowLeftRight />,
      tone: 'accent',
      value: fmtNumber(stats.periodMessagesProcessed),
      meta: formatChange(stats.periodMessagesProcessed, previous.messagesProcessed, rangeMeta.compare)
    },
    {
      key: 'broadcasts',
      label: 'Broadcasts',
      icon: <BsMegaphone />,
      tone: 'extra',
      value: fmtNumber(stats.totalBroadcasts),
      meta: stats.totalBroadcasts
        ? `${fmtNumber(stats.broadcastsCompleted)} finished${stats.broadcastsRunning ? ` · ${fmtNumber(stats.broadcastsRunning)} sending` : ''}`
        : 'None sent in this period'
    }
  ];

  return (
    <div className="z-page">
      <div className="z-page__inner">
        <header className="z-head">
          <div className="z-head__title">
            {isMobile && (
              <button type="button" className="z-side__icon-btn z-menu-btn" onClick={toggleSidebar} aria-label="Open menu">
                <BsList size={20} />
              </button>
            )}
            <div>
              <h1>{rangeMeta.title}</h1>
              <div className="z-head__range">{formatRange(stats.dateRange) || '\u00a0'}</div>
            </div>
          </div>
          <div className="z-head__controls">
            <div className="seg z-seg" role="group" aria-label="Period">
              {RANGES.map((r) => (
                <button key={r.key} type="button" className="seg-btn" aria-pressed={range === r.key} onClick={() => setRange(r.key)}>{r.label}</button>
              ))}
            </div>
            {devices.length > 1 && (
              <select className="z-select" value={deviceId} onChange={(e) => setDeviceId(e.target.value)} aria-label="WhatsApp number">
                <option value="all">All numbers</option>
                {deviceOptions.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
              </select>
            )}
          </div>
        </header>

        {range === 'custom' && (
          <div className="z-custom">
            <input className="z-date" type="date" value={startDate} max={endDate} onChange={(e) => setStartDate(e.target.value)} aria-label="Start date" />
            to
            <input className="z-date" type="date" value={endDate} min={startDate} max={todayInput()} onChange={(e) => setEndDate(e.target.value)} aria-label="End date" />
          </div>
        )}

        <BillingBanner />

        <section className="z-stats" aria-label="Summary">
          {statCards.map((card) => (
            <div className={`z-card z-stat z-tone--${card.tone}`} key={card.key}>
              <div className="z-stat__head">
                <span className="z-stat__icon" aria-hidden="true">{card.icon}</span>
                <span className="z-stat__label">{card.label}</span>
              </div>
              <div className={`z-stat__value${card.highlight ? ' z-stat__value--warm' : ''}${loaded ? '' : ' z-skeleton'}`}>{card.value}</div>
              <div className="z-stat__meta">{card.meta}</div>
            </div>
          ))}
        </section>

        <div className="z-grid">
          <section className="z-card z-card--chart" aria-labelledby="z-messages-title">
            <div className="z-panel__head">
              <h2 className="z-panel__title" id="z-messages-title">Messages</h2>
              <div className="z-legend">
                <span><i aria-hidden="true" />Incoming <b>{fmtNumber(stats.periodMessagesReceived)}</b></span>
                <span><i className="z-legend--out" aria-hidden="true" />Outgoing <b>{fmtNumber(stats.periodMessagesSent)}</b></span>
              </div>
            </div>
            <MessagesChart series={stats.series} now={now} />
          </section>

          <section className="z-card" aria-labelledby="z-queue-title">
            <div className="z-panel__head">
              <h2 className="z-panel__title" id="z-queue-title">
                Needs a reply{waiting.total > 0 && <span>{fmtNumber(waiting.total)}</span>}
              </h2>
              <Link to="/inbox" className="z-panel__link">Open inbox <BsArrowRight aria-hidden="true" /></Link>
            </div>
            <WaitingQueue waiting={waiting} multipleNumbers={devices.length > 1} now={now} />
          </section>
        </div>

        <section className="z-card z-numbers" aria-labelledby="z-numbers-title">
          <div className="z-panel__head">
            <h2 className="z-panel__title" id="z-numbers-title">Channels</h2>
            {admin && <Link to="/settings" className="z-panel__link">Manage <BsArrowRight aria-hidden="true" /></Link>}
          </div>
          <div className="z-table__wrap">
            <table className="z-table">
              <thead>
                <tr><th>Name</th><th>Number or account</th><th>Status</th><th className="z-hide-sm">Quality</th><th className="z-hide-sm">Messaging limit</th></tr>
              </thead>
              <tbody>
                {stats.deviceLogs.length === 0 ? (
                  <tr><td colSpan="5" style={{ color: 'var(--z-muted)', fontWeight: 400 }}>No channel connected yet.</td></tr>
                ) : stats.deviceLogs.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                        <ChannelIcon channel={channelOf(d)} size={14} />
                        {d.name}
                      </span>
                    </td>
                    <td>
                      {channelOf(d) === 'whatsapp'
                        ? (d.info?.displayPhoneNumber || (d.info?.phone ? `+${d.info.phone}` : '—'))
                        : (d.info?.displayName || d.info?.pageName || '—')}
                    </td>
                    <td><span className="z-status"><span className={`z-dot z-dot--${d.status}`} aria-hidden="true" />{STATUS_LABEL[d.status] || d.status}</span></td>
                    <td className="z-hide-sm">
                      {QUALITY_LABEL[d.info?.qualityRating]
                        ? <span className="z-status"><span className={`z-dot z-dot--q-${d.info.qualityRating}`} aria-hidden="true" />{QUALITY_LABEL[d.info.qualityRating]}</span>
                        : '—'}
                    </td>
                    <td className="z-hide-sm">{d.info?.messagingLimitTier || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="z-foot">
            All time: {fmtNumber(stats.totalChats)} chats · {fmtNumber(stats.totalMessagesReceived)} messages received · {fmtNumber(stats.totalMessagesSent)} sent
          </div>
        </section>
      </div>
    </div>
  );
};

export default DashboardPage;
