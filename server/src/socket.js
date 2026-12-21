// Socket.IO server for live editing and presence. Filled in during task 3.
import { Server } from 'socket.io';
import { config } from './config.js';

export let io = null;

export function attachSocket(httpServer) {
  io = new Server(httpServer, {
    cors: { origin: config.clientOrigin, credentials: true },
  });
  return io;
}
