// Live connection for one branch: joins the branch room (access is checked by
// the server on every join and message), sends edit batches with an
// acknowledgement, applies other people's saved changes, and tracks presence.
import { useCallback, useEffect, useRef, useState } from 'react';
import { getSocket } from '../lib/socket.js';

const ACK_TIMEOUT_MS = 10000;

export function useLiveBranch(branchId, editorRef, { onComments, onConflicts, onAi } = {}) {
  const [users, setUsers] = useState([]);
  const [connected, setConnected] = useState(false);
  const [forcedOffline, setForcedOffline] = useState(false);
  const [lastRemote, setLastRemote] = useState(null);
  const offlineRef = useRef(false);
  const onCommentsRef = useRef(onComments);
  onCommentsRef.current = onComments;
  const onConflictsRef = useRef(onConflicts);
  onConflictsRef.current = onConflicts;
  const onAiRef = useRef(onAi);
  onAiRef.current = onAi;
  const engine = () => editorRef.current?.engine();

  useEffect(() => {
    const socket = getSocket();
    let alive = true;
    const join = async () => {
      try {
        const r = await socket.timeout(ACK_TIMEOUT_MS).emitWithAck('branch:join', { branchId });
        if (!alive) return;
        if (!r.ok) {
          if (r.status === 404 || r.status === 401) engine()?.markDenied();
          return;
        }
        setUsers(r.users);
        editorRef.current?.applyServer(r.head);
        engine()?.setOnline(true);
      } catch {
        /* timeout: the reconnect handler will try again */
      }
    };
    const onConnect = () => { setConnected(true); join(); };
    const onDisconnect = () => { setConnected(false); engine()?.setOnline(false); };
    const onChanged = (msg) => {
      if (msg.branchId !== branchId) return;
      editorRef.current?.applyServer(msg.head);
      setLastRemote({ by: msg.authorName, seq: msg.seq, at: Date.now(), latencyMs: msg.sentAt ? Date.now() - msg.sentAt : null });
    };
    // Same text, but the working copy was fixed as a version (e.g. by a comment or export).
    const onHead = (msg) => { if (msg.branchId === branchId) editorRef.current?.applyServer(msg.head); };
    const onPresence = (msg) => { if (msg.branchId === branchId) setUsers(msg.users); };
    const onComments = (msg) => { if (msg.branchId === branchId) onCommentsRef.current?.(); };
    const onConflictsMsg = (msg) => { if (msg.branchId === branchId) onConflictsRef.current?.(); };
    const onAiMsg = (msg) => { if (msg.branchId === branchId) onAiRef.current?.(msg); };
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('doc:changed', onChanged);
    socket.on('doc:head', onHead);
    socket.on('presence', onPresence);
    socket.on('comments:changed', onComments);
    socket.on('conflicts:changed', onConflictsMsg);
    socket.on('ai:changed', onAiMsg);
    if (socket.connected) onConnect();
    return () => {
      alive = false;
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('doc:changed', onChanged);
      socket.off('doc:head', onHead);
      socket.off('presence', onPresence);
      socket.off('comments:changed', onComments);
      socket.off('conflicts:changed', onConflictsMsg);
      socket.off('ai:changed', onAiMsg);
      if (socket.connected) socket.emit('branch:leave', { branchId });
    };
    // editorRef is stable
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId]);

  /** Transport for SyncEngine. Throws without .status when offline (=> retry later). */
  const send = useCallback(async (batch) => {
    const socket = getSocket();
    // Not connected: the batch never left this tab (code 'not_sent'), so the engine
    // can rebuild it from the latest text. A timeout below is different: the server
    // may have saved it, so the same batch (same opId) is sent again.
    if (offlineRef.current || !socket.connected) throw Object.assign(new Error('offline'), { code: 'not_sent' });
    const r = await socket.timeout(ACK_TIMEOUT_MS).emitWithAck('doc:ops', { branchId, ...batch });
    if (!r.ok) throw Object.assign(new Error(r.error), { status: r.status });
    return r.result;
  }, [branchId]);

  const focus = useCallback((blockId) => {
    const socket = getSocket();
    if (socket.connected) socket.emit('presence:focus', { branchId, blockId });
  }, [branchId]);

  /** Demo switch: work offline (disconnects this tab) and come back online. */
  const setOffline = useCallback((off) => {
    offlineRef.current = off;
    setForcedOffline(off);
    const socket = getSocket();
    if (off) {
      socket.disconnect();
      engine()?.setOnline(false);
    } else socket.connect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { users, connected: connected && !forcedOffline, forcedOffline, setOffline, send, focus, lastRemote };
}
