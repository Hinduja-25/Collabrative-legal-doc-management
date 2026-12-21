// Task 3 live editing over Socket.IO, acting as several users at once:
// - same document + branch: one user's saved change reaches the others; presence
// - access is checked on join and on every edit (reviewer, other firm, removed user, logged out)
// - branches/documents are separate rooms
// - a resent batch (same opId) is applied once and not broadcast twice
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import crypto from 'node:crypto';
import { io as ioClient } from 'socket.io-client';
import { attachSocket } from '../src/socket.js';
import '../src/realtime.js';
import { resetDb, loginAll, app } from './helpers.js';

let ids;
let u;
let server;
let url;
const sockets = [];
const text = (b) => (b?.runs || []).map((r) => r.text).join('');

function connect(agent) {
  return new Promise((resolve, reject) => {
    const s = ioClient(url, { extraHeaders: { cookie: agent.cookie }, transports: ['websocket'], reconnection: false, forceNew: true });
    sockets.push(s);
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
}
const call = (s, ev, payload) => s.timeout(5000).emitWithAck(ev, payload);
const next = (s, ev, ms = 3000) => new Promise((resolve, reject) => {
  const t = setTimeout(() => { s.off(ev, h); reject(new Error(`no ${ev} within ${ms}ms`)); }, ms);
  function h(msg) { clearTimeout(t); s.off(ev, h); resolve(msg); }
  s.on(ev, h);
});
const none = (s, ev, ms = 600) => new Promise((resolve, reject) => {
  const h = () => { s.off(ev, h); reject(new Error(`unexpected ${ev}`)); };
  s.on(ev, h);
  setTimeout(() => { s.off(ev, h); resolve(true); }, ms);
});

beforeAll(async () => {
  ids = await resetDb();
  u = await loginAll();
  server = http.createServer(app);
  attachSocket(server);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  for (const s of sockets) s.close();
  await new Promise((r) => server.close(r));
});

const branchA = () => ids.branches['01_acquisition_agreement_v1.docx'];
const branchB = () => ids.branches['03_bilingual_client_note.docx'];
const update = (b, newText) => ({ type: 'update', blockId: b.blockId, base: b, next: { ...b, runs: [{ text: newText }] } });

describe('live editing on one branch', () => {
  let arjun;
  let nisha;
  let maya;
  let head;

  it('Arjun, Nisha and Maya join; everyone sees who is online', async () => {
    arjun = await connect(u.arjun);
    nisha = await connect(u.nisha);
    maya = await connect(u.maya);
    const j1 = await call(arjun, 'branch:join', { branchId: branchA() });
    expect(j1.ok).toBe(true);
    head = j1.head;
    await call(nisha, 'branch:join', { branchId: branchA() });
    const p = next(arjun, 'presence');
    await call(maya, 'branch:join', { branchId: branchA() });
    const presence = await p;
    expect(presence.users.map((x) => x.name).sort()).toEqual(expect.arrayContaining([expect.stringMatching(/Arjun/), expect.stringMatching(/Nisha/), expect.stringMatching(/Maya/)]));
  });

  it('Arjun’s saved change reaches Nisha and Maya (with the new version), and the edit-to-display time is measured', async () => {
    const eff = head.content.blocks.find((b) => /takes effect/.test(text(b)));
    const gotN = next(nisha, 'doc:changed');
    const gotM = next(maya, 'doc:changed');
    const t0 = Date.now();
    const ack = await call(arjun, 'doc:ops', { branchId: branchA(), opId: crypto.randomUUID(), ops: [update(eff, 'This agreement takes effect on 1 July 2027.')] });
    expect(ack.ok).toBe(true);
    expect(ack.result.status).toBe('applied');
    const [n, m] = await Promise.all([gotN, gotM]);
    const latency = Date.now() - t0;
    expect(text(n.head.content.blocks.find((b) => b.blockId === eff.blockId))).toBe('This agreement takes effect on 1 July 2027.');
    expect(n.head.seq).toBe(ack.result.seq);
    expect(m.authorName).toMatch(/Arjun/);
    expect(latency).toBeLessThan(2000);
    head = ack.result.head;
  });

  it('presence shows which paragraph someone is in', async () => {
    const p = next(nisha, 'presence');
    arjun.emit('presence:focus', { branchId: branchA(), blockId: head.content.blocks[2].blockId });
    const msg = await p;
    expect(msg.users.find((x) => /Arjun/.test(x.name)).blockId).toBe(head.content.blocks[2].blockId);
  });

  it('a resent batch (same opId, lost ack) is applied once and not broadcast twice', async () => {
    const b = head.content.blocks.find((x) => /Prepared for review/.test(text(x)));
    const batch = { branchId: branchA(), opId: crypto.randomUUID(), ops: [update(b, `${text(b)} Draft only.`)] };
    const seen = next(maya, 'doc:changed');
    const first = await call(nisha, 'doc:ops', batch);
    await seen; // the first save is broadcast once
    const quiet = none(maya, 'doc:changed');
    const again = await call(nisha, 'doc:ops', batch);
    await quiet; // the resend is not broadcast again
    expect(again.result.duplicate).toBe(true);
    expect(again.result.revisionId).toBe(first.result.revisionId);
    head = again.result.head;
    expect(text(head.content.blocks.find((x) => x.blockId === b.blockId)).match(/Draft only\./g)).toHaveLength(1);
  });

  it('Kabir (reviewer) can watch but his edits are refused', async () => {
    const kabir = await connect(u.kabir);
    expect((await call(kabir, 'branch:join', { branchId: branchA() })).ok).toBe(true);
    const r = await call(kabir, 'doc:ops', { branchId: branchA(), opId: crypto.randomUUID(), ops: [update(head.content.blocks[0], 'Kabir edit')] });
    expect(r).toMatchObject({ ok: false, status: 404 });
  });

  it('Leena (other firm) cannot join or receive live updates', async () => {
    const leena = await connect(u.leena);
    const r = await call(leena, 'branch:join', { branchId: branchA() });
    expect(r).toMatchObject({ ok: false, status: 404 });
    const quiet = none(leena, 'doc:changed');
    const b = head.content.blocks[0];
    const ack = await call(arjun, 'doc:ops', { branchId: branchA(), opId: crypto.randomUUID(), ops: [update(b, `${text(b)} (L)`)] });
    head = ack.result.head;
    await quiet;
  });

  it('another document’s room does not receive this branch’s changes', async () => {
    const other = await connect(u.arjun);
    expect((await call(other, 'branch:join', { branchId: branchB() })).ok).toBe(true);
    const quiet = none(other, 'doc:changed');
    const b = head.content.blocks[0];
    const ack = await call(nisha, 'doc:ops', { branchId: branchA(), opId: crypto.randomUUID(), ops: [update(b, `${text(b)} (B)`)] });
    head = ack.result.head;
    await quiet;
  });

  it('when Maya removes Nisha: her tab is told, live updates stop, and her edits and re-joins are refused', async () => {
    const told = next(nisha, 'access:changed');
    const res = await u.maya.delete(`/api/matters/${ids.matters['A-ACQ-001']}/members/${u.nisha.userId}`);
    expect(res.status).toBe(200);
    expect((await told).type).toBe('removed');
    const quiet = none(nisha, 'doc:changed');
    const b = head.content.blocks[0];
    const ack = await call(arjun, 'doc:ops', { branchId: branchA(), opId: crypto.randomUUID(), ops: [update(b, `${text(b)} (after removal)`)] });
    head = ack.result.head;
    await quiet;
    const r = await call(nisha, 'doc:ops', { branchId: branchA(), opId: crypto.randomUUID(), ops: [update(b, 'Nisha pending edit')] });
    expect(r).toMatchObject({ ok: false, status: 404 });
    expect((await call(nisha, 'branch:join', { branchId: branchA() })).ok).toBe(false);
  });

  it('after logout the same socket can no longer edit', async () => {
    const s = await connect(u.arjun);
    expect((await call(s, 'branch:join', { branchId: branchA() })).ok).toBe(true);
    await u.arjun.post('/api/auth/logout');
    const r = await call(s, 'doc:ops', { branchId: branchA(), opId: crypto.randomUUID(), ops: [] });
    expect(r).toMatchObject({ ok: false, status: 401 });
  });
});
