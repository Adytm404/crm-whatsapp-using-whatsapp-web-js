// The signed-in user as stored at login ({ id, email, name, role }).
export function getCurrentUser() {
  try {
    return JSON.parse(localStorage.getItem('auth_user') || '{}') || {};
  } catch {
    return {};
  }
}

export function isAdmin() {
  return getCurrentUser().role === 'admin';
}

export function initialsOf(nameOrEmail) {
  const source = String(nameOrEmail || '').trim();
  if (!source) return '?';
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || source[0].toUpperCase();
}
