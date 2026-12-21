// Gives every paragraph/heading (including list item paragraphs) a stable
// `blockId`. Comments, citations, merges, AI requests and live edits all refer
// to paragraphs by this id, so they survive edits and moves.
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';

export const newBlockId = () =>
  `b_${(crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(16).slice(2) + Date.now().toString(16)).replace(/-/g, '').slice(0, 16)}`;

const TEXTBLOCKS = ['paragraph', 'heading'];

export const BlockIds = Extension.create({
  name: 'blockIds',

  addGlobalAttributes() {
    return [
      {
        types: TEXTBLOCKS,
        attributes: {
          blockId: {
            default: null,
            keepOnSplit: false, // Enter creates a new paragraph -> it gets a new id
            parseHTML: (el) => el.getAttribute('data-block-id'),
            renderHTML: (attrs) => (attrs.blockId ? { 'data-block-id': attrs.blockId } : {}),
          },
          title: {
            default: false,
            keepOnSplit: false,
            parseHTML: (el) => el.getAttribute('data-title') === '1',
            renderHTML: (attrs) => (attrs.title ? { 'data-title': '1', class: 'doc-title' } : {}),
          },
        },
      },
    ];
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('blockIds'),
        // After any change: give missing ids, and fix duplicates (e.g. after a
        // split at the start of a paragraph, or paste). The copy with the most
        // text keeps the original id so anchors stay on the original wording.
        appendTransaction: (transactions, _old, state) => {
          if (!transactions.some((t) => t.docChanged)) return null;
          const found = [];
          state.doc.descendants((node, pos) => {
            if (TEXTBLOCKS.includes(node.type.name)) {
              found.push({ node, pos });
              return false;
            }
            return true;
          });
          const byId = new Map();
          for (const f of found) {
            const id = f.node.attrs.blockId;
            if (!id) continue;
            if (!byId.has(id)) byId.set(id, []);
            byId.get(id).push(f);
          }
          const reassign = found.filter((f) => !f.node.attrs.blockId);
          for (const group of byId.values()) {
            if (group.length < 2) continue;
            const keep = group.reduce((a, b) => (b.node.textContent.length > a.node.textContent.length ? b : a));
            for (const g of group) if (g !== keep) reassign.push(g);
          }
          if (!reassign.length) return null;
          const tr = state.tr;
          for (const f of reassign) tr.setNodeMarkup(f.pos, undefined, { ...f.node.attrs, blockId: newBlockId() });
          tr.setMeta('addToHistory', false);
          return tr;
        },
      }),
    ];
  },
});
