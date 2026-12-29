// Versions and branches: history, "Save version", compare, restore, branch from a version.
import { Router } from 'express';
import { z } from 'zod';
import { ACTIONS } from '@legal-ws/shared';
import { db } from '../db.js';
import { ah, badRequest, conflict, notFound } from '../lib/errors.js';
import { requireAuth } from '../auth/sessions.js';
import { accessDocument, accessBranch, accessRevision, requireCaseAccess } from '../auth/access.js';
import { getRevision, currentHead, fixRevision, lockBranches } from '../docs/revisions.js';
import { listHistory, saveCheckpoint, restoreRevision, createBranch, compareBlocks } from '../docs/history.js';
import { logActivity } from '../lib/activity.js';
import { emitBranchChange } from '../socket.js';

export const historyRouter = Router();

const idemKey = (req) => {
  const k = req.get('Idempotency-Key');
  return k ? `${req.user.id}:${k}`.slice(0, 100) : null;
};

async function announce(req, branchId) {
  const head = await currentHead(branchId);
  emitBranchChange(branchId, { status: 'applied', head, seq: head.seq, revisionId: head.id, authorId: req.user.id, authorName: req.user.name, sentAt: Date.now() });
  return head;
}

historyRouter.get('/documents/:documentId/history', requireAuth, ah(async (req, res) => {
  const { row: doc } = await accessDocument(req.user.id, req.params.documentId, ACTIONS.READ);
  res.json({ versions: await listHistory(doc.id, { branchId: req.query.branch || null, includeEdits: req.query.all === '1' }) });
}));

const OptionalNote = z.object({ note: z.string().trim().max(500).optional() });
const Note = z.object({ note: z.string().trim().min(1, 'Write a note first').max(500) });

historyRouter.post('/branches/:branchId/checkpoints', requireAuth, ah(async (req, res) => {
  const note = OptionalNote.parse(req.body ?? {}).note || null;
  const out = await db.transaction(async (trx) => {
    const { row: branch } = await accessBranch(req.user.id, req.params.branchId, ACTIONS.EDIT, trx);
    const r = await saveCheckpoint(trx, { branch, userId: req.user.id, note, idempotencyKey: idemKey(req) });
    if (!r.duplicate && !r.unchanged) {
      await logActivity(trx, { matterId: branch.matter_id, actorId: req.user.id, action: 'version.saved', documentId: branch.document_id, branchId: branch.id, revisionId: r.revision.id, meta: { seq: r.revision.seq } });
    }
    return { branchId: branch.id, revisionId: r.revision.id, seq: r.revision.seq, duplicate: !!r.duplicate, unchanged: !!r.unchanged };
  });
  if (!out.duplicate && !out.unchanged) await announce(req, out.branchId);
  res.status(out.unchanged ? 200 : 201).json(out);
}));

// Adds the note to a version that was saved without one. Only once: a note, like
// the text of a version, is not rewritten later.
historyRouter.patch('/revisions/:revisionId/note', requireAuth, ah(async (req, res) => {
  const { note } = Note.parse(req.body);
  await db.transaction(async (trx) => {
    const { row } = await accessRevision(req.user.id, req.params.revisionId, ACTIONS.EDIT, trx);
    if (row.kind !== 'checkpoint') throw badRequest('Only a saved version can have a note');
    const changed = await trx('revisions').where({ id: row.id }).whereNull('note').update({ note });
    if (!changed) throw conflict('This version already has a note');
    await logActivity(trx, { matterId: row.matter_id, actorId: req.user.id, action: 'version.noted', documentId: row.document_id, branchId: row.branch_id, revisionId: row.id, meta: { seq: row.seq } });
  });
  res.json({ revisionId: req.params.revisionId, note });
}));

const RestoreBody = z.object({ branchId: z.string().max(36).optional(), note: z.string().trim().max(500).optional() });

historyRouter.post('/revisions/:revisionId/restore', requireAuth, ah(async (req, res) => {
  const body = RestoreBody.parse(req.body);
  const out = await db.transaction(async (trx) => {
    const { row } = await accessRevision(req.user.id, req.params.revisionId, ACTIONS.READ, trx);
    const { row: branch } = await accessBranch(req.user.id, body.branchId || row.branch_id, ACTIONS.EDIT, trx);
    await lockBranches(trx, [row.branch_id, branch.id]);
    await fixRevision(trx, row.id);
    const fromRevision = await getRevision(row.id, trx);
    if (branch.document_id !== fromRevision.document_id) throw badRequest('That version belongs to another document');
    const r = await restoreRevision(trx, { branch, fromRevision, userId: req.user.id, note: body.note, idempotencyKey: idemKey(req) });
    if (!r.duplicate) {
      await logActivity(trx, { matterId: branch.matter_id, actorId: req.user.id, action: 'version.restored', documentId: branch.document_id, branchId: branch.id, revisionId: r.revision.id, meta: { fromSeq: fromRevision.seq, seq: r.revision.seq } });
    }
    return { branchId: branch.id, revisionId: r.revision.id, seq: r.revision.seq, restoredFromSeq: fromRevision.seq, duplicate: !!r.duplicate };
  });
  if (!out.duplicate) await announce(req, out.branchId);
  res.status(201).json(out);
}));

const BranchBody = z.object({ name: z.string().trim().min(1).max(120).regex(/^[\p{L}\p{M}\p{N} ._\-/]+$/u, 'Use letters, numbers, spaces, . _ - /') });

historyRouter.post('/revisions/:revisionId/branches', requireAuth, ah(async (req, res) => {
  const { name } = BranchBody.parse(req.body);
  const out = await db.transaction(async (trx) => {
    const { row } = await accessRevision(req.user.id, req.params.revisionId, ACTIONS.READ, trx);
    const { matter } = await requireCaseAccess(req.user.id, row.matter_id, ACTIONS.CREATE_BRANCH, trx);
    await lockBranches(trx, [row.branch_id]);
    await fixRevision(trx, row.id); // two branches must never share a working copy
    const fromRevision = await getRevision(row.id, trx);
    const r = await createBranch(trx, { fromRevision, name, userId: req.user.id, matterId: matter.id });
    if (r.error) throw conflict(r.error);
    await logActivity(trx, { matterId: matter.id, actorId: req.user.id, action: 'branch.created', targetType: 'branch', targetId: r.id, documentId: fromRevision.document_id, branchId: r.id, revisionId: fromRevision.id, meta: { fromSeq: fromRevision.seq } });
    return { branchId: r.id, documentId: fromRevision.document_id, fromSeq: fromRevision.seq };
  });
  res.status(201).json(out);
}));

historyRouter.get('/compare', requireAuth, ah(async (req, res) => {
  const { from, to } = z.object({ from: z.string().max(36), to: z.string().max(36) }).parse(req.query);
  const { row: a } = await accessRevision(req.user.id, from, ACTIONS.READ);
  const { row: b } = await accessRevision(req.user.id, to, ACTIONS.READ);
  if (a.document_id !== b.document_id) throw notFound();
  const [ra, rb] = await Promise.all([getRevision(a.id), getRevision(b.id)]);
  const meta = async (r) => {
    const x = await db('revisions as r').join('users as u', 'u.id', 'r.author_id').join('branches as br', 'br.id', 'r.branch_id')
      .where('r.id', r.id).first('u.name as author_name', 'br.name as branch_name');
    return { id: r.id, seq: r.seq, kind: r.kind, note: r.note, createdAt: r.created_at, authorName: x.author_name, branchName: x.branch_name };
  };
  res.json({ from: await meta(ra), to: await meta(rb), rows: compareBlocks(ra.content.blocks, rb.content.blocks) });
}));
