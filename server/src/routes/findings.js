// Review table (Task 2): values found in sources, lawyer corrections, and
// reference checks (which citations/comments are still valid, which need review).
import { Router } from 'express';
import { z } from 'zod';
import crypto from 'node:crypto';
import { ACTIONS, FINDING_FIELDS, FINDING_KINDS } from '@legal-ws/shared';
import { db } from '../db.js';
import { ah, badRequest, conflict, notFound } from '../lib/errors.js';
import { requireAuth } from '../auth/sessions.js';
import { requireCaseAccess, accessBranch, accessRevision } from '../auth/access.js';
import { getRevision } from '../docs/revisions.js';
import { buildReviewTable, loadFindings, saveDraftFindings, CITATION_NEEDS_REVIEW, FIELD_LABEL } from '../evidence/findings.js';
import { parseValue } from '../evidence/extract.js';
import { listComments } from '../evidence/comments.js';
import { logActivity } from '../lib/activity.js';

export const findingsRouter = Router();

const list = (v) => (typeof v === 'string' && v.length ? v.split(',').filter(Boolean).slice(0, 100) : undefined);

findingsRouter.get('/matters/:matterId/review-table', requireAuth, ah(async (req, res) => {
  const { matter } = await requireCaseAccess(req.user.id, req.params.matterId, ACTIONS.READ);
  const table = await buildReviewTable(matter.id, { fileIds: list(req.query.files), branchIds: list(req.query.branches) });
  const sources = await db('files').where({ matter_id: matter.id }).orderBy('name')
    .select('id', 'name', 'status', 'source_id', 'source_revision', 'kind');
  const drafts = await db('branches as b').join('documents as d', 'd.id', 'b.document_id').where('d.matter_id', matter.id)
    .select('b.id', 'b.name', 'd.id as document_id', 'd.title');
  res.json({ ...table, sources, drafts });
}));

const Correction = z.object({
  field: z.enum(Object.values(FINDING_FIELDS)),
  value: z.string().trim().min(1).max(100),
  note: z.string().trim().max(500).optional(),
});

findingsRouter.post('/matters/:matterId/corrections', requireAuth, ah(async (req, res) => {
  const body = Correction.parse(req.body);
  const parsed = parseValue(body.field, body.value);
  if (!parsed) {
    const hint = { effective_date: 'a date such as 1 July 2027', liability_cap: 'an amount such as INR 4,000,000', notice_period: 'a number of days such as 30 days' }[body.field];
    throw badRequest(`Could not read that value. Enter ${hint}.`);
  }
  const id = crypto.randomUUID();
  await db.transaction(async (trx) => {
    const { matter } = await requireCaseAccess(req.user.id, req.params.matterId, ACTIONS.CORRECT_FINDING, trx);
    // A newer correction replaces the previous one; the old one stays in history.
    await trx('findings').where({ matter_id: matter.id, field: body.field, kind: FINDING_KINDS.LAWYER_CORRECTION })
      .whereNull('withdrawn_at').update({ withdrawn_at: new Date(), withdrawn_by: req.user.id });
    await trx('findings').insert({
      id, matter_id: matter.id, field: body.field, kind: FINDING_KINDS.LAWYER_CORRECTION,
      value_text: parsed.valueText, value_norm: parsed.valueNorm, proposed: false, note: body.note || null, created_by: req.user.id,
    });
    await logActivity(trx, { matterId: matter.id, actorId: req.user.id, action: 'finding.corrected', targetType: 'finding', targetId: id, meta: { field: body.field } });
  });
  res.status(201).json({ id });
}));

findingsRouter.post('/findings/:findingId/withdraw', requireAuth, ah(async (req, res) => {
  await db.transaction(async (trx) => {
    const f = await trx('findings').where({ id: req.params.findingId }).forUpdate().first();
    if (!f) throw notFound();
    await requireCaseAccess(req.user.id, f.matter_id, ACTIONS.CORRECT_FINDING, trx);
    if (f.kind !== FINDING_KINDS.LAWYER_CORRECTION) throw badRequest('Only lawyer corrections can be withdrawn');
    if (f.withdrawn_at) throw conflict('Already withdrawn');
    await trx('findings').where({ id: f.id }).update({ withdrawn_at: new Date(), withdrawn_by: req.user.id });
    await logActivity(trx, { matterId: f.matter_id, actorId: req.user.id, action: 'finding.correction_withdrawn', targetType: 'finding', targetId: f.id, meta: { field: f.field } });
  });
  res.json({ ok: true });
}));

// Read the review-table values from the current saved version of a draft.
findingsRouter.post('/branches/:branchId/findings', requireAuth, ah(async (req, res) => {
  const n = await db.transaction(async (trx) => {
    const { row: branch } = await accessBranch(req.user.id, req.params.branchId, ACTIONS.CORRECT_FINDING, trx);
    const locked = await trx('branches').where({ id: branch.id }).forUpdate().first();
    const head = await getRevision(locked.head_revision_id, trx);
    const count = await saveDraftFindings(trx, { branch, head, userId: req.user.id });
    await logActivity(trx, { matterId: branch.matter_id, actorId: req.user.id, action: 'finding.read_from_draft', documentId: branch.document_id, branchId: branch.id, revisionId: head.id, meta: { count } });
    return count;
  });
  res.status(201).json({ count: n });
}));

// Which references to this draft (and to the case's sources) are still valid, and which need review.
findingsRouter.get('/branches/:branchId/references', requireAuth, ah(async (req, res) => {
  const { row: branch } = await accessBranch(req.user.id, req.params.branchId, ACTIONS.READ);
  const comments = await listComments(branch.id);
  const findings = (await loadFindings(branch.matter_id)).filter((f) => !f.withdrawnAt && f.source);
  const citations = findings
    .filter((f) => f.source.type === 'file' || f.source.branchId === branch.id)
    .map((f) => ({ ...f, fieldLabel: FIELD_LABEL[f.field], needsReview: CITATION_NEEDS_REVIEW.has(f.source.state) }));
  res.json({
    comments: comments.map((c) => ({ ...c, needsReview: c.anchorState === 'changed' || c.anchorState === 'unresolved' })),
    citations,
  });
}));

// One exact saved version (read-only view; citations open this).
findingsRouter.get('/revisions/:revisionId', requireAuth, ah(async (req, res) => {
  const { row } = await accessRevision(req.user.id, req.params.revisionId, ACTIONS.READ);
  const rev = await getRevision(row.id);
  const meta = await db('revisions as r').join('users as u', 'u.id', 'r.author_id').join('branches as b', 'b.id', 'r.branch_id')
    .join('documents as d', 'd.id', 'r.document_id').where('r.id', rev.id)
    .first('u.name as author_name', 'b.name as branch_name', 'b.head_revision_id', 'd.title', 'd.id as document_id');
  res.json({
    revision: {
      id: rev.id, seq: rev.seq, kind: rev.kind, note: rev.note, createdAt: rev.created_at, authorName: meta.author_name,
      branchId: rev.branch_id, branchName: meta.branch_name, isHead: meta.head_revision_id === rev.id,
      documentId: meta.document_id, title: meta.title, parent1Id: rev.parent1_id, parent2Id: rev.parent2_id, content: rev.content,
    },
  });
}));
