// Task 2 review table and references:
// - values found by code in 01 and 02, with their exact sentence and file version
// - different values => "Different values — needs review"; missing notice => "Unknown — not 0 days"
// - a lawyer correction is labelled as such (not partner approval); originals stay visible
// - importing 07 does not redirect 01 citations: they show "Older version" and still open
// - a source that cannot be opened shows "Source unavailable"
// - after moving a cited clause, deleting a commented paragraph and importing 07,
//   the app reports which references are still valid and which need review
import { describe, it, expect, beforeAll } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../src/config.js';
import { resetDb, loginAll, db } from './helpers.js';

let ids;
let u;
const text = (b) => (b?.runs || []).map((r) => r.text).join('');
const acq = () => ids.matters['A-ACQ-001'];
const f01 = () => ids.files['01_acquisition_agreement_v1.docx'];
const f02 = () => ids.files['02_commercial_terms.pdf'];
const table = async (files, who = 'arjun') => (await u[who].get(`/api/matters/${acq()}/review-table?files=${files.join(',')}`)).body;
const field = (t, name) => t.fields.find((f) => f.field === name);

beforeAll(async () => {
  ids = await resetDb();
  u = await loginAll();
});

describe('review table from the first agreement (01) and commercial terms (02)', () => {
  it('effective date: 15 June 2027 (01, clause 1) vs 1 July 2027 (02, proposed) => different values', async () => {
    const f = field(await table([f01(), f02()]), 'effective_date');
    expect(f.status).toBe('different');
    expect(f.statusLabel).toBe('Different values — needs review');
    const v1 = f.values.find((v) => v.valueNorm === '2027-06-15');
    const v2 = f.values.find((v) => v.valueNorm === '2027-07-01');
    expect(v1.display).toBe('15 June 2027');
    expect(v1.citations[0]).toMatchObject({ proposed: false, location: '1. Effective date', sentence: 'This agreement takes effect on 15 June 2027.' });
    expect(v1.citations[0].source).toMatchObject({ type: 'file', fileId: f01(), sourceId: 'SRC-AGREEMENT', sourceRevision: 1, state: 'current' });
    expect(v2.citations[0].proposed).toBe(true);
    expect(v2.citations[0].source.fileId).toBe(f02());
  });

  it('liability cap: INR 3,000,000 vs INR 5,000,000 (proposed) => different values', async () => {
    const f = field(await table([f01(), f02()]), 'liability_cap');
    expect(f.status).toBe('different');
    expect(f.values.map((v) => v.display).sort()).toEqual(['INR 3,000,000', 'INR 5,000,000']);
    expect(f.values.find((v) => v.valueNorm === '5000000').proposedOnly).toBe(true);
  });

  it('notice period: Unknown — not 0 days; 01 has no notice clause; 02 says none agreed', async () => {
    const f = field(await table([f01(), f02()]), 'notice_period');
    expect(f.status).toBe('unknown');
    expect(f.statusLabel).toBe('Unknown — not 0 days');
    expect(f.values).toEqual([]);
    expect(JSON.stringify(f)).not.toMatch(/"0 days"|"valueNorm":"0"/);
    expect(f.notStatedIn).toContain('01_acquisition_agreement_v1.docx');
    expect(f.unknownStatements[0]).toMatchObject({ kind: 'unknown', sentence: 'No notice period has been agreed.' });
    expect(f.unknownStatements[0].source.fileId).toBe(f02());
  });

  it('each value links to the exact sentence in that exact file version', async () => {
    const f = field(await table([f01(), f02()]), 'effective_date');
    for (const v of f.values) {
      const c = v.citations[0];
      const paras = (await u.arjun.get(`/api/files/${c.source.fileId}/paragraphs`)).body.paragraphs;
      const p = paras.find((x) => x.idx === c.source.paragraphIdx);
      expect(p.text).toContain(c.sentence);
    }
  });

  it('people outside the case cannot read the table (same 404)', async () => {
    expect((await u.leena.get(`/api/matters/${acq()}/review-table`)).status).toBe(404);
    expect((await u.nisha.get(`/api/matters/${ids.matters['A-RESTRICTED-002']}/review-table`)).status).toBe(404);
  });
});

describe('lawyer correction', () => {
  it('Arjun enters INR 4,000,000: shown as a lawyer correction, originals and sources stay visible, no approval created', async () => {
    const r = await u.arjun.post(`/api/matters/${acq()}/corrections`).send({ field: 'liability_cap', value: 'INR 4,000,000', note: 'Client instruction 19 June' });
    expect(r.status).toBe(201);
    const f = field(await table([f01(), f02()]), 'liability_cap');
    expect(f.correction).toMatchObject({ kind: 'lawyer_correction', display: 'INR 4,000,000', createdByName: expect.stringMatching(/Arjun/), source: null });
    expect(f.values.map((v) => v.display).sort()).toEqual(['INR 3,000,000', 'INR 5,000,000']);
    expect(f.status).toBe('different'); // a correction does not settle the review
    expect((await db('approvals').count({ n: '*' }).first()).n).toBe(0);
  });

  it('a newer correction replaces the old one, which stays in history; withdraw works', async () => {
    await u.maya.post(`/api/matters/${acq()}/corrections`).send({ field: 'liability_cap', value: '4500000' });
    let f = field(await table([f01()]), 'liability_cap');
    expect(f.correction.display).toBe('INR 4,500,000');
    expect(f.correctionHistory).toHaveLength(2);
    expect((await u.maya.post(`/api/findings/${f.correction.id}/withdraw`)).status).toBe(200);
    f = field(await table([f01()]), 'liability_cap');
    expect(f.correction).toBeNull();
    expect(f.correctionHistory.every((c) => c.withdrawnAt)).toBe(true);
  });

  it('rejects values it cannot read, and reviewers cannot enter corrections', async () => {
    expect((await u.arjun.post(`/api/matters/${acq()}/corrections`).send({ field: 'notice_period', value: 'soon' })).status).toBe(400);
    expect((await u.arjun.post(`/api/matters/${acq()}/corrections`).send({ field: 'notice_period', value: '0' })).status).toBe(400);
    expect((await u.kabir.post(`/api/matters/${acq()}/corrections`).send({ field: 'liability_cap', value: '4000000' })).status).toBe(404);
  });
});

describe('references after moving a cited clause, deleting a commented paragraph and importing 07', () => {
  let branchId;
  let file07;
  const head = async () => (await u.arjun.get(`/api/branches/${branchId}`)).body.head;
  const send = (ops) => u.arjun.post(`/api/branches/${branchId}/ops`).send({ opId: crypto.randomUUID(), ops });
  const refs = async () => (await u.arjun.get(`/api/branches/${branchId}/references`)).body;

  beforeAll(() => { branchId = ids.branches['01_acquisition_agreement_v1.docx']; });

  it('setup: values read from the draft, and Kabir comments on the confidentiality paragraph', async () => {
    const r = await u.arjun.post(`/api/branches/${branchId}/findings`);
    expect(r.status).toBe(201);
    expect(r.body.count).toBe(2); // effective date + liability cap
    const h = await head();
    const conf = h.content.blocks.find((b) => /^Each party shall protect/.test(text(b)));
    expect((await u.kabir.post(`/api/branches/${branchId}/comments`).send({ blockId: conf.blockId, body: 'Is three years enough?' })).status).toBe(201);
    const x = await refs();
    expect(x.citations.filter((c) => c.source.type === 'draft').every((c) => c.source.state === 'valid')).toBe(true);
  });

  it('moving the cited effective-date clause keeps its citation valid ("moved")', async () => {
    const h = await head();
    const eff = h.content.blocks.find((b) => /takes effect/.test(text(b)));
    const last = h.content.blocks.at(-1);
    await send([{ type: 'move', blockId: eff.blockId, afterBlockId: last.blockId }]);
    const c = (await refs()).citations.find((x) => x.source.type === 'draft' && x.field === 'effective_date');
    expect(c.source.state).toBe('moved');
    expect(c.needsReview).toBe(false);
  });

  it('deleting the commented paragraph keeps the comment and flags it for review', async () => {
    const h = await head();
    const conf = h.content.blocks.find((b) => /^Each party shall protect/.test(text(b)));
    await send([{ type: 'delete', blockId: conf.blockId, base: conf }]);
    const c = (await refs()).comments.find((x) => x.body === 'Is three years enough?');
    expect(c.anchorState).toBe('unresolved');
    expect(c.needsReview).toBe(true);
  });

  it('changing the cited liability sentence flags that citation as "changed"', async () => {
    const h = await head();
    const cap = h.content.blocks.find((b) => /INR 3,000,000/.test(text(b)));
    await send([{ type: 'update', blockId: cap.blockId, base: cap, next: { ...cap, runs: [{ text: text(cap).replace('INR 3,000,000', 'INR 4,000,000') }] } }]);
    const c = (await refs()).citations.find((x) => x.source.type === 'draft' && x.field === 'liability_cap');
    expect(c.source.state).toBe('changed');
    expect(c.needsReview).toBe(true);
    // The citation still opens the exact version it was read from.
    const rev = await u.arjun.get(`/api/revisions/${c.source.revisionId}`);
    expect(rev.status).toBe(200);
    expect(rev.body.revision.content.blocks.find((b) => b.blockId === c.source.blockId).runs[0].text).toContain('INR 3,000,000');
  });

  it('importing 07 as the replacement for 01 does not redirect 01 citations: they show "Older version" and still open', async () => {
    const buf = await fs.readFile(path.join(config.sampleDataDir, 'sources', '07_acquisition_agreement_v2.docx'));
    const up = await u.arjun.post(`/api/matters/${acq()}/files`).field('replacesFileId', f01()).attach('file', buf, '07_acquisition_agreement_v2.docx');
    expect(up.status).toBe(201);
    file07 = up.body.fileId;
    const f = field(await table([f01(), f02(), file07]), 'effective_date');
    const c01 = f.values.find((v) => v.valueNorm === '2027-06-15').citations[0];
    expect(c01.source.fileId).toBe(f01());
    expect(c01.source.state).toBe('older_version');
    const c07 = f.values.find((v) => v.valueNorm === '2027-07-01').citations.find((c) => c.source.fileId === file07);
    expect(c07.source).toMatchObject({ sourceId: 'SRC-AGREEMENT', sourceRevision: 2, state: 'current' });
    expect((await u.arjun.get(`/api/files/${f01()}/preview`)).status).toBe(200);
    const refsNow = await refs();
    expect(refsNow.citations.find((x) => x.source.fileId === f01() && x.field === 'effective_date').source.state).toBe('older_version');
    // 07 adds a 30-day notice period.
    expect(field(await table([file07]), 'notice_period').values[0].display).toBe('30 days');
  });

  it('a source that can no longer be opened shows "Source unavailable"', async () => {
    const row = await db('files').where({ id: f02() }).first();
    const p = path.join(config.storageDir, row.storage_key);
    const saved = await fs.readFile(p);
    await fs.writeFile(p, Buffer.from('damaged'));
    try {
      const f = field(await table([f02()]), 'liability_cap');
      expect(f.values[0].citations[0].source.state).toBe('unavailable');
      expect((await refs()).citations.find((x) => x.source.fileId === f02()).needsReview).toBe(true);
    } finally {
      await fs.writeFile(p, saved);
    }
  });
});
