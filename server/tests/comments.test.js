// Task 2 comments: Kabir (invited reviewer) comments on a paragraph or a
// passage, resolves and reopens. Each comment is tied to document, branch,
// version and location; it follows its paragraph through edits and moves,
// and is kept (marked unresolved) when its paragraph is deleted.
import { describe, it, expect, beforeAll } from 'vitest';
import crypto from 'node:crypto';
import { resetDb, loginAll, db } from './helpers.js';
import { anchorFor, locateQuote } from '../src/evidence/comments.js';

let ids;
let u;
const text = (b) => (b?.runs || []).map((r) => r.text).join('');
const branchId = () => ids.branches['01_acquisition_agreement_v1.docx'];
const head = async () => (await u.arjun.get(`/api/branches/${branchId()}`)).body.head;
const comments = async (who = 'kabir') => (await u[who].get(`/api/branches/${branchId()}/comments`)).body.comments;
const send = (who, ops) => u[who].post(`/api/branches/${branchId()}/ops`).send({ opId: crypto.randomUUID(), ops });

beforeAll(async () => {
  ids = await resetDb();
  u = await loginAll();
});

describe('creating comments', () => {
  it('Kabir comments on a whole paragraph and on a passage; both record document, branch, version and location', async () => {
    const h = await head();
    const cap = h.content.blocks.find((b) => /INR 3,000,000/.test(text(b)));
    const r1 = await u.kabir.post(`/api/branches/${branchId()}/comments`).send({ blockId: cap.blockId, body: 'Please confirm the cap with the client.' });
    expect(r1.status).toBe(201);
    expect(r1.body.comment).toMatchObject({ target: 'paragraph', blockId: cap.blockId, branchId: branchId(), revisionId: h.id, revisionSeq: h.seq, status: 'open', anchorState: 'ok', authorName: expect.stringMatching(/Kabir/) });
    expect(r1.body.comment.documentId).toBe(ids.documents['01_acquisition_agreement_v1.docx']);

    const start = text(cap).indexOf('INR 3,000,000');
    const r2 = await u.kabir.post(`/api/branches/${branchId()}/comments`).send({ blockId: cap.blockId, start, end: start + 'INR 3,000,000'.length, body: 'Client asked for 4,000,000?' });
    expect(r2.status).toBe(201);
    expect(r2.body.comment).toMatchObject({ target: 'passage', quote: 'INR 3,000,000', start, end: start + 13 });
  });

  it('rejects anchors that are not in the current version', async () => {
    expect((await u.kabir.post(`/api/branches/${branchId()}/comments`).send({ blockId: 'b_doesnotexist', body: 'x' })).status).toBe(400);
    const h = await head();
    const b = h.content.blocks[0];
    expect((await u.kabir.post(`/api/branches/${branchId()}/comments`).send({ blockId: b.blockId, start: 0, end: 9999, body: 'x' })).status).toBe(400);
  });

  it('people outside the case cannot read or add comments (same 404 as not found)', async () => {
    expect((await u.leena.get(`/api/branches/${branchId()}/comments`)).status).toBe(404);
    const h = await head();
    expect((await u.leena.post(`/api/branches/${branchId()}/comments`).send({ blockId: h.content.blocks[0].blockId, body: 'x' })).status).toBe(404);
    const [c] = await comments();
    expect((await u.leena.post(`/api/comments/${c.id}/resolve`)).status).toBe(404);
  });
});

describe('resolve and reopen', () => {
  it('Kabir resolves and reopens; history is kept; replies work', async () => {
    const [c] = await comments();
    const res = await u.kabir.post(`/api/comments/${c.id}/resolve`);
    expect(res.body.comment.status).toBe('resolved');
    expect((await u.kabir.post(`/api/comments/${c.id}/resolve`)).status).toBe(409);
    const re = await u.kabir.post(`/api/comments/${c.id}/reopen`);
    expect(re.body.comment.status).toBe('open');
    const rep = await u.arjun.post(`/api/comments/${c.id}/replies`).send({ body: 'Checking with the client.' });
    expect(rep.status).toBe(201);
    expect(rep.body.comment.events.map((e) => e.action)).toEqual(['created', 'resolved', 'reopened', 'replied']);
  });

  it('activity log records comment actions without the comment text', async () => {
    const rows = await db('activity_log').where('action', 'like', 'comment.%');
    expect(rows.length).toBeGreaterThanOrEqual(4);
    expect(JSON.stringify(rows)).not.toMatch(/Please confirm the cap/);
  });
});

describe('comment location through edits, moves and deletes', () => {
  it('edits elsewhere in the paragraph keep the passage anchored (offsets follow the words)', async () => {
    const h = await head();
    const cap = h.content.blocks.find((b) => /INR 3,000,000/.test(text(b)));
    await send('arjun', [{ type: 'update', blockId: cap.blockId, base: cap, next: { ...cap, runs: [{ text: `Clause note: ${text(cap)}` }] } }]);
    const passage = (await comments()).find((c) => c.target === 'passage');
    expect(passage.anchorState).toBe('ok');
    const now = (await head()).content.blocks.find((b) => b.blockId === cap.blockId);
    expect(text(now).slice(passage.start, passage.end)).toBe('INR 3,000,000');
  });

  it('inserting a paragraph above does not count as a move', async () => {
    const h = await head();
    await send('arjun', [{ type: 'insert', afterBlockId: null, block: { blockId: 'b_newtopparagraph', type: 'paragraph', runs: [{ text: 'Draft — privileged.' }] } }]);
    for (const c of await comments()) expect(c.anchorState).toBe('ok');
    expect(h).toBeTruthy();
  });

  it('moving the cited clause: the comments follow it and show "moved"', async () => {
    const h = await head();
    const cap = h.content.blocks.find((b) => /INR 3,000,000/.test(text(b)));
    const last = h.content.blocks[h.content.blocks.length - 1];
    await send('arjun', [{ type: 'move', blockId: cap.blockId, afterBlockId: last.blockId }]);
    const after = await head();
    expect(after.content.blocks[after.content.blocks.length - 1].blockId).toBe(cap.blockId);
    for (const c of await comments()) {
      expect(c.blockId).toBe(cap.blockId);
      expect(c.anchorState).toBe('moved');
    }
  });

  it('changing the quoted words marks the passage comment "changed" (the paragraph comment is unaffected)', async () => {
    const h = await head();
    const cap = h.content.blocks.find((b) => /INR 3,000,000/.test(text(b)));
    await send('arjun', [{ type: 'update', blockId: cap.blockId, base: cap, next: { ...cap, runs: [{ text: text(cap).replace('INR 3,000,000', 'INR 4,000,000') }] } }]);
    const list = await comments();
    expect(list.find((c) => c.target === 'passage').anchorState).toBe('changed');
    expect(list.find((c) => c.target === 'paragraph').anchorState).toBe('moved');
    expect(list.find((c) => c.target === 'passage').quote).toBe('INR 3,000,000'); // original wording kept
  });

  it('deleting the commented paragraph keeps the comments, marked unresolved; restoring it re-anchors them', async () => {
    const h = await head();
    const cap = h.content.blocks.find((b) => /INR 4,000,000/.test(text(b)));
    await send('arjun', [{ type: 'delete', blockId: cap.blockId, base: cap }]);
    let list = await comments();
    expect(list).toHaveLength(2);
    for (const c of list) expect(c.anchorState).toBe('unresolved');
    expect(list[0].body).toBe('Please confirm the cap with the client.');
    // Re-inserting the same paragraph id (e.g. undo) brings the anchor back — never by text similarity.
    await send('arjun', [{ type: 'insert', afterBlockId: null, block: { ...cap, runs: [{ text: 'Totally different words' }] } }]);
    list = await comments();
    expect(list.find((c) => c.target === 'paragraph').anchorState).not.toBe('unresolved');
    expect(list.find((c) => c.target === 'passage').anchorState).toBe('changed');
  });

  it('a new paragraph with similar text does NOT pick up the comment', () => {
    const c = { block_id: 'b_gone', target: 'passage', quote: 'INR 3,000,000', start_offset: 10 };
    const blocks = [{ blockId: 'b_other', type: 'paragraph', runs: [{ text: 'Cap is INR 3,000,000.' }] }];
    expect(anchorFor(c, blocks).anchor_state).toBe('unresolved');
  });

  it('locateQuote picks the occurrence nearest the old position', () => {
    expect(locateQuote('a x b x c x', 'x', 9)).toEqual({ start: 10, end: 11 });
    expect(locateQuote('abc', 'z', 0)).toBeNull();
  });
});
