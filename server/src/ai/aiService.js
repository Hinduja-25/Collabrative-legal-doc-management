// AI rewrite of selected text (Task 5): request -> attempt(s) -> reply ->
// proposal -> a person accepts, rejects or undoes it.
//
//   queued ──► running (progress) ──► waiting_for_review ──► completed (accepted / rejected / not applied)
//      │            │   └─► failed ──(retry: new attempt)──► queued
//      └────────────┴─► cancelled ──(retry: new attempt)──► queued
//
// Safety rules (none of them depends on the prepared replies):
//   * A request records its case, branch, input version, paragraph text,
//     selection and the exact versions of the case instructions it used.
//   * Each attempt has its own random token. A reply is accepted only for the
//     request's CURRENT attempt, only while the request is still running, only
//     once per attempt, and only if the requester STILL has access (fresh check).
//   * Accepting re-checks, inside one transaction with the branch locked: the
//     user's current EDIT permission, that the paragraph still has the exact
//     text the request was made for, that the case instructions are unchanged,
//     and that the request was not cancelled. Then it creates one normal
//     revision on that branch (same path as a human edit, so approvals of the
//     old head are superseded). A proposal applies at most once.
//   * Only the selection, the instruction and the chosen case instructions are
//     sent, and only to services listed in AI_ALLOWED_SERVICES.
//   * The activity log records ids, attempt numbers and reason codes, never text.
import crypto from 'node:crypto';
import { ACTIONS, AI_STATES as S, roleAllows } from '@legal-ws/shared';
import { db, parseJson } from '../db.js';
import { config } from '../config.js';
import { io } from '../socket.js';
import { accessBranch, getCaseAccess, requireCaseAccess, accessAiRequest } from '../auth/access.js';
import { HttpError, badRequest, conflict, notFound } from '../lib/errors.js';
import { logActivity } from '../lib/activity.js';
import { blockText, replaceRange } from '../docs/blocks.js';
import { getRevision, insertRevision } from '../docs/revisions.js';
import { generateReply, KNOWN_SERVICES, SCENARIOS, DEMO_SERVICE } from './demoProvider.js';

const ACTIVE = [S.QUEUED, S.RUNNING];
// Inside a transaction, read the latest committed rows (not the snapshot taken
// at the transaction's first read), so the checks see what was just committed.
const locking = (trx, q) => (trx === db ? q : q.forShare());
const sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); });

/** Tells everyone viewing the branch that an AI request changed (they refetch). */
export function emitAi(branchId, requestId = null) {
  io?.to(`branch:${branchId}`).emit('ai:changed', { branchId, requestId });
}

async function event(trx, req, action, { actorId = null, revisionId = null, meta = null } = {}) {
  await logActivity(trx, {
    matterId: req.matter_id, actorId, action, targetType: 'ai_request', targetId: req.id,
    documentId: req.document_id, branchId: req.branch_id, revisionId, meta,
  });
}

// ---------------------------------------------------------------- services --

export function serviceAllowed(service) {
  return Boolean(KNOWN_SERVICES[service]) && config.aiAllowedServices.includes(service);
}

/**
 * The only gate through which case data leaves for an AI service. Blocked
 * attempts are logged (ids and counts only) and refused with 403.
 */
async function checkOutbound(trx, { service, matterId, requestId, summary }) {
  const allowed = serviceAllowed(service);
  // A blocked attempt is logged outside the (rolled back) transaction.
  await (allowed ? trx : db)('ai_outbound_log').insert({
    request_id: allowed ? requestId : null, matter_id: matterId, service, allowed, data_summary: JSON.stringify(summary),
  });
  if (!allowed) {
    throw new HttpError(403, `The service “${service}” is not allowed to receive case information. Allowed: ${config.aiAllowedServices.join(', ') || 'none'} (AI_ALLOWED_SERVICES).`);
  }
}

/** What a service receives: the selection, the instruction and the chosen case instructions. Nothing else. */
async function payloadFor(req, trx = db) {
  const snap = parseJson(req.context_snapshot, []);
  const items = snap.length
    ? await trx('ai_context_items').whereIn('id', snap.map((s) => s.id)).where({ matter_id: req.matter_id }).whereNull('deleted_at')
    : [];
  return {
    selection: req.selection_text,
    instruction: req.instruction,
    context: items.map((i) => ({ title: i.title, text: i.text })),
  };
}

/** Calls the service. Only the demo service exists; anything else is refused or "not connected". */
async function callService(req) {
  if (!serviceAllowed(req.service)) return { error: `The service “${req.service}” is not allowed to receive case information.` };
  if (req.service !== DEMO_SERVICE || config.aiMode !== 'demo') return { error: `The service “${req.service}” is not connected in this prototype.` };
  const r = generateReply(await payloadFor(req));
  return { proposedText: r.proposedText, unchanged: r.unchanged, note: r.note };
}

// ---------------------------------------------------------------- requests --

const sameMatterContext = async (trx, matterId, ids) => {
  if (!ids.length) return [];
  const rows = await locking(trx, trx('ai_context_items').whereIn('id', ids).where({ matter_id: matterId }).whereNull('deleted_at'));
  if (rows.length !== new Set(ids).size) throw notFound(); // another case's (or a deleted) instruction
  return rows;
};

async function newAttempt(trx, req, attemptNo) {
  const id = crypto.randomUUID();
  await trx('ai_attempts').insert({
    id, request_id: req.id, attempt_no: attemptNo, attempt_token: crypto.randomBytes(24).toString('hex'), state: S.QUEUED, progress: 0,
  });
  return id;
}

/**
 * Starts a rewrite of `selectionText` = paragraph text [start, end) on the
 * branch's CURRENT saved version.
 */
export async function startRequest(userId, branchId, body) {
  const { blockId, start, end, selectionText, instruction, contextIds = [], service = DEMO_SERVICE, scenario = 'NORMAL', askedAgainFrom = null } = body;
  const out = await db.transaction(async (trx) => {
    const { row: branch } = await accessBranch(userId, branchId, ACTIONS.AI_REQUEST, trx);
    const locked = await trx('branches').where({ id: branch.id }).forUpdate().first();
    const head = await getRevision(locked.head_revision_id, trx);
    const block = head.content.blocks.find((b) => b.blockId === blockId);
    const text = blockText(block);
    if (!block || !(start >= 0 && end > start && end <= text.length) || text.slice(start, end) !== selectionText) {
      throw conflict('The selected text is not in the saved version yet. Wait for “✔ Saved” and select it again.');
    }
    const items = await sameMatterContext(trx, branch.matter_id, contextIds);
    const id = crypto.randomUUID();
    await checkOutbound(trx, {
      service, matterId: branch.matter_id, requestId: id,
      summary: { selectionChars: selectionText.length, instructionChars: instruction.length, contextItems: items.length },
    });
    const req = {
      id, matter_id: branch.matter_id, document_id: branch.document_id, branch_id: branch.id,
      input_revision_id: head.id, block_id: blockId, block_text: text, selection_text: selectionText,
      selection_start: start, selection_end: end, instruction,
      context_snapshot: JSON.stringify(items.map((i) => ({ id: i.id, version: i.version, title: i.title }))),
      service, scenario: SCENARIOS[scenario] ? scenario : 'NORMAL', state: S.QUEUED, current_attempt_no: 1, created_by: userId,
    };
    await trx('ai_requests').insert(req);
    const attemptId = await newAttempt(trx, req, 1);
    await event(trx, req, 'ai.requested', { actorId: userId, revisionId: head.id, meta: { attemptNo: 1, scenario: req.scenario, service, contextItems: items.length, askedAgainFrom } });
    return { id, attemptId, branchId: branch.id };
  });
  runAttempt(out.attemptId);
  emitAi(out.branchId, out.id);
  return out;
}

// ------------------------------------------------------------ the "service" --

/** Advances an attempt's progress. Returns false when the attempt should stop (cancelled, replaced, failed). */
async function setProgress(attemptId, progress) {
  return db.transaction(async (trx) => {
    const a = await trx('ai_attempts').where({ id: attemptId }).forUpdate().first();
    if (!a) return false;
    const req = await trx('ai_requests').where({ id: a.request_id }).forUpdate().first();
    if (!ACTIVE.includes(a.state) || !ACTIVE.includes(req.state) || req.current_attempt_no !== a.attempt_no) return false;
    await trx('ai_attempts').where({ id: a.id }).update({ state: S.RUNNING, progress, updated_at: new Date() });
    if (req.state !== S.RUNNING) await trx('ai_requests').where({ id: req.id }).update({ state: S.RUNNING, updated_at: new Date() });
    return { branchId: req.branch_id, requestId: req.id };
  });
}

/** Runs one attempt in the background (the simulated AI service). */
export async function runAttempt(attemptId) {
  try {
    for (const p of [10, 40, 70]) {
      await sleep(config.aiDemoStepMs);
      const ok = await setProgress(attemptId, p);
      if (!ok) return;
      emitAi(ok.branchId, ok.requestId);
    }
    const a = await db('ai_attempts').where({ id: attemptId }).first();
    const req = await db('ai_requests').where({ id: a.request_id }).first();
    const delivery = SCENARIOS[req.scenario]?.delivery || 'auto';
    if (delivery === 'hold') {
      const ok = await setProgress(attemptId, 90); // waits for "Deliver reply (demo)"
      if (ok) emitAi(ok.branchId, ok.requestId);
      return;
    }
    await sleep(config.aiDemoStepMs);
    const reply = delivery === 'fail' && a.attempt_no === 1
      ? { error: 'The AI service returned an error (simulated FAILED case). The draft was not changed. Press Retry.' }
      : await callService(req);
    await applyAiReply(a.attempt_token, reply);
    if (delivery === 'twice') await applyAiReply(a.attempt_token, reply);
  } catch (e) {
    // Background work must never crash the server; the attempt stays visible.
    if (!config.isTest) console.error('AI attempt failed to run:', e?.name); // eslint-disable-line no-console
  }
}

/** Demo control: delivers the (held or late) reply of any attempt. */
export async function deliverAttempt(userId, attemptId) {
  if (config.aiMode !== 'demo') throw notFound();
  const a = await db('ai_attempts').where({ id: attemptId }).first();
  if (!a) throw notFound();
  const req = await db('ai_requests').where({ id: a.request_id }).first();
  await requireCaseAccess(userId, req.matter_id, ACTIONS.READ);
  const delivery = SCENARIOS[req.scenario]?.delivery;
  const reply = delivery === 'fail' && a.attempt_no === 1
    ? { error: 'The AI service returned an error (simulated FAILED case). The draft was not changed. Press Retry.' }
    : await callService(req);
  return applyAiReply(a.attempt_token, reply);
}

/**
 * A reply arrives for the attempt identified by `token`.
 * @returns {{ outcome: string, requestId?: string }}
 */
export async function applyAiReply(token, reply) {
  const out = await db.transaction(async (trx) => {
    const found = await trx('ai_attempts').where({ attempt_token: String(token || '') }).first();
    if (!found) return { outcome: 'unknown_attempt' };
    const req = await trx('ai_requests').where({ id: found.request_id }).forUpdate().first();
    const a = await trx('ai_attempts').where({ id: found.id }).forUpdate().first();
    await trx('ai_attempts').where({ id: a.id }).update({ replies_received: a.replies_received + 1, updated_at: new Date() });
    const base = { requestId: req.id, branchId: req.branch_id };
    const meta = { attemptNo: a.attempt_no, currentAttemptNo: req.current_attempt_no };

    if (await trx('ai_proposals').where({ attempt_id: a.id }).forShare().first()) {
      await event(trx, req, 'ai.reply_duplicate', { meta });
      return { ...base, outcome: 'duplicate' };
    }
    if (a.attempt_no !== req.current_attempt_no) {
      await event(trx, req, 'ai.reply_old_attempt', { meta });
      return { ...base, outcome: 'ignored_old_attempt' };
    }
    if (req.state === S.CANCELLED || a.state === S.CANCELLED) {
      await event(trx, req, 'ai.reply_after_cancel', { meta });
      return { ...base, outcome: 'ignored_cancelled' };
    }
    if (!ACTIVE.includes(req.state) || !ACTIVE.includes(a.state)) {
      await event(trx, req, 'ai.reply_after_finish', { meta: { ...meta, state: req.state } });
      return { ...base, outcome: 'ignored_finished' };
    }
    // Fresh permission check of the person who asked: the reply is discarded,
    // not stored, if they lost access while it was running.
    const access = await getCaseAccess(req.created_by, req.matter_id, trx);
    if (!access || !roleAllows(access.role, ACTIONS.AI_REQUEST)) {
      const reason = 'The person who asked no longer has access to this case. The reply was discarded and not stored; the draft was not changed.';
      await trx('ai_attempts').where({ id: a.id }).update({ state: S.FAILED, error: 'access removed', updated_at: new Date() });
      await trx('ai_requests').where({ id: req.id }).update({ state: S.FAILED, status_reason: reason, updated_at: new Date() });
      await event(trx, req, 'ai.reply_no_access', { meta });
      return { ...base, outcome: 'discarded_no_access' };
    }
    if (reply?.error) {
      const error = String(reply.error).slice(0, 300);
      await trx('ai_attempts').where({ id: a.id }).update({ state: S.FAILED, error, updated_at: new Date() });
      await trx('ai_requests').where({ id: req.id }).update({ state: S.FAILED, status_reason: error, updated_at: new Date() });
      await event(trx, req, 'ai.failed', { meta });
      return { ...base, outcome: 'failed' };
    }
    const proposedText = String(reply?.proposedText ?? '').slice(0, 20000);
    await trx('ai_proposals').insert({
      id: crypto.randomUUID(), request_id: req.id, attempt_id: a.id, old_text: req.selection_text, proposed_text: proposedText,
      source_refs: JSON.stringify({ note: reply.note || null, unchanged: proposedText === req.selection_text }),
    });
    await trx('ai_attempts').where({ id: a.id }).update({ state: 'completed', progress: 100, updated_at: new Date() });
    await trx('ai_requests').where({ id: req.id }).update({ state: S.WAITING_FOR_REVIEW, status_reason: null, updated_at: new Date() });
    await event(trx, req, 'ai.reply_received', { meta });
    return { ...base, outcome: 'proposal' };
  });
  if (out.branchId) emitAi(out.branchId, out.requestId);
  return { outcome: out.outcome, requestId: out.requestId };
}

// ------------------------------------------------------- checks and status --

/**
 * Is the proposal still safe to apply to the branch as it is NOW?
 * Checked on every read (to show it) and again inside accept (to enforce it).
 */
async function proposalCheck(trx, req) {
  const branch = await locking(trx, trx('branches').where({ id: req.branch_id })).first();
  const head = await getRevision(branch.head_revision_id, trx);
  const input = await trx('revisions').where({ id: req.input_revision_id }).first('seq');
  const block = head.content.blocks.find((b) => b.blockId === req.block_id);
  const reasons = [];
  if (!block) reasons.push({ code: 'paragraph_deleted', text: `The paragraph was deleted after this request (input v${input.seq}, now v${head.seq}).` });
  else if (blockText(block) !== req.block_text) {
    reasons.push({ code: 'paragraph_changed', text: `The paragraph changed after this request (input v${input.seq}, now v${head.seq}). Applying the old suggestion could overwrite newer work.` });
  }
  for (const snap of parseJson(req.context_snapshot, [])) {
    const row = await locking(trx, trx('ai_context_items').where({ id: snap.id })).first();
    if (!row || row.deleted_at) reasons.push({ code: 'context_deleted', text: `The case instruction “${snap.title}” was deleted after this request.` });
    else if (row.version !== snap.version) reasons.push({ code: 'context_changed', text: `The case instruction “${snap.title}” was corrected after this request (v${snap.version} → v${row.version}).` });
  }
  if (req.state === S.CANCELLED) reasons.push({ code: 'cancelled', text: 'The request was cancelled.' });
  return { ok: reasons.length === 0, reasons, head, block, inputSeq: input.seq };
}

async function lockForDecision(trx, userId, proposalId, action) {
  const p0 = await trx('ai_proposals').where({ id: String(proposalId || '') }).first();
  if (!p0) throw notFound();
  const r0 = await trx('ai_requests').where({ id: p0.request_id }).first();
  // Same permission as a human edit on this branch, plus the AI permission.
  const { row: branch } = await accessBranch(userId, r0.branch_id, ACTIONS.EDIT, trx);
  await requireCaseAccess(userId, r0.matter_id, action, trx);
  await trx('branches').where({ id: branch.id }).forUpdate().first();
  const req = await trx('ai_requests').where({ id: r0.id }).forUpdate().first();
  const p = await trx('ai_proposals').where({ id: p0.id }).forUpdate().first();
  return { branch, req, p };
}

/**
 * Accept: re-check everything, then ONE new normal revision on the request's branch.
 * Returns { revisionId, seq } or { stale: true, reasons } (nothing applied).
 */
export async function acceptProposal(userId, proposalId) {
  const out = await db.transaction(async (trx) => {
    const { branch, req, p } = await lockForDecision(trx, userId, proposalId, ACTIONS.AI_APPLY);
    if (p.status === 'accepted' || p.status === 'undone') {
      const rev = await trx('revisions').where({ id: p.applied_revision_id }).forShare().first('seq');
      return { duplicate: true, revisionId: p.applied_revision_id, seq: rev.seq, branchId: branch.id, requestId: req.id };
    }
    if (p.status !== 'pending') throw conflict(`This proposal was already ${p.status}${p.status_reason ? `: ${p.status_reason}` : ''}.`);
    if (p.proposed_text === p.old_text) throw badRequest('The AI suggested no change, so there is nothing to accept.');
    const check = await proposalCheck(trx, req);
    if (!check.ok) {
      const reason = check.reasons.map((r) => r.text).join(' ');
      await trx('ai_proposals').where({ id: p.id }).update({ status: 'stale', status_reason: reason.slice(0, 500), decided_by: userId, decided_at: new Date() });
      await trx('ai_requests').where({ id: req.id }).update({ state: S.COMPLETED, status_reason: `Not applied: ${reason}`.slice(0, 500), updated_at: new Date() });
      await event(trx, req, 'ai.not_applied', { actorId: userId, meta: { reasons: check.reasons.map((r) => r.code) } });
      return { stale: true, reasons: check.reasons.map((r) => r.text), branchId: branch.id, requestId: req.id };
    }
    const blocks = check.head.content.blocks.map((b) => (b.blockId === req.block_id
      ? { ...b, runs: replaceRange(b.runs, req.selection_start, req.selection_end, p.proposed_text) }
      : b));
    const rev = await insertRevision(trx, {
      documentId: req.document_id, branchId: branch.id, parent1Id: check.head.id, authorId: userId, kind: 'ai',
      note: `AI rewrite accepted (made for v${check.inputSeq})`, content: { blocks }, idempotencyKey: `ai-accept:${p.id}`,
    });
    await trx('ai_proposals').where({ id: p.id }).update({ status: 'accepted', applied_revision_id: rev.id, decided_by: userId, decided_at: new Date() });
    await trx('ai_requests').where({ id: req.id }).update({ state: S.COMPLETED, status_reason: `Accepted as version ${rev.seq}`, updated_at: new Date() });
    await event(trx, req, 'ai.accepted', { actorId: userId, revisionId: rev.id, meta: { seq: rev.seq, inputSeq: check.inputSeq } });
    return { revisionId: rev.id, seq: rev.seq, branchId: branch.id, requestId: req.id, applied: true };
  });
  emitAi(out.branchId, out.requestId);
  return out;
}

export async function rejectProposal(userId, proposalId) {
  const out = await db.transaction(async (trx) => {
    const { branch, req, p } = await lockForDecision(trx, userId, proposalId, ACTIONS.AI_APPLY);
    if (p.status === 'rejected') return { duplicate: true, branchId: branch.id, requestId: req.id };
    if (p.status !== 'pending') throw conflict(`This proposal was already ${p.status}.`);
    await trx('ai_proposals').where({ id: p.id }).update({ status: 'rejected', decided_by: userId, decided_at: new Date() });
    await trx('ai_requests').where({ id: req.id }).update({ state: S.COMPLETED, status_reason: 'Rejected', updated_at: new Date() });
    await event(trx, req, 'ai.rejected', { actorId: userId });
    return { branchId: branch.id, requestId: req.id };
  });
  emitAi(out.branchId, out.requestId);
  return out;
}

/** Undo an accepted proposal: a NEW revision that puts the paragraph back, if nobody changed it since. */
export async function undoProposal(userId, proposalId) {
  const out = await db.transaction(async (trx) => {
    const { branch, req, p } = await lockForDecision(trx, userId, proposalId, ACTIONS.AI_APPLY);
    if (p.status === 'undone') {
      const rev = await trx('revisions').where({ id: p.undo_revision_id }).forShare().first('seq');
      return { duplicate: true, revisionId: p.undo_revision_id, seq: rev.seq, branchId: branch.id, requestId: req.id };
    }
    if (p.status !== 'accepted') throw conflict('Only an accepted proposal can be undone.');
    const applied = await getRevision(p.applied_revision_id, trx);
    const before = await getRevision(applied.parent1_id, trx);
    const locked = await trx('branches').where({ id: branch.id }).forUpdate().first();
    const head = await getRevision(locked.head_revision_id, trx);
    const now = head.content.blocks.find((b) => b.blockId === req.block_id);
    const aiBlock = applied.content.blocks.find((b) => b.blockId === req.block_id);
    const oldBlock = before.content.blocks.find((b) => b.blockId === req.block_id);
    if (!now || blockText(now) !== blockText(aiBlock)) {
      throw conflict('The paragraph changed after the AI text was applied, so undo would overwrite newer work. Use History to restore an earlier version instead.');
    }
    const blocks = head.content.blocks.map((b) => (b.blockId === req.block_id ? { ...oldBlock } : b));
    const rev = await insertRevision(trx, {
      documentId: req.document_id, branchId: branch.id, parent1Id: head.id, authorId: userId, kind: 'ai_undo',
      note: `Undid AI rewrite (version ${applied.seq})`, content: { blocks }, idempotencyKey: `ai-undo:${p.id}`,
    });
    await trx('ai_proposals').where({ id: p.id }).update({ status: 'undone', undo_revision_id: rev.id });
    await trx('ai_requests').where({ id: req.id }).update({ status_reason: `Accepted as version ${applied.seq}, undone in version ${rev.seq}`, updated_at: new Date() });
    await event(trx, req, 'ai.undone', { actorId: userId, revisionId: rev.id, meta: { seq: rev.seq, appliedSeq: applied.seq } });
    return { revisionId: rev.id, seq: rev.seq, branchId: branch.id, requestId: req.id, applied: true };
  });
  emitAi(out.branchId, out.requestId);
  return out;
}

export async function cancelRequest(userId, requestId) {
  const out = await db.transaction(async (trx) => {
    const { row } = await accessAiRequest(userId, requestId, ACTIONS.AI_REQUEST, trx);
    const req = await trx('ai_requests').where({ id: row.id }).forUpdate().first();
    if (!ACTIVE.includes(req.state)) throw conflict(`Only a queued or running request can be cancelled (this one is ${req.state.replace(/_/g, ' ')}).`);
    await trx('ai_requests').where({ id: req.id }).update({ state: S.CANCELLED, status_reason: 'Cancelled. A reply that arrives later is ignored.', updated_at: new Date() });
    await trx('ai_attempts').where({ request_id: req.id, attempt_no: req.current_attempt_no }).update({ state: S.CANCELLED, updated_at: new Date() });
    await event(trx, req, 'ai.cancelled', { actorId: userId, meta: { attemptNo: req.current_attempt_no } });
    return { branchId: req.branch_id, requestId: req.id };
  });
  emitAi(out.branchId, out.requestId);
  return out;
}

/** Retry: the SAME request (input version, selection, context) as a new attempt with a new token. */
export async function retryRequest(userId, requestId) {
  const out = await db.transaction(async (trx) => {
    const { row } = await accessAiRequest(userId, requestId, ACTIONS.AI_REQUEST, trx);
    const req = await trx('ai_requests').where({ id: row.id }).forUpdate().first();
    if (![S.FAILED, S.CANCELLED].includes(req.state)) throw conflict('Only a failed or cancelled request can be retried.');
    await checkOutbound(trx, {
      service: req.service, matterId: req.matter_id, requestId: req.id,
      summary: { selectionChars: req.selection_text.length, instructionChars: req.instruction.length, contextItems: parseJson(req.context_snapshot, []).length, retry: true },
    });
    const attemptNo = req.current_attempt_no + 1;
    const attemptId = await newAttempt(trx, req, attemptNo);
    await trx('ai_requests').where({ id: req.id }).update({ state: S.QUEUED, current_attempt_no: attemptNo, status_reason: null, updated_at: new Date() });
    await event(trx, req, 'ai.retried', { actorId: userId, meta: { attemptNo } });
    return { attemptId, branchId: req.branch_id, requestId: req.id, attemptNo };
  });
  runAttempt(out.attemptId);
  emitAi(out.branchId, out.requestId);
  return out;
}

/** A fresh request for the paragraph as it is NOW (after a proposal went out of date). */
export async function askAgain(userId, requestId) {
  const { row } = await accessAiRequest(userId, requestId, ACTIONS.AI_REQUEST);
  const branch = await db('branches').where({ id: row.branch_id }).first();
  const head = await getRevision(branch.head_revision_id);
  const block = head.content.blocks.find((b) => b.blockId === row.block_id);
  if (!block) throw conflict('That paragraph no longer exists in this draft.');
  const text = blockText(block);
  let start = text.indexOf(row.selection_text);
  let end = start + row.selection_text.length;
  if (start === -1) {
    // The selected words were edited. Take the sentence that now starts where the
    // selection started; if that does not work, the whole paragraph.
    start = Math.min(row.selection_start, text.length);
    const m = /[.!?](\s|$)/g;
    m.lastIndex = start;
    const hit = m.exec(text);
    end = hit ? hit.index + 1 : text.length;
    if (end <= start || !text.slice(start, end).trim()) { start = 0; end = text.length; }
  }
  const live = await db('ai_context_items').whereIn('id', parseJson(row.context_snapshot, []).map((s) => s.id)).whereNull('deleted_at').select('id');
  return startRequest(userId, row.branch_id, {
    blockId: row.block_id, start, end, selectionText: text.slice(start, end), instruction: row.instruction,
    contextIds: live.map((c) => c.id), service: row.service, scenario: 'NORMAL', askedAgainFrom: row.id,
  });
}

export async function addFeedback(userId, requestId, { rating, note }) {
  return db.transaction(async (trx) => {
    const { row: req } = await accessAiRequest(userId, requestId, ACTIONS.AI_REQUEST, trx);
    await trx('ai_feedback').insert({ request_id: req.id, user_id: userId, rating, note: note || null });
    await event(trx, req, 'ai.feedback', { actorId: userId, meta: { rating } });
    return { ok: true, branchId: req.branch_id };
  });
}

/** After a restart, automatic attempts that were mid-flight cannot finish: mark them failed (Retry works). */
export async function recoverAiOnStartup() {
  const stuck = await db('ai_attempts as a').join('ai_requests as r', 'r.id', 'a.request_id')
    .whereIn('a.state', ACTIVE).whereIn('r.state', ACTIVE).whereRaw('a.attempt_no = r.current_attempt_no')
    .select('a.id as attemptId', 'r.id as requestId', 'r.scenario', 'a.progress');
  let n = 0;
  for (const s of stuck) {
    // Held replies (progress 90, "waiting for the service") can still be delivered.
    if (SCENARIOS[s.scenario]?.delivery === 'hold' && s.progress >= 90) continue;
    await db.transaction(async (trx) => {
      const req = await trx('ai_requests').where({ id: s.requestId }).forUpdate().first();
      const msg = 'Interrupted by a server restart. The draft was not changed. Press Retry.';
      await trx('ai_attempts').where({ id: s.attemptId }).update({ state: S.FAILED, error: msg, updated_at: new Date() });
      await trx('ai_requests').where({ id: req.id }).update({ state: S.FAILED, status_reason: msg, updated_at: new Date() });
      await event(trx, req, 'ai.interrupted', { meta: { attemptNo: req.current_attempt_no } });
    });
    n++;
  }
  return n;
}

// ------------------------------------------------------------------ reading --

const EVENT_TEXT = {
  'ai.requested': (e, m) => `${e.actor_name} asked for a rewrite${m.askedAgainFrom ? ' (fresh request on the current text)' : ''} — attempt 1`,
  'ai.retried': (e, m) => `${e.actor_name} pressed Retry — attempt ${m.attemptNo} started`,
  'ai.cancelled': (e, m) => `${e.actor_name} cancelled attempt ${m.attemptNo}`,
  'ai.reply_received': (e, m) => `Reply received for attempt ${m.attemptNo}`,
  'ai.reply_duplicate': (e, m) => `The same reply for attempt ${m.attemptNo} arrived again — ignored (no second proposal)`,
  'ai.reply_old_attempt': (e, m) => `A late reply from attempt ${m.attemptNo} arrived while attempt ${m.currentAttemptNo} is current — ignored`,
  'ai.reply_after_cancel': (e, m) => `A reply for attempt ${m.attemptNo} arrived after the request was cancelled — ignored`,
  'ai.reply_after_finish': (e, m) => `A reply for attempt ${m.attemptNo} arrived after the request had finished — ignored`,
  'ai.reply_no_access': (e, m) => `Reply for attempt ${m.attemptNo} discarded: the requester no longer has access to this case`,
  'ai.failed': (e, m) => `Attempt ${m.attemptNo} failed`,
  'ai.interrupted': (e, m) => `Attempt ${m.attemptNo} was interrupted by a server restart`,
  'ai.accepted': (e, m) => `${e.actor_name} accepted it — saved as version ${m.seq}`,
  'ai.not_applied': (e, m) => `${e.actor_name} tried to accept it — not applied (${(m.reasons || []).map((c) => c.replace(/_/g, ' ')).join(', ')})`,
  'ai.rejected': (e) => `${e.actor_name} rejected it`,
  'ai.undone': (e, m) => `${e.actor_name} undid it — saved as version ${m.seq}`,
  'ai.feedback': (e, m) => `${e.actor_name} gave feedback ${m.rating === 'up' ? '👍' : '👎'}`,
};

/** Requests on a branch, newest first, with attempts, proposal, live safety check, sources and history. */
export async function listRequests(branchId, { limit = 25 } = {}) {
  const reqs = await db('ai_requests as r').join('users as u', 'u.id', 'r.created_by')
    .join('revisions as rv', 'rv.id', 'r.input_revision_id').join('branches as b', 'b.id', 'r.branch_id')
    .where('r.branch_id', branchId).orderBy('r.created_at', 'desc').limit(limit)
    .select('r.*', 'u.name as created_by_name', 'rv.seq as input_seq', 'b.name as branch_name');
  if (!reqs.length) return [];
  const ids = reqs.map((r) => r.id);
  const attempts = await db('ai_attempts').whereIn('request_id', ids).orderBy('attempt_no');
  const proposals = await db('ai_proposals as p').leftJoin('users as u', 'u.id', 'p.decided_by')
    .leftJoin('revisions as ar', 'ar.id', 'p.applied_revision_id').leftJoin('revisions as ur', 'ur.id', 'p.undo_revision_id')
    .whereIn('p.request_id', ids).select('p.*', 'u.name as decided_by_name', 'ar.seq as applied_seq', 'ur.seq as undo_seq');
  const events = await db('activity_log as a').leftJoin('users as u', 'u.id', 'a.actor_id')
    .where('a.target_type', 'ai_request').whereIn('a.target_id', ids).orderBy('a.id')
    .select('a.id', 'a.target_id', 'a.action', 'a.meta', 'a.created_at', 'u.name as actor_name');
  const ctxIds = [...new Set(reqs.flatMap((r) => parseJson(r.context_snapshot, []).map((s) => s.id)))];
  const ctx = ctxIds.length
    ? await db('ai_context_items as c').leftJoin('files as f', 'f.id', 'c.source_file_id').whereIn('c.id', ctxIds)
      .select('c.id', 'c.version', 'c.deleted_at', 'c.source_file_id', 'c.source_paragraph_idx', 'f.name as file_name', 'f.source_revision')
    : [];
  const ctxMap = new Map(ctx.map((c) => [c.id, c]));
  const out = [];
  for (const r of reqs) {
    const myAttempts = attempts.filter((a) => a.request_id === r.id);
    const current = myAttempts.find((a) => a.attempt_no === r.current_attempt_no);
    const pRow = proposals.find((p) => p.request_id === r.id);
    let proposal = null;
    if (pRow) {
      const extra = parseJson(pRow.source_refs, {});
      proposal = {
        id: pRow.id, attemptNo: myAttempts.find((a) => a.id === pRow.attempt_id)?.attempt_no,
        oldText: pRow.old_text, proposedText: pRow.proposed_text, unchanged: pRow.proposed_text === pRow.old_text, note: extra.note || null,
        status: pRow.status, statusReason: pRow.status_reason, decidedByName: pRow.decided_by_name, decidedAt: pRow.decided_at,
        appliedSeq: pRow.applied_seq, undoSeq: pRow.undo_seq,
      };
      if (pRow.status === 'pending') {
        const check = await proposalCheck(db, r);
        proposal.safeToApply = check.ok;
        proposal.problems = check.reasons.map((x) => x.text);
      }
    }
    out.push({
      id: r.id, state: r.state, statusReason: r.status_reason, scenario: r.scenario, service: r.service,
      branchId: r.branch_id, branchName: r.branch_name, inputRevisionId: r.input_revision_id, inputSeq: r.input_seq,
      blockId: r.block_id, selectionText: r.selection_text, start: r.selection_start, end: r.selection_end,
      instruction: r.instruction, createdByName: r.created_by_name, createdAt: r.created_at,
      progress: current?.progress ?? 0,
      waitingForDelivery: SCENARIOS[r.scenario]?.delivery === 'hold' && current?.state === S.RUNNING && current.progress >= 90,
      currentAttemptNo: r.current_attempt_no,
      attempts: myAttempts.map((a) => ({ id: a.id, attemptNo: a.attempt_no, state: a.state, progress: a.progress, error: a.error, repliesReceived: a.replies_received, createdAt: a.created_at })),
      sources: [
        { type: 'draft', label: `Draft paragraph on ⎇ ${r.branch_name}, input version v${r.input_seq}`, blockId: r.block_id, revisionId: r.input_revision_id },
        ...parseJson(r.context_snapshot, []).map((s) => {
          const c = ctxMap.get(s.id);
          const state = !c || c.deleted_at ? 'deleted' : c.version !== s.version ? 'changed' : 'current';
          return {
            type: 'instruction', id: s.id, label: s.title, version: s.version, state,
            fileId: c?.source_file_id || null, fileName: c?.file_name || null, paragraphIdx: c?.source_paragraph_idx ?? null,
          };
        }),
      ],
      proposal,
      events: events.filter((e) => e.target_id === r.id).map((e) => {
        const m = parseJson(e.meta, {}) || {};
        const f = EVENT_TEXT[e.action];
        return { id: e.id, at: e.created_at, text: f ? f(e, m) : e.action };
      }),
    });
  }
  return out;
}

export function aiConfig() {
  return {
    mode: config.aiMode,
    services: Object.entries(KNOWN_SERVICES).map(([name, s]) => ({ name, label: s.label, allowed: serviceAllowed(name) })),
    scenarios: config.aiMode === 'demo' ? Object.entries(SCENARIOS).map(([id, s]) => ({ id, label: s.label, delivery: s.delivery })) : [],
  };
}
