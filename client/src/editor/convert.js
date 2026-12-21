// Block model  <->  TipTap/ProseMirror JSON.
// block = { blockId, type: title|heading|paragraph|bullet|number, level?, runs:[{text,bold?,italic?}] }
import { newBlockId } from './blockIds.js';

const runsToInline = (runs) =>
  (runs || [])
    .filter((r) => r.text)
    .map((r) => {
      const marks = [];
      if (r.bold) marks.push({ type: 'bold' });
      if (r.italic) marks.push({ type: 'italic' });
      return marks.length ? { type: 'text', text: r.text, marks } : { type: 'text', text: r.text };
    });

export function blocksToDoc(blocks) {
  const content = [];
  let list = null;
  for (const b of blocks || []) {
    const para = { type: 'paragraph', attrs: { blockId: b.blockId }, content: runsToInline(b.runs) };
    if (b.type === 'bullet' || b.type === 'number') {
      const listType = b.type === 'bullet' ? 'bulletList' : 'orderedList';
      if (!list || list.type !== listType) {
        list = { type: listType, content: [] };
        content.push(list);
      }
      list.content.push({ type: 'listItem', content: [para] });
      continue;
    }
    list = null;
    if (b.type === 'title') content.push({ type: 'heading', attrs: { level: 1, blockId: b.blockId, title: true }, content: runsToInline(b.runs) });
    else if (b.type === 'heading') content.push({ type: 'heading', attrs: { level: b.level || 2, blockId: b.blockId }, content: runsToInline(b.runs) });
    else content.push(para);
  }
  if (!content.length) content.push({ type: 'paragraph', attrs: { blockId: newBlockId() } });
  return { type: 'doc', content };
}

function inlineToRuns(nodes) {
  const runs = [];
  for (const n of nodes || []) {
    let text = '';
    if (n.type === 'text') text = n.text;
    else if (n.type === 'hardBreak') text = ' ';
    else continue;
    const bold = !!n.marks?.some((m) => m.type === 'bold');
    const italic = !!n.marks?.some((m) => m.type === 'italic');
    const prev = runs[runs.length - 1];
    if (prev && !!prev.bold === bold && !!prev.italic === italic) prev.text += text;
    else runs.push({ text, ...(bold ? { bold: true } : {}), ...(italic ? { italic: true } : {}) });
  }
  return runs;
}

export function docToBlocks(doc) {
  const blocks = [];
  const walkList = (list, type) => {
    for (const item of list.content || []) {
      for (const child of item.content || []) {
        if (child.type === 'paragraph' || child.type === 'heading') {
          blocks.push({ blockId: child.attrs?.blockId || newBlockId(), type, runs: inlineToRuns(child.content) });
        } else if (child.type === 'bulletList') walkList(child, 'bullet');
        else if (child.type === 'orderedList') walkList(child, 'number');
      }
    }
  };
  for (const node of doc?.content || []) {
    if (node.type === 'paragraph') blocks.push({ blockId: node.attrs?.blockId || newBlockId(), type: 'paragraph', runs: inlineToRuns(node.content) });
    else if (node.type === 'heading') {
      const isTitle = node.attrs?.title;
      blocks.push({
        blockId: node.attrs?.blockId || newBlockId(),
        type: isTitle ? 'title' : 'heading',
        ...(isTitle ? {} : { level: node.attrs?.level || 2 }),
        runs: inlineToRuns(node.content),
      });
    } else if (node.type === 'bulletList') walkList(node, 'bullet');
    else if (node.type === 'orderedList') walkList(node, 'number');
  }
  return blocks;
}

// ---- comparison helpers (same normalisation as the server) ----
export function normRuns(runs) {
  const out = [];
  for (const r of runs || []) {
    if (!r?.text) continue;
    const prev = out[out.length - 1];
    if (prev && !!prev.bold === !!r.bold && !!prev.italic === !!r.italic) prev.text += r.text;
    else out.push({ text: r.text, ...(r.bold ? { bold: true } : {}), ...(r.italic ? { italic: true } : {}) });
  }
  return out;
}

export function normBlock(b) {
  if (!b) return null;
  const n = { blockId: b.blockId, type: b.type, runs: normRuns(b.runs) };
  if (b.type === 'heading') n.level = b.level || 2;
  return n;
}

export const blockKey = (b) => (b ? JSON.stringify(normBlock(b)) : 'null');
export const sameBlock = (a, b) => blockKey(a) === blockKey(b);
export const textOf = (b) => (b?.runs || []).map((r) => r.text).join('');
