// Comments: add on a paragraph or passage, reply, resolve, reopen.
// Partners, editors and invited reviewers may comment (ACTIONS.COMMENT).
import { Router } from 'express';
import { z } from 'zod';
import { ACTIONS } from '@legal-ws/shared';
import { db } from '../db.js';
import { ah, badRequest, conflict } from '../lib/errors.js';
import { requireAuth } from '../auth/sessions.js';
import { accessBranch, accessComment } from '../auth/access.js';
import { getRevision } from '../docs/revisions.js';
import { createComment, listComments, addCommentEvent } from '../evidence/comments.js';
import { logActivity } from '../lib/activity.js';
import { io } from '../socket.js';

export const commentsRouter = Router();

const notifyBranch = (branchId) => io?.to(`branch:${branchId}`).emit('comments:changed', { branchId });

commentsRouter.get('/branches/:branchId/comments', requireAuth, ah(async (req, res) => {
  const { row: branch } = await accessBranch(req.user.id, req.params.branchId, ACTIONS.READ);
  res.json({ comments: await listComments(branch.id) });
}));

const NewComment = z.object({
  blockId: z.string().min(1).max(64),
  start: z.number().int().min(0).optional(),
  end: z.number().int().min(0).optional(),
  quote: z.string().max(5000).optional(),
  body: z.string().trim().min(1).max(5000),
  // The version the user was looking at. If the branch moved on, the anchor is
  // still checked against the CURRENT head before it is stored.
  revisionId: z.string().max(36).optional(),
});

commentsRouter.post('/branches/:branchId/comments', requireAuth, ah(async (req, res) => {
  const body = NewComment.parse(req.body);
  const out = await db.transaction(async (trx) => {
    const { row: branch } = await accessBranch(req.user.id, req.params.branchId, ACTIONS.COMMENT, trx);
    const locked = await trx('branches').where({ id: branch.id }).forUpdate().first();
    const head = await getRevision(locked.head_revision_id, trx);
    const r = await createComment(trx, { branch, head, userId: req.user.id, ...body });
    if (r.error) throw badRequest(r.error);
    await logActivity(trx, {
      matterId: branch.matter_id, actorId: req.user.id, action: 'comment.created', targetType: 'comment', targetId: r.id,
      documentId: branch.document_id, branchId: branch.id, revisionId: head.id, meta: { blockId: body.blockId, passage: body.end > body.start },
    });
    return { id: r.id, branchId: branch.id };
  });
  notifyBranch(out.branchId);
  const comment = (await listComments(out.branchId)).find((c) => c.id === out.id);
  res.status(201).json({ comment });
}));

async function changeStatus(req, res, to) {
  const out = await db.transaction(async (trx) => {
    const { row } = await accessComment(req.user.id, req.params.commentId, ACTIONS.COMMENT, trx);
    const c = await trx('comments').where({ id: row.id }).forUpdate().first();
    if (c.status === to) throw conflict(to === 'resolved' ? 'Comment is already resolved' : 'Comment is already open');
    await trx('comments').where({ id: c.id }).update({ status: to, updated_at: new Date() });
    await addCommentEvent(trx, c.id, req.user.id, to === 'resolved' ? 'resolved' : 'reopened');
    await logActivity(trx, {
      matterId: c.matter_id, actorId: req.user.id, action: to === 'resolved' ? 'comment.resolved' : 'comment.reopened',
      targetType: 'comment', targetId: c.id, documentId: c.document_id, branchId: c.branch_id,
    });
    return c;
  });
  notifyBranch(out.branch_id);
  res.json({ comment: (await listComments(out.branch_id)).find((x) => x.id === out.id) });
}

commentsRouter.post('/comments/:commentId/resolve', requireAuth, ah((req, res) => changeStatus(req, res, 'resolved')));
commentsRouter.post('/comments/:commentId/reopen', requireAuth, ah((req, res) => changeStatus(req, res, 'open')));

const Reply = z.object({ body: z.string().trim().min(1).max(5000) });

commentsRouter.post('/comments/:commentId/replies', requireAuth, ah(async (req, res) => {
  const { body } = Reply.parse(req.body);
  const c = await db.transaction(async (trx) => {
    const { row } = await accessComment(req.user.id, req.params.commentId, ACTIONS.COMMENT, trx);
    await addCommentEvent(trx, row.id, req.user.id, 'replied', body);
    await logActivity(trx, {
      matterId: row.matter_id, actorId: req.user.id, action: 'comment.replied', targetType: 'comment', targetId: row.id,
      documentId: row.document_id, branchId: row.branch_id,
    });
    return row;
  });
  notifyBranch(c.branch_id);
  res.status(201).json({ comment: (await listComments(c.branch_id)).find((x) => x.id === c.id) });
}));
