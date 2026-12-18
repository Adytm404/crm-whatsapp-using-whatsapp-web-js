// Workspace (tenant) helpers. A workspace owns users, devices (WhatsApp
// numbers), knowledge bases and quick replies; everything stored per device
// (chats, messages, auto responders, AI chatbots, pipelines, broadcasts)
// inherits the device's workspace.
//
// Depends only on db.js so whatsapp.js and the routers can both use it.
const crypto = require('crypto');
const { db } = require('./db');

const WORKSPACE_STATUSES = ['active', 'suspended', 'closed'];
const PLATFORM_ROLES = ['owner', 'support', 'finance', 'viewer'];
const PLATFORM_ROOM = 'platform';

const selectDeviceWorkspaceStmt = db.prepare('SELECT workspace_id FROM devices WHERE id = ?');
const selectWorkspaceDevicesStmt = db.prepare('SELECT id FROM devices WHERE workspace_id = ? ORDER BY created_at ASC');
const selectWorkspaceStmt = db.prepare('SELECT id, name, status, created_at, updated_at FROM workspaces WHERE id = ?');
const selectWorkspacesStmt = db.prepare('SELECT id, name, status, created_at, updated_at FROM workspaces ORDER BY created_at ASC');
const insertWorkspaceStmt = db.prepare('INSERT INTO workspaces (id, name, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)');
const deleteWorkspaceStmt = db.prepare('DELETE FROM workspaces WHERE id = ?');

class TenancyError extends Error {
  constructor(message, code = 'NOT_FOUND', status = 404) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function rowToWorkspace(row) {
  if (!row) return null;
  return { id: row.id, name: row.name, status: row.status || 'active', createdAt: row.created_at, updatedAt: row.updated_at };
}

function getWorkspace(id) {
  if (!id) return null;
  return rowToWorkspace(selectWorkspaceStmt.get(String(id)));
}

function listWorkspaces() {
  return selectWorkspacesStmt.all().map(rowToWorkspace);
}

function createWorkspace(name, { status = 'active' } = {}) {
  const clean = String(name || '').trim().slice(0, 80);
  if (!clean) throw new TenancyError('Workspace name is required', 'VALIDATION', 400);
  const id = `ws_${crypto.randomUUID()}`;
  const now = Date.now();
  insertWorkspaceStmt.run(id, clean, WORKSPACE_STATUSES.includes(status) ? status : 'active', now, now);
  return getWorkspace(id);
}

// Only for rolling back a sign-up that failed half way.
function deleteWorkspace(id) {
  deleteWorkspaceStmt.run(id);
}

function publicWorkspace(workspace) {
  if (!workspace) return null;
  return { id: workspace.id, name: workspace.name, status: workspace.status };
}

function getDeviceWorkspaceId(deviceId) {
  if (!deviceId) return null;
  return selectDeviceWorkspaceStmt.get(String(deviceId))?.workspace_id || null;
}

function listWorkspaceDeviceIds(workspaceId) {
  if (!workspaceId) return [];
  return selectWorkspaceDevicesStmt.all(String(workspaceId)).map((row) => row.id);
}

function isDeviceInWorkspace(deviceId, workspaceId) {
  return Boolean(deviceId && workspaceId && getDeviceWorkspaceId(deviceId) === workspaceId);
}

// Throws a 404 (never 403: a foreign device must look exactly like a missing one).
function assertDeviceInWorkspace(req, deviceId) {
  if (!isDeviceInWorkspace(deviceId, req.user?.workspaceId)) {
    throw new TenancyError('Device not found', 'NOT_FOUND', 404);
  }
  return String(deviceId);
}

// For handlers that answer directly: sends 400/404 and returns null, or returns the device id.
function scopedDeviceId(req, res, deviceId) {
  if (!deviceId) {
    res.status(400).json({ error: 'deviceId is required' });
    return null;
  }
  if (!isDeviceInWorkspace(String(deviceId), req.user?.workspaceId)) {
    res.status(404).json({ error: 'Device not found', code: 'NOT_FOUND' });
    return null;
  }
  return String(deviceId);
}

function workspaceRoom(workspaceId) {
  return `ws:${workspaceId}`;
}

function emitToWorkspace(io, workspaceId, event, payload) {
  if (!io || !workspaceId) return;
  io.to(workspaceRoom(workspaceId)).emit(event, payload);
}

function emitToDevice(io, deviceId, event, payload) {
  emitToWorkspace(io, getDeviceWorkspaceId(deviceId), event, payload);
}

function emitToPlatform(io, event, payload) {
  if (!io) return;
  io.to(PLATFORM_ROOM).emit(event, payload);
}

module.exports = {
  WORKSPACE_STATUSES,
  PLATFORM_ROLES,
  PLATFORM_ROOM,
  TenancyError,
  getWorkspace,
  listWorkspaces,
  createWorkspace,
  deleteWorkspace,
  publicWorkspace,
  getDeviceWorkspaceId,
  listWorkspaceDeviceIds,
  isDeviceInWorkspace,
  assertDeviceInWorkspace,
  scopedDeviceId,
  workspaceRoom,
  emitToWorkspace,
  emitToDevice,
  emitToPlatform
};
