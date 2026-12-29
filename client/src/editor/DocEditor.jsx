// Rich-text editor for one branch. Formatting: title, headings, bullet and
// numbered lists, bold, italic. Every paragraph keeps a stable blockId.
// Saving goes through SyncEngine (autosave; "Saved" only after the server confirms).
import { useEffect, useRef, useState, forwardRef, useImperativeHandle } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import { TextSelection } from '@tiptap/pm/state';
import { BlockIds } from './blockIds.js';
import { CommentMarks, setCommentMarks, PeerMarks, setPeerMarks } from './commentMarks.js';
import { blocksToDoc, docToBlocks } from './convert.js';
import { SyncEngine } from './syncEngine.js';
import { computeOps } from './syncCore.js';
import { BulletsIcon, NumbersIcon, UndoIcon, RedoIcon, UpIcon, DownIcon } from '../components/AppChrome.jsx';

const extensions = [
  StarterKit.configure({ code: false, codeBlock: false, blockquote: false, strike: false, horizontalRule: false, heading: { levels: [1, 2, 3] } }),
  Placeholder.configure({ placeholder: 'Start writing…' }),
  BlockIds,
  CommentMarks,
  PeerMarks,
];

// Where the cursor is, as (blockId, offset) — survives content replacement.
function captureCursor(editor) {
  const { from } = editor.state.selection;
  const $pos = editor.state.doc.resolve(from);
  const node = $pos.parent;
  return node?.attrs?.blockId ? { blockId: node.attrs.blockId, offset: $pos.parentOffset } : null;
}

function restoreCursor(editor, cur) {
  if (!cur) return;
  let target = null;
  editor.state.doc.descendants((node, pos) => {
    if (target !== null) return false;
    if (node.attrs?.blockId === cur.blockId) {
      target = pos + 1 + Math.min(cur.offset, node.content.size);
      return false;
    }
    return true;
  });
  if (target === null) return;
  const tr = editor.state.tr.setSelection(TextSelection.create(editor.state.doc, target));
  tr.setMeta('addToHistory', false);
  editor.view.dispatch(tr);
}

const DocEditor = forwardRef(function DocEditor({ branchId, head, canEdit, send, onState, onConflicts, onBlocks, marks, onBlockClick, peers, onFocusBlock, meta, tools = null, notices = null }, ref) {
  const engineRef = useRef(null);
  const applyingRef = useRef(false);
  const [ready, setReady] = useState(false);

  const editor = useEditor({
    extensions,
    editable: false,
    editorProps: { attributes: { 'aria-label': 'Text of the draft' } },
    content: blocksToDoc(head.content.blocks),
    onUpdate: ({ editor: ed }) => {
      if (applyingRef.current) return;
      onBlocks?.(docToBlocks(ed.getJSON()));
      engineRef.current?.localChange();
    },
  });

  useEffect(() => {
    if (!editor) return undefined;
    const setBlocks = (blocks) => {
      // Usual reply to our own save: the text is already here. Replacing it anyway
      // would interrupt a word being composed (e.g. a Hindi keyboard) while typing.
      if (!computeOps(docToBlocks(editor.getJSON()), blocks).length) {
        onBlocks?.(blocks);
        return;
      }
      applyingRef.current = true;
      try {
        const hadFocus = editor.isFocused;
        const cur = captureCursor(editor);
        editor.commands.setContent(blocksToDoc(blocks), false);
        if (hadFocus) restoreCursor(editor, cur);
      } finally {
        applyingRef.current = false;
      }
      onBlocks?.(blocks);
    };
    const engine = new SyncEngine({
      branchId,
      send,
      getEditorBlocks: () => docToBlocks(editor.getJSON()),
      setEditorBlocks: setBlocks,
      onState,
      onConflicts,
      meta,
    });
    engineRef.current = engine;
    engine.start(head).then(() => { if (!engine.destroyed) setReady(true); });
    const goOnline = () => engine.setOnline(true);
    const goOffline = () => engine.setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    // Leaving the text (clicking a button or link, switching tab): save now, don't wait for the pause.
    const saveNow = () => { if (engine.started && engine.hasChanges()) engine.flush(); };
    editor.on('blur', saveNow);
    return () => {
      editor.off('blur', saveNow);
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
      engine.destroy();
      engineRef.current = null;
    };
    // The engine is created once per branch; head/send are read at start.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, branchId]);

  useEffect(() => {
    if (editor) editor.setEditable(!!canEdit && ready);
  }, [editor, canEdit, ready]);

  useEffect(() => {
    if (editor) setCommentMarks(editor, marks || []);
  }, [editor, marks]);

  useEffect(() => {
    if (editor) setPeerMarks(editor, peers || []);
  }, [editor, peers]);

  // Tell others which paragraph this user is in (presence).
  const focusRef = useRef(onFocusBlock);
  focusRef.current = onFocusBlock;
  useEffect(() => {
    if (!editor) return undefined;
    let last = null;
    const report = () => {
      const cur = editor.isFocused ? captureCursor(editor) : null;
      const id = cur?.blockId || null;
      if (id !== last) {
        last = id;
        focusRef.current?.(id);
      }
    };
    editor.on('selectionUpdate', report);
    editor.on('focus', report);
    editor.on('blur', report);
    return () => {
      editor.off('selectionUpdate', report);
      editor.off('focus', report);
      editor.off('blur', report);
    };
  }, [editor]);

  useImperativeHandle(ref, () => ({
    engine: () => engineRef.current,
    editor: () => editor,
    applyServer: (h, conflictIds) => engineRef.current?.applyServer(h, conflictIds),
    flush: () => engineRef.current?.flush(),
    root: () => editor?.view.dom,
    scrollToBlock: (blockId) => {
      const el = editor?.view.dom.querySelector(`[data-block-id="${CSS.escape(blockId)}"]`);
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.remove('flash');
      void el.offsetWidth; // restart the animation
      el.classList.add('flash');
      setTimeout(() => el.classList.remove('flash'), 1800);
    },
  }), [editor]);

  if (!editor) return null;
  return (
    <div className="editor-wrap">
      {/* Stays in view while the draft scrolls: conflicts and "not saved" must be seen. */}
      <div className="editor-top">
        <div className="toolbar" role="toolbar" aria-label="Document tools">
          {canEdit && <Formatting editor={editor} />}
          {tools}
        </div>
        {notices}
      </div>
      <EditorContent
        editor={editor}
        className="editor"
        onClick={(e) => {
          const el = e.target.closest?.('[data-block-id]');
          if (el && onBlockClick) onBlockClick(el.getAttribute('data-block-id'));
        }}
      />
    </div>
  );
});

export default DocEditor;

// Moves the paragraph/heading under the cursor (or the list item, inside its
// list) one place up or down. The node itself is moved, keeping its blockId,
// so comments and citations follow it and the save is recorded as a "move".
function unitDepth($from) {
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === 'listItem') return d;
  return 1;
}
export function canMoveBlock(state, dir) {
  const $from = state.selection.$from;
  if ($from.depth < 1) return false;
  const d = unitDepth($from);
  const i = $from.index(d - 1) + dir;
  return i >= 0 && i < $from.node(d - 1).childCount;
}
export function moveBlock(editor, dir) {
  const { state, view } = editor;
  if (!canMoveBlock(state, dir)) return false;
  const $from = state.selection.$from;
  const d = unitDepth($from);
  const node = $from.node(d);
  const start = $from.before(d);
  const end = $from.after(d);
  const offset = state.selection.from - start;
  const sibling = $from.node(d - 1).child($from.index(d - 1) + dir);
  const tr = state.tr.delete(start, end);
  const at = dir < 0 ? start - sibling.nodeSize : start + sibling.nodeSize;
  tr.insert(at, node);
  tr.setSelection(TextSelection.create(tr.doc, Math.min(at + offset, tr.doc.content.size)));
  view.dispatch(tr.scrollIntoView());
  view.focus();
  return true;
}

const STYLES = { p: 'Normal text', title: 'Title', h2: 'Heading', h3: 'Sub-heading' };

function Formatting({ editor }) {
  const [, force] = useState(0);
  useEffect(() => {
    const f = () => force((n) => n + 1);
    editor.on('selectionUpdate', f);
    editor.on('transaction', f);
    return () => {
      editor.off('selectionUpdate', f);
      editor.off('transaction', f);
    };
  }, [editor]);
  const level = editor.isActive('heading') ? editor.getAttributes('heading').level : null;
  const style = !level ? 'p' : level === 1 && editor.getAttributes('heading').title ? 'title' : `h${level}`;
  const btn = (label, title, active, run, disabled) => (
    <button
      type="button"
      className={`tool${active ? ' active' : ''}`}
      title={title}
      aria-label={title}
      aria-pressed={!!active}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={run}
    >{label}</button>
  );
  const chain = () => editor.chain().focus();
  const setStyle = (v) => {
    if (v === 'p') chain().setParagraph().run();
    else if (v === 'title') chain().setHeading({ level: 1 }).updateAttributes('heading', { title: true }).run();
    else chain().setHeading({ level: Number(v[1]) }).updateAttributes('heading', { title: false }).run();
  };
  return (
    <div className="tool-group formatting" role="group" aria-label="Formatting">
      <select className="tool-style" value={style} onChange={(e) => setStyle(e.target.value)} aria-label="Paragraph style" title="Paragraph style">
        {Object.entries(STYLES).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        {!STYLES[style] && <option value={style}>Heading {level}</option>}
      </select>
      <span className="sep" />
      {btn(<b>B</b>, 'Bold (Ctrl+B)', editor.isActive('bold'), () => chain().toggleBold().run())}
      {btn(<i>I</i>, 'Italic (Ctrl+I)', editor.isActive('italic'), () => chain().toggleItalic().run())}
      <span className="sep" />
      {btn(<BulletsIcon />, 'Bulleted list', editor.isActive('bulletList'), () => chain().toggleBulletList().run())}
      {btn(<NumbersIcon />, 'Numbered list', editor.isActive('orderedList'), () => chain().toggleOrderedList().run())}
      <span className="sep" />
      {btn(<UndoIcon />, 'Undo (Ctrl+Z)', false, () => chain().undo().run(), !editor.can().undo())}
      {btn(<RedoIcon />, 'Redo (Ctrl+Y)', false, () => chain().redo().run(), !editor.can().redo())}
      <span className="sep" />
      {btn(<UpIcon />, 'Move this paragraph up (comments and citations move with it)', false, () => moveBlock(editor, -1), !canMoveBlock(editor.state, -1))}
      {btn(<DownIcon />, 'Move this paragraph down (comments and citations move with it)', false, () => moveBlock(editor, 1), !canMoveBlock(editor.state, 1))}
    </div>
  );
}
