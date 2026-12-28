// Review requests, merge previews, approvals and merges (Task 4).
//
// States: draft -> in_review <-> changes_requested -> approved -> merged
// An approval covers EXACTLY: target head (left), source head (right), the
// merge base and the hash of the combined text the partner saw. If either
// branch gets a new version, or the combined wording changes, the approval is
// superseded (kept in history) and a fresh preview + approval are required.
// mergeWithApproval() re-checks all of this inside ONE transaction with both
// branch rows locked, and writes revision + head + review + merge record +
// approval status + comment copies + activity together, or nothing.
import crypto from 'node:crypto';
import { ACTIONS, REVIEW_STATES as S } from '@legal-ws/shared';
import { db, parseJson } from '../db.js';
import { conflict, badRequest, notFound } from '../lib/errors.js';
import { requireCaseAccess } from '../auth/access.js';
import { logActivity } from '../lib/activity.js';
import { contentHash } from './blocks.js';
import { getRevision, insertRevision, fixedHead, fixRevision, lockBranches } from './revisions.js';
import { findMergeBase, nothingToMergeCheck, computeMerge, resolutionBlock, combinedFrom } from './merge.js';
import { relocateComments } from '../evidence/comments.js';

export async function addReviewEvent(trx, reviewId, actorId, action, body = null, meta = null) {
  await trx('review_events').insert({ review_request_id: reviewId, actor_id: actorId, action, body, meta: meta ? JSON.stringify(meta) : null });
}

/**
 * Called whenever a branch head moves. Approvals that covered the old head are
 * superseded (kept in history) and approved reviews go back to "in review".
 */
export async function onBranchHeadMoved(trx, branchId, { actorId, newSeq, exceptReviewId = null }) {
  const reviews = await trx('review_requests')
    .where((q) => q.where('source_branch_id', branchId).orWhere('target_branch_id', branchId))
    .whereNot('state', S.MERGED)
    .modify((q) => { if (exceptReviewId) q.whereNot('id', exceptReviewId); })
    .forUpdate();
  if (!reviews.length) return;
  const branch = await trx('branches').where({ id: branchId }).first('name');
  for (const r of reviews) {
    const valid = await trx('approvals').where({ review_request_id: r.id, status: 'valid' }).forUpdate();
    if (!valid.length && r.state !== S.APPROVED) continue;
    const reason = `Branch “${branch.name}” changed after approval (new version v${newSeq})`;
    await trx('approvals').whereIn('id', valid.map((a) => a.id)).update({ status: 'superseded', superseded_reason: reason });
    if (r.state === S.APPROVED) await trx('review_requests').where({ id: r.id }).update({ state: S.IN_REVIEW, updated_at: new Date() });
    await addReviewEvent(trx, r.id, actorId, 'approval_superseded', reason, { approvalIds: valid.map((a) => a.id) });
  }
}

export async function lockReview(trx, reviewId, userId, action) {
  const review = await trx('review_requests').where({ id: reviewId }).forUpdate().first();
  if (!review) throw notFound();
  const access = await requireCaseAccess(userId, review.matter_id, action, trx);
  return { review, access };
}

/**
 * Lock order used everywhere: branch rows first (sorted by id), then the review
 * row. Live edits lock a branch and then reviews, so this order cannot deadlock.
 */
export async function lockReviewAndBranches(trx, reviewId, userId, action) {
  const peek = await trx('review_requests').where({ id: reviewId }).first();
  if (!peek) throw notFound();
  const access = await requireCaseAccess(userId, peek.matter_id, action, trx);
  const branches = {};
  for (const id of [peek.source_branch_id, peek.target_branch_id].sort()) {
    branches[id] = await trx('branches').where({ id }).forUpdate().first();
  }
  const review = await trx('review_requests').where({ id: reviewId }).forUpdate().first();
  return { review, access, source: branches[review.source_branch_id], target: branches[review.target_branch_id] };
}

// ---------------- review requests ----------------
export async function createReview(trx, { userId, document, source, target, title, description, submit }) {
  if (source.id === target.id) throw badRequest('Choose two different branches');
  if (source.document_id !== document.id || target.document_id !== document.id) throw notFound();
  const open = await trx('review_requests').where({ source_branch_id: source.id, target_branch_id: target.id }).whereNot('state', S.MERGED).first();
  if (open) throw conflict('There is already an open review request for these branches');
  const nothing = (await nothingToMergeCheck(document.id, trx))(source.head_revision_id, target.head_revision_id);
  if (nothing === 'merged') throw conflict(`“${source.name}” is already merged into “${target.name}”. There is nothing new to merge.`, { reason: 'already_merged' });
  if (nothing) throw conflict(`“${source.name}” has no new changes to merge into “${target.name}”.`, { reason: 'no_changes' });
  // The request records what was asked to be reviewed, so both texts are fixed.
  await lockBranches(trx, [source.id, target.id]);
  const sourceHead = await fixedHead(trx, source.id);
  const targetHead = await fixedHead(trx, target.id);
  const id = crypto.randomUUID();
  await trx('review_requests').insert({
    id, matter_id: document.matter_id, document_id: document.id, source_branch_id: source.id, target_branch_id: target.id,
    title, description: description || null, state: submit ? S.IN_REVIEW : S.DRAFT, created_by: userId,
  });
  await addReviewEvent(trx, id, userId, 'created', description || null, { sourceHead: sourceHead.id, targetHead: targetHead.id });
  if (submit) await addReviewEvent(trx, id, userId, 'submitted');
  return id;
}

export async function setReviewState(trx, review, userId, to, { body = null, from }) {
  if (!from.includes(review.state)) throw conflict(`This review is ${review.state.replace('_', ' ')}; that action is not possible now`);
  await trx('review_requests').where({ id: review.id }).update({ state: to, updated_at: new Date() });
  if (to === S.CHANGES_REQUESTED) {
    const valid = await trx('approvals').where({ review_request_id: review.id, status: 'valid' });
    if (valid.length) await trx('approvals').whereIn('id', valid.map((a) => a.id)).update({ status: 'superseded', superseded_reason: 'Changes were requested after approval' });
  }
  await addReviewEvent(trx, review.id, userId, { [S.IN_REVIEW]: 'submitted', [S.CHANGES_REQUESTED]: 'changes_requested' }[to] || to, body);
}

// ---------------- merge previews ----------------
async function openCommentsByBlock(trx, branchIds) {
  const rows = await trx('comments as c').join('users as u', 'u.id', 'c.created_by').join('branches as b', 'b.id', 'c.branch_id')
    .whereIn('c.branch_id', branchIds).where('c.status', 'open')
    .select('c.id', 'c.block_id', 'c.body', 'c.quote', 'u.name as author_name', 'b.name as branch_name');
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.block_id)) map.set(r.block_id, []);
    map.get(r.block_id).push({ id: r.id, body: r.body, quote: r.quote, authorName: r.author_name, branch: r.branch_name });
  }
  return map;
}

export async function createPreview(trx, { review, source, target, userId }) {
  // An approval covers these exact texts: fix them, so that any later edit moves
  // the head and makes the preview and its approval outdated.
  await fixRevision(trx, target.head_revision_id);
  await fixRevision(trx, source.head_revision_id);
  const mb = await findMergeBase(review.document_id, target.head_revision_id, source.head_revision_id, trx);
  if (!mb.ok) throw conflict(mb.message, { reason: mb.reason });
  if (mb.rightIsAncestor) throw conflict(`“${target.name}” already contains every change from “${source.name}”. There is nothing to merge.`, { reason: 'up_to_date' });
  const [base, left, right] = await Promise.all([getRevision(mb.baseId, trx), getRevision(target.head_revision_id, trx), getRevision(source.head_revision_id, trx)]);
  const comments = await openCommentsByBlock(trx, [source.id, target.id]);
  const { items } = computeMerge(base.content.blocks, left.content.blocks, right.content.blocks, { openComments: comments });
  const combined = combinedFrom(items);
  const id = crypto.randomUUID();
  await trx('merge_previews').where({ review_request_id: review.id, status: 'open' }).update({ status: 'superseded', updated_at: new Date() });
  await trx('merge_previews').insert({
    id, review_request_id: review.id, base_revision_id: base.id, left_revision_id: left.id, right_revision_id: right.id,
    clauses: JSON.stringify(items), combined: combined ? JSON.stringify(combined) : null,
    combined_hash: combined ? contentHash(combined) : null, status: 'open', created_by: userId,
  });
  await addReviewEvent(trx, review.id, userId, 'preview_created', null, { previewId: id, base: base.seq, left: left.seq, right: right.seq, conflicts: items.filter((i) => i.conflict).length });
  return id;
}

/** Preview with versions, stale flag and the shared starting version used. */
export async function loadPreview(previewId, trx = db) {
  const p = await trx('merge_previews').where({ id: previewId }).first();
  if (!p) return null;
  const review = await trx('review_requests').where({ id: p.review_request_id }).first();
  const [source, target] = await Promise.all([
    trx('branches').where({ id: review.source_branch_id }).first(),
    trx('branches').where({ id: review.target_branch_id }).first(),
  ]);
  const revInfo = async (id) => {
    const r = await trx('revisions as r').join('users as u', 'u.id', 'r.author_id').join('branches as b', 'b.id', 'r.branch_id')
      .where('r.id', id).first('r.id', 'r.seq', 'r.kind', 'r.note', 'r.created_at', 'u.name as author_name', 'b.name as branch_name');
    return { id: r.id, seq: r.seq, kind: r.kind, note: r.note, createdAt: r.created_at, authorName: r.author_name, branchName: r.branch_name };
  };
  const staleReasons = [];
  if (target.head_revision_id !== p.left_revision_id) staleReasons.push(`“${target.name}” has a newer version`);
  if (source.head_revision_id !== p.right_revision_id) staleReasons.push(`“${source.name}” has a newer version`);
  const items = parseJson(p.clauses, []);
  return {
    id: p.id, reviewId: p.review_request_id, status: p.status, createdAt: p.created_at,
    base: await revInfo(p.base_revision_id), left: await revInfo(p.left_revision_id), right: await revInfo(p.right_revision_id),
    sourceBranch: { id: source.id, name: source.name }, targetBranch: { id: target.id, name: target.name },
    items, combined: parseJson(p.combined), combinedHash: p.combined_hash,
    unresolved: items.filter((i) => i.conflict && !i.resolution).length,
    stale: staleReasons.length > 0, staleReasons,
  };
}

export async function resolvePreviewItem(trx, { preview, source, target, userId, userName, blockId, choice, text, reason }) {
  if (preview.status !== 'open') throw conflict('This preview is no longer open. Create a fresh preview.');
  if (source.head_revision_id !== preview.right_revision_id || target.head_revision_id !== preview.left_revision_id) {
    throw conflict('A branch changed after this preview was made. Create a fresh preview.');
  }
  const items = parseJson(preview.clauses, []);
  const it = items.find((x) => x.blockId === blockId);
  if (!it || !it.conflict) throw badRequest('Only conflicts need a decision');
  if (choice === 'custom' && !text?.trim()) throw badRequest('Enter the wording to keep');
  const block = resolutionBlock(it, choice, text);
  if (block === undefined) throw badRequest('Unknown choice');
  it.resolution = {
    choice, text: choice === 'custom' ? text : null, reason: reason || null, block,
    openComments: it.openComments.map((c) => ({ id: c.id, body: c.body, authorName: c.authorName })),
    resolvedBy: userName, resolvedById: userId, resolvedAt: new Date().toISOString(),
  };
  const combined = combinedFrom(items);
  const hash = combined ? contentHash(combined) : null;
  const changedWording = hash !== preview.combined_hash;
  await trx('merge_previews').where({ id: preview.id }).update({
    clauses: JSON.stringify(items), combined: combined ? JSON.stringify(combined) : null, combined_hash: hash, updated_at: new Date(),
  });
  if (changedWording) {
    // The combined wording changed: an approval of the old wording no longer counts.
    const valid = await trx('approvals').where({ preview_id: preview.id, status: 'valid' });
    if (valid.length) {
      await trx('approvals').whereIn('id', valid.map((a) => a.id)).update({ status: 'superseded', superseded_reason: 'The combined wording changed after approval' });
      await trx('review_requests').where({ id: preview.review_request_id, state: S.APPROVED }).update({ state: S.IN_REVIEW, updated_at: new Date() });
      await addReviewEvent(trx, preview.review_request_id, userId, 'approval_superseded', 'The combined wording changed after approval');
    }
  }
  await addReviewEvent(trx, preview.review_request_id, userId, 'conflict_resolved', reason || null, { previewId: preview.id, blockId, choice, label: it.label });
}

// ---------------- approval ----------------
export async function approve(trx, { review, source, target, userId, previewId, idempotencyKey }) {
  if (idempotencyKey) {
    // Locking reads: they see rows committed by a concurrent request we waited for.
    const prev = await trx('approvals').where({ idempotency_key: idempotencyKey }).forUpdate().first();
    if (prev) return { approval: prev, duplicate: true };
  }
  if (![S.IN_REVIEW, S.APPROVED].includes(review.state)) throw conflict(`This review is ${review.state.replace('_', ' ')}; it cannot be approved now`);
  const preview = await trx('merge_previews').where({ id: previewId, review_request_id: review.id }).forUpdate().first();
  if (!preview) throw notFound();
  if (preview.status !== 'open') throw conflict('This preview is no longer current. Create a fresh preview.');
  if (source.head_revision_id !== preview.right_revision_id || target.head_revision_id !== preview.left_revision_id) {
    throw conflict('A branch changed after this preview was made. Create a fresh preview and approve that.');
  }
  const combined = parseJson(preview.combined);
  if (!combined) throw conflict('Resolve every conflict before approving');
  if (contentHash(combined) !== preview.combined_hash) throw conflict('The combined text does not match its checksum');
  const existing = await trx('approvals').where({ preview_id: preview.id, combined_hash: preview.combined_hash, status: 'valid' }).forUpdate().first();
  if (existing) return { approval: existing, duplicate: true };
  const row = {
    id: crypto.randomUUID(), review_request_id: review.id, preview_id: preview.id,
    left_revision_id: preview.left_revision_id, right_revision_id: preview.right_revision_id, base_revision_id: preview.base_revision_id,
    combined_hash: preview.combined_hash, approver_id: userId, status: 'valid', idempotency_key: idempotencyKey || null,
  };
  await trx('approvals').insert(row);
  await trx('review_requests').where({ id: review.id }).update({ state: S.APPROVED, updated_at: new Date() });
  await addReviewEvent(trx, review.id, userId, 'approved', null, { approvalId: row.id, previewId: preview.id, combinedHash: preview.combined_hash });
  return { approval: row };
}

// ---------------- merge ----------------
const crash = (step, hooks) => {
  // Test hook: stop the process in the middle of the transaction (pull the plug).
  if (process.env.FAIL_MERGE_AT === step) process.exit(70);
  if (hooks.failAt === step) throw new Error(`simulated failure at ${step}`);
};

/**
 * All-or-nothing merge using an approval. Returns { merge, duplicate } or
 * { rejected: reason } (the approval was marked superseded and committed).
 */
export async function mergeWithApproval({ userId, reviewId, approvalId, idempotencyKey }, hooks = {}) {
  const out = await db.transaction(async (trx) => {
    const { review, source, target } = await lockReviewAndBranches(trx, reviewId, userId, ACTIONS.MERGE);
    if (idempotencyKey) {
      const prev = await trx('merges').where({ idempotency_key: idempotencyKey }).forUpdate().first();
      if (prev) return { merge: prev, duplicate: true };
    }
    const approval = await trx('approvals').where({ id: approvalId, review_request_id: review.id }).forUpdate().first();
    if (!approval) throw notFound();
    if (approval.status === 'used') {
      const prev = await trx('merges').where({ approval_id: approval.id }).forUpdate().first();
      return { merge: prev, duplicate: true };
    }
    if (approval.status !== 'valid') return { rejected: `This approval is no longer valid: ${approval.superseded_reason || 'superseded'}. Create a fresh preview and ask for approval again.` };
    if (review.state !== S.APPROVED) return { rejected: 'The review is not approved' };

    // Both branch rows are locked: compare them with exactly what was approved.
    const preview = await trx('merge_previews').where({ id: approval.preview_id }).forUpdate().first();
    const combined = parseJson(preview.combined);
    const problems = [];
    if (target.head_revision_id !== approval.left_revision_id) problems.push(`“${target.name}” changed after approval`);
    if (source.head_revision_id !== approval.right_revision_id) problems.push(`“${source.name}” changed after approval`);
    if (!combined || preview.combined_hash !== approval.combined_hash || contentHash(combined) !== approval.combined_hash) problems.push('the combined wording changed after approval');
    if (problems.length) {
      const reason = `Approval outdated: ${problems.join('; ')}`;
      await trx('approvals').where({ id: approval.id }).update({ status: 'superseded', superseded_reason: reason });
      await trx('review_requests').where({ id: review.id }).update({ state: S.IN_REVIEW, updated_at: new Date() });
      await addReviewEvent(trx, review.id, userId, 'merge_rejected', reason, { approvalId: approval.id });
      return { rejected: `${reason}. Create a fresh preview and ask for approval again.` };
    }

    // 1. the merged version, recording BOTH input drafts as parents
    const revision = await insertRevision(trx, {
      documentId: review.document_id, branchId: target.id, parent1Id: approval.left_revision_id, parent2Id: approval.right_revision_id,
      authorId: userId, kind: 'merge', note: `Merged “${source.name}” into “${target.name}” (${review.title})`.slice(0, 500),
      content: combined, idempotencyKey: idempotencyKey ? `merge:${idempotencyKey}` : null, skipApprovalCheck: true,
    });
    crash('after_revision', hooks);
    // 2. comments on the source draft are carried over (originals stay on their branch)
    const srcComments = await trx('comments').where({ branch_id: source.id, status: 'open' });
    const inResult = new Set(combined.blocks.map((b) => b.blockId));
    for (const c of srcComments) {
      if (!inResult.has(c.block_id)) continue;
      const already = await trx('comments').where({ branch_id: target.id, copied_from_id: c.id }).first();
      if (already) continue;
      const copy = { ...c, id: crypto.randomUUID(), branch_id: target.id, revision_id: revision.id, copied_from_id: c.id, created_at: new Date(), updated_at: new Date() };
      await trx('comments').insert(copy);
    }
    await relocateComments(trx, target.id, combined.blocks);
    crash('after_head', hooks);
    // 3. review, approval, preview and the merge record
    const mergeRow = {
      id: crypto.randomUUID(), review_request_id: review.id, preview_id: preview.id, approval_id: approval.id,
      result_revision_id: revision.id, base_revision_id: approval.base_revision_id, left_revision_id: approval.left_revision_id,
      right_revision_id: approval.right_revision_id, idempotency_key: idempotencyKey || null, merged_by: userId,
    };
    await trx('merges').insert(mergeRow);
    await trx('approvals').where({ id: approval.id }).update({ status: 'used' });
    await trx('merge_previews').where({ id: preview.id }).update({ status: 'merged', updated_at: new Date() });
    await trx('review_requests').where({ id: review.id }).update({ state: S.MERGED, merged_revision_id: revision.id, updated_at: new Date() });
    crash('after_review', hooks);
    await addReviewEvent(trx, review.id, userId, 'merged', null, { revisionId: revision.id, seq: revision.seq, baseRevisionId: approval.base_revision_id });
    // Other reviews that involve the target branch lose their approvals (the target moved).
    await onBranchHeadMoved(trx, target.id, { actorId: userId, newSeq: revision.seq, exceptReviewId: review.id });
    await logActivity(trx, {
      matterId: review.matter_id, actorId: userId, action: 'review.merged', targetType: 'review', targetId: review.id,
      documentId: review.document_id, branchId: target.id, revisionId: revision.id, meta: { approvalId: approval.id, seq: revision.seq },
    });
    crash('before_commit', hooks);
    return { merge: mergeRow, targetBranchId: target.id };
  });
  if (out.rejected) throw conflict(out.rejected, { reason: 'approval_outdated' });
  return out;
}
