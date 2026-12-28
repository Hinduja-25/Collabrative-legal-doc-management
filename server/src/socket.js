// Socket.IO: live editing, presence and live permission changes.
// Authentication: the same httpOnly session cookie as the HTTP API.
// Authorisation: guardSocket() re-runs requireCaseAccess for EVERY message,
// so a removed user cannot subscribe, read or send edits through an open socket.
import { Server } from 'socket.io';
import cookie from 'cookie';
import { config } from './config.js';
import { logger } from './lib/logger.js';
import { userFromToken, SESSION_COOKIE } from './auth/sessions.js';
import { getCaseAccess } from './auth/access.js';
import { roleAllows } from '@legal-ws/shared';

export let io = null;
const handlers = []; // feature modules register their socket handlers here

export function registerSocketHandlers(fn) {
  handlers.push(fn);
}

/** Re-checks case access for a socket message. Returns access or null. */
export async function guardSocket(socket, matterId, action) {
  const user = await userFromToken(socket.data.token);
  if (!user) return null;
  const access = await getCaseAccess(user.id, matterId);
  if (!access || !roleAllows(access.role, action)) return null;
  return { user, ...access };
}

export function attachSocket(httpServer) {
  io = new Server(httpServer, {
    cors: { origin: config.clientOrigin, credentials: true },
    serveClient: false,
  });

  io.use(async (socket, next) => {
    try {
      const cookies = cookie.parse(socket.handshake.headers.cookie || '');
      const token = cookies[SESSION_COOKIE];
      const user = await userFromToken(token);
      if (!user) return next(new Error('unauthenticated'));
      socket.data.token = token;
      socket.data.user = user;
      next();
    } catch (e) {
      next(e);
    }
  });

  io.on('connection', (socket) => {
    socket.join(`user:${socket.data.user.id}`);
    for (const h of handlers) h(io, socket);
    socket.on('error', (e) => logger.warn({ err: e?.message }, 'socket error'));
  });
  return io;
}

/**
 * Called after a member is removed or their role changes. Tells every open tab
 * of that user, and removes their sockets from the case's live rooms so no more
 * updates reach them. Reconnecting sockets must pass guardSocket again.
 */
export function notifyAccessChanged(userId, matterId, change) {
  if (!io) return;
  const room = `user:${userId}`;
  io.to(room).emit('access:changed', { matterId, ...change });
  if (change.type === 'removed') {
    for (const [, s] of io.of('/').sockets) {
      if (s.data.user?.id !== userId) continue;
      for (const r of s.rooms) {
        if (r.startsWith(`matter:${matterId}`) || (s.data.branchMatter?.[r] === matterId)) s.leave(r);
      }
    }
  }
}

/** The head is the same text but its state changed (the working copy became a fixed version). */
export function emitBranchHead(branchId, head) {
  io?.to(`branch:${branchId}`).emit('doc:head', { branchId, head });
}

/** Tells everyone viewing a branch that new text was saved. */
export function emitBranchChange(branchId, payload) {
  if (!io) return;
  io.to(`branch:${branchId}`).emit('doc:changed', { branchId, ...payload });
}
