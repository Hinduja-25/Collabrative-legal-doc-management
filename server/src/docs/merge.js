// Three-way merge of two branches (Task 4).
//
// findMergeBase(): the shared starting version is found again from the saved
// history every time (parent1/parent2 links), like `git merge-base`. After an
// earlier merge it is newer than the first draft, so old changes are not
// applied twice. If there is no single best candidate, the merge stops and
// explains why.
//
// computeMerge(): compares base / target ("left") / source ("right")
// paragraph by paragraph (paragraph ids survive edits and moves) and groups the
// result by clause (the heading above). Non-clashing changes are combined;
// clashing ones become conflicts that keep both texts until a lawyer decides.
import { db } from '../db.js';
import { blockText, blocksEqual } from './blocks.js';
import { mergeBlock } from './merge3.js';

// ---------------- merge base ----------------
export async function findMergeBase(documentId, leftId, rightId, trx = db) {
  const rows = await trx('revisions').where({ document_id: documentId }).select('id', 'parent1_id', 'parent2_id');
  const parents = new Map(rows.map((r) => [r.id, [r.parent1_id, r.parent2_id].filter(Boolean)]));
  const cache = new Map();
  const ancestors = (start) => {
    if (cache.has(start)) return cache.get(start);
    const seen = new Set([start]);
    const stack = [start];
    while (stack.length) {
      for (const p of parents.get(stack.pop()) || []) {
        if (!seen.has(p)) {
          seen.add(p);
          stack.push(p);
        }
      }
    }
    cache.set(start, seen);
    return seen;
  };
  const A = ancestors(leftId);
  const B = ancestors(rightId);
  const common = [...A].filter((x) => B.has(x));
  if (!common.length) {
    return { ok: false, reason: 'no_common', message: 'These drafts have no shared starting version in their history, so they cannot be merged safely.' };
  }
  // Best common ancestors: not an ancestor of another common ancestor.
  const best = common.filter((c) => !common.some((o) => o !== c && ancestors(o).has(c)));
  if (best.length !== 1) {
    return {
      ok: false, reason: 'ambiguous', candidates: best,
      message: `There is more than one possible shared starting version (${best.length} candidates), so the app cannot tell which changes are new. Merge the drafts in smaller steps or restore one draft first.`,
    };
  }
  return { ok: true, baseId: best[0], rightIsAncestor: A.has(rightId), leftIsAncestor: B.has(leftId) };
}

/**
 * Tells which merges would bring nothing new. Returns check(sourceHead, targetHead):
 *   'merged'     — the source's latest text was already merged into the target
 *   'no_changes' — the target already contains it for another reason (e.g. a new, unedited branch)
 *   null         — there may be something to merge
 * "Save version" repeats the text of the version before it, so it is not a change.
 */
export async function nothingToMergeCheck(documentId, trx = db) {
  const rows = await trx('revisions').where({ document_id: documentId }).select('id', 'parent1_id', 'parent2_id', 'content_hash');
  const revs = new Map(rows.map((r) => [r.id, r]));
  const contained = new Map(); // head id -> { all: every version in its history, mergedIn: versions merged into it }
  const historyOf = (headId) => {
    if (contained.has(headId)) return contained.get(headId);
    const h = { all: new Set([headId]), mergedIn: new Set() };
    const stack = [headId];
    while (stack.length) {
      const r = revs.get(stack.pop());
      if (r?.parent2_id) h.mergedIn.add(r.parent2_id);
      for (const p of [r?.parent1_id, r?.parent2_id]) {
        if (p && !h.all.has(p)) { h.all.add(p); stack.push(p); }
      }
    }
    contained.set(headId, h);
    return h;
  };
  return (sourceHead, targetHead) => {
    const target = historyOf(targetHead);
    let r = revs.get(sourceHead);
    while (r) {
      if (target.all.has(r.id)) return target.mergedIn.has(r.id) ? 'merged' : 'no_changes';
      // Step back only over versions with the same text. A merge version is a
      // decision between two drafts, so it always counts as a change.
      const parent = r.parent2_id ? null : revs.get(r.parent1_id);
      r = parent && parent.content_hash === r.content_hash ? parent : null;
    }
    return null;
  };
}

// ---------------- helpers ----------------
function lcsSet(a, b) {
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = new Set();
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { out.add(a[i]); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++;
  }
  return out;
}

/** Ids whose order changed between base and other (relative to the paragraphs both still have). */
function movedIds(base, other) {
  const inOther = new Set(other.map((b) => b.blockId));
  const inBase = new Set(base.map((b) => b.blockId));
  const a = base.filter((b) => inOther.has(b.blockId)).map((b) => b.blockId);
  const c = other.filter((b) => inBase.has(b.blockId)).map((b) => b.blockId);
  const keep = lcsSet(a, c);
  return new Set(a.filter((id) => !keep.has(id)));
}

const same = (a, b) => (a && b ? blocksEqual(a, b) : a === b);

function insertAfterPredecessor(order, id, sourceOrder) {
  const at = sourceOrder.indexOf(id);
  for (let k = at - 1; k >= 0; k--) {
    const j = order.indexOf(sourceOrder[k]);
    if (j !== -1) {
      order.splice(j + 1, 0, id);
      return;
    }
  }
  order.unshift(id);
}

// ---------------- three-way merge ----------------
/**
 * @param opts.openComments Map(blockId -> [{id, body, authorName, branch}]) open comments
 * @returns {{ items: MergeItem[] }} in result order
 * MergeItem = { blockId, label, kind, base, left, right, result, conflict, reason, moved, openComments }
 */
export function computeMerge(baseBlocks, leftBlocks, rightBlocks, opts = {}) {
  const openComments = opts.openComments || new Map();
  const B = new Map(baseBlocks.map((b) => [b.blockId, b]));
  const L = new Map(leftBlocks.map((b) => [b.blockId, b]));
  const R = new Map(rightBlocks.map((b) => [b.blockId, b]));
  const movedL = movedIds(baseBlocks, leftBlocks);
  const movedR = movedIds(baseBlocks, rightBlocks);
  const ids = new Set([...B.keys(), ...L.keys(), ...R.keys()]);
  const items = new Map();

  for (const id of ids) {
    const b = B.get(id) || null;
    const l = L.get(id) || null;
    const r = R.get(id) || null;
    const item = { blockId: id, base: b, left: l, right: r, result: null, conflict: false, reason: null, moved: null, openComments: openComments.get(id) || [] };
    if (b) {
      if (l && r) {
        if (same(l, r)) { item.kind = same(l, b) ? 'unchanged' : 'both_same'; item.result = l; }
        else if (same(l, b)) { item.kind = 'right'; item.result = r; }
        else if (same(r, b)) { item.kind = 'left'; item.result = l; }
        else {
          const m = mergeBlock(b, l, r);
          if (m.ok) { item.kind = 'combined'; item.result = m.block; }
          else { item.kind = 'conflict_edit'; item.conflict = true; item.reason = 'Both drafts changed the same words of this clause differently.'; }
        }
      } else if (!l && !r) {
        item.kind = 'deleted_both';
      } else {
        const kept = l || r;
        const side = l ? 'right' : 'left'; // the side that deleted it
        if (!same(kept, b)) {
          item.kind = 'conflict_delete';
          item.conflict = true;
          item.reason = `One draft deleted this clause (${side === 'left' ? 'target' : 'source'}) while the other changed it.`;
        } else if (item.openComments.length) {
          item.kind = 'deleted_with_comments';
          item.conflict = true;
          item.reason = `The ${side === 'left' ? 'target' : 'source'} draft deleted this clause, but it has ${item.openComments.length} open comment(s). Confirm the deletion or keep the clause.`;
        } else {
          item.kind = side === 'left' ? 'deleted_left' : 'deleted_right';
        }
      }
    } else if (l && r) {
      if (same(l, r)) { item.kind = 'both_same'; item.result = l; }
      else { item.kind = 'conflict_edit'; item.conflict = true; item.reason = 'Both drafts added different text with the same paragraph id.'; }
    } else if (l) { item.kind = 'added_left'; item.result = l; }
    else { item.kind = 'added_right'; item.result = r; }
    if (movedL.has(id) && movedR.has(id)) item.moved = 'both';
    else if (movedL.has(id)) item.moved = 'left';
    else if (movedR.has(id)) item.moved = 'right';
    items.set(id, item);
  }

  // Order: start from the target, apply the source's moves and additions.
  const order = leftBlocks.map((b) => b.blockId);
  const rightOrder = rightBlocks.map((b) => b.blockId);
  for (const id of rightOrder) {
    const it = items.get(id);
    const inOrder = order.includes(id);
    if (!inOrder) insertAfterPredecessor(order, id, rightOrder); // added by source, or deleted by target but kept as a decision
    else if (it.moved === 'right') {
      order.splice(order.indexOf(id), 1);
      insertAfterPredecessor(order, id, rightOrder);
    }
  }
  // Paragraphs deleted by both, or cleanly deleted, still appear in the preview (as removed) at their base position.
  const baseOrder = baseBlocks.map((b) => b.blockId);
  for (const id of baseOrder) if (!order.includes(id)) insertAfterPredecessor(order, id, baseOrder);

  // Clause label = nearest heading above (in the merged order).
  let label = null;
  const out = [];
  for (const id of order) {
    const it = items.get(id);
    const shown = it.result || it.left || it.right || it.base;
    if (shown && (shown.type === 'heading' || shown.type === 'title')) label = blockText(shown);
    it.label = shown && (shown.type === 'heading' || shown.type === 'title') ? blockText(shown) : label;
    out.push(it);
  }
  return { items: out };
}

/** Applies a lawyer's decision to one item; returns the resulting block (null = removed). */
export function resolutionBlock(item, choice, text) {
  switch (choice) {
    case 'left': return item.left;
    case 'right': return item.right;
    case 'delete': return null;
    case 'keep': return item.left || item.right || item.base;
    case 'custom': {
      const shape = item.left || item.right || item.base;
      return { blockId: item.blockId, type: shape.type, ...(shape.type === 'heading' ? { level: shape.level || 2 } : {}), runs: [{ text }] };
    }
    default: return undefined;
  }
}

/** Combined text, or null while a conflict is unresolved. */
export function combinedFrom(items) {
  const blocks = [];
  for (const it of items) {
    if (it.conflict && !it.resolution) return null;
    const b = it.resolution ? it.resolution.block : it.result;
    if (b) blocks.push(b);
  }
  return { blocks };
}
