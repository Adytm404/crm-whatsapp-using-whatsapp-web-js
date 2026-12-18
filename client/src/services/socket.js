import io from 'socket.io-client';
import { authToken } from './impersonation';

const SOCKET_URL = '/';

const socket = io(SOCKET_URL, {
  reconnection: true,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000,
  reconnectionAttempts: Infinity,
  auth: (cb) => {
    cb({ token: authToken() || '' });
  },
  autoConnect: Boolean(authToken())
});

export default socket;
