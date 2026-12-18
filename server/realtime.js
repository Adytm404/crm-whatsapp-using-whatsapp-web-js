// Socket.IO handle for modules that emit outside a request (agent runtime,
// importer). Every emit goes through tenancy.js (workspace rooms only).
const { emitToWorkspace, emitToDevice } = require('./tenancy');

let io = null;

function setIo(instance) {
  io = instance;
}

function getIo() {
  return io;
}

function toWorkspace(workspaceId, event, payload) {
  emitToWorkspace(io, workspaceId, event, payload);
}

function toDevice(deviceId, event, payload) {
  emitToDevice(io, deviceId, event, payload);
}

module.exports = { setIo, getIo, toWorkspace, toDevice };
