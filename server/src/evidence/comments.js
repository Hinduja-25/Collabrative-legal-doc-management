// Comments on a paragraph or on a passage (a range of text inside one paragraph).
//
// Anchor = (document, branch, revision written on, blockId, quote, offsets).
// The blockId travels with the paragraph, so a comment follows its paragraph
// when the paragraph is moved or edited. relocateComments() runs whenever a
// branch head changes and sets anchor_state:
//   ok         paragraph (and quoted passage) found where expected
//   moved      paragraph found at a different position in the document
//   changed    paragraph found, but the quoted words are no longer in it
//   unresolved paragraph deleted / not found — the comment is KEPT and listed
//              as needing review. We never re-attach by "similar text".
import crypto from 'node:crypto';
import { db, parseJson } from '../db.js';
import { blockText } from '../docs/blocks.js';

/** Finds the quote in `text`, preferring the occurrence closest to the old offset. */
export function locateQuote(text, quote, oldStart) {
  if (!quote) return null;
  let best = null;
  let i = text.indexOf(quote);
  while (i !== -1) {
    if (best === null || Math.abs(i - oldStart) < Math.abs(best - oldStart)) best = i;
    i = text.indexOf(quote, i + 1);
  }
  return best === null ? null : { start: best, end: best + quote.length };
}

// Ids that kept their relative order between two versions (longest common subsequence).
export function stableIds(before, after) {
  const inAfter = new Set(after);
  const inBefore = new Set(before);
  const a = before.filter((id) => inAfter.has(id));
  const b = after.filter((id) => inBefore.has(id));
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  }
  const out = new Set();
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { out.add(a[i]); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++;
  }
  return out;
}

/**
 * Pure: new anchor fields for one comment against the branch's current blocks.
 * @param originalIds paragraph ids, in order, of the version the comment was written on.
 *        A paragraph counts as "moved" when it changed order relative to the other
 *        paragraphs (inserting or deleting other paragraphs does not count).
 */
export function anchorFor(comment, blocks, originalIds = null) {
  const pos = blocks.findIndex((b) => b.blockId === comment.block_id);
  if (pos === -1) return { anchor_state: 'unresolved' };
  const moved = !!originalIds && !stableIds(originalIds, blocks.map((b) => b.blockId)).has(comment.block_id);
  if (comment.target === 'passage') {
    const found = locateQuote(blockText(blocks[pos]), comment.quote, comment.start_offset ?? 0);
    if (!found) return { anchor_state: 'changed' };
    return { anchor_state: moved ? 'moved' : 'ok', start_offset: found.start, end_offset: found.end };
  }
  return { anchor_state: moved ? 'moved' : 'ok' };
}

/** Re-checks every comment of a branch against its new content (inside the same transaction). */
export async function relocateComments(trx, branchId, blocks) {
  const rows = await trx('comments').where({ branch_id: branchId })
    .select('id', 'block_id', 'target', 'quote', 'start_offset', 'end_offset', 'block_position', 'anchor_state', 'revision_id');
  const orderOf = new Map();
  for (const c of rows) {
    if (!orderOf.has(c.revision_id)) {
      const rev = await trx('revisions').where({ id: c.revision_id }).first('content');
      orderOf.set(c.revision_id, (parseJson(rev?.content, { blocks: [] }).blocks || []).map((b) => b.blockId));
    }
    const next = anchorFor(c, blocks, orderOf.get(c.revision_id));
    const changed = next.anchor_state !== c.anchor_state
      || (next.start_offset !== undefined && (next.start_offset !== c.start_offset || next.end_offset !== c.end_offset));
    if (changed) await trx('comments').where({ id: c.id }).update({ ...next, updated_at: new Date() });
  }
}

export async function addCommentEvent(trx, commentId, actorId, action, body = null) {
  await trx('comment_events').insert({ comment_id: commentId, actor_id: actorId, action, body });
}

/** Creates a comment on the branch's CURRENT head. Validates the anchor against that version. */
export async function createComment(trx, { branch, head, userId, blockId, start, end, quote: wanted, body }) {
  const blocks = head.content.blocks;
  const pos = blocks.findIndex((b) => b.blockId === blockId);
  if (pos === -1) return { error: 'That paragraph is not in the saved version yet. Wait for "Saved" and try again.' };
  const text = blockText(blocks[pos]);
  let target = 'paragraph';
  let quote = text.slice(0, 500);
  if (Number.isInteger(start) && Number.isInteger(end) && end > start) {
    // Offsets are UTF-16 positions, the same unit the browser uses. The browser
    // may show unsaved typing, so the quoted words are checked against the SAVED text.
    if (wanted !== undefined && text.slice(start, end) !== wanted) {
      const found = locateQuote(text, wanted, start);
      if (!found) return { error: 'The selected words are not in the saved version yet. Wait for "Saved" and try again.' };
      ({ start, end } = found);
    }
    if (end > text.length) return { error: 'The selected passage is outside the paragraph' };
    target = 'passage';
    quote = text.slice(start, end);
  }
  const id = crypto.randomUUID();
  await trx('comments').insert({
    id, matter_id: branch.matter_id, document_id: branch.document_id, branch_id: branch.id, revision_id: head.id,
    block_id: blockId, target, quote, start_offset: target === 'passage' ? start : null, end_offset: target === 'passage' ? end : null,
    block_position: pos, body, status: 'open', anchor_state: 'ok', created_by: userId,
  });
  await addCommentEvent(trx, id, userId, 'created', body);
  return { id };
}

/** Comments of a branch with author names, replies/events and the revision seq they were written on. */
export async function listComments(branchId) {
  const rows = await db('comments as c')
    .join('users as u', 'u.id', 'c.created_by')
    .join('revisions as r', 'r.id', 'c.revision_id')
    .where('c.branch_id', branchId)
    .orderBy('c.created_at')
    .select('c.*', 'u.name as author_name', 'r.seq as revision_seq');
  const events = rows.length
    ? await db('comment_events as e').join('users as u', 'u.id', 'e.actor_id')
      .whereIn('e.comment_id', rows.map((r) => r.id)).orderBy('e.id')
      .select('e.comment_id', 'e.action', 'e.body', 'e.created_at', 'u.name as actor_name')
    : [];
  return rows.map((c) => ({
    id: c.id,
    documentId: c.document_id,
    branchId: c.branch_id,
    revisionId: c.revision_id,
    revisionSeq: c.revision_seq,
    blockId: c.block_id,
    target: c.target,
    quote: c.quote,
    start: c.start_offset,
    end: c.end_offset,
    blockPosition: c.block_position,
    body: c.body,
    status: c.status,
    anchorState: c.anchor_state,
    copiedFromId: c.copied_from_id,
    authorName: c.author_name,
    createdBy: c.created_by,
    createdAt: c.created_at,
    events: events.filter((e) => e.comment_id === c.id).map((e) => ({ action: e.action, body: e.body, at: e.created_at, actorName: e.actor_name })),
  }));
}
