import io from 'socket.io-client';

const SOCKET_URL = '/';

const socket = io(SOCKET_URL, {
  reconnection: true,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000,
  reconnectionAttempts: Infinity,
  auth: (cb) => {
    const token = localStorage.getItem('auth_token');
    cb({ token: token || '' });
  },
  autoConnect: Boolean(localStorage.getItem('auth_token'))
});

export default socket;
