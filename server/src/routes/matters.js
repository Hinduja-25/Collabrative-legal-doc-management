// Cases (matters): list, case overview, tree, members, activity, search.
import { Router } from 'express';
import { z } from 'zod';
import { ACTIONS, ROLE_PERMISSIONS } from '@legal-ws/shared';
import { db, parseJson } from '../db.js';
import { ah } from '../lib/errors.js';
import { requireAuth } from '../auth/sessions.js';
import { requireCaseAccess, readableMatterIds } from '../auth/access.js';

export const mattersRouter = Router();
mattersRouter.use(requireAuth);

// Only cases the user can currently read. Other firms' cases never appear.
export async function listCases(userId) {
  return db('matters as m')
    .join('matter_members as mm', 'mm.matter_id', 'm.id')
    .join('firm_members as fm', function j() {
      this.on('fm.firm_id', '=', 'm.firm_id').andOn('fm.user_id', '=', 'mm.user_id');
    })
    .join('firms as f', 'f.id', 'm.firm_id')
    .join('clients as c', 'c.id', 'm.client_id')
    .where('mm.user_id', userId)
    .where('fm.active', true)
    .orderBy('f.name')
    .orderBy('m.name')
    .select('m.id', 'm.name', 'm.ext_ref', 'f.name as firm_name', 'c.name as client_name', 'mm.role');
}

mattersRouter.get('/', ah(async (req, res) => res.json({ matters: await listCases(req.user.id) })));

mattersRouter.get('/:matterId', ah(async (req, res) => {
  const { matter, role, firmKind } = await requireCaseAccess(req.user.id, req.params.matterId, ACTIONS.READ);
  const info = await db('matters as m')
    .join('firms as f', 'f.id', 'm.firm_id')
    .join('clients as c', 'c.id', 'm.client_id')
    .where('m.id', matter.id)
    .first('m.id', 'm.name', 'm.ext_ref', 'f.name as firm_name', 'c.name as client_name');
  res.json({ matter: info, role, firmKind, permissions: ROLE_PERMISSIONS[role] });
}));

// Case overview data in one call: documents + branches, review requests, members, recent activity.
mattersRouter.get('/:matterId/overview', ah(async (req, res) => {
  const { matter } = await requireCaseAccess(req.user.id, req.params.matterId, ACTIONS.READ);
  const [documents, branches, reviews, members, activity] = await Promise.all([
    db('documents').where({ matter_id: matter.id }).orderBy('created_at').select('id', 'title', 'origin_file_id', 'main_branch_id', 'created_at'),
    db('branches as b').leftJoin('revisions as r', 'r.id', 'b.head_revision_id').leftJoin('users as u', 'u.id', 'b.created_by')
      .where('b.matter_id', matter.id).orderBy('b.created_at')
      .select('b.id', 'b.document_id', 'b.name', 'b.head_revision_id', 'r.seq as head_seq', 'r.created_at as head_at', 'u.name as created_by_name'),
    db('review_requests as rr').join('branches as s', 's.id', 'rr.source_branch_id').join('branches as t', 't.id', 'rr.target_branch_id')
      .join('users as u', 'u.id', 'rr.created_by')
      .where('rr.matter_id', matter.id).orderBy('rr.updated_at', 'desc')
      .select('rr.id', 'rr.title', 'rr.state', 'rr.document_id', 's.name as source_branch', 't.name as target_branch', 'u.name as created_by_name', 'rr.updated_at'),
    membersOf(matter.id),
    recentActivity(matter.id, 30),
  ]);
  res.json({
    documents: documents.map((d) => ({ ...d, branches: branches.filter((b) => b.document_id === d.id) })),
    reviews,
    members,
    activity,
  });
}));

export async function membersOf(matterId) {
  return db('matter_members as mm')
    .join('users as u', 'u.id', 'mm.user_id')
    .join('matters as m', 'm.id', 'mm.matter_id')
    .leftJoin('firm_members as fm', function j() {
      this.on('fm.firm_id', '=', 'm.firm_id').andOn('fm.user_id', '=', 'mm.user_id');
    })
    .where('mm.matter_id', matterId)
    .orderBy('u.name')
    .select('u.id', 'u.name', 'u.email', 'u.title', 'mm.role', 'fm.kind as firm_kind');
}

export async function recentActivity(matterId, limit) {
  const rows = await db('activity_log as a').leftJoin('users as u', 'u.id', 'a.actor_id')
    .where('a.matter_id', matterId).orderBy('a.id', 'desc').limit(limit)
    .select('a.id', 'a.action', 'a.target_type', 'a.target_id', 'a.document_id', 'a.branch_id', 'a.revision_id', 'a.meta', 'a.created_at', 'u.name as actor_name');
  return rows.map((r) => ({ ...r, meta: parseJson(r.meta) }));
}

mattersRouter.get('/:matterId/activity', ah(async (req, res) => {
  const { matter } = await requireCaseAccess(req.user.id, req.params.matterId, ACTIONS.READ);
  res.json({ activity: await recentActivity(matter.id, 200) });
}));

// Folder + file tree for the case.
mattersRouter.get('/:matterId/tree', ah(async (req, res) => {
  const { matter } = await requireCaseAccess(req.user.id, req.params.matterId, ACTIONS.READ);
  const [folders, files] = await Promise.all([
    db('folders').where({ matter_id: matter.id }).orderBy('name').select('id', 'parent_id', 'name'),
    db('files as f').leftJoin('users as u', 'u.id', 'f.uploaded_by').where('f.matter_id', matter.id).orderBy('f.name')
      .select('f.id', 'f.folder_id', 'f.name', 'f.kind', 'f.size', 'f.status', 'f.source_id', 'f.source_revision', 'f.replaces_file_id', 'f.created_at', 'u.name as uploaded_by_name'),
  ]);
  res.json({ folders, files });
}));

mattersRouter.get('/:matterId/members', ah(async (req, res) => {
  const { matter } = await requireCaseAccess(req.user.id, req.params.matterId, ACTIONS.READ);
  res.json({ members: await membersOf(matter.id) });
}));

// ---- Case-scoped search: file names, extracted source text and draft titles ----
const SearchQuery = z.object({ q: z.string().trim().min(2).max(100) });

export async function searchInMatters(matterIds, q) {
  if (!matterIds.length) return [];
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const [files, paragraphs, documents] = await Promise.all([
    db('files').whereIn('matter_id', matterIds).where('name', 'like', like).limit(20)
      .select('id', 'matter_id', 'name', 'kind', 'status'),
    db('source_paragraphs as p').join('files as f', 'f.id', 'p.file_id')
      .whereIn('p.matter_id', matterIds).where('p.text', 'like', like).limit(30)
      .select('p.file_id', 'p.matter_id', 'p.idx', 'p.text', 'f.name as file_name', 'f.status'),
    db('documents').whereIn('matter_id', matterIds).where('title', 'like', like).limit(20)
      .select('id', 'matter_id', 'title'),
  ]);
  const snippet = (text) => {
    const i = text.toLowerCase().indexOf(q.toLowerCase());
    const start = Math.max(0, i - 60);
    return (start > 0 ? '…' : '') + text.slice(start, i + q.length + 60) + (i + q.length + 60 < text.length ? '…' : '');
  };
  return [
    ...files.map((f) => ({ type: 'file', fileId: f.id, matterId: f.matter_id, name: f.name, status: f.status })),
    ...paragraphs.map((p) => ({ type: 'text', fileId: p.file_id, matterId: p.matter_id, name: p.file_name, paragraphIdx: p.idx, snippet: snippet(p.text), status: p.status })),
    ...documents.map((d) => ({ type: 'document', documentId: d.id, matterId: d.matter_id, name: d.title })),
  ];
}

mattersRouter.get('/:matterId/search', ah(async (req, res) => {
  const { matter } = await requireCaseAccess(req.user.id, req.params.matterId, ACTIONS.READ);
  const { q } = SearchQuery.parse(req.query);
  res.json({ results: await searchInMatters([matter.id], q) });
}));

// Global search = union of case-scoped searches over cases the user can read now.
export const searchRouter = Router();
searchRouter.use(requireAuth);
searchRouter.get('/', ah(async (req, res) => {
  const { q } = SearchQuery.parse(req.query);
  res.json({ results: await searchInMatters(await readableMatterIds(req.user.id), q) });
}));
