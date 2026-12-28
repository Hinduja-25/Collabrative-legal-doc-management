// Versions (rows in `revisions`) and the working copy.
//
// Autosaves do not create versions. Each branch has at most one WORKING COPY: a
// revision row with working = true at its head, which autosave() updates in place.
// It is FIXED (working = false) and never changes again when:
//   - someone clicks "Save version" (it becomes that version),
//   - editing pauses for IDLE_MS or has gone on for MAX_MS,
//   - something needs text that cannot change: a comment, finding, AI request,
//     export, branch, review, merge preview, or any newer version built on it.
// The next autosave then starts a new working copy. So whatever stores a revision
// id must call fixRevision() first, with the branch row locked. That is also why
// an edit after approval still moves the head and cancels the approval.
import crypto from 'node:crypto';
import { db, parseJson } from '../db.js';
import { normalizeContent, contentHash } from './blocks.js';
import { relocateComments } from '../evidence/comments.js';
import { onBranchHeadMoved } from './review.js';
import { emitBranchHead } from '../socket.js';

export const IDLE_MS = 5 * 60 * 1000;
export const MAX_MS = 30 * 60 * 1000;

/** Can autosaves still change this row? The time limits need no timer: once passed, nothing updates it. */
export function isOpen(rev, now = Date.now()) {
  return !!rev?.working && now - new Date(rev.created_at) < IDLE_MS && now - new Date(rev.started_at) < MAX_MS;
}

/** The head as browsers receive it. `saves` orders autosaves that share a version number. */
export const headInfo = (rev) => ({ id: rev.id, seq: rev.seq, saves: rev.save_count, working: isOpen(rev), content: rev.content });

/** Head revision of a branch, read after the transaction that changed it committed. */
export async function currentHead(branchId) {
  const branch = await db('branches').where({ id: branchId }).first('head_revision_id');
  return headInfo(await getRevision(branch.head_revision_id));
}

/**
 * Fixes a revision so that its text can be referred to. The caller holds the
 * lock on its branch. Does nothing if it is already fixed.
 */
export async function fixRevision(trx, id) {
  const n = await trx('revisions').where({ id, working: true }).update({ working: false, save_count: trx.raw('save_count + 1') });
  if (!n) return;
  const { branch_id: branchId } = await trx('revisions').where({ id }).forShare().first('branch_id');
  // Open editors show whether the branch has a working copy: tell them after COMMIT.
  trx.executionPromise.then(async () => emitBranchHead(branchId, await currentHead(branchId))).catch(() => {});
}

/** Locks branch rows (always in id order, so two requests cannot deadlock) and returns them by id. */
export async function lockBranches(trx, ids) {
  const out = {};
  for (const id of [...new Set(ids)].sort()) out[id] = await trx('branches').where({ id }).forUpdate().first();
  return out;
}

/** Locks a branch and returns its head, fixed. */
export async function fixedHead(trx, branchId) {
  const { [branchId]: branch } = await lockBranches(trx, [branchId]);
  await fixRevision(trx, branch.head_revision_id);
  return getRevision(branch.head_revision_id, trx);
}

/**
 * Saves live edits: updates the working copy, or starts one after a fixed head.
 * The caller holds the branch lock and read `head` under it.
 */
export async function autosave(trx, { branch, head, authorId, content }) {
  if (head.branch_id !== branch.id || !isOpen(head)) {
    return insertRevision(trx, {
      documentId: branch.document_id, branchId: branch.id, parent1Id: head.id, authorId, kind: 'edit', content, working: true,
    });
  }
  const normalized = normalizeContent(content);
  const editors = parseJson(head.editor_ids, []);
  const patch = {
    content: JSON.stringify(normalized), content_hash: contentHash(normalized), author_id: authorId,
    save_count: head.save_count + 1, created_at: new Date(), // when this text was saved
    editor_ids: JSON.stringify(editors.includes(authorId) ? editors : [...editors, authorId]),
  };
  await trx('revisions').where({ id: head.id }).update(patch);
  await relocateComments(trx, branch.id, normalized.blocks);
  // No approval can cover this head: making a merge preview fixes both heads.
  return { ...head, ...patch, content: normalized };
}

/**
 * Inserts a new revision and (optionally) moves the branch head to it.
 * Must be called inside a transaction (trx). Locks the document row so the
 * per-document sequence number is assigned safely.
 */
export async function insertRevision(trx, {
  documentId, branchId, parent1Id = null, parent2Id = null, authorId, kind, note = null,
  content, restoredFromId = null, idempotencyKey = null, moveHead = true, skipApprovalCheck = false, working = false,
}) {
  // Its parents are history now. (No message: the caller announces the new head.)
  await trx('revisions').whereIn('id', [parent1Id, parent2Id].filter(Boolean)).where({ working: true })
    .update({ working: false, save_count: trx.raw('save_count + 1') });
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
    working,
    save_count: 0,
    ...(working ? { created_at: new Date(), started_at: new Date(), editor_ids: JSON.stringify([authorId]) } : {}),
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
  // committed while we waited for the branch lock. Only a working copy is ever
  // updated, and only by a transaction that holds its branch lock.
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
