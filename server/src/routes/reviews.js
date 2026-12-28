// Review requests between branches, merge previews, approvals and merges.
// Server-enforced permissions (see shared/constants.js):
//   request review / prepare merge preview / resolve merge conflicts: partner, editor
//   review comments, request changes: partner, editor, invited reviewer
//   approve and merge: partner with CURRENT case access only
import { Router } from 'express';
import { z } from 'zod';
import { ACTIONS, REVIEW_STATES as S } from '@legal-ws/shared';
import { db, parseJson } from '../db.js';
import { ah, notFound } from '../lib/errors.js';
import { requireAuth } from '../auth/sessions.js';
import { accessDocument, accessBranch, accessReview } from '../auth/access.js';
import {
  createReview, setReviewState, addReviewEvent, lockReview, lockReviewAndBranches,
  createPreview, loadPreview, resolvePreviewItem, approve, mergeWithApproval,
} from '../docs/review.js';
import { nothingToMergeCheck } from '../docs/merge.js';
import { exportDocx } from '../files/exportDocx.js';
import { logActivity } from '../lib/activity.js';
import { emitBranchChange, io } from '../socket.js';
import { currentHead } from '../docs/revisions.js';

export const reviewsRouter = Router();
const idemKey = (req) => {
  const k = req.get('Idempotency-Key');
  return k ? `${req.user.id}:${k}`.slice(0, 100) : null;
};
const notifyReview = (review) => io?.to(`branch:${review.source_branch_id}`).to(`branch:${review.target_branch_id}`).emit('review:changed', { reviewId: review.id });

async function reviewDetails(reviewId) {
  const r = await db('review_requests as r')
    .join('branches as s', 's.id', 'r.source_branch_id').join('branches as t', 't.id', 'r.target_branch_id')
    .join('users as u', 'u.id', 'r.created_by').join('documents as d', 'd.id', 'r.document_id')
    .where('r.id', reviewId)
    .first('r.*', 's.name as source_name', 't.name as target_name', 's.head_revision_id as source_head', 't.head_revision_id as target_head', 'u.name as created_by_name', 'd.title as document_title');
  const events = await db('review_events as e').join('users as u', 'u.id', 'e.actor_id').where('e.review_request_id', reviewId).orderBy('e.id')
    .select('e.id', 'e.action', 'e.body', 'e.meta', 'e.created_at', 'u.name as actor_name');
  const approvals = await db('approvals as a').join('users as u', 'u.id', 'a.approver_id')
    .leftJoin('revisions as l', 'l.id', 'a.left_revision_id').leftJoin('revisions as rr', 'rr.id', 'a.right_revision_id').leftJoin('revisions as b', 'b.id', 'a.base_revision_id')
    .where('a.review_request_id', reviewId).orderBy('a.created_at')
    .select('a.id', 'a.status', 'a.superseded_reason', 'a.combined_hash', 'a.preview_id', 'a.created_at', 'u.name as approver_name', 'l.seq as left_seq', 'rr.seq as right_seq', 'b.seq as base_seq');
  const merges = await db('merges as m').join('users as u', 'u.id', 'm.merged_by').join('revisions as v', 'v.id', 'm.result_revision_id')
    .leftJoin('revisions as b', 'b.id', 'm.base_revision_id')
    .where('m.review_request_id', reviewId)
    .select('m.id', 'm.approval_id', 'm.result_revision_id', 'm.created_at', 'u.name as merged_by_name', 'v.seq as result_seq', 'b.seq as base_seq');
  const previewRow = await db('merge_previews').where({ review_request_id: reviewId }).orderBy('created_at', 'desc').first('id');
  return {
    review: {
      id: r.id, matterId: r.matter_id, documentId: r.document_id, documentTitle: r.document_title, title: r.title, description: r.description,
      state: r.state, createdAt: r.created_at, updatedAt: r.updated_at, createdByName: r.created_by_name, mergedRevisionId: r.merged_revision_id,
      source: { id: r.source_branch_id, name: r.source_name, headRevisionId: r.source_head },
      target: { id: r.target_branch_id, name: r.target_name, headRevisionId: r.target_head },
    },
    events: events.map((e) => ({ id: e.id, action: e.action, body: e.body, meta: parseJson(e.meta), at: e.created_at, actorName: e.actor_name })),
    approvals: approvals.map((a) => ({
      id: a.id, status: a.status, reason: a.superseded_reason, combinedHash: a.combined_hash, previewId: a.preview_id, at: a.created_at,
      approverName: a.approver_name, leftSeq: a.left_seq, rightSeq: a.right_seq, baseSeq: a.base_seq,
    })),
    merges: merges.map((m) => ({ id: m.id, approvalId: m.approval_id, resultRevisionId: m.result_revision_id, resultSeq: m.result_seq, baseSeq: m.base_seq, at: m.created_at, mergedByName: m.merged_by_name })),
    preview: previewRow ? await loadPreview(previewRow.id) : null,
  };
}

// ---- review requests ----
reviewsRouter.get('/documents/:documentId/reviews', requireAuth, ah(async (req, res) => {
  const { row: doc } = await accessDocument(req.user.id, req.params.documentId, ACTIONS.READ);
  const rows = await db('review_requests as r').join('branches as s', 's.id', 'r.source_branch_id').join('branches as t', 't.id', 'r.target_branch_id')
    .where('r.document_id', doc.id).orderBy('r.created_at', 'desc')
    .select('r.id', 'r.title', 'r.state', 'r.created_at', 'r.updated_at', 's.name as source_name', 't.name as target_name');
  // ?source=<branch>: targets that already have everything from it, as { targetBranchId: 'merged' | 'no_changes' }.
  const nothingToMerge = {};
  if (req.query.source) {
    const branches = await db('branches').where({ document_id: doc.id }).select('id', 'head_revision_id');
    const source = branches.find((b) => b.id === req.query.source);
    if (source) {
      const check = await nothingToMergeCheck(doc.id);
      for (const b of branches) {
        const reason = b.id === source.id ? null : check(source.head_revision_id, b.head_revision_id);
        if (reason) nothingToMerge[b.id] = reason;
      }
    }
  }
  res.json({ reviews: rows, nothingToMerge });
}));

const NewReview = z.object({
  sourceBranchId: z.string().max(36), targetBranchId: z.string().max(36),
  title: z.string().trim().min(1).max(200), description: z.string().trim().max(5000).optional(), submit: z.boolean().optional(),
});

reviewsRouter.post('/documents/:documentId/reviews', requireAuth, ah(async (req, res) => {
  const body = NewReview.parse(req.body);
  const id = await db.transaction(async (trx) => {
    const { row: document } = await accessDocument(req.user.id, req.params.documentId, ACTIONS.REQUEST_REVIEW, trx);
    const { row: source } = await accessBranch(req.user.id, body.sourceBranchId, ACTIONS.READ, trx);
    const { row: target } = await accessBranch(req.user.id, body.targetBranchId, ACTIONS.READ, trx);
    const reviewId = await createReview(trx, { userId: req.user.id, document, source, target, title: body.title, description: body.description, submit: body.submit !== false });
    await logActivity(trx, { matterId: document.matter_id, actorId: req.user.id, action: 'review.requested', targetType: 'review', targetId: reviewId, documentId: document.id, branchId: source.id });
    return reviewId;
  });
  res.status(201).json({ id });
}));

reviewsRouter.get('/reviews/:reviewId', requireAuth, ah(async (req, res) => {
  const { access } = await accessReview(req.user.id, req.params.reviewId, ACTIONS.READ);
  res.json({ ...(await reviewDetails(req.params.reviewId)), role: access.role });
}));

function stateRoute(path, action, to, from, activity) {
  reviewsRouter.post(`/reviews/:reviewId/${path}`, requireAuth, ah(async (req, res) => {
    const { body } = z.object({ body: z.string().trim().max(5000).optional() }).parse(req.body || {});
    const review = await db.transaction(async (trx) => {
      const { review: r } = await lockReview(trx, req.params.reviewId, req.user.id, action);
      await setReviewState(trx, r, req.user.id, to, { body, from });
      await logActivity(trx, { matterId: r.matter_id, actorId: req.user.id, action: activity, targetType: 'review', targetId: r.id, documentId: r.document_id });
      return r;
    });
    notifyReview(review);
    res.json(await reviewDetails(review.id));
  }));
}
stateRoute('submit', ACTIONS.REQUEST_REVIEW, S.IN_REVIEW, [S.DRAFT, S.CHANGES_REQUESTED], 'review.submitted');
stateRoute('request-changes', ACTIONS.REVIEW, S.CHANGES_REQUESTED, [S.IN_REVIEW, S.APPROVED], 'review.changes_requested');

reviewsRouter.post('/reviews/:reviewId/comments', requireAuth, ah(async (req, res) => {
  const { body } = z.object({ body: z.string().trim().min(1).max(5000) }).parse(req.body);
  const review = await db.transaction(async (trx) => {
    const { review: r } = await lockReview(trx, req.params.reviewId, req.user.id, ACTIONS.REVIEW);
    await addReviewEvent(trx, r.id, req.user.id, 'comment', body);
    await logActivity(trx, { matterId: r.matter_id, actorId: req.user.id, action: 'review.commented', targetType: 'review', targetId: r.id, documentId: r.document_id });
    return r;
  });
  notifyReview(review);
  res.status(201).json(await reviewDetails(review.id));
}));

// ---- merge preview ----
reviewsRouter.post('/reviews/:reviewId/previews', requireAuth, ah(async (req, res) => {
  const review = await db.transaction(async (trx) => {
    const { review: r, source, target } = await lockReviewAndBranches(trx, req.params.reviewId, req.user.id, ACTIONS.PREPARE_MERGE);
    if (r.state === S.MERGED) throw notFound();
    await createPreview(trx, { review: r, source, target, userId: req.user.id });
    return r;
  });
  notifyReview(review);
  res.status(201).json(await reviewDetails(review.id));
}));

const ResolveItem = z.object({
  blockId: z.string().max(64),
  choice: z.enum(['left', 'right', 'custom', 'delete', 'keep']),
  text: z.string().max(20000).optional(),
  reason: z.string().trim().max(500).optional(),
});

reviewsRouter.post('/previews/:previewId/resolve', requireAuth, ah(async (req, res) => {
  const body = ResolveItem.parse(req.body);
  const p = await db('merge_previews').where({ id: req.params.previewId }).first('review_request_id');
  if (!p) throw notFound();
  const review = await db.transaction(async (trx) => {
    const { review: r, source, target } = await lockReviewAndBranches(trx, p.review_request_id, req.user.id, ACTIONS.PREPARE_MERGE);
    const preview = await trx('merge_previews').where({ id: req.params.previewId }).forUpdate().first();
    await resolvePreviewItem(trx, { preview, source, target, userId: req.user.id, userName: req.user.name, ...body });
    return r;
  });
  notifyReview(review);
  res.json(await reviewDetails(review.id));
}));

reviewsRouter.get('/previews/:previewId/export.docx', requireAuth, ah(async (req, res) => {
  const p = await db('merge_previews').where({ id: req.params.previewId }).first();
  if (!p) throw notFound();
  const { row: review } = await accessReview(req.user.id, p.review_request_id, ACTIONS.READ);
  const combined = parseJson(p.combined);
  if (!combined) throw notFound();
  const doc = await db('documents').where({ id: review.document_id }).first();
  const buf = await exportDocx(combined, { title: doc.title });
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  res.set('Content-Disposition', `attachment; filename="merge-preview.docx"; filename*=UTF-8''${encodeURIComponent(`${doc.title} - merge preview`)}.docx`);
  res.send(buf);
}));

// ---- approval (partners only) ----
reviewsRouter.post('/reviews/:reviewId/approve', requireAuth, ah(async (req, res) => {
  const { previewId } = z.object({ previewId: z.string().max(36) }).parse(req.body);
  const out = await db.transaction(async (trx) => {
    const { review, source, target } = await lockReviewAndBranches(trx, req.params.reviewId, req.user.id, ACTIONS.APPROVE);
    const r = await approve(trx, { review, source, target, userId: req.user.id, previewId, idempotencyKey: idemKey(req) });
    if (!r.duplicate) {
      await logActivity(trx, { matterId: review.matter_id, actorId: req.user.id, action: 'review.approved', targetType: 'review', targetId: review.id, documentId: review.document_id, meta: { approvalId: r.approval.id } });
    }
    return { review, approvalId: r.approval.id, duplicate: !!r.duplicate };
  });
  notifyReview(out.review);
  res.status(out.duplicate ? 200 : 201).json({ approvalId: out.approvalId, duplicate: out.duplicate, ...(await reviewDetails(out.review.id)) });
}));

// ---- merge (partners only) ----
reviewsRouter.post('/reviews/:reviewId/merge', requireAuth, ah(async (req, res) => {
  const { approvalId } = z.object({ approvalId: z.string().max(36) }).parse(req.body);
  const out = await mergeWithApproval({ userId: req.user.id, reviewId: req.params.reviewId, approvalId, idempotencyKey: idemKey(req) });
  const review = await db('review_requests').where({ id: req.params.reviewId }).first();
  if (!out.duplicate) {
    const head = await currentHead(review.target_branch_id);
    emitBranchChange(review.target_branch_id, { status: 'applied', head, seq: head.seq, revisionId: head.id, authorId: req.user.id, authorName: req.user.name, sentAt: Date.now() });
  }
  notifyReview(review);
  res.status(out.duplicate ? 200 : 201).json({ mergeId: out.merge.id, resultRevisionId: out.merge.result_revision_id, duplicate: !!out.duplicate, ...(await reviewDetails(review.id)) });
}));
