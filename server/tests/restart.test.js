// Task 3: "Saved" means saved. The real backend process is killed hard (no
// graceful shutdown) and started again: the saved edit is still there, and
// resending the same batch (its reply was "lost") does not apply it twice.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import { resetDb, db } from './helpers.js';
import { startServer, httpLogin } from './serverProcess.js';
import { TEST_PASSWORDS } from '../src/seed/seed.js';

let ids;
let srv;
const text = (b) => (b?.runs || []).map((r) => r.text).join('');

beforeAll(async () => {
  ids = await resetDb();
});
afterAll(async () => {
  await srv?.kill();
});

describe('backend restart', () => {
  it('a saved edit survives a hard restart, and the resent batch is applied once', async () => {
    const branchId = ids.branches['01_acquisition_agreement_v1.docx'];
    srv = await startServer();
    let arjun = await httpLogin(srv.base, 'arjun@mehtarao.example', TEST_PASSWORDS['A-EDITOR-1']);
    const head = (await arjun.get(`/api/branches/${branchId}`)).body.head;
    const b = head.content.blocks.find((x) => /takes effect/.test(text(x)));
    const batch = { opId: crypto.randomUUID(), ops: [{ type: 'update', blockId: b.blockId, base: b, next: { ...b, runs: [{ text: `${text(b)} (restart check)` }] } }] };
    const saved = await arjun.post(`/api/branches/${branchId}/ops`, batch);
    expect(saved.body.status).toBe('applied');
    // Pretend the browser never got that reply. The backend is now killed.
    await srv.kill();

    srv = await startServer();
    arjun = await httpLogin(srv.base, 'arjun@mehtarao.example', TEST_PASSWORDS['A-EDITOR-1']);
    const afterRestart = (await arjun.get(`/api/branches/${branchId}`)).body.head;
    expect(afterRestart.id).toBe(saved.body.revisionId);
    expect(text(afterRestart.content.blocks.find((x) => x.blockId === b.blockId))).toMatch(/\(restart check\)$/);

    const resent = await arjun.post(`/api/branches/${branchId}/ops`, batch);
    expect(resent.body.duplicate).toBe(true);
    expect(resent.body.revisionId).toBe(saved.body.revisionId);
    const revs = await db('revisions').where({ branch_id: branchId }).count({ n: '*' }).first();
    expect(revs.n).toBe(2); // import + this one edit
    const finalHead = (await arjun.get(`/api/branches/${branchId}`)).body.head;
    expect(text(finalHead.content.blocks.find((x) => x.blockId === b.blockId)).match(/\(restart check\)/g)).toHaveLength(1);
  });
});

describe('backend stopped in the middle of a merge', () => {
  it('restart shows the intact earlier state; merging again works; history, comments and approvals survive restarts', async () => {
    const { loginAll } = await import('./helpers.js');
    const u = await loginAll();
    const docId = ids.documents['01_acquisition_agreement_v1.docx'];
    const main = ids.branches['01_acquisition_agreement_v1.docx'];
    // Prepare an approved review in-process.
    const start = (await u.arjun.post(`/api/branches/${main}/checkpoints`).send({ note: 'crash test start' })).body;
    const br = (await u.arjun.post(`/api/revisions/${start.revisionId}/branches`).send({ name: 'crash-test' })).body.branchId;
    const bh = (await u.arjun.get(`/api/branches/${br}`)).body.head;
    const b = bh.content.blocks.find((x) => /takes effect/.test(text(x)));
    await u.arjun.post(`/api/branches/${br}/ops`).send({ opId: crypto.randomUUID(), ops: [{ type: 'update', blockId: b.blockId, base: b, next: { ...b, runs: [{ text: 'This agreement takes effect on 1 July 2027.' }] } }] });
    await u.kabir.post(`/api/branches/${br}/comments`).send({ blockId: b.blockId, body: 'Confirm the date with the client.' });
    const rid = (await u.arjun.post(`/api/documents/${docId}/reviews`).send({ sourceBranchId: br, targetBranchId: main, title: 'Date change' })).body.id;
    const pv = (await u.arjun.post(`/api/reviews/${rid}/previews`).send({})).body.preview;
    const approvalId = (await u.maya.post(`/api/reviews/${rid}/approve`).send({ previewId: pv.id })).body.approvalId;
    const mainBefore = (await u.maya.get(`/api/branches/${main}`)).body.head.id;

    // 1. The backend dies in the middle of the merge transaction.
    await srv?.kill();
    srv = await startServer({ FAIL_MERGE_AT: 'after_head' });
    let maya = await httpLogin(srv.base, 'maya@mehtarao.example', TEST_PASSWORDS['A-PARTNER']);
    const crashed = await maya.post(`/api/reviews/${rid}/merge`, { approvalId }).catch((e) => ({ error: e }));
    expect(crashed.error || crashed.status >= 500).toBeTruthy();
    expect(await srv.exited()).toBe(70);

    // 2. Restart: everything is as before the merge.
    srv = await startServer();
    maya = await httpLogin(srv.base, 'maya@mehtarao.example', TEST_PASSWORDS['A-PARTNER']);
    let d = (await maya.get(`/api/reviews/${rid}`)).body;
    expect(d.review.state).toBe('approved');
    expect(d.approvals[0].status).toBe('valid');
    expect(d.merges).toHaveLength(0);
    expect((await maya.get(`/api/branches/${main}`)).body.head.id).toBe(mainBefore);
    expect(await db('revisions').where({ kind: 'merge', document_id: docId }).first()).toBeUndefined();

    // 3. Merge again: complete, once.
    const m = await maya.post(`/api/reviews/${rid}/merge`, { approvalId });
    expect(m.status).toBe(201);

    // 4. After another restart, history, comments and approvals are all there.
    await srv.kill();
    srv = await startServer();
    maya = await httpLogin(srv.base, 'maya@mehtarao.example', TEST_PASSWORDS['A-PARTNER']);
    d = (await maya.get(`/api/reviews/${rid}`)).body;
    expect(d.review.state).toBe('merged');
    expect(d.approvals[0].status).toBe('used');
    expect(d.merges[0].baseSeq).toBe(start.seq);
    const versions = (await maya.get(`/api/documents/${docId}/history`)).body.versions;
    const mergeV = versions.find((v) => v.kind === 'merge');
    expect(mergeV).toMatchObject({ parent1Seq: expect.any(Number), parent2Seq: expect.any(Number), headOf: ['main'] });
    const comments = (await maya.get(`/api/branches/${main}/comments`)).body.comments;
    expect(comments.find((c) => c.body === 'Confirm the date with the client.')).toBeTruthy(); // carried over by the merge
    expect(text((await maya.get(`/api/branches/${main}`)).body.head.content.blocks.find((x) => x.blockId === b.blockId))).toContain('1 July 2027');
  });
});
