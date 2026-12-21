// 3-way merge of one block (paragraph): base = the version both sides started
// from, ours = what the server has now, theirs = the incoming change.
// Works on words (Unicode-aware, so Hindi is handled) and keeps bold/italic by
// merging the inline-markup form of the runs. Overlapping changes => conflict.
import { diff3Merge } from 'node-diff3';
import { runsToMarkup, markupToRuns, normalizeBlock } from './blocks.js';

const TOKEN = /\s+|[\p{L}\p{N}\p{M}]+|[^\s\p{L}\p{N}\p{M}]/gu;
export const tokenize = (s) => s.match(TOKEN) || [];

/** Returns { ok: true, text } or { ok: false } for plain strings. */
export function mergeText(base, ours, theirs) {
  if (ours === theirs) return { ok: true, text: ours };
  if (base === ours) return { ok: true, text: theirs };
  if (base === theirs) return { ok: true, text: ours };
  const chunks = diff3Merge(tokenize(ours), tokenize(base), tokenize(theirs));
  let text = '';
  for (const c of chunks) {
    if (c.conflict) return { ok: false };
    text += c.ok.join('');
  }
  return { ok: true, text };
}

const sameAttrs = (a, b) => a.type === b.type && (a.level || null) === (b.level || null);

/**
 * Merges block attributes (type/level) and content.
 * @returns {{ ok: true, block } | { ok: false, reason }}
 */
export function mergeBlock(base, ours, theirs) {
  const b = normalizeBlock(base);
  const o = normalizeBlock(ours);
  const t = normalizeBlock(theirs);
  // type / heading level
  let attrs;
  if (sameAttrs(o, t)) attrs = o;
  else if (sameAttrs(b, o)) attrs = t;
  else if (sameAttrs(b, t)) attrs = o;
  else return { ok: false, reason: 'Both changed the paragraph style differently' };

  const m = mergeText(runsToMarkup(b.runs), runsToMarkup(o.runs), runsToMarkup(t.runs));
  if (!m.ok) return { ok: false, reason: 'Both changed the same words' };
  const runs = markupToRuns(m.text);
  if (!runs) return { ok: false, reason: 'Formatting changes overlap' };
  const block = { blockId: o.blockId, type: attrs.type, runs };
  if (attrs.type === 'heading') block.level = attrs.level;
  return { ok: true, block };
}
