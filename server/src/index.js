// Server entry point: HTTP API + Socket.IO on one port.
import http from 'node:http';
import { config } from './config.js';
import { logger } from './lib/logger.js';
import { createApp } from './app.js';
import { attachSocket } from './socket.js';
import './realtime.js'; // registers the live-editing socket handlers
import { db } from './db.js';

const app = createApp();
const server = http.createServer(app);
attachSocket(server);

server.listen(config.port, () => {
  logger.info({ port: config.port }, 'Legal workspace API listening');
});

async function shutdown(signal) {
  logger.info({ signal }, 'shutting down');
  server.close();
  await db.destroy().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
