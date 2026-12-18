// The signed-in user as stored at login / refreshed by /auth/me:
// { id, email, name, role, workspaceId, platformRole, workspace: { id, name, status } }.
import { impersonatedUser } from './impersonation';

export function getCurrentUser() {
  const viewed = impersonatedUser();
  if (viewed) return viewed;
  try {
    return JSON.parse(localStorage.getItem('auth_user') || '{}') || {};
  } catch {
    return {};
  }
}

// Admin of the user's own workspace.
export function isAdmin() {
  return getCurrentUser().role === 'admin';
}

// Operator of this server: sees the platform-wide settings (Meta app, AI, backups).
export function isPlatformOwner() {
  return getCurrentUser().platformRole === 'owner';
}

// Any platform team role (owner, support, finance, viewer): sees the link to /ops.
export function isPlatformOperator() {
  return Boolean(getCurrentUser().platformRole);
}

export function initialsOf(nameOrEmail) {
  const source = String(nameOrEmail || '').trim();
  if (!source) return '?';
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || source[0].toUpperCase();
}
