// Task 4.2/4.3: three-way merge, review, approval bound to exact versions,
// all-or-nothing merge, idempotency, and the next merge using a newer base.
//
// Story (from the assignment): both branches start from the same saved draft.
//   Arjun: effective date 15 June -> 1 July 2027, cap INR 3,000,000 -> 4,000,000
//   Nisha: adds a 30-day notice clause, cap -> INR 5,000,000
// Arjun's branch is merged into main first; then Nisha's branch is merged:
// date = Arjun's, notice = Nisha's, cap = conflict for a lawyer to resolve.
import { describe, it, expect, beforeAll } from 'vitest';
import crypto from 'node:crypto';
import { resetDb, loginAll, db } from './helpers.js';
import { insertRevision, getRevision } from '../src/docs/revisions.js';
import { mergeWithApproval } from '../src/docs/review.js';
import { importDocx } from '../src/files/importDocx.js';

let ids;
let u;
const text = (b) => (b?.runs || []).map((r) => r.text).join('');
const docId = () => ids.documents['01_acquisition_agreement_v1.docx'];
const main = () => ids.branches['01_acquisition_agreement_v1.docx'];
const head = async (branchId) => (await u.maya.get(`/branches/${branchId}`)).body.head;
const find = (blocks, re) => blocks.find((b) => re.test(text(b)));
const ops = (who, branchId, list) => u[who].post(`/branches/${branchId}/ops`).send({ opId: crypto.randomUUID(), ops: list });
async function setText(who, branchId, re, fn) {
  const h = await head(branchId);
  const b = find(h.content.blocks, re);
  return ops(who, branchId, [{ type: 'update', blockId: b.blockId, base: b, next: { ...b, runs: [{ text: fn(text(b)) }] } }]);
}
const binary = (res, cb) => {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

let start; // the shared starting version
let arjunBranch;
let nishaBranch;

async function openReview(who, sourceBranchId, title) {
  const r = await u[who].post(`/documents/${docId()}/reviews`).send({ sourceBranchId, targetBranchId: main(), title });
  expect(r.status).toBe(201);
  return r.body.id;
}
const preview = async (who, reviewId) => u[who].post(`/reviews/${reviewId}/previews`).send({});
const details = async (reviewId, who = 'maya') => (await u[who].get(`/reviews/${reviewId}`)).body;

beforeAll(async () => {
  ids = await resetDb();
  u = await loginAll();
  start = (await u.arjun.post(`/branches/${main()}/checkpoints`).send({ note: 'Starting copy for both drafts' })).body;
  arjunBranch = (await u.arjun.post(`/revisions/${start.revisionId}/branches`).send({ name: 'arjun-date-cap' })).body.branchId;
  nishaBranch = (await u.nisha.post(`/revisions/${start.revisionId}/branches`).send({ name: 'nisha-notice' })).body.branchId;

  await setText('arjun', arjunBranch, /takes effect/, (t) => t.replace('15 June 2027', '1 July 2027'));
  await setText('arjun', arjunBranch, /aggregate liability/, (t) => t.replace('INR 3,000,000', 'INR 4,000,000'));

  const nh = await head(nishaBranch);
  const conf = find(nh.content.blocks, /^Each party shall protect/);
  await ops('nisha', nishaBranch, [
    { type: 'insert', afterBlockId: conf.blockId, block: { blockId: 'b_notice_heading', type: 'heading', level: 2, runs: [{ text: '4. Notice period' }] } },
    { type: 'insert', afterBlockId: 'b_notice_heading', block: { blockId: 'b_notice_para', type: 'paragraph', runs: [{ text: 'Either party must give 30 days written notice (proposed).' }] } },
  ]);
  await setText('nisha', nishaBranch, /aggregate liability/, (t) => t.replace('INR 3,000,000', 'INR 5,000,000'));
});

describe('first merge: Arjun’s draft into main (no conflicts)', () => {
  it('review -> preview -> approve -> merge', async () => {
    const rid = await openReview('arjun', arjunBranch, 'Effective date and cap');
    const p = await preview('arjun', rid);
    expect(p.status).toBe(201);
    expect(p.body.preview.base.id).toBe(start.revisionId);
    expect(p.body.preview.unresolved).toBe(0);
    const a = await u.maya.post(`/reviews/${rid}/approve`).send({ previewId: p.body.preview.id });
    expect(a.status).toBe(201);
    const m = await u.maya.post(`/reviews/${rid}/merge`).send({ approvalId: a.body.approvalId });
    expect(m.status).toBe(201);
    expect(m.body.review.state).toBe('merged');
    const h = await head(main());
    expect(text(find(h.content.blocks, /takes effect/))).toContain('1 July 2027');
  });
});

describe('second merge: Nisha’s draft into main', () => {
  let rid;
  let pv;

  it('editors and reviewers cannot approve or merge; reviewers cannot prepare a preview', async () => {
    rid = await openReview('nisha', nishaBranch, 'Notice clause and cap');
    expect((await preview('kabir', rid)).status).toBe(404);
    expect((await u.leena.get(`/reviews/${rid}`)).status).toBe(404);
  });

  it('the preview finds the shared starting copy again and compares clause by clause', async () => {
    const p = await preview('arjun', rid);
    pv = p.body.preview;
    expect(pv.base).toMatchObject({ id: start.revisionId, note: 'Starting copy for both drafts' });
    const byText = (re) => pv.items.find((i) => re.test(text(i.result || i.left || i.right || i.base)));
    expect(byText(/takes effect/)).toMatchObject({ kind: 'left', label: '1. Effective date' }); // keep Arjun's date
    expect(pv.items.find((i) => i.blockId === 'b_notice_para')).toMatchObject({ kind: 'added_right', label: '4. Notice period' });
    const cap = byText(/aggregate liability/);
    expect(cap).toMatchObject({ kind: 'conflict_edit', conflict: true, label: '2. Liability cap' });
    expect(text(cap.left)).toContain('INR 4,000,000');
    expect(text(cap.right)).toContain('INR 5,000,000');
    expect(text(cap.base)).toContain('INR 3,000,000');
    expect(pv.combined).toBeNull();
    expect(pv.unresolved).toBe(1);
  });

  it('cannot be approved while a conflict is open; editors can never approve', async () => {
    expect((await u.maya.post(`/reviews/${rid}/approve`).send({ previewId: pv.id })).status).toBe(409);
    expect((await u.arjun.post(`/reviews/${rid}/approve`).send({ previewId: pv.id })).status).toBe(404);
  });

  it('Kabir comments on the cap clause; the lawyer’s decision records the wording, the reason and the open comments', async () => {
    const mh = await head(main());
    const cap = find(mh.content.blocks, /aggregate liability/);
    await u.kabir.post(`/branches/${main()}/comments`).send({ blockId: cap.blockId, body: 'Which cap did the client approve?' });
    await u.kabir.post(`/reviews/${rid}/comments`).send({ body: 'Notice clause looks fine.' });
    const p = await preview('arjun', rid); // fresh preview includes the comment
    pv = p.body.preview;
    const item = pv.items.find((i) => i.kind === 'conflict_edit');
    expect(item.openComments.map((c) => c.body)).toContain('Which cap did the client approve?');
    const r = await u.arjun.post(`/previews/${pv.id}/resolve`).send({ blockId: item.blockId, choice: 'custom', text: 'The Seller’s aggregate liability under this agreement shall not exceed INR 4,000,000.', reason: 'Client instruction of 19 June (requested amendments)' });
    expect(r.status).toBe(200);
    pv = r.body.preview;
    const res = pv.items.find((i) => i.blockId === item.blockId).resolution;
    expect(res).toMatchObject({ choice: 'custom', reason: 'Client instruction of 19 June (requested amendments)', resolvedBy: expect.stringMatching(/Arjun/) });
    expect(res.openComments.map((c) => c.body)).toContain('Which cap did the client approve?');
    expect(pv.unresolved).toBe(0);
    expect(pv.combined.blocks.map(text)).toEqual(expect.arrayContaining([expect.stringContaining('1 July 2027'), '4. Notice period', expect.stringContaining('INR 4,000,000')]));
  });

  let oldApproval;
  it('Maya approves: the approval records both branch versions, the base and the combined text', async () => {
    const a = await u.maya.post(`/reviews/${rid}/approve`).send({ previewId: pv.id });
    expect(a.status).toBe(201);
    oldApproval = a.body.approvalId;
    const ap = a.body.approvals.find((x) => x.id === oldApproval);
    expect(ap).toMatchObject({ status: 'valid', leftSeq: pv.left.seq, rightSeq: pv.right.seq, baseSeq: pv.base.seq, combinedHash: pv.combinedHash });
    expect(a.body.review.state).toBe('approved');
    // approving twice does not create a second approval
    const again = await u.maya.post(`/reviews/${rid}/approve`).send({ previewId: pv.id });
    expect(again.body.approvalId).toBe(oldApproval);
    expect(again.body.duplicate).toBe(true);
  });

  it('a branch changes after approval: the old approval is rejected and kept in history', async () => {
    await setText('nisha', nishaBranch, /30 days written notice/, (t) => t.replace('30 days', 'thirty (30) days'));
    let d = await details(rid);
    expect(d.review.state).toBe('in_review');
    expect(d.approvals.find((x) => x.id === oldApproval)).toMatchObject({ status: 'superseded', reason: expect.stringMatching(/nisha-notice.*changed after approval/) });
    expect(d.preview.stale).toBe(true);
    const m = await u.maya.post(`/reviews/${rid}/merge`).send({ approvalId: oldApproval });
    expect(m.status).toBe(409);
    expect(m.body.error).toMatch(/no longer valid/);
    expect((await u.maya.post(`/reviews/${rid}/approve`).send({ previewId: pv.id })).status).toBe(409); // stale preview
    d = await details(rid);
    expect((await head(main())).content.blocks.some((b) => b.blockId === 'b_notice_para')).toBe(false);
  });

  it('changing the combined wording after approval also invalidates it', async () => {
    let p = (await preview('arjun', rid)).body.preview;
    const item = p.items.find((i) => i.kind === 'conflict_edit');
    p = (await u.arjun.post(`/previews/${p.id}/resolve`).send({ blockId: item.blockId, choice: 'left', reason: 'Keep main' })).body.preview;
    const a = await u.maya.post(`/reviews/${rid}/approve`).send({ previewId: p.id });
    const ap2 = a.body.approvalId;
    await u.arjun.post(`/previews/${p.id}/resolve`).send({ blockId: item.blockId, choice: 'right', reason: 'Actually take Nisha' });
    const d = await details(rid);
    expect(d.approvals.find((x) => x.id === ap2)).toMatchObject({ status: 'superseded', reason: 'The combined wording changed after approval' });
    expect((await u.maya.post(`/reviews/${rid}/merge`).send({ approvalId: ap2 })).status).toBe(409);
  });

  let finalApproval;
  it('a crash in the middle of the merge leaves the earlier state intact', async () => {
    let p = (await preview('arjun', rid)).body.preview;
    const item = p.items.find((i) => i.kind === 'conflict_edit');
    p = (await u.arjun.post(`/previews/${p.id}/resolve`).send({ blockId: item.blockId, choice: 'custom', text: 'The Seller’s aggregate liability under this agreement shall not exceed INR 4,000,000.', reason: 'Client instruction' })).body.preview;
    pv = p;
    finalApproval = (await u.maya.post(`/reviews/${rid}/approve`).send({ previewId: p.id })).body.approvalId;
    const before = await head(main());
    for (const step of ['after_revision', 'after_head', 'after_review', 'before_commit']) {
      await expect(mergeWithApproval({ userId: u.maya.userId, reviewId: rid, approvalId: finalApproval }, { failAt: step })).rejects.toThrow(/simulated failure/);
      expect((await head(main())).id).toBe(before.id);
      expect(await db('merges').where({ review_request_id: rid }).first()).toBeUndefined();
      const d = await details(rid);
      expect(d.review.state).toBe('approved');
      expect(d.approvals.find((x) => x.id === finalApproval).status).toBe('valid');
    }
  });

  it('merge sent twice at once is applied once; the merged version records both drafts', async () => {
    const [m1, m2] = await Promise.all([
      u.maya.post(`/reviews/${rid}/merge`).send({ approvalId: finalApproval }),
      u.maya.post(`/reviews/${rid}/merge`).send({ approvalId: finalApproval }),
    ]);
    expect([m1.status, m2.status].sort()).toEqual([200, 201]);
    expect(m1.body.mergeId).toBe(m2.body.mergeId);
    expect(await db('merges').where({ review_request_id: rid }).count({ n: '*' }).first()).toEqual({ n: 1 });
    const merged = await getRevision(m1.body.resultRevisionId);
    expect(merged.kind).toBe('merge');
    expect(merged.parent1_id).toBe(pv.left.id);
    expect(merged.parent2_id).toBe(pv.right.id);
    const d = await details(rid);
    expect(d.review.state).toBe('merged');
    expect(d.approvals.find((x) => x.id === finalApproval).status).toBe('used');
    expect(d.merges[0]).toMatchObject({ approvalId: finalApproval, baseSeq: start.seq });
    const blocks = (await head(main())).content.blocks;
    expect(text(find(blocks, /takes effect/))).toContain('1 July 2027');
    expect(text(find(blocks, /aggregate liability/))).toContain('INR 4,000,000');
    expect(blocks.some((b) => b.blockId === 'b_notice_para')).toBe(true);
  });

  it('the exact approved version can be exported as Word', async () => {
    const d = await details(rid);
    const exp = await u.maya.get(`/revisions/${d.merges[0].resultRevisionId}/export.docx`).buffer(true).parse(binary);
    const back = (await importDocx(exp.body)).content.blocks;
    expect(back.map(text)).toEqual(pv.combined.blocks.map(text));
  });

  it('the merged branch cannot be requested again until it has a new change', async () => {
    const request = () => u.nisha.post(`/documents/${docId()}/reviews`).send({ sourceBranchId: nishaBranch, targetBranchId: main(), title: 'again' });
    const status = async () => (await u.nisha.get(`/documents/${docId()}/reviews?source=${nishaBranch}`)).body.nothingToMerge;
    const before = (await db('review_requests').count({ n: '*' }).first()).n;
    const r = await request();
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ reason: 'already_merged', error: expect.stringMatching(/already merged into “main”/) });
    // "Save version" repeats the same text: still nothing new
    await u.nisha.post(`/branches/${nishaBranch}/checkpoints`).send({ note: 'Same text' });
    expect((await request()).body.reason).toBe('already_merged');
    expect((await db('review_requests').count({ n: '*' }).first()).n).toBe(before);
    expect(await status()).toEqual({ [main()]: 'merged' }); // Arjun's branch does not have Nisha's changes
  });

  it('a new branch without edits has nothing to merge', async () => {
    const h = await head(main());
    const br = (await u.arjun.post(`/revisions/${h.id}/branches`).send({ name: 'unedited' })).body.branchId;
    const r = await u.arjun.post(`/documents/${docId()}/reviews`).send({ sourceBranchId: br, targetBranchId: main(), title: 'empty' });
    expect(r.status).toBe(409);
    expect(r.body.reason).toBe('no_changes');
    const other = (await u.leena.get(`/documents/${docId()}/reviews?source=${br}`));
    expect(other.status).toBe(404);
  });

  it('a later merge finds a NEWER shared starting version, so old changes are not applied twice', async () => {
    await setText('nisha', nishaBranch, /30 days written notice|thirty \(30\) days/, (t) => `${t} Notice must be in writing.`);
    const rid2 = await openReview('nisha', nishaBranch, 'Notice wording follow-up');
    const p = (await preview('arjun', rid2)).body.preview;
    expect(p.base.id).not.toBe(start.revisionId);
    expect(p.base.seq).toBeGreaterThan(start.seq);
    expect(p.base.id).toBe(pv.right.id); // Nisha's version that was merged last time
    expect((await u.nisha.get(`/documents/${docId()}/reviews?source=${nishaBranch}`)).body.nothingToMerge).toEqual({});
    expect(p.items.filter((i) => i.conflict)).toHaveLength(0); // the cap conflict does not come back
    expect(p.items.find((i) => i.blockId === 'b_notice_para').kind).toBe('right');
  });
});

describe('moved and deleted clauses (including a deleted clause with a comment)', () => {
  it('a move on one side and a deletion of a commented clause on the other', async () => {
    const base = await head(main());
    const s = (await u.arjun.post(`/branches/${main()}/checkpoints`).send({ note: 'base for move/delete' })).body;
    const br = (await u.arjun.post(`/revisions/${s.revisionId}/branches`).send({ name: 'cleanup' })).body.branchId;
    const prepared = find(base.content.blocks, /Prepared for review/);
    await u.kabir.post(`/branches/${main()}/comments`).send({ blockId: prepared.blockId, body: 'Keep this note until signing.' });
    // source branch deletes the commented paragraph
    const bh = await head(br);
    const del = find(bh.content.blocks, /Prepared for review/);
    await ops('arjun', br, [{ type: 'delete', blockId: del.blockId, base: del }]);
    // target (main) moves the confidentiality clause to the end
    const mh = await head(main());
    const conf = find(mh.content.blocks, /^Each party shall protect/);
    await ops('maya', main(), [{ type: 'move', blockId: conf.blockId, afterBlockId: mh.content.blocks.at(-1).blockId }]);

    const rid = await openReview('arjun', br, 'Cleanup');
    let p = (await preview('arjun', rid)).body.preview;
    const d = p.items.find((i) => i.blockId === prepared.blockId);
    expect(d).toMatchObject({ kind: 'deleted_with_comments', conflict: true });
    expect(d.openComments.map((c) => c.body)).toContain('Keep this note until signing.');
    expect(p.items.find((i) => i.blockId === conf.blockId).moved).toBe('left');
    p = (await u.arjun.post(`/previews/${p.id}/resolve`).send({ blockId: prepared.blockId, choice: 'delete', reason: 'Signed copy received; note no longer needed' })).body.preview;
    expect(p.items.find((i) => i.blockId === prepared.blockId).resolution.openComments).toHaveLength(1);
    const order = p.combined.blocks.map((b) => b.blockId);
    expect(order.at(-1)).toBe(conf.blockId); // the move is kept
    expect(order).not.toContain(prepared.blockId);
  });
});

describe('stop and explain when the shared starting version is unclear', () => {
  it('criss-cross history: more than one possible starting version', async () => {
    const s = (await u.arjun.post(`/branches/${main()}/checkpoints`).send({ note: 'criss-cross start' })).body;
    const x = (await u.arjun.post(`/revisions/${s.revisionId}/branches`).send({ name: 'x' })).body.branchId;
    const y = (await u.arjun.post(`/revisions/${s.revisionId}/branches`).send({ name: 'y' })).body.branchId;
    await setText('arjun', x, /takes effect/, (t) => `${t} X`);
    await setText('arjun', y, /Each party shall protect/, (t) => `${t} Y`);
    const x1 = (await head(x)).id;
    const y1 = (await head(y)).id;
    // merge each into the other directly (simulating two crossed merges)
    await db.transaction(async (trx) => {
      const content = (await getRevision(x1, trx)).content;
      await insertRevision(trx, { documentId: docId(), branchId: x, parent1Id: x1, parent2Id: y1, authorId: u.maya.userId, kind: 'merge', content });
      await insertRevision(trx, { documentId: docId(), branchId: y, parent1Id: y1, parent2Id: x1, authorId: u.maya.userId, kind: 'merge', content });
    });
    const rid = (await u.arjun.post(`/documents/${docId()}/reviews`).send({ sourceBranchId: y, targetBranchId: x, title: 'crossed' })).body.id;
    const p = await u.arjun.post(`/reviews/${rid}/previews`).send({});
    expect(p.status).toBe(409);
    expect(p.body.error).toMatch(/more than one possible shared starting version/);
  });
});
