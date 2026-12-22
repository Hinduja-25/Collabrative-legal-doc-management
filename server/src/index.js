// Server entry point: HTTP API + Socket.IO on one port.
import http from 'node:http';
import { config } from './config.js';
import { logger } from './lib/logger.js';
import { createApp } from './app.js';
import { attachSocket } from './socket.js';
import './realtime.js'; // registers the live-editing socket handlers
import { db } from './db.js';
import { recoverAiOnStartup } from './ai/aiService.js';

const app = createApp();
const server = http.createServer(app);
attachSocket(server);

server.listen(config.port, () => {
  logger.info({ port: config.port }, 'Legal workspace API listening');
  // AI attempts that were mid-flight when the server stopped cannot finish.
  recoverAiOnStartup()
    .then((n) => { if (n) logger.info({ count: n }, 'AI attempts interrupted by restart marked failed'); })
    .catch((e) => logger.warn({ errName: e?.name }, 'AI recovery skipped'));
});

async function shutdown(signal) {
  logger.info({ signal }, 'shutting down');
  server.close();
  await db.destroy().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
