// Files and folders. Every handler resolves the owning case first and checks
// access with requireCaseAccess (via accessFile / accessFolder).
import { Router } from 'express';
import crypto from 'node:crypto';
import multer from 'multer';
import { z } from 'zod';
import { ACTIONS } from '@legal-ws/shared';
import { db, parseJson } from '../db.js';
import { config } from '../config.js';
import { ah, badRequest, notFound } from '../lib/errors.js';
import { requireAuth } from '../auth/sessions.js';
import { requireCaseAccess, accessFile, accessFolder } from '../auth/access.js';
import { readDecrypted } from '../files/crypto.js';
import { ingestFile } from '../files/ingest.js';
import { importDocx } from '../files/importDocx.js';
import { logActivity } from '../lib/activity.js';

// Mounted at the root next to other routers, so login is required per route
// (a router-wide guard would also catch public routes such as invitation links).
export const filesRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: 1 },
});

const contentDisposition = (type, name) =>
  `${type}; filename="${name.replace(/[^\x20-\x7E]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`;

async function readOriginal(file) {
  try {
    return await readDecrypted(file);
  } catch {
    return null; // missing or failed integrity check -> "Source unavailable"
  }
}

// ---------- read ----------
filesRouter.get('/files/:fileId', requireAuth, ah(async (req, res) => {
  const { row } = await accessFile(req.user.id, req.params.fileId, ACTIONS.READ);
  const newer = await db('files').where({ replaces_file_id: row.id }).first('id', 'name', 'source_revision');
  res.json({
    file: {
      id: row.id, matterId: row.matter_id, folderId: row.folder_id, name: row.name, kind: row.kind,
      size: row.size, sha256: row.sha256, status: row.status, sourceId: row.source_id,
      sourceRevision: row.source_revision, replacesFileId: row.replaces_file_id, createdAt: row.created_at,
      importReport: parseJson(row.import_report),
      replacedBy: newer || null,
    },
  });
}));

// Extracted paragraphs (for the source pane and sentence links).
filesRouter.get('/files/:fileId/paragraphs', requireAuth, ah(async (req, res) => {
  const { row } = await accessFile(req.user.id, req.params.fileId, ACTIONS.READ);
  const paragraphs = await db('source_paragraphs').where({ file_id: row.id }).orderBy('idx').select('idx', 'kind', 'text');
  res.json({ paragraphs });
}));

// Preview: PDF bytes inline (browser viewer) or DOCX parsed to formatted blocks.
filesRouter.get('/files/:fileId/preview', requireAuth, ah(async (req, res) => {
  const { row } = await accessFile(req.user.id, req.params.fileId, ACTIONS.READ);
  const bytes = await readOriginal(row);
  if (!bytes) return res.status(410).json({ error: 'Source unavailable', unavailable: true });
  await logActivity(null, { matterId: row.matter_id, actorId: req.user.id, action: 'file.previewed', targetType: 'file', targetId: row.id });
  if (row.kind === 'pdf') {
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', contentDisposition('inline', row.name));
    return res.send(bytes);
  }
  const { content, report } = await importDocx(bytes);
  return res.json({ kind: 'docx', content, report });
}));

filesRouter.get('/files/:fileId/download', requireAuth, ah(async (req, res) => {
  const { row } = await accessFile(req.user.id, req.params.fileId, ACTIONS.READ);
  const bytes = await readOriginal(row);
  if (!bytes) return res.status(410).json({ error: 'Source unavailable', unavailable: true });
  await logActivity(null, { matterId: row.matter_id, actorId: req.user.id, action: 'file.downloaded', targetType: 'file', targetId: row.id });
  res.set('Content-Type', row.mime);
  res.set('Content-Disposition', contentDisposition('attachment', row.name));
  res.send(bytes);
}));

// ---------- upload (optionally as a newer revision of an existing source) ----------
filesRouter.post('/matters/:matterId/files', requireAuth, upload.single('file'), ah(async (req, res) => {
  const { matter } = await requireCaseAccess(req.user.id, req.params.matterId, ACTIONS.UPLOAD);
  if (!req.file) throw badRequest('No file received');
  const body = z.object({
    folderId: z.string().max(36).optional().nullable(),
    replacesFileId: z.string().max(36).optional().nullable(),
  }).parse(req.body || {});
  const name = Buffer.from(req.file.originalname, 'latin1').toString('utf8').slice(0, 255);

  const result = await db.transaction(async (trx) => {
    let folderId = body.folderId || null;
    if (folderId) {
      const folder = await trx('folders').where({ id: folderId, matter_id: matter.id }).first();
      if (!folder) throw notFound();
    }
    let sourceId = null;
    let sourceRevision = null;
    if (body.replacesFileId) {
      // Replacing a source: the new file becomes the next revision of the same
      // logical source; the old original is kept unchanged and readable.
      await requireCaseAccess(req.user.id, matter.id, ACTIONS.MANAGE_FILES, trx);
      const old = await trx('files').where({ id: body.replacesFileId, matter_id: matter.id }).forUpdate().first();
      if (!old) throw notFound();
      if (old.status === 'superseded') throw badRequest('That file was already replaced; replace its newest version instead');
      sourceId = old.source_id || `SRC-${old.id.slice(0, 8)}`;
      sourceRevision = (old.source_revision || 1) + 1;
      if (!old.source_id) await trx('files').where({ id: old.id }).update({ source_id: sourceId, source_revision: 1 });
      folderId = folderId || old.folder_id;
    }
    const ing = await ingestFile(trx, {
      matterId: matter.id, folderId, name, buffer: req.file.buffer, uploadedBy: req.user.id,
      sourceId, sourceRevision, replacesFileId: body.replacesFileId || null,
    });
    await logActivity(trx, {
      matterId: matter.id, actorId: req.user.id, action: body.replacesFileId ? 'file.replaced' : 'file.uploaded',
      targetType: 'file', targetId: ing.fileId, meta: { kind: ing.kind, size: req.file.size, replacesFileId: body.replacesFileId || null, sourceRevision },
    });
    return ing;
  });
  res.status(201).json({ fileId: result.fileId, kind: result.kind, importReport: result.report });
}));

// ---------- rename / move / archive ----------
const FilePatch = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  folderId: z.string().max(36).nullable().optional(),
});

filesRouter.patch('/files/:fileId', requireAuth, ah(async (req, res) => {
  const body = FilePatch.parse(req.body);
  await db.transaction(async (trx) => {
    const { row } = await accessFile(req.user.id, req.params.fileId, ACTIONS.MANAGE_FILES, trx);
    const patch = {};
    if (body.name !== undefined) {
      const oldExt = row.name.split('.').pop();
      patch.name = body.name.toLowerCase().endsWith(`.${oldExt}`) ? body.name : `${body.name}.${oldExt}`;
    }
    if (body.folderId !== undefined) {
      if (body.folderId) {
        const folder = await trx('folders').where({ id: body.folderId, matter_id: row.matter_id }).first();
        if (!folder) throw notFound();
      }
      patch.folder_id = body.folderId;
    }
    if (Object.keys(patch).length) await trx('files').where({ id: row.id }).update(patch);
    await logActivity(trx, {
      matterId: row.matter_id, actorId: req.user.id, action: 'file.updated', targetType: 'file', targetId: row.id,
      meta: { renamed: body.name !== undefined, moved: body.folderId !== undefined },
    });
  });
  res.json({ ok: true });
}));

filesRouter.post('/files/:fileId/archive', requireAuth, ah(async (req, res) => {
  await db.transaction(async (trx) => {
    const { row } = await accessFile(req.user.id, req.params.fileId, ACTIONS.MANAGE_FILES, trx);
    await trx('files').where({ id: row.id }).update({ status: 'archived' });
    await logActivity(trx, { matterId: row.matter_id, actorId: req.user.id, action: 'file.archived', targetType: 'file', targetId: row.id });
  });
  res.json({ ok: true });
}));

// ---------- folders (nested) ----------
const FolderBody = z.object({
  name: z.string().trim().min(1).max(200),
  parentId: z.string().max(36).nullable().optional(),
});

filesRouter.post('/matters/:matterId/folders', requireAuth, ah(async (req, res) => {
  const body = FolderBody.parse(req.body);
  const id = crypto.randomUUID();
  await db.transaction(async (trx) => {
    const { matter } = await requireCaseAccess(req.user.id, req.params.matterId, ACTIONS.MANAGE_FILES, trx);
    if (body.parentId) {
      const parent = await trx('folders').where({ id: body.parentId, matter_id: matter.id }).first();
      if (!parent) throw notFound();
    }
    await trx('folders').insert({ id, matter_id: matter.id, parent_id: body.parentId || null, name: body.name, created_by: req.user.id });
    await logActivity(trx, { matterId: matter.id, actorId: req.user.id, action: 'folder.created', targetType: 'folder', targetId: id });
  });
  res.status(201).json({ folderId: id });
}));

filesRouter.patch('/folders/:folderId', requireAuth, ah(async (req, res) => {
  const body = FolderBody.partial().parse(req.body);
  await db.transaction(async (trx) => {
    const { row } = await accessFolder(req.user.id, req.params.folderId, ACTIONS.MANAGE_FILES, trx);
    const patch = {};
    if (body.name) patch.name = body.name;
    if (body.parentId !== undefined) {
      if (body.parentId) {
        const all = await trx('folders').where({ matter_id: row.matter_id }).select('id', 'parent_id');
        if (!all.some((f) => f.id === body.parentId)) throw notFound();
        // Refuse to move a folder inside itself or its own subfolder.
        let cursor = body.parentId;
        while (cursor) {
          if (cursor === row.id) throw badRequest('A folder cannot be moved inside itself');
          cursor = all.find((f) => f.id === cursor)?.parent_id || null;
        }
      }
      patch.parent_id = body.parentId || null;
    }
    if (Object.keys(patch).length) await trx('folders').where({ id: row.id }).update(patch);
    await logActivity(trx, { matterId: row.matter_id, actorId: req.user.id, action: 'folder.updated', targetType: 'folder', targetId: row.id });
  });
  res.json({ ok: true });
}));
