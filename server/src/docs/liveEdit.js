// Live editing engine (Tasks 2 and 3).
//
// A client sends a BATCH of block operations with a unique batch id (opId):
//   update { blockId, base, next }      base = the block as the client last saw it
//   insert { block, afterBlockId }       afterBlockId null = at the start
//   delete { blockId, base }
//   move   { blockId, afterBlockId }
//
// applyLiveOp() runs in ONE MySQL transaction:
//   1. checks the user's CURRENT case permission (also on a retry),
//   2. returns the stored result if this opId was already applied (retry after
//      a lost "Saved" reply => applied once),
//   3. locks the branch row, applies the ops to the head revision,
//      merging with diff3 when someone else changed the same paragraph,
//      and storing a conflict (both texts kept) when changes overlap,
//   4. saves the text in the branch's working copy (see revisions.js),
//   5. records the opId in edit_ops.
// Only after COMMIT does the caller tell the client "Saved".
import crypto from 'node:crypto';
import { ACTIONS } from '@legal-ws/shared';
import { db, parseJson } from '../db.js';
import { accessBranch } from '../auth/access.js';
import { badRequest, notFound, conflict as conflictError } from '../lib/errors.js';
import { normalizeBlock, blocksEqual, contentHash } from './blocks.js';
import { mergeBlock } from './merge3.js';
import { autosave, getRevision } from './revisions.js';

const MAX_OPS = 500;

function indexOfBlock(blocks, id) {
  return blocks.findIndex((b) => b.blockId === id);
}

function insertAfter(blocks, block, afterBlockId) {
  if (afterBlockId === null || afterBlockId === undefined) {
    blocks.unshift(block);
    return;
  }
  const i = indexOfBlock(blocks, afterBlockId);
  if (i === -1) blocks.push(block);
  else blocks.splice(i + 1, 0, block);
}

/** Pure function: applies ops to a copy of blocks. Exported for tests. */
export function applyOpsToBlocks(blocksIn, ops) {
  const blocks = blocksIn.map((b) => ({ ...b }));
  const conflicts = [];
  const notes = [];
  for (const op of ops) {
    switch (op.type) {
      case 'update': {
        const i = indexOfBlock(blocks, op.blockId);
        const next = normalizeBlock({ ...op.next, blockId: op.blockId });
        if (i === -1) {
          // Someone deleted this paragraph while this user was editing it.
          conflicts.push({ blockId: op.blockId, kind: 'edit_vs_delete', base: op.base, current: null, incoming: next });
          break;
        }
        const current = blocks[i];
        if (blocksEqual(current, next)) { notes.push({ blockId: op.blockId, result: 'same' }); break; }
        if (!op.base || blocksEqual(current, op.base)) { blocks[i] = next; notes.push({ blockId: op.blockId, result: 'applied' }); break; }
        const m = mergeBlock(op.base, current, next);
        if (m.ok) { blocks[i] = m.block; notes.push({ blockId: op.blockId, result: 'merged' }); }
        else conflicts.push({ blockId: op.blockId, kind: 'edit_vs_edit', reason: m.reason, base: op.base, current, incoming: next });
        break;
      }
      case 'insert': {
        const block = normalizeBlock(op.block);
        if (indexOfBlock(blocks, block.blockId) !== -1) break; // already there
        insertAfter(blocks, block, op.afterBlockId ?? null);
        notes.push({ blockId: block.blockId, result: 'inserted' });
        break;
      }
      case 'delete': {
        const i = indexOfBlock(blocks, op.blockId);
        if (i === -1) break; // already gone
        if (op.base && !blocksEqual(blocks[i], op.base)) {
          // Someone changed this paragraph after this user last saw it: keep it.
          conflicts.push({ blockId: op.blockId, kind: 'delete_vs_edit', base: op.base, current: blocks[i], incoming: null });
          break;
        }
        notes.push({ blockId: op.blockId, result: 'deleted', after: blocks[i - 1]?.blockId ?? null });
        blocks.splice(i, 1);
        break;
      }
      case 'move': {
        const i = indexOfBlock(blocks, op.blockId);
        if (i === -1) break;
        const [b] = blocks.splice(i, 1);
        if (op.afterBlockId && indexOfBlock(blocks, op.afterBlockId) === -1) blocks.splice(i, 0, b);
        else insertAfter(blocks, b, op.afterBlockId ?? null);
        notes.push({ blockId: op.blockId, result: 'moved' });
        break;
      }
      default:
        throw badRequest(`Unknown operation type ${op.type}`);
    }
  }
  return { blocks, conflicts, notes };
}

/**
 * Applies a batch of live edits. Idempotent per opId.
 * @returns {{ status, opId, revisionId, seq, conflicts: [], duplicate?: true }}
 */
export async function applyLiveOp(userId, branchId, batch, hooks = {}) {
  const { opId, ops } = batch;
  if (typeof opId !== 'string' || opId.length < 8 || opId.length > 64) throw badRequest('opId required');
  if (!Array.isArray(ops) || ops.length > MAX_OPS) throw badRequest('ops must be a list');

  return db.transaction(async (trx) => {
    // Permission is checked on EVERY attempt, including retries of saved ops.
    const { row: branch } = await accessBranch(userId, branchId, ACTIONS.EDIT, trx);
    // Lock the branch first, then look for this opId with a locking read, so a
    // concurrent resend of the same batch waits and then sees the first result.
    const locked = await trx('branches').where({ id: branch.id }).forUpdate().first();
    const done = await trx('edit_ops').where({ op_id: opId }).forUpdate().first();
    if (done) {
      if (done.user_id !== userId || done.branch_id !== branchId) throw badRequest('opId already used');
      return { ...parseJson(done.result), duplicate: true };
    }
    const head = await getRevision(locked.head_revision_id, trx);
    const { blocks, conflicts, notes } = applyOpsToBlocks(head.content.blocks, ops);
    const changed = contentHash({ blocks }) !== head.content_hash;

    let revision = null;
    if (changed) {
      revision = await autosave(trx, { branch, head, authorId: userId, content: { blocks } });
    }
    const conflictRows = [];
    for (const c of conflicts) {
      const id = crypto.randomUUID();
      await trx('edit_conflicts').insert({
        id, branch_id: branch.id, document_id: branch.document_id, block_id: c.blockId,
        base_block: JSON.stringify(c.base ?? null), current_block: JSON.stringify(c.current ?? null),
        incoming_block: JSON.stringify(c.incoming ?? null), incoming_user_id: userId, op_id: opId,
      });
      conflictRows.push({ id, blockId: c.blockId, kind: c.kind, reason: c.reason || null });
    }
    const result = {
      status: conflicts.length ? 'conflict' : changed ? 'applied' : 'noop',
      opId,
      branchId: branch.id,
      revisionId: revision?.id || head.id,
      seq: revision?.seq || head.seq,
      conflicts: conflictRows,
      notes,
    };
    await trx('edit_ops').insert({
      op_id: opId, branch_id: branch.id, user_id: userId, status: result.status,
      revision_id: revision?.id || null, result: JSON.stringify(result),
    });
    if (hooks.beforeCommit) await hooks.beforeCommit(trx);
    return result;
  });
}

/** Open conflicts on a branch, with both texts (nothing is ever discarded). */
export async function listConflicts(branchId, { includeResolved = false } = {}) {
  const rows = await db('edit_conflicts as c').join('users as u', 'u.id', 'c.incoming_user_id')
    .leftJoin('users as r', 'r.id', 'c.resolved_by')
    .where({ 'c.branch_id': branchId }).modify((q) => { if (!includeResolved) q.where('c.status', 'open'); })
    .orderBy('c.created_at')
    .select('c.*', 'u.name as incoming_user_name', 'r.name as resolved_by_name');
  return rows.map((r) => ({
    id: r.id, blockId: r.block_id, createdAt: r.created_at, incomingUserName: r.incoming_user_name,
    base: parseJson(r.base_block), current: parseJson(r.current_block), incoming: parseJson(r.incoming_block),
    status: r.status, resolution: parseJson(r.resolution), resolvedAt: r.resolved_at, resolvedByName: r.resolved_by_name,
  }));
}

/** Where a deleted paragraph used to be: the id of the paragraph that was before it. */
async function previousNeighbour(trx, branchId, blockId) {
  // The live edit that deleted it noted its place. (A paragraph added and deleted
  // within one working copy is in no version.)
  const ops = await trx('edit_ops').where({ branch_id: branchId }).whereRaw("JSON_SEARCH(result, 'one', ?, NULL, '$.notes[*].blockId') IS NOT NULL", [blockId])
    .orderBy('created_at', 'desc').limit(20).select('result');
  for (const o of ops) {
    const note = parseJson(o.result).notes.find((n) => n.blockId === blockId && n.after !== undefined);
    if (note) return note.after;
  }
  // Otherwise (restore, merge): the latest version that had it.
  const revs = await trx('revisions').where({ branch_id: branchId }).orderBy('seq', 'desc').limit(50).select('content');
  for (const r of revs) {
    const blocks = parseJson(r.content, { blocks: [] }).blocks;
    const i = blocks.findIndex((b) => b.blockId === blockId);
    if (i !== -1) return i === 0 ? null : blocks[i - 1].blockId;
  }
  return null;
}

/**
 * Resolves an edit conflict. choice:
 *   keep_saved   — the saved text stays (nothing changes)
 *   use_incoming — apply the text that was not applied (re-insert / delete as needed)
 *   custom       — apply wording typed by the lawyer (e.g. combining both)
 * The choice, the reason and both original texts stay in the conflict record.
 */
export async function resolveConflict(userId, conflictId, { choice, text, reason }) {
  return db.transaction(async (trx) => {
    const c = await trx('edit_conflicts').where({ id: conflictId }).forUpdate().first();
    if (!c) throw notFound();
    const { row: branch } = await accessBranch(userId, c.branch_id, ACTIONS.EDIT, trx);
    if (c.status !== 'open') throw conflictError('This conflict was already resolved');
    const locked = await trx('branches').where({ id: branch.id }).forUpdate().first();
    const head = await getRevision(locked.head_revision_id, trx);
    const blocks = head.content.blocks.map((b) => ({ ...b }));
    const incoming = parseJson(c.incoming_block);
    const current = parseJson(c.current_block);
    const i = blocks.findIndex((b) => b.blockId === c.block_id);

    let next; // undefined = no change, null = delete
    if (choice === 'use_incoming') next = incoming ? normalizeBlock(incoming) : null;
    else if (choice === 'custom') {
      const shape = (i !== -1 ? blocks[i] : incoming || current);
      next = normalizeBlock({ ...shape, blockId: c.block_id, runs: [{ text }] });
    }
    let changed = false;
    if (next === null && i !== -1) {
      blocks.splice(i, 1);
      changed = true;
    } else if (next) {
      if (i !== -1) {
        if (!blocksEqual(blocks[i], next)) { blocks[i] = next; changed = true; }
      } else {
        const after = await previousNeighbour(trx, branch.id, c.block_id);
        const j = after ? blocks.findIndex((b) => b.blockId === after) : -1;
        blocks.splice(j + 1, 0, next);
        changed = true;
      }
    }
    let revision = null;
    if (changed) {
      revision = await autosave(trx, { branch, head, authorId: userId, content: { blocks } });
    }
    await trx('edit_conflicts').where({ id: c.id }).update({
      status: 'resolved', resolved_by: userId, resolved_at: new Date(),
      resolution: JSON.stringify({ choice, reason: reason || null, text: choice === 'custom' ? text : null, revisionId: revision?.id || null }),
    });
    return { branchId: branch.id, matterId: branch.matter_id, documentId: branch.document_id, revisionId: revision?.id || head.id, changed };
  });
}
