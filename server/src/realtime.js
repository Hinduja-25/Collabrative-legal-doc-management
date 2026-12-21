// Live editing over Socket.IO (Task 3).
//
// Rooms: one per branch ("branch:<id>"), so branches stay separate until merged.
// Every message is authorised again:
//   branch:join   — session valid + current READ access on the branch's case
//   doc:ops       — applyLiveOp() re-checks EDIT access inside its transaction
//   presence:focus— only for sockets that are in the room
// When access is removed, socket.js makes the user's sockets leave the rooms
// (presence updates via the adapter's leave-room event).
import { ACTIONS } from '@legal-ws/shared';
import { registerSocketHandlers } from './socket.js';
import { userFromToken } from './auth/sessions.js';
import { accessBranch } from './auth/access.js';
import { applyLiveOp } from './docs/liveEdit.js';
import { currentHead } from './routes/documents.js';
import { logger } from './lib/logger.js';

const COLORS = ['#e8590c', '#1971c2', '#2f9e44', '#9c36b5', '#c2255c', '#0c8599'];
const presence = new Map(); // room -> Map(socketId -> { userId, name, color, blockId })

function presenceList(room) {
  return [...(presence.get(room)?.values() || [])];
}

function broadcastPresence(io, room) {
  io.to(room).emit('presence', { branchId: room.slice('branch:'.length), users: presenceList(room) });
}

function errorAck(e) {
  return { ok: false, status: e?.status || 500, error: e?.status ? e.message : 'Something went wrong' };
}

let adapterHooked = false;

registerSocketHandlers((io, socket) => {
  if (!adapterHooked) {
    adapterHooked = true;
    io.of('/').adapter.on('leave-room', (room, id) => {
      const m = presence.get(room);
      if (m?.delete(id)) broadcastPresence(io, room);
    });
  }
  socket.data.branchMatter = socket.data.branchMatter || {};

  // Validates the session again (logout / expiry ends live access too).
  const currentUser = async () => {
    const user = await userFromToken(socket.data.token);
    if (!user) throw Object.assign(new Error('Not signed in'), { status: 401 });
    return user;
  };

  socket.on('branch:join', async ({ branchId } = {}, ack = () => {}) => {
    try {
      const user = await currentUser();
      const { row: branch } = await accessBranch(user.id, branchId, ACTIONS.READ);
      const room = `branch:${branch.id}`;
      socket.data.branchMatter[room] = branch.matter_id;
      await socket.join(room);
      if (!presence.has(room)) presence.set(room, new Map());
      const used = new Set(presenceList(room).map((p) => p.color));
      const color = COLORS.find((c) => !used.has(c)) || COLORS[presence.get(room).size % COLORS.length];
      presence.get(room).set(socket.id, { socketId: socket.id, userId: user.id, name: user.name, color, blockId: null });
      broadcastPresence(io, room);
      ack({ ok: true, head: await currentHead(branch.id), users: presenceList(room) });
    } catch (e) {
      ack(errorAck(e));
    }
  });

  socket.on('branch:leave', async ({ branchId } = {}, ack = () => {}) => {
    await socket.leave(`branch:${branchId}`);
    ack({ ok: true });
  });

  socket.on('presence:focus', ({ branchId, blockId } = {}) => {
    const room = `branch:${branchId}`;
    const me = presence.get(room)?.get(socket.id);
    if (!me || !socket.rooms.has(room)) return;
    me.blockId = typeof blockId === 'string' ? blockId.slice(0, 64) : null;
    broadcastPresence(io, room);
  });

  socket.on('doc:ops', async ({ branchId, opId, ops } = {}, ack = () => {}) => {
    try {
      const user = await currentUser();
      const result = await applyLiveOp(user.id, branchId, { opId, ops });
      const head = await currentHead(branchId);
      ack({ ok: true, result: { ...result, head } });
      if (!result.duplicate && result.status !== 'noop') {
        socket.to(`branch:${branchId}`).emit('doc:changed', { branchId, ...result, head, authorId: user.id, authorName: user.name, sentAt: Date.now() });
      }
      if (!result.duplicate && result.conflicts?.length) io.to(`branch:${branchId}`).emit('conflicts:changed', { branchId });
    } catch (e) {
      if (!e?.status) logger.error({ errName: e?.name }, 'doc:ops failed');
      ack(errorAck(e));
    }
  });
});
