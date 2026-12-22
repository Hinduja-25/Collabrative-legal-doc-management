// Case-specific instructions/context for the AI (Task 5).
// Each item belongs to ONE case, can point at its source (a file of the same
// case and a paragraph in it), and can be corrected (version + 1) or deleted
// (kept as deleted so requests that used it can say so). Requests record the
// version they used; a later correction or deletion makes their proposal stale.
import crypto from 'node:crypto';
import { db } from '../db.js';
import { badRequest, notFound } from '../lib/errors.js';
import { logActivity } from '../lib/activity.js';
import { io } from '../socket.js';

export async function listContext(matterId) {
  const rows = await db('ai_context_items as c')
    .leftJoin('files as f', 'f.id', 'c.source_file_id')
    .leftJoin('source_paragraphs as p', function j() {
      this.on('p.file_id', '=', 'c.source_file_id').andOn('p.idx', '=', 'c.source_paragraph_idx');
    })
    .leftJoin('users as u', 'u.id', 'c.updated_by')
    .where('c.matter_id', matterId).whereNull('c.deleted_at').orderBy('c.created_at')
    .select('c.id', 'c.title', 'c.text', 'c.version', 'c.source_file_id', 'c.source_paragraph_idx', 'c.updated_at',
      'f.name as file_name', 'f.status as file_status', 'f.source_revision', 'p.text as paragraph_text', 'u.name as updated_by_name');
  return rows.map((r) => ({
    id: r.id, title: r.title, text: r.text, version: r.version, updatedAt: r.updated_at, updatedByName: r.updated_by_name,
    source: r.source_file_id ? {
      fileId: r.source_file_id, fileName: r.file_name, fileStatus: r.file_status, sourceRevision: r.source_revision,
      paragraphIdx: r.source_paragraph_idx, paragraphText: r.paragraph_text || null,
    } : null,
  }));
}

/** The source must be a file of the SAME case (and, if given, a paragraph of that file). */
async function checkSource(trx, matterId, fileId, paragraphIdx) {
  if (!fileId) return;
  const f = await trx('files').where({ id: fileId, matter_id: matterId }).first('id');
  if (!f) throw notFound();
  if (paragraphIdx !== null && paragraphIdx !== undefined) {
    const p = await trx('source_paragraphs').where({ file_id: fileId, idx: paragraphIdx }).first('idx');
    if (!p) throw badRequest('That paragraph does not exist in the source file');
  }
}

/** All branches of the case are told, because a change can make proposals stale. */
export async function notifyCase(matterId) {
  if (!io) return;
  const branches = await db('branches').where({ matter_id: matterId }).select('id');
  for (const b of branches) io.to(`branch:${b.id}`).emit('ai:changed', { branchId: b.id, context: true });
}

export async function addContext(trx, { matterId, userId, title, text, sourceFileId = null, sourceParagraphIdx = null }) {
  await checkSource(trx, matterId, sourceFileId, sourceParagraphIdx);
  const id = crypto.randomUUID();
  await trx('ai_context_items').insert({
    id, matter_id: matterId, title, text, source_file_id: sourceFileId || null,
    source_paragraph_idx: sourceFileId ? sourceParagraphIdx ?? null : null, version: 1, created_by: userId, updated_by: userId,
  });
  await logActivity(trx, { matterId, actorId: userId, action: 'ai_context.added', targetType: 'ai_context', targetId: id, meta: { version: 1 } });
  return id;
}

export async function correctContext(trx, { item, userId, title, text, sourceFileId, sourceParagraphIdx }) {
  const row = await trx('ai_context_items').where({ id: item.id }).forUpdate().first();
  if (row.deleted_at) throw notFound();
  const next = {
    title: title ?? row.title,
    text: text ?? row.text,
    source_file_id: sourceFileId === undefined ? row.source_file_id : sourceFileId || null,
    source_paragraph_idx: sourceParagraphIdx === undefined ? row.source_paragraph_idx : sourceParagraphIdx ?? null,
  };
  await checkSource(trx, row.matter_id, next.source_file_id, next.source_paragraph_idx);
  const version = row.version + 1;
  await trx('ai_context_items').where({ id: row.id }).update({ ...next, version, updated_by: userId, updated_at: new Date() });
  await logActivity(trx, { matterId: row.matter_id, actorId: userId, action: 'ai_context.corrected', targetType: 'ai_context', targetId: row.id, meta: { version } });
  return { id: row.id, version, matterId: row.matter_id };
}

export async function deleteContext(trx, { item, userId }) {
  const row = await trx('ai_context_items').where({ id: item.id }).forUpdate().first();
  if (row.deleted_at) throw notFound();
  await trx('ai_context_items').where({ id: row.id }).update({ deleted_at: new Date(), updated_by: userId, updated_at: new Date() });
  await logActivity(trx, { matterId: row.matter_id, actorId: userId, action: 'ai_context.deleted', targetType: 'ai_context', targetId: row.id, meta: { version: row.version } });
  return { id: row.id, matterId: row.matter_id };
}
