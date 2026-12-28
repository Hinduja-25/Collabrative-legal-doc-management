// AI rewrite (Task 5): case instructions, requests, proposals and demo controls.
// Every route checks the session and the CURRENT case permission.
import { Router } from 'express';
import { z } from 'zod';
import { ACTIONS } from '@legal-ws/shared';
import { db } from '../db.js';
import { ah, conflict } from '../lib/errors.js';
import { requireAuth } from '../auth/sessions.js';
import { accessBranch, accessAiContext, requireCaseAccess } from '../auth/access.js';
import { currentHead } from '../docs/revisions.js';
import { emitBranchChange } from '../socket.js';
import {
  aiConfig, startRequest, listRequests, cancelRequest, retryRequest, askAgain, addFeedback,
  acceptProposal, rejectProposal, undoProposal, deliverAttempt,
} from '../ai/aiService.js';
import { listContext, addContext, correctContext, deleteContext, notifyCase } from '../ai/context.js';

export const aiRouter = Router();

aiRouter.get('/ai/config', requireAuth, (req, res) => res.json(aiConfig()));

// ---- case instructions / context ----
aiRouter.get('/matters/:matterId/ai-context', requireAuth, ah(async (req, res) => {
  const { matter } = await requireCaseAccess(req.user.id, req.params.matterId, ACTIONS.READ);
  res.json({ items: await listContext(matter.id) });
}));

const Source = {
  sourceFileId: z.string().max(36).nullable().optional(),
  sourceParagraphIdx: z.number().int().min(0).nullable().optional(),
};
const NewContext = z.object({ title: z.string().trim().min(1).max(200), text: z.string().trim().min(1).max(5000), ...Source });
const EditContext = z.object({ title: z.string().trim().min(1).max(200).optional(), text: z.string().trim().min(1).max(5000).optional(), ...Source });

aiRouter.post('/matters/:matterId/ai-context', requireAuth, ah(async (req, res) => {
  const body = NewContext.parse(req.body);
  const out = await db.transaction(async (trx) => {
    const { matter } = await requireCaseAccess(req.user.id, req.params.matterId, ACTIONS.MANAGE_AI_CONTEXT, trx);
    return { id: await addContext(trx, { matterId: matter.id, userId: req.user.id, ...body }), matterId: matter.id };
  });
  await notifyCase(out.matterId);
  res.status(201).json({ id: out.id });
}));

aiRouter.patch('/ai-context/:id', requireAuth, ah(async (req, res) => {
  const body = EditContext.parse(req.body);
  const out = await db.transaction(async (trx) => {
    const { row } = await accessAiContext(req.user.id, req.params.id, ACTIONS.MANAGE_AI_CONTEXT, trx);
    return correctContext(trx, { item: row, userId: req.user.id, ...body });
  });
  await notifyCase(out.matterId);
  res.json({ id: out.id, version: out.version });
}));

aiRouter.delete('/ai-context/:id', requireAuth, ah(async (req, res) => {
  const out = await db.transaction(async (trx) => {
    const { row } = await accessAiContext(req.user.id, req.params.id, ACTIONS.MANAGE_AI_CONTEXT, trx);
    return deleteContext(trx, { item: row, userId: req.user.id });
  });
  await notifyCase(out.matterId);
  res.json({ ok: true });
}));

// ---- requests ----
aiRouter.get('/branches/:branchId/ai-requests', requireAuth, ah(async (req, res) => {
  const { row: branch } = await accessBranch(req.user.id, req.params.branchId, ACTIONS.READ);
  res.json({ requests: await listRequests(branch.id) });
}));

const NewRequest = z.object({
  blockId: z.string().min(1).max(64),
  start: z.number().int().min(0),
  end: z.number().int().min(1),
  selectionText: z.string().min(1).max(5000),
  instruction: z.string().trim().min(1).max(500),
  contextIds: z.array(z.string().max(36)).max(20).optional(),
  service: z.string().trim().min(1).max(60).optional(),
  scenario: z.string().max(40).optional(),
});

aiRouter.post('/branches/:branchId/ai-requests', requireAuth, ah(async (req, res) => {
  const body = NewRequest.parse(req.body);
  const out = await startRequest(req.user.id, req.params.branchId, body);
  res.status(201).json({ id: out.id });
}));

aiRouter.post('/ai-requests/:id/cancel', requireAuth, ah(async (req, res) => {
  await cancelRequest(req.user.id, req.params.id);
  res.json({ ok: true });
}));

aiRouter.post('/ai-requests/:id/retry', requireAuth, ah(async (req, res) => {
  const r = await retryRequest(req.user.id, req.params.id);
  res.json({ ok: true, attemptNo: r.attemptNo });
}));

aiRouter.post('/ai-requests/:id/ask-again', requireAuth, ah(async (req, res) => {
  const r = await askAgain(req.user.id, req.params.id);
  res.status(201).json({ id: r.id });
}));

const Feedback = z.object({ rating: z.enum(['up', 'down']), note: z.string().trim().max(500).optional() });
aiRouter.post('/ai-requests/:id/feedback', requireAuth, ah(async (req, res) => {
  const body = Feedback.parse(req.body);
  const r = await addFeedback(req.user.id, req.params.id, body);
  res.status(201).json({ ok: true, branchId: r.branchId });
}));

// ---- proposals ----
async function announce(req, branchId) {
  const head = await currentHead(branchId);
  emitBranchChange(branchId, { status: 'applied', head, seq: head.seq, revisionId: head.id, authorId: req.user.id, authorName: req.user.name, sentAt: Date.now() });
}

aiRouter.post('/ai-proposals/:id/accept', requireAuth, ah(async (req, res) => {
  const r = await acceptProposal(req.user.id, req.params.id);
  if (r.stale) throw conflict(`Not applied. ${r.reasons.join(' ')} Ask again on the current text for a fresh proposal.`, { stale: true, reasons: r.reasons });
  if (r.applied) await announce(req, r.branchId);
  res.json({ revisionId: r.revisionId, seq: r.seq, duplicate: !!r.duplicate });
}));

aiRouter.post('/ai-proposals/:id/reject', requireAuth, ah(async (req, res) => {
  const r = await rejectProposal(req.user.id, req.params.id);
  res.json({ ok: true, duplicate: !!r.duplicate });
}));

aiRouter.post('/ai-proposals/:id/undo', requireAuth, ah(async (req, res) => {
  const r = await undoProposal(req.user.id, req.params.id);
  if (r.applied) await announce(req, r.branchId);
  res.json({ revisionId: r.revisionId, seq: r.seq, duplicate: !!r.duplicate });
}));

// ---- demo control: the simulated service delivers a (held or late) reply ----
aiRouter.post('/ai/attempts/:id/deliver', requireAuth, ah(async (req, res) => {
  const r = await deliverAttempt(req.user.id, req.params.id);
  res.json(r);
}));
