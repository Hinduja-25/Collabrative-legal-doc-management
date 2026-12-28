// Autosaves update one working copy per branch. It becomes a version that never
// changes again when someone saves it, after a time limit, or when something
// refers to its text.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import crypto from 'node:crypto';
import { resetDb, loginAll, db } from './helpers.js';
import { IDLE_MS, MAX_MS } from '../src/docs/revisions.js';

let ids;
let u;
const FILE = '01_acquisition_agreement_v1.docx';
const text = (b) => (b?.runs || []).map((r) => r.text).join('');
const isCap = (b) => /aggregate liability/.test(text(b));
const docId = () => ids.documents[FILE];
const main = () => ids.branches[FILE];
const head = async (b = main()) => (await u.arjun.get(`/branches/${b}`)).body.head;
const rows = async (b = main()) => Number((await db('revisions').where({ branch_id: b }).count({ n: '*' }).first()).n);
const row = (id) => db('revisions').where({ id }).first();
const ops = (who, b, list) => u[who].post(`/branches/${b}/ops`).send({ opId: crypto.randomUUID(), ops: list });
const history = async (all) => (await u.arjun.get(`/documents/${docId()}/history${all ? '?all=1' : ''}`)).body.versions;
let amount = 3000000;
async function edit(who = 'arjun', b = main()) {
  const base = (await head(b)).content.blocks.find(isCap);
  amount += 1000;
  const next = { ...base, runs: [{ text: text(base).replace(/INR [\d,]+/, `INR ${amount.toLocaleString('en-US')}`) }] };
  const r = await ops(who, b, [{ type: 'update', blockId: base.blockId, base, next }]);
  expect(r.status).toBe(200);
  return r.body;
}
const age = (id, ms, cols) => db('revisions').where({ id }).update(Object.fromEntries(cols.map((c) => [c, new Date(Date.now() - ms)])));

beforeAll(async () => { ids = await resetDb(); u = await loginAll(); });
// Each test starts from a saved version.
beforeEach(async () => { await u.arjun.post(`/branches/${main()}/checkpoints`).send({ note: 'start' }); });

describe('autosave', () => {
  it('several edits by two people update one row; Save version turns it into the version', async () => {
    const start = await head();
    const n = await rows();
    const a = await edit('arjun');
    const b = await edit('nisha');
    const c = await edit('arjun');
    expect(await rows()).toBe(n + 1);
    expect([a.seq, b.seq, c.seq]).toEqual([start.seq + 1, start.seq + 1, start.seq + 1]);
    expect(c.head).toMatchObject({ id: a.revisionId, working: true });
    expect(b.head.saves).toBeGreaterThan(a.head.saves);
    expect(c.head.saves).toBeGreaterThan(b.head.saves);
    const listed = (await history())[0];
    expect(listed).toMatchObject({ id: a.revisionId, working: true, kind: 'edit', parent1Seq: start.seq });
    expect(listed.editors).toHaveLength(2);

    const key = crypto.randomUUID();
    const save = () => u.maya.post(`/branches/${main()}/checkpoints`).set('Idempotency-Key', key).send({ note: 'Agreed cap' });
    const v = (await save()).body;
    expect((await save()).body).toMatchObject({ revisionId: v.revisionId, duplicate: true });
    expect(v).toMatchObject({ revisionId: a.revisionId, seq: start.seq + 1 });
    expect(await rows()).toBe(n + 1);
    const saved = (await history())[0];
    expect(saved).toMatchObject({ working: false, kind: 'checkpoint', note: 'Agreed cap', authorName: expect.stringMatching(/Maya/) });
    expect(saved.editors.join()).toMatch(/Arjun.*Nisha/);

    const before = await row(v.revisionId);
    const next = await edit();
    expect(next.seq).toBe(v.seq + 1);
    expect(await row(v.revisionId)).toEqual(before); // the saved version did not change
  });

  it('edits sent at the same moment are all kept, in one row', async () => {
    const n = await rows();
    const h = await head();
    const added = Array.from({ length: 6 }, (_, i) => ({ blockId: crypto.randomUUID(), type: 'paragraph', runs: [{ text: `At once ${i}` }] }));
    const res = await Promise.all(added.map((block, i) => ops(i % 2 ? 'arjun' : 'nisha', main(), [{ type: 'insert', block, afterBlockId: h.content.blocks[0].blockId }])));
    expect(res.map((r) => r.status)).toEqual(added.map(() => 200));
    const now = await head();
    for (const b of added) expect(now.content.blocks.some((x) => x.blockId === b.blockId)).toBe(true);
    expect(await rows()).toBe(n + 1);
  });

  it.each([['a 5 minute break', IDLE_MS, ['created_at']], ['30 minutes of editing', MAX_MS, ['started_at']]])('after %s the next edit starts a new version', async (_, ms, cols) => {
    const a = await edit();
    await age(a.revisionId, ms + 1000, cols);
    expect((await history()).some((v) => v.id === a.revisionId)).toBe(false); // now an automatic version
    expect((await history(true)).find((v) => v.id === a.revisionId)).toMatchObject({ working: false, kind: 'edit' });
    const before = await row(a.revisionId);
    const b = await edit();
    expect(b.seq).toBe(a.seq + 1);
    const after = await row(a.revisionId);
    expect(after.content_hash).toBe(before.content_hash);
    expect(after.working).toBe(0);
  });

  it('a resent batch is still saved once', async () => {
    const h = await head();
    const block = { blockId: crypto.randomUUID(), type: 'paragraph', runs: [{ text: 'Sent twice' }] };
    const batch = { opId: crypto.randomUUID(), ops: [{ type: 'insert', block, afterBlockId: h.content.blocks[0].blockId }] };
    const first = await u.arjun.post(`/branches/${main()}/ops`).send(batch);
    const again = await u.arjun.post(`/branches/${main()}/ops`).send(batch);
    expect(again.body.duplicate).toBe(true);
    expect(again.body.head.saves).toBe(first.body.head.saves);
  });
});

describe('anything that refers to the text fixes it', () => {
  const capId = async () => (await head()).content.blocks.find(isCap).blockId;
  const cases = {
    'a comment': async () => u.kabir.post(`/branches/${main()}/comments`).send({ blockId: await capId(), body: 'Check this' }),
    'a Word export': async () => u.arjun.get(`/branches/${main()}/export.docx`),
    'a new branch': async (id) => u.nisha.post(`/revisions/${id}/branches`).send({ name: `b-${crypto.randomUUID().slice(0, 8)}` }),
    'a review table reading': async () => u.arjun.post(`/branches/${main()}/findings`).send({}),
    'an AI request': async () => {
      const b = (await head()).content.blocks.find(isCap);
      return u.arjun.post(`/branches/${main()}/ai-requests`).send({ blockId: b.blockId, start: 0, end: text(b).length, selectionText: text(b), instruction: 'Make it shorter' });
    },
  };
  it.each(Object.entries(cases))('%s', async (_, act) => {
    const a = await edit();
    const r = await act(a.revisionId);
    expect(r.status).toBeLessThan(300);
    const before = await row(a.revisionId);
    expect(before.working).toBe(0);
    const b = await edit();
    expect(b.revisionId).not.toBe(a.revisionId);
    expect((await row(a.revisionId)).content_hash).toBe(before.content_hash);
  });

  it('a branch made from the working copy never shares it', async () => {
    const a = await edit();
    const br = (await u.nisha.post(`/revisions/${a.revisionId}/branches`).send({ name: 'separate' })).body.branchId;
    await edit('nisha', br);
    expect((await head()).id).toBe(a.revisionId);
    expect((await head()).content.blocks.map(text)).not.toEqual((await head(br)).content.blocks.map(text));
  });

  it('comments and exports made while others are typing always keep the exact text they saw', async () => {
    const jobs = [];
    for (let i = 0; i < 5; i++) {
      const block = { blockId: crypto.randomUUID(), type: 'paragraph', runs: [{ text: `Busy ${i}` }] };
      jobs.push(ops('arjun', main(), [{ type: 'insert', block, afterBlockId: null }]));
      jobs.push(u.kabir.post(`/branches/${main()}/comments`).send({ blockId: await capId(), body: `During ${i}` }));
      jobs.push(u.nisha.get(`/branches/${main()}/export.docx`));
    }
    const res = await Promise.all(jobs);
    expect(res.map((r) => r.status).filter((s) => s >= 300)).toEqual([]);
    const refs = await db('comments as c').join('revisions as r', 'r.id', 'c.revision_id').where('c.body', 'like', 'During%').select('r.working');
    expect(refs).toHaveLength(5);
    expect(refs.every((r) => r.working === 0)).toBe(true);
  });
});

describe('conflicts inside one working copy', () => {
  it('a paragraph added and deleted between two versions goes back to its place', async () => {
    const h = await head();
    const [first, second] = h.content.blocks;
    const block = { blockId: crypto.randomUUID(), type: 'paragraph', runs: [{ text: 'Short lived' }] };
    await ops('arjun', main(), [{ type: 'insert', block, afterBlockId: second.blockId }]);
    await ops('arjun', main(), [{ type: 'delete', blockId: block.blockId, base: block }]);
    const next = { ...block, runs: [{ text: 'Short lived, but edited offline' }] };
    const r = await ops('nisha', main(), [{ type: 'update', blockId: block.blockId, base: block, next }]);
    expect(r.body.status).toBe('conflict');
    const fixed = await u.maya.post(`/conflicts/${r.body.conflicts[0].id}/resolve`).send({ choice: 'use_incoming' });
    expect(fixed.body.head.content.blocks.slice(0, 3).map((b) => b.blockId)).toEqual([first.blockId, second.blockId, block.blockId]);
  });
});
