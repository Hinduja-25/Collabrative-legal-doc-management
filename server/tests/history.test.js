// Task 4.1: saved versions are immutable; each records author, note and parents.
// draft 1 (INR 3,000,000) -> draft 2 (INR 4,000,000) -> draft 3 = restored draft 1.
// Compare any two versions; branch from a saved version; branches stay separate.
import { describe, it, expect, beforeAll } from 'vitest';
import crypto from 'node:crypto';
import { resetDb, loginAll, db } from './helpers.js';

let ids;
let u;
const text = (b) => (b?.runs || []).map((r) => r.text).join('');
const docId = () => ids.documents['01_acquisition_agreement_v1.docx'];
const mainId = () => ids.branches['01_acquisition_agreement_v1.docx'];
const head = async (branchId = mainId()) => (await u.arjun.get(`/branches/${branchId}`)).body.head;
const capOf = (blocks) => text(blocks.find((b) => /aggregate liability/.test(text(b))));
async function setCap(who, branchId, value) {
  const h = await head(branchId);
  const b = h.content.blocks.find((x) => /aggregate liability/.test(text(x)));
  const next = { ...b, runs: [{ text: text(b).replace(/INR [\d,]+/, value) }] };
  return u[who].post(`/branches/${branchId}/ops`).send({ opId: crypto.randomUUID(), ops: [{ type: 'update', blockId: b.blockId, base: b, next }] });
}

let draft1;
let draft2;
let draft3;

beforeAll(async () => {
  ids = await resetDb();
  u = await loginAll();
});

describe('saved versions', () => {
  it('Save version records author, note and parent', async () => {
    const r = await u.arjun.post(`/branches/${mainId()}/checkpoints`).send({ note: 'Draft 1 — as imported' });
    expect(r.status).toBe(201);
    draft1 = r.body;
    const v = (await u.arjun.get(`/documents/${docId()}/history`)).body.versions.find((x) => x.id === draft1.revisionId);
    expect(v).toMatchObject({ kind: 'checkpoint', note: 'Draft 1 — as imported', authorName: expect.stringMatching(/Arjun/), branchName: 'main', parent1Seq: 1 });
  });

  it('the note is optional: saving again without changes adds nothing, and a note can be added once', async () => {
    const seqs = async () => (await db('revisions').where({ document_id: docId() })).length;
    const n = await seqs();
    const same = await u.arjun.post(`/branches/${mainId()}/checkpoints`).send({ note: ' ' });
    expect(same.body).toMatchObject({ revisionId: draft1.revisionId, unchanged: true });
    expect(await seqs()).toBe(n);

    await setCap('arjun', mainId(), 'INR 3,500,000');
    const saved = await u.arjun.post(`/branches/${mainId()}/checkpoints`).send({});
    expect(saved.status).toBe(201);
    expect(saved.body.unchanged).toBe(false);
    const id = saved.body.revisionId;
    const row = () => db('revisions').where({ id }).first();
    const before = await row();
    expect(before).toMatchObject({ kind: 'checkpoint', note: null, working: 0 });

    const addNote = (who, note) => u[who].patch(`/revisions/${id}/note`).send({ note });
    expect((await addNote('kabir', 'x')).status).toBe(404);
    expect((await addNote('leena', 'x')).status).toBe(404);
    expect((await addNote('arjun', ' ')).status).toBe(400);
    expect((await addNote('nisha', 'Cap at 3.5 million')).status).toBe(200);
    expect((await addNote('arjun', 'Another note')).status).toBe(409);
    expect(await row()).toEqual({ ...before, note: 'Cap at 3.5 million' }); // nothing else changed
    const logged = await db('activity_log').where({ action: 'version.noted', revision_id: id });
    expect(logged).toHaveLength(1);
    expect(JSON.stringify(logged[0])).not.toContain('3.5 million');
    const first = (await db('revisions').where({ document_id: docId(), kind: 'import' }).first()).id;
    expect((await u.arjun.patch(`/revisions/${first}/note`).send({ note: 'x' })).status).toBe(400);
  });

  it('draft 2 changes the cap; draft 3 restores draft 1 as a NEW version; drafts 1 and 2 never change', async () => {
    await setCap('arjun', mainId(), 'INR 4,000,000');
    draft2 = (await u.arjun.post(`/branches/${mainId()}/checkpoints`).send({ note: 'Draft 2 — cap 4,000,000' })).body;
    const before = await db('revisions').where({ document_id: docId() }).select('id', 'content', 'content_hash');

    const r = await u.maya.post(`/revisions/${draft1.revisionId}/restore`).send({ note: 'Back to the original cap' });
    expect(r.status).toBe(201);
    draft3 = r.body;
    expect(draft3.seq).toBeGreaterThan(draft2.seq);
    const h = await head();
    expect(h.id).toBe(draft3.revisionId);
    expect(capOf(h.content.blocks)).toContain('INR 3,000,000');

    const after = await db('revisions').whereIn('id', before.map((x) => x.id)).select('id', 'content', 'content_hash');
    for (const b of before) {
      const a = after.find((x) => x.id === b.id);
      expect(a.content_hash).toBe(b.content_hash);
      expect(JSON.stringify(a.content)).toBe(JSON.stringify(b.content));
    }
    const d2 = (await u.arjun.get(`/revisions/${draft2.revisionId}`)).body.revision;
    expect(capOf(d2.content.blocks)).toContain('INR 4,000,000');
    const v3 = (await u.arjun.get(`/documents/${docId()}/history`)).body.versions.find((x) => x.id === draft3.revisionId);
    expect(v3).toMatchObject({ kind: 'restore', restoredFromSeq: draft1.seq, parent1Seq: draft2.seq, authorName: expect.stringMatching(/Maya/), headOf: ['main'] });
  });

  it('a repeated restore with the same Idempotency-Key creates one version', async () => {
    const key = crypto.randomUUID();
    const a = await u.maya.post(`/revisions/${draft2.revisionId}/restore`).set('Idempotency-Key', key).send({});
    const b = await u.maya.post(`/revisions/${draft2.revisionId}/restore`).set('Idempotency-Key', key).send({});
    expect(b.body.revisionId).toBe(a.body.revisionId);
    expect(b.body.duplicate).toBe(true);
    // put draft 1's text back for the next tests
    await u.maya.post(`/revisions/${draft1.revisionId}/restore`).send({});
  });

  it('history hides automatic versions unless asked', async () => {
    // An edit that a newer version was built on, without "Save version".
    await setCap('arjun', mainId(), 'INR 3,100,000');
    await u.maya.post(`/revisions/${draft1.revisionId}/restore`).send({});
    const short = (await u.arjun.get(`/documents/${docId()}/history`)).body.versions;
    const all = (await u.arjun.get(`/documents/${docId()}/history?all=1`)).body.versions;
    expect(short.some((v) => v.kind === 'edit')).toBe(false);
    expect(all.some((v) => v.kind === 'edit')).toBe(true);
  });
});

describe('compare any two versions', () => {
  it('shows the changed paragraph with word-level differences', async () => {
    const r = await u.kabir.get(`/compare?from=${draft1.revisionId}&to=${draft2.revisionId}`);
    expect(r.status).toBe(200);
    const changed = r.body.rows.filter((x) => x.status !== 'same');
    expect(changed).toHaveLength(1);
    expect(changed[0].diff).toEqual(expect.arrayContaining([[-1, expect.stringContaining('3')], [1, expect.stringContaining('4')]]));
    expect(r.body.from.seq).toBe(draft1.seq);
    expect((await u.leena.get(`/compare?from=${draft1.revisionId}&to=${draft2.revisionId}`)).status).toBe(404);
  });

  it('reports moved, added and removed paragraphs', async () => {
    const h = await head();
    const blocks = h.content.blocks;
    const conf = blocks.find((b) => /^Each party/.test(text(b)));
    const last = blocks.at(-1);
    await u.arjun.post(`/branches/${mainId()}/ops`).send({
      opId: crypto.randomUUID(),
      ops: [
        { type: 'move', blockId: conf.blockId, afterBlockId: last.blockId },
        { type: 'insert', afterBlockId: null, block: { blockId: 'b_new_notice_para', type: 'paragraph', runs: [{ text: 'Notice: 30 days.' }] } },
        { type: 'delete', blockId: blocks[0].blockId, base: blocks[0] },
      ],
    });
    const now = await head();
    const rows = (await u.arjun.get(`/compare?from=${h.id}&to=${now.id}`)).body.rows;
    expect(rows.find((r) => r.blockId === conf.blockId).status).toBe('moved');
    expect(rows.find((r) => r.blockId === 'b_new_notice_para').status).toBe('added');
    expect(rows.find((r) => r.blockId === blocks[0].blockId).status).toBe('removed');
  });
});

describe('branches', () => {
  it('a branch made from draft 1 starts with draft 1’s text and stays separate from main', async () => {
    const r = await u.nisha.post(`/revisions/${draft1.revisionId}/branches`).send({ name: 'nisha-notice' });
    expect(r.status).toBe(201);
    const b = r.body.branchId;
    const bh = await head(b);
    expect(bh.id).toBe(draft1.revisionId);
    await setCap('nisha', b, 'INR 5,000,000');
    expect(capOf((await head(b)).content.blocks)).toContain('INR 5,000,000');
    expect(capOf((await head()).content.blocks)).toContain('INR 3,000,000');
    const doc = (await u.nisha.get(`/documents/${docId()}`)).body;
    expect(doc.branches.map((x) => x.name)).toEqual(expect.arrayContaining(['main', 'nisha-notice']));
    expect((await u.nisha.post(`/revisions/${draft1.revisionId}/branches`).send({ name: 'nisha-notice' })).status).toBe(409);
  });

  it('a branch can have a Hindi name, vowel signs included', async () => {
    const make = (name) => u.nisha.post(`/revisions/${draft1.revisionId}/branches`).send({ name });
    const r = await make('किराया संशोधन');
    expect(r.status).toBe(201);
    const names = (await u.nisha.get(`/documents/${docId()}`)).body.branches.map((b) => b.name);
    expect(names).toContain('किराया संशोधन');
    expect((await make('किराये संशोधन')).status).toBe(201); // one vowel sign differs: another name
    expect((await make('किराया संशोधन')).status).toBe(409);
    expect((await make('<b>किराया</b>')).status).toBe(400);
  });

  it('reviewers cannot branch, restore or save versions; other firms see nothing', async () => {
    expect((await u.kabir.post(`/revisions/${draft1.revisionId}/branches`).send({ name: 'kabir' })).status).toBe(404);
    expect((await u.kabir.post(`/revisions/${draft1.revisionId}/restore`).send({})).status).toBe(404);
    expect((await u.kabir.post(`/branches/${mainId()}/checkpoints`).send({ note: 'x' })).status).toBe(404);
    expect((await u.kabir.get(`/documents/${docId()}/history`)).status).toBe(200);
    expect((await u.leena.get(`/documents/${docId()}/history`)).status).toBe(404);
    expect((await u.leena.post(`/revisions/${draft1.revisionId}/branches`).send({ name: 'x' })).status).toBe(404);
  });
});
