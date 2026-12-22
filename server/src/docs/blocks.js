// The document model shared by editing, revisions, merges, comments, AI and
// DOCX import/export:
//   block = { blockId, type: 'title'|'heading'|'paragraph'|'bullet'|'number',
//             level, runs: [{ text, bold?, italic? }] }
//   content = { blocks: [block, ...] }
import crypto from 'node:crypto';

export const newBlockId = () => `b_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

export function blockText(block) {
  return (block?.runs || []).map((r) => r.text).join('');
}

/** Merge neighbouring runs with the same formatting and drop empty runs. */
export function normalizeRuns(runs) {
  const out = [];
  for (const r of runs || []) {
    if (!r || typeof r.text !== 'string' || r.text === '') continue;
    const run = { text: r.text };
    if (r.bold) run.bold = true;
    if (r.italic) run.italic = true;
    const prev = out[out.length - 1];
    if (prev && !!prev.bold === !!run.bold && !!prev.italic === !!run.italic) prev.text += run.text;
    else out.push(run);
  }
  return out;
}

export function normalizeBlock(b) {
  const type = ['title', 'heading', 'paragraph', 'bullet', 'number'].includes(b.type) ? b.type : 'paragraph';
  const block = { blockId: b.blockId || newBlockId(), type, runs: normalizeRuns(b.runs) };
  if (type === 'heading') block.level = Math.min(Math.max(Number(b.level) || 2, 1), 6);
  return block;
}

export function normalizeContent(content) {
  return { blocks: (content?.blocks || []).map(normalizeBlock) };
}

/** Stable JSON (sorted keys) so identical content always hashes the same. */
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function contentHash(content) {
  return crypto.createHash('sha256').update(stable(normalizeContent(content))).digest('hex');
}

export function blocksEqual(a, b) {
  if (!a || !b) return a === b;
  return stable(normalizeBlock(a)) === stable(normalizeBlock(b));
}

/**
 * Replaces the characters [start, end) of a block's text with `text`.
 * Formatting outside the range is kept; the new text takes the formatting of
 * the first replaced character (or the one before it).
 */
export function replaceRange(runs, start, end, text) {
  const chars = [];
  for (const r of normalizeRuns(runs)) {
    for (let i = 0; i < r.text.length; i++) chars.push({ ch: r.text[i], bold: !!r.bold, italic: !!r.italic });
  }
  const fmt = chars[start] || chars[start - 1] || { bold: false, italic: false };
  const middle = Array.from(text, (ch) => ({ ch, bold: fmt.bold, italic: fmt.italic }));
  const all = [...chars.slice(0, start), ...middle, ...chars.slice(end)];
  return normalizeRuns(all.map((c) => ({ text: c.ch, bold: c.bold, italic: c.italic })));
}

export function contentToPlainText(content) {
  return (content?.blocks || []).map(blockText).join('\n');
}

// ---- Inline markup used for 3-way text merging that keeps bold/italic ----
// Runs are serialised to a string where formatting changes are marked with
// private-use characters, merged with diff3, then parsed back.
const B_ON = '\uE001';
const B_OFF = '\uE002';
const I_ON = '\uE003';
const I_OFF = '\uE004';

export function runsToMarkup(runs) {
  let s = '';
  for (const r of normalizeRuns(runs)) {
    let t = r.text;
    if (r.italic) t = I_ON + t + I_OFF;
    if (r.bold) t = B_ON + t + B_OFF;
    s += t;
  }
  return s;
}

/** Returns runs, or null when the markup is broken (unbalanced markers). */
export function markupToRuns(markup) {
  const runs = [];
  let bold = false;
  let italic = false;
  let buf = '';
  const flush = () => {
    if (buf) runs.push({ text: buf, ...(bold ? { bold: true } : {}), ...(italic ? { italic: true } : {}) });
    buf = '';
  };
  for (const ch of Array.from(markup)) {
    if (ch === B_ON || ch === B_OFF || ch === I_ON || ch === I_OFF) {
      const want = ch === B_ON || ch === I_ON;
      const isBold = ch === B_ON || ch === B_OFF;
      if (isBold ? bold === want : italic === want) return null; // unbalanced
      flush();
      if (isBold) bold = want;
      else italic = want;
    } else buf += ch;
  }
  if (bold || italic) return null;
  flush();
  return normalizeRuns(runs);
}
