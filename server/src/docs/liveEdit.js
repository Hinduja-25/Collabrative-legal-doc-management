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
//   4. inserts ONE new immutable revision (kind 'edit') and moves the head,
//   5. records the opId in edit_ops.
// Only after COMMIT does the caller tell the client "Saved".
import crypto from 'node:crypto';
import { ACTIONS } from '@legal-ws/shared';
import { db, parseJson } from '../db.js';
import { accessBranch } from '../auth/access.js';
import { badRequest } from '../lib/errors.js';
import { normalizeBlock, blocksEqual, contentHash } from './blocks.js';
import { mergeBlock } from './merge3.js';
import { insertRevision, getRevision } from './revisions.js';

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
        blocks.splice(i, 1);
        notes.push({ blockId: op.blockId, result: 'deleted' });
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
    const done = await trx('edit_ops').where({ op_id: opId }).first();
    if (done) {
      if (done.user_id !== userId || done.branch_id !== branchId) throw badRequest('opId already used');
      return { ...parseJson(done.result), duplicate: true };
    }
    const locked = await trx('branches').where({ id: branch.id }).forUpdate().first();
    const head = await getRevision(locked.head_revision_id, trx);
    const { blocks, conflicts, notes } = applyOpsToBlocks(head.content.blocks, ops);
    const changed = contentHash({ blocks }) !== head.content_hash;

    let revision = null;
    if (changed) {
      revision = await insertRevision(trx, {
        documentId: branch.document_id, branchId: branch.id, parent1Id: head.id,
        authorId: userId, kind: 'edit', content: { blocks },
      });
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
export async function listConflicts(branchId) {
  const rows = await db('edit_conflicts as c').join('users as u', 'u.id', 'c.incoming_user_id')
    .where({ 'c.branch_id': branchId, 'c.status': 'open' }).orderBy('c.created_at')
    .select('c.*', 'u.name as incoming_user_name');
  return rows.map((r) => ({
    id: r.id, blockId: r.block_id, createdAt: r.created_at, incomingUserName: r.incoming_user_name,
    base: parseJson(r.base_block), current: parseJson(r.current_block), incoming: parseJson(r.incoming_block),
  }));
}
