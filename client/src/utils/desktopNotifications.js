// Browser notifications for new customer messages while the CRM tab is in the
// background. The user opts in from the bell in the inbox.
export function notificationState() {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission; // 'default' | 'granted' | 'denied'
}

export async function requestNotifications() {
  if (notificationState() !== 'default') return notificationState();
  try {
    return await Notification.requestPermission();
  } catch {
    return notificationState();
  }
}

export function notifyNewMessage({ title, body, tag, onClick }) {
  if (notificationState() !== 'granted' || !document.hidden) return;
  try {
    const n = new Notification(title, { body, tag, renotify: false });
    n.onclick = () => {
      window.focus();
      onClick?.();
      n.close();
    };
  } catch {
    // Some browsers only allow notifications from a service worker; ignore.
  }
}
