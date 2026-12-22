// CONNECTED CHECK (assignment page 12), run as one story against the REAL
// backend process (node src/index.js), so the restarts in step 5 are real.
// Starts from the first Sahyadri agreement (01) and keeps using its saved drafts.
//
//   npm test -- connected        (from the repo root: npm test -w server -- connected)
//
// 1. Repository and editing  Arjun and Nisha edit the same draft live (presence,
//                             "Saved" only after the server commits); Leena cannot
//                             read the case's private files.
// 2. Separate drafts          Branches from a saved version change the same clause
//                             differently; Kabir comments; comment and source
//                             locations stay correct; main is untouched.
// 3. Review and merge         Conflict resolved, preview, Maya approves, a branch
//                             changes, the old approval is rejected, new preview,
//                             fresh approval, merge.
// 4. Late work and access     An AI proposal's input version changes before its late
//                             reply: it is not applied. Nisha goes offline with an unsent
//                             edit, loses access, reconnects: nothing is saved.
// 5. Recovery                 Restart after a confirmed save and after an interrupted
//                             merge: history, comments and approvals reopen; no partial merge.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import { io as ioClient } from 'socket.io-client';
import { resetDb, db } from './helpers.js';
import { startServer, httpLogin } from './serverProcess.js';
import { TEST_PASSWORDS } from '../src/seed/seed.js';

const LOGIN = {
  maya: ['maya@mehtarao.example', 'A-PARTNER'],
  arjun: ['arjun@mehtarao.example', 'A-EDITOR-1'],
  nisha: ['nisha@mehtarao.example', 'A-EDITOR-2'],
  kabir: ['kabir@reviewer.example', 'A-REVIEWER'],
  leena: ['leena@iyermenon.example', 'B-MEMBER'],
};
const text = (b) => (b?.runs || []).map((r) => r.text).join('');
const find = (blocks, re) => blocks.find((b) => re.test(text(b)));

let ids;
let srv;
let u = {};
const sockets = [];
const docId = () => ids.documents['01_acquisition_agreement_v1.docx'];
const main = () => ids.branches['01_acquisition_agreement_v1.docx'];
const matter = () => ids.matters['A-ACQ-001'];

async function loginEveryone() {
  u = {};
  for (const [who, [email, ref]] of Object.entries(LOGIN)) u[who] = await httpLogin(srv.base, email, TEST_PASSWORDS[ref]);
}
const head = async (branchId) => (await u.maya.get(`/branches/${branchId}`)).body.head;
async function setText(who, branchId, re, fn) {
  const h = await head(branchId);
  const b = find(h.content.blocks, re);
  const r = await u[who].post(`/branches/${branchId}/ops`, { opId: crypto.randomUUID(), ops: [{ type: 'update', blockId: b.blockId, base: b, next: { ...b, runs: [{ text: fn(text(b)) }] } }] });
  expect(r.status).toBe(200);
  return r.body;
}

function connect(who) {
  return new Promise((resolve, reject) => {
    const s = ioClient(srv.base, { extraHeaders: { cookie: u[who].cookie }, transports: ['websocket'], reconnection: false, forceNew: true });
    sockets.push(s);
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
}
const call = (s, ev, payload) => s.timeout(5000).emitWithAck(ev, payload);
const next = (s, ev, ms = 4000) => new Promise((resolve, reject) => {
  const t = setTimeout(() => { s.off(ev, h); reject(new Error(`no ${ev} within ${ms}ms`)); }, ms);
  function h(msg) { clearTimeout(t); s.off(ev, h); resolve(msg); }
  s.on(ev, h);
});

beforeAll(async () => {
  ids = await resetDb();
  srv = await startServer();
  await loginEveryone();
}, 60000);

afterAll(async () => {
  for (const s of sockets) s.close();
  await srv?.kill();
});

// Shared through the story
let start; // the saved version both drafts start from
let arjunBranch;
let nishaBranch;
let kabirCommentId;
let rid; // review: Nisha's draft into main
let oldApproval;
let mergedRevisionId;

describe('1. Repository and editing', () => {
  it('Arjun and Nisha edit the same draft live: presence, and "Saved" only after the server confirms', async () => {
    const arjun = await connect('arjun');
    const nisha = await connect('nisha');
    expect((await call(arjun, 'branch:join', { branchId: main() })).ok).toBe(true);
    const presence = next(arjun, 'presence');
    const joined = await call(nisha, 'branch:join', { branchId: main() });
    expect(joined.ok).toBe(true);
    expect((await presence).users.map((x) => x.name).sort()).toEqual(['Arjun Rao', 'Nisha Verma']);

    // Arjun edits; his ack ("Saved") carries the committed version; Nisha receives it.
    const h = joined.head;
    const b = find(h.content.blocks, /takes effect/);
    const changed = next(nisha, 'doc:changed');
    const ack = await call(arjun, 'doc:ops', { branchId: main(), opId: crypto.randomUUID(), ops: [{ type: 'update', blockId: b.blockId, base: b, next: { ...b, runs: [{ text: `${text(b)} ` }] } }] });
    expect(ack).toMatchObject({ ok: true, result: { status: 'applied' } });
    expect(ack.result.head.seq).toBe(h.seq + 1);
    const seen = await changed;
    expect(seen).toMatchObject({ branchId: main(), authorName: 'Arjun Rao' });
    expect(seen.head.seq).toBe(ack.result.head.seq);
    // ...and it is really in the database (committed), not just in memory.
    const row = await db('branches').where({ id: main() }).first();
    expect(row.head_revision_id).toBe(ack.result.head.id);

    // Nisha edits another paragraph on the same branch; Arjun receives it.
    const conf = find(ack.result.head.content.blocks, /^Each party shall protect/);
    const back = next(arjun, 'doc:changed');
    const ack2 = await call(nisha, 'doc:ops', { branchId: main(), opId: crypto.randomUUID(), ops: [{ type: 'update', blockId: conf.blockId, base: conf, next: { ...conf, runs: [{ text: text(conf) }, { text: ' (checked)', italic: true }] } }] });
    expect(ack2.ok).toBe(true);
    expect((await back).authorName).toBe('Nisha Verma');
    arjun.close();
    nisha.close();
  });

  it('Leena (another firm) cannot read the case or its private files — by id, preview, download, search or live room', async () => {
    const file01 = ids.files['01_acquisition_agreement_v1.docx'];
    expect((await u.leena.get('/matters')).body.matters.map((m) => m.id)).not.toContain(matter());
    for (const url of [`/matters/${matter()}/overview`, `/documents/${docId()}`, `/branches/${main()}`, `/files/${file01}`, `/files/${file01}/preview`, `/files/${file01}/download`]) {
      const r = await u.leena.get(url);
      expect(r.status, url).toBe(404);
      expect(r.body).toEqual({ error: 'Not found' });
    }
    expect((await u.leena.get('/search?q=Sahyadri')).body.results).toEqual([]);
    const s = await connect('leena');
    expect((await call(s, 'branch:join', { branchId: main() })).ok).toBe(false);
    s.close();
  });
});

describe('2. Separate drafts', () => {
  it('both drafts branch from one saved version and change the same clause differently; main is untouched', async () => {
    // The review table's values are read from the draft and cite it.
    expect((await u.arjun.post(`/branches/${main()}/findings`)).status).toBe(201);

    start = (await u.arjun.post(`/branches/${main()}/checkpoints`, { note: 'Agreed starting draft' })).body;
    expect(start.revisionId).toBeTruthy();
    arjunBranch = (await u.arjun.post(`/revisions/${start.revisionId}/branches`, { name: 'arjun-cap' })).body.branchId;
    nishaBranch = (await u.nisha.post(`/revisions/${start.revisionId}/branches`, { name: 'nisha-cap-notice' })).body.branchId;

    await setText('arjun', arjunBranch, /aggregate liability/, (t) => t.replace('INR 3,000,000', 'INR 4,000,000'));
    await setText('nisha', nishaBranch, /aggregate liability/, (t) => t.replace('INR 3,000,000', 'INR 5,000,000'));

    expect(text(find((await head(arjunBranch)).content.blocks, /aggregate liability/))).toContain('INR 4,000,000');
    expect(text(find((await head(nishaBranch)).content.blocks, /aggregate liability/))).toContain('INR 5,000,000');
    expect(text(find((await head(main())).content.blocks, /aggregate liability/))).toContain('INR 3,000,000');
  });

  it('Kabir comments on Nisha’s cap wording; the comment and the source references keep their locations', async () => {
    const h = await head(nishaBranch);
    const cap = find(h.content.blocks, /aggregate liability/);
    const t = text(cap);
    const quote = 'INR 5,000,000';
    const c = await u.kabir.post(`/branches/${nishaBranch}/comments`, { blockId: cap.blockId, start: t.indexOf(quote), end: t.indexOf(quote) + quote.length, quote, body: 'Has the client agreed to 5,000,000?' });
    expect(c.status).toBe(201);
    kabirCommentId = c.body.comment.id;
    expect(c.body.comment).toMatchObject({ target: 'passage', blockId: cap.blockId, branchId: nishaBranch, revisionId: h.id, anchorState: 'ok', quote });

    // Nisha edits elsewhere in the draft: the comment stays on the same words.
    await setText('nisha', nishaBranch, /takes effect/, (x) => `${x} `);
    const list = (await u.kabir.get(`/branches/${nishaBranch}/comments`)).body.comments;
    expect(list.find((x) => x.id === kabirCommentId)).toMatchObject({ blockId: cap.blockId, anchorState: 'ok' });

    // Main's citations still point at main's own paragraphs, unchanged.
    const refs = (await u.arjun.get(`/branches/${main()}/references`)).body.citations;
    expect(refs.length).toBeGreaterThan(0);
    expect(refs.filter((r) => r.source.type === 'draft').every((r) => r.source.state === 'valid')).toBe(true);
    // The source-file values still open the exact sentence of file 01, version 1.
    const file01 = ids.files['01_acquisition_agreement_v1.docx'];
    const table = (await u.arjun.get(`/matters/${matter()}/review-table?files=${file01}`)).body;
    const cite = table.fields.find((f) => f.field === 'liability_cap').values[0].citations[0];
    expect(cite).toMatchObject({ sentence: expect.stringContaining('INR 3,000,000') });
    expect(cite.source).toMatchObject({ type: 'file', fileId: file01, sourceId: 'SRC-AGREEMENT', sourceRevision: 1, state: 'current' });
    const paras = (await u.arjun.get(`/files/${file01}/paragraphs`)).body.paragraphs;
    expect(paras.find((x) => x.idx === cite.source.paragraphIdx).text).toContain(cite.sentence);
  });
});

describe('3. Review and merge', () => {
  let pv;
  const resolveCap = async (who, preview) => {
    const item = preview.items.find((i) => i.kind === 'conflict_edit');
    const r = await u[who].post(`/previews/${preview.id}/resolve`, { blockId: item.blockId, choice: 'custom', text: 'The Seller’s aggregate liability under this agreement shall not exceed INR 4,000,000.', reason: 'Client approved 4,000,000 on 19 June' });
    expect(r.status).toBe(200);
    return r.body.preview;
  };

  it('Arjun’s draft is merged into main first (no conflict)', async () => {
    const r = (await u.arjun.post(`/documents/${docId()}/reviews`, { sourceBranchId: arjunBranch, targetBranchId: main(), title: 'Cap 4,000,000' })).body.id;
    const p = (await u.arjun.post(`/reviews/${r}/previews`, {})).body.preview;
    expect(p.unresolved).toBe(0);
    const a = (await u.maya.post(`/reviews/${r}/approve`, { previewId: p.id })).body;
    expect((await u.maya.post(`/reviews/${r}/merge`, { approvalId: a.approvalId })).status).toBe(201);
  });

  it('Nisha’s draft: the cap conflict is resolved with a reason, Kabir’s open comment is recorded, Maya approves', async () => {
    rid = (await u.nisha.post(`/documents/${docId()}/reviews`, { sourceBranchId: nishaBranch, targetBranchId: main(), title: 'Cap 5,000,000' })).body.id;
    pv = (await u.arjun.post(`/reviews/${rid}/previews`, {})).body.preview;
    expect(pv.base.id).toBe(start.revisionId); // the shared starting version used
    const cap = pv.items.find((i) => i.kind === 'conflict_edit');
    expect(text(cap.left)).toContain('INR 4,000,000');
    expect(text(cap.right)).toContain('INR 5,000,000');
    expect((await u.maya.post(`/reviews/${rid}/approve`, { previewId: pv.id })).status).toBe(409); // unresolved
    pv = await resolveCap('arjun', pv);
    const res = pv.items.find((i) => i.blockId === cap.blockId).resolution;
    expect(res).toMatchObject({ choice: 'custom', reason: 'Client approved 4,000,000 on 19 June' });
    expect(res.openComments.map((c) => c.body)).toContain('Has the client agreed to 5,000,000?');
    expect((await u.arjun.post(`/reviews/${rid}/approve`, { previewId: pv.id })).status).toBe(404); // editors cannot approve
    const a = (await u.maya.post(`/reviews/${rid}/approve`, { previewId: pv.id })).body;
    oldApproval = a.approvalId;
    expect(a.review.state).toBe('approved');
  });

  it('Nisha changes her branch before the merge: the old approval is rejected and kept in history', async () => {
    await setText('nisha', nishaBranch, /^Each party shall protect/, (t) => `${t} This duty survives termination.`);
    const m = await u.maya.post(`/reviews/${rid}/merge`, { approvalId: oldApproval });
    expect(m.status).toBe(409);
    expect(m.body.error).toMatch(/no longer valid|outdated/);
    const d = (await u.maya.get(`/reviews/${rid}`)).body;
    expect(d.review.state).toBe('in_review');
    expect(d.approvals.find((x) => x.id === oldApproval)).toMatchObject({ status: 'superseded', reason: expect.stringMatching(/changed after approval/) });
    expect(text(find((await head(main())).content.blocks, /^Each party shall protect/))).not.toContain('survives termination');
  });

  it('new preview, conflict resolved again, fresh approval, merge', async () => {
    pv = (await u.arjun.post(`/reviews/${rid}/previews`, {})).body.preview;
    pv = await resolveCap('arjun', pv);
    const a = (await u.maya.post(`/reviews/${rid}/approve`, { previewId: pv.id })).body;
    expect(a.approvalId).not.toBe(oldApproval);
    const m = await u.maya.post(`/reviews/${rid}/merge`, { approvalId: a.approvalId });
    expect(m.status).toBe(201);
    expect(m.body.review.state).toBe('merged');
    const h = await head(main());
    mergedRevisionId = h.id;
    expect(text(find(h.content.blocks, /aggregate liability/))).toContain('INR 4,000,000');
    expect(text(find(h.content.blocks, /^Each party shall protect/))).toContain('survives termination');
  });
});

describe('4. Late work and access', () => {
  it('an AI proposal whose input version changed before its late reply is not applied', async () => {
    // On its own branch from the merged version, so main stays as merged for step 5.
    const br = (await u.arjun.post(`/revisions/${mergedRevisionId}/branches`, { name: 'ai-late' })).body.branchId;
    const h = await head(br);
    const b = find(h.content.blocks, /^Each party shall protect/);
    const phrase = 'Each party shall protect confidential transaction information';
    const r = await u.arjun.post(`/branches/${br}/ai-requests`, {
      blockId: b.blockId, start: 0, end: phrase.length, selectionText: phrase,
      instruction: 'Make this clearer without changing its meaning.', scenario: 'DELAYED_RESULT',
    });
    expect(r.status).toBe(201);
    let req;
    for (let i = 0; i < 100 && !req?.waitingForDelivery; i++) {
      req = (await u.arjun.get(`/branches/${br}/ai-requests`)).body.requests.find((x) => x.id === r.body.id);
      if (!req?.waitingForDelivery) await new Promise((ok) => setTimeout(ok, 30));
    }
    expect(req).toMatchObject({ state: 'running', inputSeq: h.seq });
    // The input version changes: Nisha edits the same sentence and it is saved.
    await setText('nisha', br, /^Each party shall protect/, (t) => t.replace('three years', 'five years'));
    const newer = await head(br);
    // The late reply arrives, and Arjun tries to apply it.
    expect((await u.arjun.post(`/ai/attempts/${req.attempts[0].id}/deliver`)).body.outcome).toBe('proposal');
    const p = (await u.arjun.get(`/branches/${br}/ai-requests`)).body.requests.find((x) => x.id === r.body.id).proposal;
    expect(p.safeToApply).toBe(false);
    const a = await u.arjun.post(`/ai-proposals/${p.id}/accept`);
    expect(a.status).toBe(409);
    expect(a.body.error).toMatch(/paragraph changed after this request/);
    expect((await head(br)).id).toBe(newer.id);
    expect(text(find((await head(br)).content.blocks, /^Each party shall protect/))).toContain('five years');
  });

  it('Nisha goes offline with an unsent edit; Maya removes her; on reconnect nothing is saved and nothing is readable', async () => {
    const s = await connect('nisha');
    const joined = await call(s, 'branch:join', { branchId: main() });
    expect(joined.ok).toBe(true);
    const cap = find(joined.head.content.blocks, /aggregate liability/);
    s.close(); // offline: the edit below is "typed" but not sent
    const unsent = { branchId: main(), opId: crypto.randomUUID(), ops: [{ type: 'update', blockId: cap.blockId, base: cap, next: { ...cap, runs: [{ text: text(cap).replace('INR 4,000,000', 'INR 9,000,000') }] } }] };

    expect((await u.maya.del(`/matters/${matter()}/members/${(await u.nisha.get('/auth/me')).body.user.id}`)).status).toBe(200);

    // Reconnect with the same (old) login: the backend re-checks access.
    const again = await connect('nisha');
    expect((await call(again, 'branch:join', { branchId: main() })).ok).toBe(false);
    const sent = await call(again, 'doc:ops', unsent);
    expect(sent).toMatchObject({ ok: false, status: 404 });
    expect((await u.nisha.post(`/branches/${main()}/ops`, { opId: unsent.opId, ops: unsent.ops })).status).toBe(404);
    expect((await u.nisha.get(`/branches/${main()}`)).status).toBe(404);
    expect((await head(main())).id).toBe(mergedRevisionId); // nothing saved
    again.close();
  });
});

describe('5. Recovery', () => {
  it('after a hard restart, the confirmed merge, history, comments and approvals reopen', async () => {
    await srv.kill();
    srv = await startServer();
    await loginEveryone();
    expect((await head(main())).id).toBe(mergedRevisionId);
    const versions = (await u.maya.get(`/documents/${docId()}/history`)).body.versions;
    expect(versions.filter((v) => v.kind === 'merge')).toHaveLength(2);
    expect(versions.find((v) => v.id === mergedRevisionId)).toMatchObject({ kind: 'merge', parent1Seq: expect.any(Number), parent2Seq: expect.any(Number) });
    expect(versions.find((v) => v.id === start.revisionId)).toMatchObject({ note: 'Agreed starting draft' });
    const d = (await u.maya.get(`/reviews/${rid}`)).body;
    expect(d.approvals.map((a) => a.status).sort()).toEqual(['superseded', 'used']);
    const comments = (await u.kabir.get(`/branches/${main()}/comments`)).body.comments;
    expect(comments.find((c) => c.body === 'Has the client agreed to 5,000,000?')).toBeTruthy(); // carried over by the merge
  }, 60000);

  it('a merge interrupted mid-save leaves the intact pre-merge state; merging again completes once', async () => {
    const h = await head(main());
    const br = (await u.arjun.post(`/revisions/${h.id}/branches`, { name: 'arjun-date' })).body.branchId;
    await setText('arjun', br, /takes effect/, (t) => t.replace('15 June 2027', '1 July 2027'));
    const r = (await u.arjun.post(`/documents/${docId()}/reviews`, { sourceBranchId: br, targetBranchId: main(), title: 'Effective date' })).body.id;
    const p = (await u.arjun.post(`/reviews/${r}/previews`, {})).body.preview;
    expect(p.base.id).toBe(h.id); // the later merge uses the newer shared version
    const approvalId = (await u.maya.post(`/reviews/${r}/approve`, { previewId: p.id })).body.approvalId;
    const mergesBefore = (await db('merges').count({ n: '*' }))[0].n;

    // The backend dies after moving the head, before COMMIT.
    await srv.kill();
    srv = await startServer({ FAIL_MERGE_AT: 'after_head' });
    await loginEveryone();
    const crashed = await u.maya.post(`/reviews/${r}/merge`, { approvalId }).catch((e) => ({ error: e }));
    expect(crashed.error || crashed.status >= 500).toBeTruthy();
    expect(await srv.exited()).toBe(70);

    srv = await startServer();
    await loginEveryone();
    expect((await head(main())).id).toBe(h.id); // intact earlier state
    expect((await db('merges').count({ n: '*' }))[0].n).toBe(mergesBefore); // no partial merge
    const d = (await u.maya.get(`/reviews/${r}`)).body;
    expect(d.review.state).toBe('approved');
    expect(d.approvals[0].status).toBe('valid');

    const m = await u.maya.post(`/reviews/${r}/merge`, { approvalId });
    expect(m.status).toBe(201);
    expect((await u.maya.post(`/reviews/${r}/merge`, { approvalId })).body.duplicate).toBe(true); // sent twice: once
    expect(text(find((await head(main())).content.blocks, /takes effect/))).toContain('1 July 2027');
  }, 90000);
});
