// Shows where comments are: a left bar on commented paragraphs and a
// highlight on commented passages. Display only — never stored in the text.
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export const commentKey = new PluginKey('commentMarks');

function build(doc, marks) {
  if (!marks?.length) return DecorationSet.empty;
  const byBlock = new Map();
  for (const m of marks) {
    if (!byBlock.has(m.blockId)) byBlock.set(m.blockId, []);
    byBlock.get(m.blockId).push(m);
  }
  const decos = [];
  doc.descendants((node, pos) => {
    const list = node.attrs?.blockId && byBlock.get(node.attrs.blockId);
    if (!list) return true;
    const active = list.some((m) => m.active);
    decos.push(Decoration.node(pos, pos + node.nodeSize, { class: `has-comment${active ? ' active' : ''}` }));
    for (const m of list) {
      if (m.start == null || m.end == null || m.end > node.content.size) continue;
      decos.push(Decoration.inline(pos + 1 + m.start, pos + 1 + m.end, { class: `comment-mark${m.active ? ' active' : ''}` }));
    }
    return false;
  });
  return DecorationSet.create(doc, decos);
}

export const CommentMarks = Extension.create({
  name: 'commentMarks',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: commentKey,
        state: {
          init: () => ({ marks: [], set: DecorationSet.empty }),
          apply(tr, value, _old, newState) {
            const marks = tr.getMeta(commentKey);
            if (marks) return { marks, set: build(newState.doc, marks) };
            if (tr.docChanged) return { marks: value.marks, set: build(newState.doc, value.marks) };
            return value;
          },
        },
        props: { decorations: (state) => commentKey.getState(state).set },
      }),
    ];
  },
});

export function setCommentMarks(editor, marks) {
  if (!editor || editor.isDestroyed) return;
  const tr = editor.state.tr.setMeta(commentKey, marks).setMeta('addToHistory', false);
  editor.view.dispatch(tr);
}

/**
 * The paragraph (and passage, if text is selected inside ONE paragraph) under
 * the user's selection, read from the DOM so it also works in read-only mode.
 */
export function selectionAnchor(root) {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || !root) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;
  const blockOf = (n) => (n.nodeType === 1 ? n : n.parentElement)?.closest('[data-block-id]');
  const a = blockOf(range.startContainer);
  const b = blockOf(range.endContainer);
  if (!a) return null;
  const blockId = a.getAttribute('data-block-id');
  const text = a.textContent;
  if (range.collapsed || a !== b) return { blockId, text, passage: null, multi: a !== b };
  const pre = document.createRange();
  pre.setStart(a, 0);
  pre.setEnd(range.startContainer, range.startOffset);
  const start = pre.toString().length;
  const quote = range.toString();
  if (!quote.trim()) return { blockId, text, passage: null };
  return { blockId, text, passage: { start, end: start + quote.length, quote } };
}

// ---- other people's cursors: which paragraph each online user is in ----
export const peerKey = new PluginKey('peerMarks');

function buildPeers(doc, peers) {
  if (!peers?.length) return DecorationSet.empty;
  const byBlock = new Map();
  for (const p of peers) {
    if (!p.blockId) continue;
    if (!byBlock.has(p.blockId)) byBlock.set(p.blockId, []);
    byBlock.get(p.blockId).push(p);
  }
  const decos = [];
  doc.descendants((node, pos) => {
    const list = node.attrs?.blockId && byBlock.get(node.attrs.blockId);
    if (!list) return true;
    decos.push(Decoration.node(pos, pos + node.nodeSize, {
      class: 'peer-focus',
      'data-peers': list.map((p) => p.name.split(' ')[0]).join(', '),
      style: `--peer-color: ${list[0].color}`,
    }));
    return false;
  });
  return DecorationSet.create(doc, decos);
}

export const PeerMarks = Extension.create({
  name: 'peerMarks',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: peerKey,
        state: {
          init: () => ({ peers: [], set: DecorationSet.empty }),
          apply(tr, value, _old, newState) {
            const peers = tr.getMeta(peerKey);
            if (peers) return { peers, set: buildPeers(newState.doc, peers) };
            if (tr.docChanged) return { peers: value.peers, set: buildPeers(newState.doc, value.peers) };
            return value;
          },
        },
        props: { decorations: (state) => peerKey.getState(state).set },
      }),
    ];
  },
});

export function setPeerMarks(editor, peers) {
  if (!editor || editor.isDestroyed) return;
  editor.view.dispatch(editor.state.tr.setMeta(peerKey, peers).setMeta('addToHistory', false));
}
