// Measures edit-to-display latency between two users on the same branch.
//
// Method: Arjun and Nisha log in and open live connections (Socket.IO) to the
// running app, both joined to the Sahyadri agreement's main branch. Arjun sends
// an edit; we time from just before sending until Nisha's connection receives
// the saved change ("doc:changed" with the new version). The server only
// broadcasts AFTER the database transaction commits, so this covers:
// network -> access check -> MySQL transaction -> broadcast -> other user.
// (Rendering in the browser adds a few ms on top; the UI also shows the
// measured time as "Last update from … (N ms)".)
//
// Usage: npm run dev   (in another terminal), then  npm run measure:latency
//        BASE_URL=http://localhost:5173 to go through the Vite proxy (default: API on :4000)
// The edits are reverted at the end (the text is restored), but they remain in
// the version history. Run `npm run seed` afterwards for a clean start.
import { io } from 'socket.io-client';
import crypto from 'node:crypto';

const BASE = process.env.BASE_URL || `http://localhost:${process.env.PORT || 4000}`;
const N = Number(process.env.SAMPLES || 20);

async function login(email, password) {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  if (!r.ok) throw new Error(`login failed for ${email} (${r.status}). Is the app running and seeded?`);
  return r.headers.get('set-cookie').split(';')[0];
}
const getJson = async (cookie, url) => (await fetch(`${BASE}${url}`, { headers: { cookie } })).json();
const connect = (cookie) => new Promise((resolve, reject) => {
  const s = io(BASE, { extraHeaders: { cookie }, transports: ['websocket'] });
  s.on('connect', () => resolve(s));
  s.on('connect_error', reject);
});
const text = (b) => b.runs.map((r) => r.text).join('');

const arjun = await login('arjun@mehtarao.example', 'Arjun@2026');
const nisha = await login('nisha@mehtarao.example', 'Nisha@2026');
const { matters } = await getJson(arjun, '/api/matters');
const acq = matters.find((m) => m.ext_ref === 'A-ACQ-001');
const overview = await getJson(arjun, `/api/matters/${acq.id}/overview`);
const doc = overview.documents.find((d) => /acquisition agreement/i.test(d.title));
const { document } = await getJson(arjun, `/api/documents/${doc.id}`);
const branchId = document.mainBranchId;

const a = await connect(arjun);
const n = await connect(nisha);
let { head } = await a.emitWithAck('branch:join', { branchId });
await n.emitWithAck('branch:join', { branchId });
const target = head.content.blocks.find((b) => b.type === 'paragraph' && text(b).length > 20) || head.content.blocks[0];
const original = head.content.blocks.find((b) => b.blockId === target.blockId);

const samples = [];
for (let i = 0; i <= N; i++) {
  const cur = head.content.blocks.find((b) => b.blockId === target.blockId);
  const next = { ...cur, runs: [{ text: i === N ? text(original) : `${text(original)} [latency probe ${i}]` }] };
  const received = new Promise((resolve) => n.once('doc:changed', resolve));
  const t0 = performance.now();
  const ack = await a.timeout(5000).emitWithAck('doc:ops', { branchId, opId: crypto.randomUUID(), ops: [{ type: 'update', blockId: cur.blockId, base: cur, next }] });
  if (!ack.ok) throw new Error(ack.error);
  await received;
  const ms = performance.now() - t0;
  if (i < N && i > 0) samples.push(ms); // first one warms up, last one restores the text
  head = ack.result.head;
}
a.close();
n.close();

samples.sort((x, y) => x - y);
const pct = (p) => samples[Math.min(samples.length - 1, Math.floor((p / 100) * samples.length))];
const avg = samples.reduce((s, x) => s + x, 0) / samples.length;
console.log(`Edit-to-display latency, ${samples.length} samples via ${BASE}`);
console.log(`  median ${pct(50).toFixed(1)} ms · p95 ${pct(95).toFixed(1)} ms · min ${samples[0].toFixed(1)} ms · max ${samples.at(-1).toFixed(1)} ms · mean ${avg.toFixed(1)} ms`);
process.exit(0);
