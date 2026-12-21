// Task 2 (editor) + the saving rules of Task 3:
// - open drafts only with access; reviewers cannot edit
// - an edit batch is saved once (retry with the same opId => same result)
// - overlapping edits keep both texts as a conflict; separate edits merge
// - nothing is saved if the transaction fails before COMMIT
// - Word: import -> edit -> export -> reopen keeps headings, lists, bold,
//   italic and the exact Hindi line (file 03)
import { describe, it, expect, beforeAll } from 'vitest';
import crypto from 'node:crypto';
import { resetDb, loginAll, db } from './helpers.js';
import { applyLiveOp } from '../src/docs/liveEdit.js';
import { importDocx } from '../src/files/importDocx.js';

let ids;
let u;
const HINDI = 'सूचना की अवधि अभी तय नहीं हुई है।';
const opId = () => crypto.randomUUID();
const text = (b) => (b?.runs || []).map((r) => r.text).join('');
const binary = (res, cb) => {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

beforeAll(async () => {
  ids = await resetDb();
  u = await loginAll();
});

const agreementBranch = () => ids.branches['01_acquisition_agreement_v1.docx'];
const headOf = async (agent, branchId) => (await agent.get(`/api/branches/${branchId}`)).body.head;

describe('opening drafts', () => {
  it('case members open the draft; Leena (other firm) gets the same 404 as a missing id', async () => {
    const docId = ids.documents['01_acquisition_agreement_v1.docx'];
    for (const who of ['maya', 'arjun', 'nisha', 'kabir']) {
      const r = await u[who].get(`/api/documents/${docId}`);
      expect(r.status).toBe(200);
    }
    const denied = await u.leena.get(`/api/documents/${docId}`);
    const missing = await u.leena.get(`/api/documents/${crypto.randomUUID()}`);
    expect(denied.status).toBe(404);
    expect(denied.body).toEqual(missing.body);
    expect((await u.leena.get(`/api/branches/${agreementBranch()}`)).status).toBe(404);
  });

  it('Kabir (reviewer) sees the draft read-only and his edits are refused', async () => {
    const doc = await u.kabir.get(`/api/documents/${ids.documents['01_acquisition_agreement_v1.docx']}`);
    expect(doc.body.permissions).not.toContain('edit');
    const head = await headOf(u.kabir, agreementBranch());
    const b = head.content.blocks[1];
    const r = await u.kabir.post(`/api/branches/${agreementBranch()}/ops`).send({
      opId: opId(), ops: [{ type: 'update', blockId: b.blockId, base: b, next: { ...b, runs: [{ text: 'Kabir was here' }] } }],
    });
    expect(r.status).toBe(404);
  });
});

describe('live edits are saved once', () => {
  it('applies a batch, creates one new version, and a retry with the same opId changes nothing', async () => {
    const branchId = agreementBranch();
    const head = await headOf(u.arjun, branchId);
    const b = head.content.blocks.find((x) => x.type === 'paragraph' && /takes effect/.test(text(x)));
    expect(b).toBeTruthy();
    const batch = { opId: opId(), ops: [{ type: 'update', blockId: b.blockId, base: b, next: { ...b, runs: [{ text: `${text(b)} (checked)` }] } }] };
    const first = await u.arjun.post(`/api/branches/${branchId}/ops`).send(batch);
    expect(first.status).toBe(200);
    expect(first.body.status).toBe('applied');
    expect(first.body.seq).toBe(head.seq + 1);
    expect(text(first.body.head.content.blocks.find((x) => x.blockId === b.blockId))).toMatch(/\(checked\)$/);

    const before = await db('revisions').where({ branch_id: branchId }).count({ n: '*' }).first();
    const retry = await u.arjun.post(`/api/branches/${branchId}/ops`).send(batch);
    expect(retry.body.duplicate).toBe(true);
    expect(retry.body.revisionId).toBe(first.body.revisionId);
    const after = await db('revisions').where({ branch_id: branchId }).count({ n: '*' }).first();
    expect(after.n).toBe(before.n);
    expect(text((await headOf(u.arjun, branchId)).content.blocks.find((x) => x.blockId === b.blockId)).match(/\(checked\)/g)).toHaveLength(1);
  });

  it('a retry is permission-checked again: after removal the same opId is refused', async () => {
    const branchId = agreementBranch();
    const head = await headOf(u.nisha, branchId);
    const b = head.content.blocks.find((x) => /Confidentiality/.test(text(x)) && x.type === 'heading');
    const batch = { opId: opId(), ops: [{ type: 'update', blockId: b.blockId, base: b, next: { ...b, runs: [{ text: `${text(b)} [N]` }] } }] };
    expect((await u.nisha.post(`/api/branches/${branchId}/ops`).send(batch)).status).toBe(200);
    const matterId = ids.matters['A-ACQ-001'];
    await db('matter_members').where({ matter_id: matterId, user_id: u.nisha.userId }).update({ role: 'invited_reviewer' });
    try {
      expect((await u.nisha.post(`/api/branches/${branchId}/ops`).send(batch)).status).toBe(404);
    } finally {
      await db('matter_members').where({ matter_id: matterId, user_id: u.nisha.userId }).update({ role: 'editor' });
    }
  });

  it('an unchanged batch is a no-op and creates no version', async () => {
    const branchId = agreementBranch();
    const head = await headOf(u.arjun, branchId);
    const b = head.content.blocks[0];
    const r = await u.arjun.post(`/api/branches/${branchId}/ops`).send({ opId: opId(), ops: [{ type: 'update', blockId: b.blockId, base: b, next: b }] });
    expect(r.body.status).toBe('noop');
    expect(r.body.seq).toBe(head.seq);
  });

  it('nothing is saved when the transaction fails before COMMIT (e.g. server stopped)', async () => {
    const branchId = agreementBranch();
    const head = await headOf(u.arjun, branchId);
    const b = head.content.blocks.find((x) => /Prepared for review/.test(text(x)));
    const id = opId();
    await expect(applyLiveOp(u.arjun.userId, branchId, {
      opId: id, ops: [{ type: 'update', blockId: b.blockId, base: b, next: { ...b, runs: [{ text: 'LOST?' }] } }],
    }, { beforeCommit: () => { throw new Error('simulated crash'); } })).rejects.toThrow('simulated crash');
    expect(await db('edit_ops').where({ op_id: id }).first()).toBeUndefined();
    expect((await headOf(u.arjun, branchId)).id).toBe(head.id);
    // The client retries the same opId after restart: applied exactly once.
    const again = await u.arjun.post(`/api/branches/${branchId}/ops`).send({
      opId: id, ops: [{ type: 'update', blockId: b.blockId, base: b, next: { ...b, runs: [{ text: 'LOST?' }] } }],
    });
    expect(again.body.status).toBe('applied');
    expect(again.body.duplicate).toBeUndefined();
  });
});

describe('two people editing the same paragraph', () => {
  it('separate words merge automatically', async () => {
    const branchId = agreementBranch();
    const head = await headOf(u.arjun, branchId);
    const b = head.content.blocks.find((x) => /^Each party shall protect/.test(text(x)));
    const words = text(b).split(' ');
    const arjunText = ['ARJUN', ...words.slice(1)].join(' ');
    const nishaText = [...words.slice(0, -1), 'NISHA'].join(' ');
    await u.arjun.post(`/api/branches/${branchId}/ops`).send({ opId: opId(), ops: [{ type: 'update', blockId: b.blockId, base: b, next: { ...b, runs: [{ text: arjunText }] } }] });
    const r = await u.nisha.post(`/api/branches/${branchId}/ops`).send({ opId: opId(), ops: [{ type: 'update', blockId: b.blockId, base: b, next: { ...b, runs: [{ text: nishaText }] } }] });
    expect(r.body.status).toBe('applied');
    expect(text(r.body.head.content.blocks.find((x) => x.blockId === b.blockId))).toBe(['ARJUN', ...words.slice(1, -1), 'NISHA'].join(' '));
  });

  it('overlapping changes keep both texts as a conflict (nothing discarded)', async () => {
    const branchId = agreementBranch();
    const head = await headOf(u.arjun, branchId);
    const b = head.content.blocks.find((x) => /INR/.test(text(x)));
    expect(b).toBeTruthy();
    const arjun = text(b).replace(/INR [\d,]+/, 'INR 4,000,000');
    const nisha = text(b).replace(/INR [\d,]+/, 'INR 5,000,000');
    await u.arjun.post(`/api/branches/${branchId}/ops`).send({ opId: opId(), ops: [{ type: 'update', blockId: b.blockId, base: b, next: { ...b, runs: [{ text: arjun }] } }] });
    const r = await u.nisha.post(`/api/branches/${branchId}/ops`).send({ opId: opId(), ops: [{ type: 'update', blockId: b.blockId, base: b, next: { ...b, runs: [{ text: nisha }] } }] });
    expect(r.body.status).toBe('conflict');
    expect(text(r.body.head.content.blocks.find((x) => x.blockId === b.blockId))).toBe(arjun);
    const list = await u.maya.get(`/api/branches/${branchId}/conflicts`);
    const c = list.body.conflicts.find((x) => x.blockId === b.blockId);
    expect(text(c.current)).toBe(arjun);
    expect(text(c.incoming)).toBe(nisha);
    expect(c.incomingUserName).toMatch(/Nisha/);
  });
});

describe('Word import / export (file 03)', () => {
  it('import -> edit -> export -> reopen keeps headings, lists, bold, italic and Hindi', async () => {
    const name = '03_bilingual_client_note.docx';
    const branchId = ids.branches[name];
    const head = await headOf(u.arjun, branchId);
    const blocks = head.content.blocks;
    const types = blocks.map((b) => b.type);
    expect(types).toContain('title');
    expect(types).toContain('heading');
    expect(types).toContain('bullet');
    expect(types).toContain('number');
    expect(blocks.some((b) => b.runs.some((r) => r.bold))).toBe(true);
    expect(blocks.some((b) => b.runs.some((r) => r.italic))).toBe(true);
    expect(blocks.some((b) => text(b).endsWith(HINDI))).toBe(true);

    // Edit: add a sentence to the first plain paragraph.
    const p = blocks.find((b) => b.type === 'paragraph' && !/[\u0900-\u097F]/.test(text(b)));
    const edited = { ...p, runs: [...p.runs, { text: ' Reviewed in workspace.', italic: true }] };
    const r = await u.arjun.post(`/api/branches/${branchId}/ops`).send({ opId: opId(), ops: [{ type: 'update', blockId: p.blockId, base: p, next: edited }] });
    expect(r.body.status).toBe('applied');
    const saved = r.body.head.content.blocks;

    const exp = await u.arjun.get(`/api/branches/${branchId}/export.docx`).buffer(true).parse(binary);
    expect(exp.status).toBe(200);
    expect(exp.headers['content-type']).toMatch(/wordprocessingml/);
    const back = (await importDocx(exp.body)).content.blocks;

    const shape = (bs) => bs.map((b) => ({ type: b.type, level: b.type === 'heading' ? b.level : undefined, runs: b.runs }));
    expect(shape(back)).toEqual(shape(saved));
    expect(back.some((b) => text(b).endsWith(HINDI))).toBe(true);
    expect(back.some((b) => text(b).endsWith('Reviewed in workspace.'))).toBe(true);
  });

  it('exports an exact saved version by revision id (not the latest)', async () => {
    const branchId = ids.branches['03_bilingual_client_note.docx'];
    const first = await db('revisions').where({ branch_id: branchId, seq: 1 }).first();
    const exp = await u.maya.get(`/api/revisions/${first.id}/export.docx`).buffer(true).parse(binary);
    const back = (await importDocx(exp.body)).content.blocks;
    expect(back.some((b) => text(b).endsWith('Reviewed in workspace.'))).toBe(false);
    expect((await u.leena.get(`/api/revisions/${first.id}/export.docx`)).status).toBe(404);
  });

  it('creates a new editable draft from a Word file in the case (editors only, Word only)', async () => {
    const matterId = ids.matters['A-ACQ-001'];
    const ok = await u.arjun.post(`/api/matters/${matterId}/documents`).send({ fileId: ids.files['05_requested_amendments.docx'], title: 'Amendments draft' });
    expect(ok.status).toBe(201);
    const doc = await u.arjun.get(`/api/documents/${ok.body.documentId}`);
    expect(doc.body.document.title).toBe('Amendments draft');
    expect(doc.body.originFile.import_report.preserved.length).toBeGreaterThan(0);
    expect((await u.arjun.post(`/api/matters/${matterId}/documents`).send({ fileId: ids.files['02_commercial_terms.pdf'] })).status).toBe(400);
    expect((await u.kabir.post(`/api/matters/${matterId}/documents`).send({ fileId: ids.files['05_requested_amendments.docx'] })).status).toBe(404);
    // A file from another case cannot be pulled in through this case.
    expect((await u.maya.post(`/api/matters/${matterId}/documents`).send({ fileId: ids.files['08_aravali_restricted_dispute.pdf'] })).status).toBe(404);
  });
});
