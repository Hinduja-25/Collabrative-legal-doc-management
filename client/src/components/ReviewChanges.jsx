// What a review changes, clause by clause: the combined text of both drafts, and
// the places where a lawyer has to choose the wording.
import { useState } from 'react';
import { api } from '../lib/api.js';
import WordDiff from './WordDiff.jsx';

const plain = (b) => (b ? (b.runs || []).map((r) => r.text).join('') : null);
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
const WHY = {
  conflict_edit: 'Both drafts changed the same words. Choose which wording to use.',
  conflict_delete: 'One draft deleted this clause and the other changed it. Choose what to do.',
  deleted_with_comments: 'This clause was deleted, but it still has open comments. Choose what to do.',
};

export default function ReviewChanges({ preview, from, into, canDecide, act }) {
  const [everything, setEverything] = useState(false);
  const items = everything ? preview.items : preview.items.filter((i) => i.kind !== 'unchanged' || i.moved);
  return (
    <section className="card review-changes">
      <div className="review-changes-head">
        <h2>What changes</h2>
        <label><input type="checkbox" checked={everything} onChange={(e) => setEverything(e.target.checked)} /> Show the whole document</label>
      </div>
      {!items.length && <p className="muted">No wording changes.</p>}
      <ul className="plain">
        {items.map((it) => (it.conflict
          ? <Decision key={it.blockId} it={it} previewId={preview.id} from={from} into={into} canDecide={canDecide} act={act} />
          : <Change key={it.blockId} it={it} from={from} into={into} />))}
      </ul>
    </section>
  );
}

function Extra({ it, from, into }) {
  return (
    <>
      {it.moved && <span className="badge info">{it.moved === 'both' ? 'Moved in both' : `Moved in ${it.moved === 'left' ? into : from}`}</span>}
      {it.openComments?.length > 0 && (
        <p className="change-comments">
          Open comments: {it.openComments.map((c) => `“${c.body}” (${c.authorName})`).join('; ')}
        </p>
      )}
    </>
  );
}

function Change({ it, from, into }) {
  const [colour, words] = KIND[it.kind] ? KIND[it.kind](from, into) : ['', it.kind.replace(/_/g, ' ')];
  const before = plain(it.base);
  const after = plain(it.result);
  return (
    <li className={`change${it.kind === 'unchanged' && !it.moved ? ' same' : ''}`}>
      <div className="change-head">
        <strong>{it.label || 'Start of the document'}</strong>
        {colour !== null && <span className={`badge ${colour}`}>{words}</span>}
      </div>
      <div className="change-text">
        {after === null ? <del>{before ?? plain(it.left) ?? plain(it.right)}</del>
          : before === null ? <ins>{after}</ins>
            : before !== after ? <WordDiff a={before} b={after} /> : after}
      </div>
      <Extra it={it} from={from} into={into} />
    </li>
  );
}

// A place where the drafts disagree. Decided ones show the result, and can be
// decided again until the review is merged.
function Decision({ it, previewId, from, into, canDecide, act }) {
  const [again, setAgain] = useState(false);
  const [reason, setReason] = useState('');
  const [own, setOwn] = useState(null); // new wording being written
  const [busy, setBusy] = useState(false);
  const done = it.resolution;
  const before = plain(it.base);
  const choose = async (choice, text) => {
    setBusy(true);
    const ok = await act(() => api.post(`/previews/${previewId}/resolve`, { blockId: it.blockId, choice, text, reason: reason.trim() || undefined }));
    setBusy(false);
    if (ok) { setAgain(false); setOwn(null); setReason(''); }
  };
  const chosen = done && {
    left: `The wording of ${into} is used`, right: `The wording of ${from} is used`, custom: 'New wording is used', delete: 'The clause is deleted', keep: 'The clause is kept',
  }[done.choice];
  const open = !done || again;
  const side = (block, name, choice) => {
    const text = plain(block);
    return (
      <div className="decision-side">
        <h4>{capital(name)}</h4>
        <p>{text === null ? <em>Deletes this clause</em> : before !== null ? <WordDiff a={before} b={text} newOnly /> : text}</p>
        {canDecide && <button type="button" className="btn" disabled={busy} onClick={() => choose(choice)}>{text === null ? 'Delete the clause' : 'Use this wording'}</button>}
      </div>
    );
  };
  return (
    <li className={`change decision${done ? ' done' : ''}`} data-open={!done || undefined} tabIndex={-1}>
      <div className="change-head">
        <strong>{it.label || 'Start of the document'}</strong>
        <span className={`badge ${done ? 'ok' : 'bad'}`}>{done ? 'Decided' : 'Decision needed'}</span>
      </div>
      {done && (
        <>
          <div className="change-text">{done.block ? plain(done.block) : <del>{before ?? plain(it.left) ?? plain(it.right)}</del>}</div>
          <p className="muted small">
            {chosen}, decided by {done.resolvedBy}.{done.reason && ` Reason: ${done.reason}`}{' '}
            {canDecide && !again && <button type="button" className="link" onClick={() => setAgain(true)}>Change this decision</button>}
          </p>
        </>
      )}
      {open && (
        <>
          <p className="decision-why">{WHY[it.kind] || it.reason}</p>
          {before !== null && <p className="decision-before"><span className="muted">Before: </span>{before}</p>}
          {it.kind === 'deleted_with_comments' ? (
            canDecide && (
              <div className="decision-more">
                <button type="button" className="btn" disabled={busy} onClick={() => choose('delete')}>Delete the clause</button>
                <button type="button" className="btn" disabled={busy} onClick={() => choose('keep')}>Keep the clause</button>
              </div>
            )
          ) : (
            <div className="decision-sides">{side(it.left, into, 'left')}{side(it.right, from, 'right')}</div>
          )}
          {canDecide && own !== null && (
            <div className="decision-own">
              <label>New wording<textarea rows={4} autoFocus value={own} onChange={(e) => setOwn(e.target.value)} /></label>
              <button type="button" className="btn primary" disabled={busy || !own.trim()} onClick={() => choose('custom', own)}>Use this new wording</button>
            </div>
          )}
          {canDecide && (
            <div className="decision-more">
              {it.kind !== 'deleted_with_comments' && own === null && <button type="button" className="link" onClick={() => setOwn(plain(it.right) ?? plain(it.left) ?? '')}>Write new wording</button>}
              {own !== null && <button type="button" className="link" onClick={() => setOwn(null)}>Do not write new wording</button>}
              {again && <button type="button" className="link" onClick={() => { setAgain(false); setOwn(null); }}>Keep the decision</button>}
              <label>Reason (optional)<input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></label>
            </div>
          )}
        </>
      )}
      <Extra it={it} from={from} into={into} />
    </li>
  );
}
