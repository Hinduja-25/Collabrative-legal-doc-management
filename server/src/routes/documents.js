// Documents, branches (working drafts), live edits over HTTP, DOCX export,
// creating a draft from an uploaded Word file, and edit conflicts.
import { Router } from 'express';
import { z } from 'zod';
import { ACTIONS, ROLE_PERMISSIONS } from '@legal-ws/shared';
import { db, parseJson } from '../db.js';
import { ah, badRequest, notFound } from '../lib/errors.js';
import { requireAuth } from '../auth/sessions.js';
import { requireCaseAccess, accessDocument, accessBranch, accessRevision, accessFile } from '../auth/access.js';
import { getRevision, createDocument } from '../docs/revisions.js';
import { applyLiveOp, listConflicts, resolveConflict } from '../docs/liveEdit.js';
import { exportDocx } from '../files/exportDocx.js';
import { readDecrypted } from '../files/crypto.js';
import { importDocx } from '../files/importDocx.js';
import { logActivity } from '../lib/activity.js';
import { emitBranchChange, io } from '../socket.js';

export const documentsRouter = Router();

/** Head revision of a branch, read after the edit transaction committed. */
export async function currentHead(branchId) {
  const branch = await db('branches').where({ id: branchId }).first('head_revision_id');
  const rev = await getRevision(branch.head_revision_id);
  return { id: rev.id, seq: rev.seq, content: rev.content };
}

documentsRouter.get('/documents/:documentId', requireAuth, ah(async (req, res) => {
  const { row: doc, access } = await accessDocument(req.user.id, req.params.documentId, ACTIONS.READ);
  const branches = await db('branches as b').leftJoin('revisions as r', 'r.id', 'b.head_revision_id')
    .leftJoin('users as u', 'u.id', 'b.created_by')
    .where('b.document_id', doc.id).orderBy('b.created_at')
    .select('b.id', 'b.name', 'b.head_revision_id', 'b.created_from_revision_id', 'b.created_at', 'r.seq as head_seq', 'r.created_at as head_at', 'u.name as created_by_name');
  const origin = doc.origin_file_id
    ? await db('files').where({ id: doc.origin_file_id }).first('id', 'name', 'status', 'source_id', 'source_revision', 'import_report')
    : null;
  const matter = await db('matters as m').join('clients as c', 'c.id', 'm.client_id').where('m.id', doc.matter_id)
    .first('m.id', 'm.name', 'c.name as client_name');
  res.json({
    document: { id: doc.id, title: doc.title, matterId: doc.matter_id, mainBranchId: doc.main_branch_id, createdAt: doc.created_at },
    matter,
    role: access.role,
    permissions: ROLE_PERMISSIONS[access.role],
    branches,
    originFile: origin ? { ...origin, import_report: parseJson(origin.import_report) } : null,
  });
}));

// Current content of a branch (its head revision) + open conflicts.
documentsRouter.get('/branches/:branchId', requireAuth, ah(async (req, res) => {
  const { row: branch } = await accessBranch(req.user.id, req.params.branchId, ACTIONS.READ);
  const head = await getRevision(branch.head_revision_id);
  const author = await db('users').where({ id: head.author_id }).first('name');
  res.json({
    branch: { id: branch.id, name: branch.name, documentId: branch.document_id, matterId: branch.matter_id, createdFromRevisionId: branch.created_from_revision_id },
    head: { id: head.id, seq: head.seq, kind: head.kind, note: head.note, createdAt: head.created_at, authorName: author?.name, content: head.content },
    conflicts: await listConflicts(branch.id),
  });
}));

// Live edit batch over HTTP (the Socket.IO path calls the same applyLiveOp).
const OpsBody = z.object({ opId: z.string().min(8).max(64), ops: z.array(z.any()).max(500) });

documentsRouter.post('/branches/:branchId/ops', requireAuth, ah(async (req, res) => {
  const batch = OpsBody.parse(req.body);
  const result = await applyLiveOp(req.user.id, req.params.branchId, batch);
  const head = await currentHead(req.params.branchId);
  if (!result.duplicate && result.status !== 'noop') emitBranchChange(req.params.branchId, { ...result, head, authorId: req.user.id, authorName: req.user.name });
  res.json({ ...result, head });
}));

documentsRouter.get('/branches/:branchId/conflicts', requireAuth, ah(async (req, res) => {
  const { row: branch } = await accessBranch(req.user.id, req.params.branchId, ACTIONS.READ);
  res.json({ conflicts: await listConflicts(branch.id, { includeResolved: req.query.all === '1' }) });
}));

const Resolve = z.object({
  choice: z.enum(['keep_saved', 'use_incoming', 'custom']),
  text: z.string().max(20000).optional(),
  reason: z.string().trim().max(500).optional(),
}).refine((b) => b.choice !== 'custom' || (b.text && b.text.trim()), { message: 'Enter the wording to keep' });

documentsRouter.post('/conflicts/:conflictId/resolve', requireAuth, ah(async (req, res) => {
  const body = Resolve.parse(req.body);
  const r = await resolveConflict(req.user.id, req.params.conflictId, body);
  await logActivity(null, {
    matterId: r.matterId, actorId: req.user.id, action: 'conflict.resolved', targetType: 'edit_conflict', targetId: req.params.conflictId,
    documentId: r.documentId, branchId: r.branchId, revisionId: r.revisionId, meta: { choice: body.choice },
  });
  const head = await currentHead(r.branchId);
  if (r.changed) emitBranchChange(r.branchId, { status: 'applied', head, seq: head.seq, revisionId: head.id, authorId: req.user.id, authorName: req.user.name, sentAt: Date.now() });
  io?.to(`branch:${r.branchId}`).emit('conflicts:changed', { branchId: r.branchId });
  res.json({ ...r, head });
}));

// ---- DOCX export: current branch head, or an exact saved revision ----
function sendDocx(res, buffer, name) {
  const safe = `${name}`.replace(/[^\w .()-]+/g, '_').slice(0, 120) || 'document';
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  res.set('Content-Disposition', `attachment; filename="${safe}.docx"; filename*=UTF-8''${encodeURIComponent(name)}.docx`);
  res.send(buffer);
}

documentsRouter.get('/branches/:branchId/export.docx', requireAuth, ah(async (req, res) => {
  const { row: branch } = await accessBranch(req.user.id, req.params.branchId, ACTIONS.READ);
  const doc = await db('documents').where({ id: branch.document_id }).first();
  const head = await getRevision(branch.head_revision_id);
  await logActivity(null, { matterId: branch.matter_id, actorId: req.user.id, action: 'document.exported', documentId: doc.id, branchId: branch.id, revisionId: head.id, meta: { seq: head.seq } });
  sendDocx(res, await exportDocx(head.content, { title: doc.title }), `${doc.title} - ${branch.name} v${head.seq}`);
}));

documentsRouter.get('/revisions/:revisionId/export.docx', requireAuth, ah(async (req, res) => {
  const { row } = await accessRevision(req.user.id, req.params.revisionId, ACTIONS.READ);
  const rev = await getRevision(row.id);
  const doc = await db('documents').where({ id: rev.document_id }).first();
  await logActivity(null, { matterId: doc.matter_id, actorId: req.user.id, action: 'document.exported', documentId: doc.id, branchId: rev.branch_id, revisionId: rev.id, meta: { seq: rev.seq } });
  sendDocx(res, await exportDocx(rev.content, { title: doc.title }), `${doc.title} v${rev.seq}`);
}));

// ---- Create an editable draft from a Word file already in the case ----
const NewDocBody = z.object({ fileId: z.string().max(36), title: z.string().trim().min(1).max(255).optional() });

documentsRouter.post('/matters/:matterId/documents', requireAuth, ah(async (req, res) => {
  const body = NewDocBody.parse(req.body);
  const out = await db.transaction(async (trx) => {
    const { matter } = await requireCaseAccess(req.user.id, req.params.matterId, ACTIONS.EDIT, trx);
    const { row: file } = await accessFile(req.user.id, body.fileId, ACTIONS.READ, trx);
    if (file.matter_id !== matter.id) throw notFound();
    if (file.kind !== 'docx') throw badRequest('Only Word (.docx) files can be opened as editable drafts');
    const { content } = await importDocx(await readDecrypted(file));
    const d = await createDocument(trx, {
      matterId: matter.id, title: body.title || file.name.replace(/\.docx$/i, ''), originFileId: file.id,
      content, authorId: req.user.id, note: `Imported from ${file.name}`,
    });
    await logActivity(trx, { matterId: matter.id, actorId: req.user.id, action: 'document.created', targetType: 'document', targetId: d.documentId, documentId: d.documentId, branchId: d.branchId, revisionId: d.revisionId });
    return d;
  });
  res.status(201).json(out);
}));
