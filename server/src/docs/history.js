// Version history (Task 4): versions are immutable rows in `revisions`. Autosaves
// only update the branch's working copy, which is listed first until it is fixed.
// Each records author, change note, kind and parent version(s). Restoring old
// text creates a NEW version after the current one; nothing is rewritten.
import crypto from 'node:crypto';
import DiffMatchPatch from 'diff-match-patch';
import { db, parseJson } from '../db.js';
import { blockText, blocksEqual } from './blocks.js';
import { insertRevision, getRevision, isOpen } from './revisions.js';

const dmp = new DiffMatchPatch();

/** Revisions of a document (optionally one branch), newest first, with author and branch names. */
export async function listHistory(documentId, { branchId = null, includeEdits = false } = {}) {
  const rows = await db('revisions as r')
    .join('users as u', 'u.id', 'r.author_id')
    .join('branches as b', 'b.id', 'r.branch_id')
    .leftJoin('revisions as rf', 'rf.id', 'r.restored_from_id')
    .leftJoin('revisions as p1', 'p1.id', 'r.parent1_id')
    .leftJoin('revisions as p2', 'p2.id', 'r.parent2_id')
    .where('r.document_id', documentId)
    .modify((q) => {
      if (!includeEdits) q.where((k) => k.whereNot('r.kind', 'edit').orWhere('r.working', true));
    })
    .orderBy('r.seq', 'desc')
    .select('r.id', 'r.seq', 'r.kind', 'r.note', 'r.created_at', 'r.branch_id', 'r.parent1_id', 'r.parent2_id', 'r.restored_from_id', 'r.content_hash', 'r.working', 'r.started_at', 'r.editor_ids',
      'u.name as author_name', 'b.name as branch_name', 'rf.seq as restored_from_seq', 'p1.seq as parent1_seq', 'p2.seq as parent2_seq');
  const heads = await db('branches').where({ document_id: documentId }).select('id', 'name', 'head_revision_id');
  // A working copy past its time limits is already fixed: list it as an automatic version.
  const shown = rows.filter((r) => includeEdits || r.kind !== 'edit' || isOpen(r));
  const editorIds = [...new Set(shown.flatMap((r) => parseJson(r.editor_ids, [])))];
  const names = new Map((await db('users').whereIn('id', editorIds).select('id', 'name')).map((x) => [x.id, x.name]));
  return shown.map((r) => ({
    working: isOpen(r), editors: parseJson(r.editor_ids, []).map((id) => names.get(id)),
    id: r.id, seq: r.seq, kind: r.kind, note: r.note, createdAt: r.created_at, authorName: r.author_name,
    branchId: r.branch_id, branchName: r.branch_name, parent1Id: r.parent1_id, parent2Id: r.parent2_id,
    parent1Seq: r.parent1_seq, parent2Seq: r.parent2_seq, restoredFromId: r.restored_from_id, restoredFromSeq: r.restored_from_seq,
    contentHash: r.content_hash, headOf: heads.filter((h) => h.head_revision_id === r.id).map((h) => h.name),
  }));
}

/**
 * "Save version", with an optional note. The working copy itself becomes the version.
 * If nothing was edited since the last version, a new one with the same text is made
 * only when there is a note, or when that last version was an automatic one.
 */
export async function saveCheckpoint(trx, { branch, userId, note, idempotencyKey = null }) {
  const locked = await trx('branches').where({ id: branch.id }).forUpdate().first();
  if (idempotencyKey) {
    const prev = await trx('revisions').where({ idempotency_key: idempotencyKey }).forUpdate().first();
    if (prev) return { revision: prev, duplicate: true };
  }
  const head = await getRevision(locked.head_revision_id, trx);
  if (isOpen(head)) {
    const patch = {
      kind: 'checkpoint', note, author_id: userId, idempotency_key: idempotencyKey, created_at: new Date(), working: false, save_count: head.save_count + 1,
    };
    await trx('revisions').where({ id: head.id }).update(patch);
    return { revision: { ...head, ...patch } };
  }
  if (!note && head.kind !== 'edit') return { revision: head, unchanged: true };
  const revision = await insertRevision(trx, {
    documentId: branch.document_id, branchId: branch.id, parent1Id: head.id, authorId: userId,
    kind: 'checkpoint', note, content: head.content, idempotencyKey,
  });
  return { revision };
}

/** Restores the text of `fromRevision` on `branch` as a NEW version after its current head. */
export async function restoreRevision(trx, { branch, fromRevision, userId, note, idempotencyKey = null }) {
  const locked = await trx('branches').where({ id: branch.id }).forUpdate().first();
  if (idempotencyKey) {
    const prev = await trx('revisions').where({ idempotency_key: idempotencyKey }).forUpdate().first();
    if (prev) return { revision: prev, duplicate: true };
  }
  const head = await getRevision(locked.head_revision_id, trx);
  const revision = await insertRevision(trx, {
    documentId: branch.document_id, branchId: branch.id, parent1Id: head.id, authorId: userId, kind: 'restore',
    note: note || `Restored the text of version ${fromRevision.seq}`, content: fromRevision.content,
    restoredFromId: fromRevision.id, idempotencyKey,
  });
  return { revision };
}

/** New branch starting at an existing saved version (its head IS that version until edited). */
export async function createBranch(trx, { fromRevision, name, userId, matterId }) {
  const exists = await trx('branches').where({ document_id: fromRevision.document_id, name }).first();
  if (exists) return { error: `A branch named “${name}” already exists for this document` };
  const id = crypto.randomUUID();
  await trx('branches').insert({
    id, document_id: fromRevision.document_id, matter_id: matterId, name,
    head_revision_id: fromRevision.id, created_from_revision_id: fromRevision.id, created_by: userId,
  });
  return { id };
}

/** Paragraph-by-paragraph comparison of two versions, with word-level changes. */
export function compareBlocks(aBlocks, bBlocks) {
  const aMap = new Map(aBlocks.map((b, i) => [b.blockId, { b, i }]));
  const bMap = new Map(bBlocks.map((b, i) => [b.blockId, { b, i }]));
  const aOrder = aBlocks.filter((b) => bMap.has(b.blockId)).map((b) => b.blockId);
  const bOrder = bBlocks.filter((b) => aMap.has(b.blockId)).map((b) => b.blockId);
  const movedIds = new Set();
  {
    // ids not in the longest common subsequence changed order
    const n = aOrder.length;
    const m = bOrder.length;
    const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = aOrder[i] === bOrder[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const keep = new Set();
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (aOrder[i] === bOrder[j]) { keep.add(aOrder[i]); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++;
    }
    for (const id of aOrder) if (!keep.has(id)) movedIds.add(id);
  }
  const rows = [];
  // Walk the newer version; removed paragraphs are shown where they were.
  const removed = aBlocks.filter((b) => !bMap.has(b.blockId));
  for (const b of bBlocks) {
    const a = aMap.get(b.blockId)?.b;
    if (!a) { rows.push({ blockId: b.blockId, status: 'added', after: b }); continue; }
    const changed = !blocksEqual(a, b);
    const status = movedIds.has(b.blockId) ? (changed ? 'moved_changed' : 'moved') : changed ? 'changed' : 'same';
    const row = { blockId: b.blockId, status, before: a, after: b };
    if (changed) {
      const d = dmp.diff_main(blockText(a), blockText(b));
      dmp.diff_cleanupSemantic(d);
      row.diff = d.map(([op, text]) => [op, text]);
      if (blockText(a) === blockText(b)) row.formatOnly = true;
    }
    rows.push(row);
  }
  for (const a of removed) {
    const idx = aMap.get(a.blockId).i;
    // place after the row of the paragraph that preceded it in the old version
    const prevId = idx > 0 ? aBlocks[idx - 1].blockId : null;
    const at = prevId ? rows.findIndex((r) => r.blockId === prevId) + 1 : 0;
    rows.splice(at, 0, { blockId: a.blockId, status: 'removed', before: a });
  }
  return rows;
}
