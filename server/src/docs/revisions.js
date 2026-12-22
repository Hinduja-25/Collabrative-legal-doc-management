// Immutable revisions. A revision row is INSERTed once and never UPDATEd.
// Branch heads move forward by pointing at a newer revision.
import crypto from 'node:crypto';
import { db, parseJson } from '../db.js';
import { normalizeContent, contentHash } from './blocks.js';
import { relocateComments } from '../evidence/comments.js';
import { onBranchHeadMoved } from './review.js';

/**
 * Inserts a new revision and (optionally) moves the branch head to it.
 * Must be called inside a transaction (trx). Locks the document row so the
 * per-document sequence number is assigned safely.
 */
export async function insertRevision(trx, {
  documentId, branchId, parent1Id = null, parent2Id = null, authorId, kind, note = null,
  content, restoredFromId = null, idempotencyKey = null, moveHead = true, skipApprovalCheck = false,
}) {
  const doc = await trx('documents').where({ id: documentId }).forUpdate().first('next_seq');
  if (!doc) throw new Error('document missing');
  const normalized = normalizeContent(content);
  const row = {
    id: crypto.randomUUID(),
    document_id: documentId,
    branch_id: branchId,
    seq: doc.next_seq,
    parent1_id: parent1Id,
    parent2_id: parent2Id,
    author_id: authorId,
    kind,
    note,
    content: JSON.stringify(normalized),
    content_hash: contentHash(normalized),
    restored_from_id: restoredFromId,
    idempotency_key: idempotencyKey,
  };
  await trx('revisions').insert(row);
  await trx('documents').where({ id: documentId }).update({ next_seq: doc.next_seq + 1 });
  if (moveHead) {
    await trx('branches').where({ id: branchId }).update({ head_revision_id: row.id });
    // Comments follow their paragraphs; anchors are re-checked against every new head.
    await relocateComments(trx, branchId, normalized.blocks);
    // Approvals that covered the previous head no longer count.
    if (!skipApprovalCheck) await onBranchHeadMoved(trx, branchId, { actorId: authorId, newSeq: row.seq });
  }
  return { ...row, content: normalized };
}

export async function getRevision(id, trx = db) {
  // Inside a transaction use a locking read: under REPEATABLE READ a plain read
  // returns the transaction's first snapshot, which may predate a head that was
  // committed while we waited for the branch lock. Revisions are never updated,
  // so the shared lock blocks nothing.
  const q = trx('revisions').where({ id });
  const r = await (trx === db ? q.first() : q.forShare().first());
  if (!r) return null;
  return { ...r, content: parseJson(r.content, { blocks: [] }) };
}

/** Creates a document with a "main" branch and its first (import) revision. */
export async function createDocument(trx, { matterId, title, originFileId = null, content, authorId, note }) {
  const documentId = crypto.randomUUID();
  const branchId = crypto.randomUUID();
  await trx('documents').insert({
    id: documentId, matter_id: matterId, title, origin_file_id: originFileId, created_by: authorId,
  });
  await trx('branches').insert({
    id: branchId, document_id: documentId, matter_id: matterId, name: 'main', created_by: authorId,
  });
  await trx('documents').where({ id: documentId }).update({ main_branch_id: branchId });
  const rev = await insertRevision(trx, {
    documentId, branchId, authorId, kind: 'import', note: note || 'Imported from source', content,
  });
  return { documentId, branchId, revisionId: rev.id };
}
