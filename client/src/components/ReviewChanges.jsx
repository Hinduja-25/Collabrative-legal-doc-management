// What a review changes, clause by clause: the combined text of both drafts, and
// the places where a lawyer has to choose the wording. "Whole document" shows
// the text as it will be after the merge.
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { blockText } from '../lib/format.js';
import MarkedSheet, { ViewSwitch } from './MarkedSheet.jsx';
import WordDiff from './WordDiff.jsx';
import WordingChoice from './WordingChoice.jsx';

const plain = (b) => (b ? blockText(b) : null);
const capital = (s) => s[0].toUpperCase() + s.slice(1);

// [badge colour, words]; from and into are the names of the two drafts.
const KIND = {
  unchanged: () => [null, 'No change'],
  both_same: () => ['ok', 'Same change in both'],
  left: (from, into) => ['', `Already changed in ${into}`],
  right: (from) => ['info', `Changed in ${from}`],
  combined: () => ['ok', 'Changed in both, combined'],
  added_left: (from, into) => ['', `Already added in ${into}`],
  added_right: (from) => ['info', `Added in ${from}`],
  deleted_left: (from, into) => ['', `Already deleted in ${into}`],
  deleted_right: (from) => ['warn', `Deleted in ${from}`],
  deleted_both: () => ['warn', 'Deleted in both'],
};
const kindOf = (it, from, into) => (KIND[it.kind] ? KIND[it.kind](from, into) : ['', it.kind.replace(/_/g, ' ')]);
const WHY = {
  conflict_edit: 'Both drafts changed the same words.',
  conflict_delete: 'One draft deleted this clause, the other changed it.',
  deleted_with_comments: 'This clause was deleted, but people still have open comments on it.',
};
// Only in the text the changes go into: nobody has to agree with it here.
const isAlready = (it) => !it.conflict && ['left', 'added_left', 'deleted_left', 'unchanged'].includes(it.kind) && (!it.moved || it.moved === 'left');
const movedWords = (it, from, into) => (it.moved === 'both' ? 'Moved in both' : `Moved in ${it.moved === 'left' ? into : from}`);

function Words({ before, after, other }) {
  if (after === null) return <del>{before ?? other}</del>;
  if (before === null) return <ins>{after}</ins>;
  return before !== after ? <WordDiff a={before} b={after} /> : after;
}
const wordsOf = (it) => <Words before={plain(it.base)} after={plain(it.result)} other={plain(it.left) ?? plain(it.right)} />;

export default function ReviewChanges({ preview, from, into, canDecide, act, whole, onWhole }) {
  const items = preview.items.filter((i) => i.kind !== 'unchanged' || i.moved);
  const news = items.filter((i) => !isAlready(i));
  const already = items.filter(isAlready);
  const decisions = items.filter((i) => i.conflict);
  const decided = decisions.filter((i) => i.resolution).length;
  return (
    <section className="review-changes" aria-labelledby="review-changes-title">
      <div className="compare-bar">
        <h2 id="review-changes-title">What changes</h2>
        {decisions.length > 0 && <span className={`badge ${decided === decisions.length ? 'ok' : 'warn'}`} role="status">{decided} of {decisions.length} decided</span>}
        <ViewSwitch whole={whole} onChange={onWhole} />
      </div>
      {whole ? (
        <>
          <p className="muted review-whole">{decided < decisions.length ? 'The document as it will be after the merge, once the open decisions are made.' : 'The document as it will be after the merge.'}</p>
          <MarkedSheet items={preview.items.map((it) => sheetItem(it, from, into, onWhole))} />
        </>
      ) : (
        <>
          {news.length ? (
            <ul className="plain compare-list">
              {news.map((it) => (it.conflict
                ? <Decision key={it.blockId} it={it} previewId={preview.id} from={from} into={into} canDecide={canDecide} act={act} />
                : <Change key={it.blockId} it={it} from={from} into={into} />))}
            </ul>
          ) : <div className="files-empty"><strong>No wording changes.</strong></div>}
          {already.length > 0 && (
            <details className="fold review-already">
              <summary>Already in {into} <span className="muted">{already.length} {already.length === 1 ? 'change' : 'changes'} made there, not part of this request</span></summary>
              <ul className="plain">{already.map((it) => <Change key={it.blockId} it={it} from={from} into={into} />)}</ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}

// One paragraph on the page. Where nobody decided yet, it says so instead of a text.
function sheetItem(it, from, into, onWhole) {
  const open = it.conflict && !it.resolution;
  const result = it.resolution ? it.resolution.block : it.result;
  const shape = result || it.base || it.left || it.right;
  const base = { key: it.blockId, block: shape };
  if (open) {
    return {
      ...base,
      tag: ['warn', 'Decision needed'],
      content: <button type="button" className="link" onClick={() => { onWhole(false); showDecision(it.blockId); }}>Choose the wording of this clause</button>,
    };
  }
  const [colour, label] = it.resolution ? ['ok', 'Decided'] : kindOf(it, from, into);
  const tag = colour === null ? (it.moved ? ['info', movedWords(it, from, into)] : null) : [colour, label];
  return {
    ...base, tag, removed: !result,
    content: <Words before={plain(it.base)} after={plain(result)} other={plain(it.left) ?? plain(it.right)} />,
  };
}

// Goes to one decision, or to the first one that is still open.
export function showDecision(blockId) {
  setTimeout(() => {
    const el = blockId ? document.getElementById(`decision-${blockId}`) : document.querySelector('.decision[data-open]');
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el?.focus({ preventScroll: true });
  }, 30);
}

function Extra({ it, from, into }) {
  // Both drafts can carry a copy of the same comment: show it once.
  const comments = [...new Map((it.openComments || []).map((c) => [`${c.authorName}\n${c.body}`, c])).values()];
  return (
    <>
      {it.moved && <p className="change-comments">{movedWords(it, from, into)}.</p>}
      {comments.length > 0 && (
        <ul className="plain change-notes" aria-label="Open comments">
          {comments.map((c) => <li key={c.id}><strong>{c.authorName}</strong> {c.body}</li>)}
        </ul>
      )}
    </>
  );
}

function Change({ it, from, into }) {
  const [colour, words] = kindOf(it, from, into);
  return (
    <li className="change">
      <div className="change-head">
        <strong>{it.label || 'Start of the document'}</strong>
        {colour !== null && <span className={`badge ${colour}`}>{words}</span>}
      </div>
      <div className="change-text">{wordsOf(it)}</div>
      <Extra it={it} from={from} into={into} />
    </li>
  );
}

// A place where the drafts disagree. Decided ones show the result, and can be
// decided again until the review is merged.
function Decision({ it, previewId, from, into, canDecide, act }) {
  const [again, setAgain] = useState(false);
  const ref = useRef(null);
  const done = it.resolution;
  // The button that was pressed is gone after a decision: keep the place for the keyboard.
  const hadChoice = useRef(false);
  useEffect(() => { if (done && hadChoice.current) { hadChoice.current = false; ref.current?.focus({ preventScroll: true }); } }, [done]);
  const choose = async (choice, text, reason) => {
    hadChoice.current = true;
    const worked = await act(() => api.post(`/previews/${previewId}/resolve`, { blockId: it.blockId, choice, text, reason }));
    if (worked) setAgain(false); else hadChoice.current = false;
    return worked;
  };
  const before = plain(it.base);
  const chosen = done && {
    left: `The wording of ${into} is used`, right: `The wording of ${from} is used`, custom: 'New wording is used', delete: 'The clause is deleted', keep: 'The clause is kept',
  }[done.choice];
  const options = it.kind === 'deleted_with_comments'
    ? [
      { value: 'keep', who: 'Keep the clause', text: before ?? plain(it.left) ?? plain(it.right), confirm: 'Keep the clause' },
      { value: 'delete', who: 'Delete the clause', text: null },
    ]
    : [
      { value: 'left', who: capital(into), text: plain(it.left) },
      { value: 'right', who: capital(from), text: plain(it.right) },
    ];
  return (
    <li ref={ref} id={`decision-${it.blockId}`} className={`change decision${done ? ' done' : ''}`} data-open={!done || undefined} tabIndex={-1}>
      <div className="change-head">
        <strong>{it.label || 'Start of the document'}</strong>
        <span className={`badge ${done ? 'ok' : 'warn'}`}>{done ? 'Decided' : 'Decision needed'}</span>
      </div>
      {done && (
        <>
          <div className="change-text"><Words before={before} after={plain(done.block)} other={plain(it.left) ?? plain(it.right)} /></div>
          <p className="change-comments">
            {chosen}, decided by {done.resolvedBy}.{done.reason && ` Reason: ${done.reason}`}{' '}
            {canDecide && !again && <button type="button" className="link" onClick={() => setAgain(true)}>Change this decision</button>}
          </p>
        </>
      )}
      {!done && <p className="decision-why">{WHY[it.kind] || it.reason}</p>}
      <Extra it={it} from={from} into={into} />
      {(!done || again) && (
        <WordingChoice
          before={it.kind === 'deleted_with_comments' ? null : before}
          options={options}
          own={it.kind === 'deleted_with_comments' ? null : plain(it.right) ?? plain(it.left) ?? ''}
          canDecide={canDecide}
          onConfirm={choose}
          onCancel={again ? () => setAgain(false) : null}
        />
      )}
    </li>
  );
}
