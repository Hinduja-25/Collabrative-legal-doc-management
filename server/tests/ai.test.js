// Task 5: AI rewrite of selected text, demo mode (prepared replies).
// One test per case in sample_data/ai_cases.json, mostly on sentences OTHER
// than the example, to show the checks are generic:
//   NORMAL, DELAYED_RESULT, DUPLICATE_RESULT, CANCELLED, RETRY_OLD_REPLY,
//   ACCESS_REMOVED, CONTEXT_REMOVED, FAILED
// plus: service allow-list, case separation, review rules, restart recovery.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { resetDb, loginAll, db } from './helpers.js';
import { config } from '../src/config.js';
import { recoverAiOnStartup } from '../src/ai/aiService.js';

let ids;
let u;
const text = (b) => (b?.runs || []).map((r) => r.text).join('');
const docId = () => ids.documents['01_acquisition_agreement_v1.docx'];
const main = () => ids.branches['01_acquisition_agreement_v1.docx'];
const acq = () => ids.matters['A-ACQ-001'];
const head = async (branchId = main()) => (await u.maya.get(`/branches/${branchId}`)).body.head;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const INSTRUCTION = 'Make this clearer without changing its meaning or any amounts.';

/** Body for a request on the words `phrase` inside the paragraph matching `re`. */
async function selection(branchId, re, phrase) {
  const h = await head(branchId);
  const b = h.content.blocks.find((x) => re.test(text(x)));
  const t = text(b);
  const start = t.indexOf(phrase);
  if (start === -1) throw new Error(`phrase not found: ${phrase}`);
  return { blockId: b.blockId, start, end: start + phrase.length, selectionText: phrase };
}

async function ask(who, branchId, re, phrase, extra = {}) {
  const body = { ...(await selection(branchId, re, phrase)), instruction: INSTRUCTION, ...extra };
  const r = await u[who].post(`/branches/${branchId}/ai-requests`).send(body);
  if (r.status !== 201) throw new Error(`ask failed ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.id;
}

const getReq = async (id, branchId = main(), who = 'maya') => (await u[who].get(`/branches/${branchId}/ai-requests`)).body.requests.find((r) => r.id === id);

async function waitFor(id, pred, branchId = main()) {
  for (let i = 0; i < 200; i++) {
    const r = await getReq(id, branchId);
    if (r && pred(r)) return r;
    await sleep(20);
  }
  throw new Error(`timeout waiting for request ${id}: ${JSON.stringify(await getReq(id, branchId))}`);
}
const held = (r) => r.waitingForDelivery;
const reviewable = (r) => r.state === 'waiting_for_review';

async function setText(who, branchId, re, fn) {
  const h = await head(branchId);
  const b = h.content.blocks.find((x) => re.test(text(x)));
  const r = await u[who].post(`/branches/${branchId}/ops`).send({ opId: crypto.randomUUID(), ops: [{ type: 'update', blockId: b.blockId, base: b, next: { ...b, runs: [{ text: fn(text(b)) }] } }] });
  expect(r.status).toBe(200);
}

const revisionCount = async () => (await db('revisions').where({ document_id: docId() }).count({ n: '*' }))[0].n;
const PARTIES = /^Parties:/;
const CONF = /^Each party shall protect|^Each party must protect/;
const CAP = /aggregate liability|total liability/;
const EFFECTIVE = /takes effect|starts on/;

beforeAll(async () => {
  ids = await resetDb();
  u = await loginAll();
});
afterAll(() => { config.aiDemoStepMs = 5; });

describe('case instructions (context)', () => {
  it('are seeded with their source paragraph and kept per case', async () => {
    const acqItems = (await u.maya.get(`/matters/${acq()}/ai-context`)).body.items;
    expect(acqItems.map((i) => i.id).sort()).toEqual([ids.aiContext.confidentiality, ids.aiContext.cap].sort());
    const conf = acqItems.find((i) => i.id === ids.aiContext.confidentiality);
    expect(conf.source).toMatchObject({ fileName: '03_bilingual_client_note.docx', paragraphIdx: expect.any(Number) });
    expect(conf.source.paragraphText).toMatch(/Preserve the confidentiality clause/);
    const mal = (await u.leena.get(`/matters/${ids.matters['B-MATTER-001']}/ai-context`)).body.items;
    expect(mal.map((i) => i.id)).toEqual([ids.aiContext.malabar]);
    expect((await u.leena.get(`/matters/${acq()}/ai-context`)).status).toBe(404);
    expect((await u.maya.get(`/matters/${ids.matters['B-MATTER-001']}/ai-context`)).status).toBe(404);
  });

  it('can be added, corrected (new version) and deleted; sources must be in the same case', async () => {
    const r = await u.arjun.post(`/matters/${acq()}/ai-context`).send({ title: 'Tone', text: 'Use plain English.', sourceFileId: ids.files['05_requested_amendments.docx'], sourceParagraphIdx: 0 });
    expect(r.status).toBe(201);
    const p = await u.arjun.patch(`/ai-context/${r.body.id}`).send({ text: 'Use plain, short English.' });
    expect(p.body.version).toBe(2);
    expect((await u.arjun.delete(`/ai-context/${r.body.id}`)).status).toBe(200);
    expect((await u.maya.get(`/matters/${acq()}/ai-context`)).body.items.find((i) => i.id === r.body.id)).toBeUndefined();
    // a Malabar file cannot be the source of a Sahyadri instruction
    expect((await u.arjun.post(`/matters/${acq()}/ai-context`).send({ title: 'x', text: 'y', sourceFileId: ids.files['09_malabar_supplier_agreement.docx'] })).status).toBe(404);
    expect((await u.kabir.post(`/matters/${acq()}/ai-context`).send({ title: 'x', text: 'y' })).status).toBe(404);
    expect((await u.leena.patch(`/ai-context/${ids.aiContext.cap}`).send({ text: 'z' })).status).toBe(404);
  });
});

describe('who may ask, and what may be sent', () => {
  it('reviewers and other firms cannot ask; reviewers can see; another case’s context is refused', async () => {
    const body = { ...(await selection(main(), PARTIES, 'Parties:')), instruction: INSTRUCTION };
    expect((await u.kabir.post(`/branches/${main()}/ai-requests`).send(body)).status).toBe(404);
    expect((await u.leena.post(`/branches/${main()}/ai-requests`).send(body)).status).toBe(404);
    expect((await u.leena.get(`/branches/${main()}/ai-requests`)).status).toBe(404);
    expect((await u.kabir.get(`/branches/${main()}/ai-requests`)).status).toBe(200);
    expect((await u.arjun.post(`/branches/${main()}/ai-requests`).send({ ...body, contextIds: [ids.aiContext.malabar] })).status).toBe(404);
  });

  it('a selection that is not in the saved version is refused', async () => {
    const body = { ...(await selection(main(), PARTIES, 'Parties:')), instruction: INSTRUCTION, selectionText: 'Not there' };
    expect((await u.arjun.post(`/branches/${main()}/ai-requests`).send(body)).status).toBe(409);
  });

  it('services not in AI_ALLOWED_SERVICES are blocked, and the block is logged without text', async () => {
    const before = (await db('ai_requests').count({ n: '*' }))[0].n;
    const body = { ...(await selection(main(), CAP, 'This amount is subject to negotiation')), instruction: INSTRUCTION };
    for (const service of ['external-api', 'some-other-service']) {
      const r = await u.arjun.post(`/branches/${main()}/ai-requests`).send({ ...body, service });
      expect(r.status).toBe(403);
      expect(r.body.error).toMatch(/not allowed to receive case information/);
    }
    expect((await db('ai_requests').count({ n: '*' }))[0].n).toBe(before);
    const blocked = await db('ai_outbound_log').where({ allowed: false });
    expect(blocked.length).toBe(2);
    for (const b of blocked) expect(JSON.stringify(b.data_summary)).not.toMatch(/negotiation/);
    const cfg = (await u.arjun.get('/ai/config')).body;
    expect(cfg.services.find((s) => s.name === 'demo-local').allowed).toBe(true);
    expect(cfg.services.find((s) => s.name === 'external-api').allowed).toBe(false);
    expect(cfg.scenarios.map((s) => s.id)).toEqual(expect.arrayContaining(['NORMAL', 'DELAYED_RESULT', 'DUPLICATE_RESULT', 'CANCELLED', 'RETRY_OLD_REPLY', 'ACCESS_REMOVED', 'CONTEXT_REMOVED', 'FAILED']));
  });
});

describe('NORMAL: queue, progress, proposal, accept / reject / undo', () => {
  let otherBranch;
  let reqId;
  let accepted;

  it('records case, branch, input version, selection and context; shows progress and sources', async () => {
    otherBranch = (await u.arjun.post(`/revisions/${(await head()).id}/branches`).send({ name: 'ai-untouched' })).body.branchId;
    const inputHead = await head();
    reqId = await ask('arjun', main(), CONF, 'Each party shall protect confidential transaction information', { contextIds: [ids.aiContext.confidentiality], scenario: 'NORMAL' });
    const row = await db('ai_requests').where({ id: reqId }).first();
    expect(row).toMatchObject({ matter_id: acq(), branch_id: main(), input_revision_id: inputHead.id, selection_start: 0, scenario: 'NORMAL' });
    const r = await waitFor(reqId, reviewable);
    expect(r.progress).toBe(100);
    expect(r.inputSeq).toBe(inputHead.seq);
    expect(r.sources[0]).toMatchObject({ type: 'draft', revisionId: inputHead.id });
    expect(r.sources[1]).toMatchObject({ type: 'instruction', fileName: '03_bilingual_client_note.docx', state: 'current' });
    expect(r.proposal).toMatchObject({ oldText: 'Each party shall protect confidential transaction information', proposedText: 'Each party must protect confidential transaction information', safeToApply: true });
    expect(r.events.map((e) => e.text).join('\n')).toMatch(/asked for a rewrite[\s\S]*Reply received for attempt 1/);
  });

  it('accept creates exactly one normal revision on the selected branch; other branches are untouched', async () => {
    const before = await revisionCount();
    const otherBefore = await head(otherBranch);
    const p = (await getReq(reqId)).proposal;
    const a = await u.arjun.post(`/ai-proposals/${p.id}/accept`).send({});
    expect(a.status).toBe(200);
    accepted = a.body;
    const h = await head();
    expect(h.id).toBe(accepted.revisionId);
    expect(text(h.content.blocks.find((b) => CONF.test(text(b))))).toBe('Each party must protect confidential transaction information for three years from the effective date. Disclosure to an authorised adviser is permitted only for work on this transaction.');
    expect(await revisionCount()).toBe(before + 1);
    expect(await db('revisions').where({ id: accepted.revisionId }).first()).toMatchObject({ kind: 'ai', author_id: u.arjun.userId, branch_id: main() });
    expect((await head(otherBranch)).id).toBe(otherBefore.id);
    // accepting again does not apply it twice
    const again = await u.maya.post(`/ai-proposals/${p.id}/accept`).send({});
    expect(again.body).toMatchObject({ revisionId: accepted.revisionId, duplicate: true });
    expect(await revisionCount()).toBe(before + 1);
    const r = await getReq(reqId);
    expect(r).toMatchObject({ state: 'completed', proposal: { status: 'accepted', appliedSeq: accepted.seq } });
    // the audit log names the person, case and version, never the text
    const logRows = await db('activity_log').where({ target_type: 'ai_request', target_id: reqId });
    expect(logRows.find((l) => l.action === 'ai.accepted')).toMatchObject({ actor_id: u.arjun.userId, matter_id: acq(), revision_id: accepted.revisionId });
    for (const l of logRows) expect(JSON.stringify(l.meta || '')).not.toMatch(/protect|confidential/);
  });

  it('undo creates a new version with the old text, once', async () => {
    const p = (await getReq(reqId)).proposal;
    const un = await u.arjun.post(`/ai-proposals/${p.id}/undo`).send({});
    expect(un.status).toBe(200);
    expect(un.body.seq).toBeGreaterThan(accepted.seq);
    const h = await head();
    expect(text(h.content.blocks.find((b) => CONF.test(text(b))))).toMatch(/^Each party shall protect/);
    expect((await u.arjun.post(`/ai-proposals/${p.id}/undo`).send({})).body).toMatchObject({ duplicate: true, revisionId: un.body.revisionId });
    expect((await db('revisions').where({ id: un.body.revisionId }).first()).kind).toBe('ai_undo');
    // the accepted version is still in history, unchanged
    expect((await db('revisions').where({ id: accepted.revisionId }).first()).kind).toBe('ai');
  });

  it('the ai_cases.json example gets its prepared reply; reject changes nothing', async () => {
    const example = JSON.parse(fs.readFileSync(path.join(config.sampleDataDir, 'ai_cases.json'), 'utf8')).example;
    const id = await ask('arjun', main(), CAP, example.selection);
    const r = await waitFor(id, reviewable);
    expect(r.proposal.proposedText).toBe(example.proposed_text);
    const before = (await head()).id;
    expect((await u.arjun.post(`/ai-proposals/${r.proposal.id}/reject`).send({})).status).toBe(200);
    expect((await head()).id).toBe(before);
    expect(await getReq(id)).toMatchObject({ state: 'completed', proposal: { status: 'rejected' } });
    expect((await u.arjun.post(`/ai-proposals/${r.proposal.id}/accept`).send({})).status).toBe(409);
  });

  it('feedback is recorded', async () => {
    expect((await u.arjun.post(`/ai-requests/${reqId}/feedback`).send({ rating: 'up', note: 'Clearer' })).status).toBe(201);
    expect(await db('ai_feedback').where({ request_id: reqId }).first()).toMatchObject({ rating: 'up', note: 'Clearer' });
  });
});

describe('DELAYED_RESULT: the sentence is edited before the late reply arrives', () => {
  it('the late reply cannot overwrite the newer text; a fresh proposal can be asked for', async () => {
    const id = await ask('arjun', main(), EFFECTIVE, 'This agreement takes effect on 15 June 2027.', { scenario: 'DELAYED_RESULT' });
    const r0 = await waitFor(id, held);
    expect(r0).toMatchObject({ state: 'running', progress: 90 });
    await setText('nisha', main(), EFFECTIVE, (t) => t.replace('15 June 2027', '1 July 2027'));
    const newer = await head();
    const d = await u.arjun.post(`/ai/attempts/${r0.attempts[0].id}/deliver`).send({});
    expect(d.body.outcome).toBe('proposal');
    const r = await getReq(id);
    expect(r.proposal.safeToApply).toBe(false);
    expect(r.proposal.problems.join(' ')).toMatch(/paragraph changed after this request/);
    const a = await u.arjun.post(`/ai-proposals/${r.proposal.id}/accept`).send({});
    expect(a.status).toBe(409);
    expect(a.body.stale).toBe(true);
    expect((await head()).id).toBe(newer.id);
    expect(text((await head()).content.blocks.find((b) => EFFECTIVE.test(text(b))))).toContain('1 July 2027');
    expect(await getReq(id)).toMatchObject({ state: 'completed', proposal: { status: 'stale' } });

    const again = await u.arjun.post(`/ai-requests/${id}/ask-again`).send({});
    expect(again.status).toBe(201);
    const fresh = await waitFor(again.body.id, reviewable);
    expect(fresh.inputSeq).toBe(newer.seq);
    expect(fresh.selectionText).toBe('This agreement takes effect on 1 July 2027.');
    expect(fresh.proposal.proposedText).toBe('This agreement starts on 1 July 2027.');
    expect((await u.arjun.post(`/ai-proposals/${fresh.proposal.id}/accept`).send({})).status).toBe(200);
  });
});

describe('DUPLICATE_RESULT: the same reply arrives twice, accept is sent twice', () => {
  it('one proposal, one revision', async () => {
    const id = await ask('arjun', main(), CONF, 'Disclosure to an authorised adviser is permitted only for work on this transaction.', { scenario: 'DUPLICATE_RESULT' });
    const r = await waitFor(id, (x) => x.state === 'waiting_for_review' && x.attempts[0].repliesReceived >= 2);
    expect(await db('ai_proposals').where({ request_id: id })).toHaveLength(1);
    expect(r.events.map((e) => e.text).join('\n')).toMatch(/arrived again — ignored/);
    expect((await u.arjun.post(`/ai/attempts/${r.attempts[0].id}/deliver`).send({})).body.outcome).toBe('duplicate');
    const before = await revisionCount();
    const [a, b] = await Promise.all([
      u.arjun.post(`/ai-proposals/${r.proposal.id}/accept`).send({}),
      u.maya.post(`/ai-proposals/${r.proposal.id}/accept`).send({}),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body.revisionId).toBe(b.body.revisionId);
    expect(await revisionCount()).toBe(before + 1);
  });
});

describe('CANCELLED: the reply arrives after cancel', () => {
  it('is ignored and the draft is unchanged', async () => {
    const id = await ask('arjun', main(), CAP, 'This amount is subject to negotiation and partner review.', { scenario: 'CANCELLED' });
    const r0 = await waitFor(id, held);
    const before = (await head()).id;
    expect((await u.arjun.post(`/ai-requests/${id}/cancel`).send({})).status).toBe(200);
    expect((await u.arjun.post(`/ai-requests/${id}/cancel`).send({})).status).toBe(409);
    const d = await u.arjun.post(`/ai/attempts/${r0.attempts[0].id}/deliver`).send({});
    expect(d.body.outcome).toBe('ignored_cancelled');
    const r = await getReq(id);
    expect(r).toMatchObject({ state: 'cancelled', proposal: null });
    expect(r.events.map((e) => e.text).join('\n')).toMatch(/after the request was cancelled — ignored/);
    expect((await head()).id).toBe(before);
  });
});

describe('RETRY_OLD_REPLY: attempt 1 replies after attempt 2 started', () => {
  it('keeps attempt identity: the old reply is ignored, the new attempt’s reply is used', async () => {
    const id = await ask('arjun', main(), CAP, 'This amount is subject to negotiation and partner review.', { scenario: 'RETRY_OLD_REPLY' });
    const r0 = await waitFor(id, held);
    const attempt1 = r0.attempts[0];
    await u.arjun.post(`/ai-requests/${id}/cancel`).send({});
    const rt = await u.arjun.post(`/ai-requests/${id}/retry`).send({});
    expect(rt.body.attemptNo).toBe(2);
    const r1 = await waitFor(id, (x) => x.currentAttemptNo === 2 && held(x));
    expect(r1.attempts.map((a) => [a.attemptNo, a.state])).toEqual([[1, 'cancelled'], [2, 'running']]);
    expect((await u.arjun.post(`/ai/attempts/${attempt1.id}/deliver`).send({})).body.outcome).toBe('ignored_old_attempt');
    expect((await getReq(id)).proposal).toBeNull();
    const attempt2 = r1.attempts[1];
    expect((await u.arjun.post(`/ai/attempts/${attempt2.id}/deliver`).send({})).body.outcome).toBe('proposal');
    const r = await getReq(id);
    expect(r.proposal).toMatchObject({ attemptNo: 2, proposedText: 'This amount depends on negotiation and partner review.' });
    expect(r.events.map((e) => e.text).join('\n')).toMatch(/late reply from attempt 1 arrived while attempt 2 is current — ignored/);
  });
});

describe('FAILED: the service returns an error', () => {
  it('shows a clear failure, keeps the draft, and retry works', async () => {
    const before = (await head()).id;
    const id = await ask('arjun', main(), PARTIES, 'Parties:', { scenario: 'FAILED' });
    const r = await waitFor(id, (x) => x.state === 'failed');
    expect(r.statusReason).toMatch(/returned an error.*draft was not changed/);
    expect(r.attempts[0]).toMatchObject({ state: 'failed', error: expect.stringMatching(/error/) });
    expect((await head()).id).toBe(before);
    expect((await u.arjun.post(`/ai-requests/${id}/retry`).send({})).status).toBe(200);
    const r2 = await waitFor(id, reviewable);
    expect(r2.proposal).toMatchObject({ attemptNo: 2, unchanged: true }); // "Parties:" has nothing to simplify
    expect((await u.arjun.post(`/ai-proposals/${r2.proposal.id}/accept`).send({})).status).toBe(400);
  });
});

describe('CONTEXT_REMOVED: the case instruction is corrected or deleted while the request waits', () => {
  it('a corrected instruction makes the reply visible as out of date; it is not applied', async () => {
    const id = await ask('arjun', main(), CAP, 'This amount is subject to negotiation and partner review.', { scenario: 'CONTEXT_REMOVED', contextIds: [ids.aiContext.cap] });
    const r0 = await waitFor(id, held);
    expect((await u.maya.patch(`/ai-context/${ids.aiContext.cap}`).send({ text: 'Client withdrew this request. Keep INR 3,000,000.' })).status).toBe(200);
    await u.arjun.post(`/ai/attempts/${r0.attempts[0].id}/deliver`).send({});
    const r = await getReq(id);
    expect(r.proposal.safeToApply).toBe(false);
    expect(r.proposal.problems.join(' ')).toMatch(/was corrected after this request \(v1 → v2\)/);
    expect(r.sources.find((s) => s.type === 'instruction').state).toBe('changed');
    const before = (await head()).id;
    expect((await u.arjun.post(`/ai-proposals/${r.proposal.id}/accept`).send({})).status).toBe(409);
    expect((await head()).id).toBe(before);
  });

  it('a deleted instruction too, and its text is no longer sent', async () => {
    const id = await ask('arjun', main(), PARTIES, 'Parties:', { scenario: 'CONTEXT_REMOVED', contextIds: [ids.aiContext.confidentiality] });
    const r0 = await waitFor(id, held);
    expect((await u.maya.delete(`/ai-context/${ids.aiContext.confidentiality}`)).status).toBe(200);
    await u.arjun.post(`/ai/attempts/${r0.attempts[0].id}/deliver`).send({});
    const r = await getReq(id);
    expect(r.proposal.problems.join(' ')).toMatch(/was deleted after this request/);
    expect(r.sources.find((s) => s.type === 'instruction').state).toBe('deleted');
    // deleted instructions cannot be used for new requests
    const body = { ...(await selection(main(), PARTIES, 'Parties:')), instruction: INSTRUCTION, contextIds: [ids.aiContext.confidentiality] };
    expect((await u.arjun.post(`/branches/${main()}/ai-requests`).send(body)).status).toBe(404);
  });
});

describe('review rules: an accepted AI edit is a normal edit', () => {
  it('it supersedes an approval of the branch it changed', async () => {
    const h = await head();
    const br = (await u.arjun.post(`/revisions/${h.id}/branches`).send({ name: 'ai-review' })).body.branchId;
    await setText('arjun', br, /^Prepared for review/, (t) => `${t} Draft for discussion.`);
    const rid = (await u.arjun.post(`/documents/${docId()}/reviews`).send({ sourceBranchId: br, targetBranchId: main(), title: 'AI review rules' })).body.id;
    const pv = (await u.arjun.post(`/reviews/${rid}/previews`).send({})).body.preview;
    const approvalId = (await u.maya.post(`/reviews/${rid}/approve`).send({ previewId: pv.id })).body.approvalId;
    expect(approvalId).toBeTruthy();
    const id = await ask('arjun', br, CAP, 'This amount is subject to negotiation and partner review.');
    const r = await waitFor(id, reviewable, br);
    expect((await u.arjun.post(`/ai-proposals/${r.proposal.id}/accept`).send({})).status).toBe(200);
    const d = (await u.maya.get(`/reviews/${rid}`)).body;
    expect(d.approvals.find((a) => a.id === approvalId).status).toBe('superseded');
    expect((await u.maya.post(`/reviews/${rid}/merge`).send({ approvalId })).status).toBe(409);
  });
});

describe('restart recovery', () => {
  it('an automatic attempt interrupted by a restart is marked failed; retry finishes it', async () => {
    config.aiDemoStepMs = 60000; // the attempt would still be running when the "restart" happens
    const id = await ask('arjun', main(), CAP, 'This amount is subject to negotiation and partner review.');
    config.aiDemoStepMs = 5;
    expect(await recoverAiOnStartup()).toBeGreaterThanOrEqual(1);
    const r = await getReq(id);
    expect(r).toMatchObject({ state: 'failed', statusReason: expect.stringMatching(/server restart/) });
    await u.arjun.post(`/ai-requests/${id}/retry`).send({});
    await waitFor(id, reviewable);
  });
});

describe('ACCESS_REMOVED: the requester loses access while the request waits', () => {
  it('a ready proposal cannot be accepted by a removed user (fresh check); a held reply is discarded', async () => {
    const ready = await ask('nisha', main(), CAP, 'This amount is subject to negotiation and partner review.');
    const rr = await waitFor(ready, reviewable);
    const id = await ask('nisha', main(), PARTIES, 'Parties:', { scenario: 'ACCESS_REMOVED' });
    const r0 = await waitFor(id, held);
    const before = (await head()).id;

    expect((await u.maya.delete(`/matters/${acq()}/members/${u.nisha.userId}`)).status).toBe(200);
    expect((await u.nisha.post(`/ai-proposals/${rr.proposal.id}/accept`).send({})).status).toBe(404);
    expect((await u.nisha.get(`/branches/${main()}/ai-requests`)).status).toBe(404);
    expect((await u.nisha.post(`/ai-requests/${id}/retry`).send({})).status).toBe(404);

    const d = await u.maya.post(`/ai/attempts/${r0.attempts[0].id}/deliver`).send({});
    expect(d.body.outcome).toBe('discarded_no_access');
    const r = await getReq(id);
    expect(r).toMatchObject({ state: 'failed', proposal: null, statusReason: expect.stringMatching(/no longer has access/) });
    expect(await db('ai_proposals').where({ request_id: id })).toHaveLength(0);
    expect((await head()).id).toBe(before);
  });
});
