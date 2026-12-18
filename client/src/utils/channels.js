// Channels a device can be: a WhatsApp number, a Facebook Page (Messenger) or an
// Instagram professional account. The server sends `channel` on devices and
// chats; old rows without it are WhatsApp.
import { BsWhatsapp, BsInstagram, BsMessenger } from 'react-icons/bs';

export const CHANNELS = [
  { id: 'whatsapp', label: 'WhatsApp', Icon: BsWhatsapp, color: '#1d9e55' },
  { id: 'instagram', label: 'Instagram', Icon: BsInstagram, color: '#c13584' },
  { id: 'messenger', label: 'Facebook', Icon: BsMessenger, color: '#0866ff' }
];

const BY_ID = Object.fromEntries(CHANNELS.map((c) => [c.id, c]));

export function channelMeta(channel) {
  return BY_ID[channel] || BY_ID.whatsapp;
}

export function channelOf(item) {
  if (item?.channel && BY_ID[item.channel]) return item.channel;
  const id = String(item?.chatId || item?.id || '');
  if (id.endsWith('@fb')) return 'messenger';
  if (id.endsWith('@ig')) return 'instagram';
  return 'whatsapp';
}

export function channelLabel(channel) {
  return channelMeta(channel).label;
}

export function isPageChannel(channel) {
  return channel === 'messenger' || channel === 'instagram';
}

// Distinct channel types among the given devices, in CHANNELS order.
export function channelTypesOf(devices = []) {
  const present = new Set(devices.map(channelOf));
  return CHANNELS.filter((c) => present.has(c.id)).map((c) => c.id);
}
