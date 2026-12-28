// Comments on one draft: a new one on a paragraph or some words, the open ones,
// first those whose paragraph is gone, and the resolved ones folded.
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { ago, fmtDate } from '../lib/format.js';
import { Avatar } from './AppChrome.jsx';

// What happened to the words a comment is about: [badge colour, words].
export const ANCHOR_LABEL = {
  ok: null,
  moved: ['info', 'The paragraph was moved'],
  changed: ['warn', 'The words were changed, please check'],
  unresolved: ['bad', 'The paragraph was deleted'],
};

export default function CommentsPanel({ branchId, comments, canComment, draft, setDraft, activeId, onAdd, onSelect, onChanged }) {
  const [showResolved, setShowResolved] = useState(false);
  const open = comments.filter((c) => c.status === 'open' && c.anchorState !== 'unresolved');
  const lost = comments.filter((c) => c.status === 'open' && c.anchorState === 'unresolved');
  const resolved = comments.filter((c) => c.status === 'resolved');
  // A comment opened from the References panel may be a resolved one.
  const activeResolved = resolved.some((c) => c.id === activeId);
  useEffect(() => { if (activeResolved) setShowResolved(true); }, [activeId, activeResolved]);
  const list = (items) => (
    <ul className="plain comment-list">
      {items.map((c) => <Comment key={c.id} c={c} canComment={canComment} active={c.id === activeId} onSelect={onSelect} onChanged={onChanged} />)}
    </ul>
  );
  return (
    <div className="comments-panel">
      <div className="history-bar">
        <h3>Comments</h3>
        {/* the words selected in the draft must stay selected */}
        {canComment && !draft && <button type="button" className="btn small" onMouseDown={(e) => e.preventDefault()} onClick={onAdd}>+ Add a comment</button>}
      </div>
      {draft && <NewComment branchId={branchId} draft={draft} onCancel={() => setDraft(null)} onSaved={(c) => { setDraft(null); onChanged(c); }} />}
      {canComment && !draft && <p className="muted small comment-help">Select the words in the draft first, or click a paragraph.</p>}
      {lost.length > 0 && <><h4>Needs your attention</h4>{list(lost)}</>}
      {open.length > 0 && <>{lost.length > 0 && <h4>Open</h4>}{list(open)}</>}
      {!open.length && !lost.length && !draft && <p className="muted comment-none">No open comments.</p>}
      {resolved.length > 0 && (
        <details className="fold comment-resolved" open={showResolved} onToggle={(e) => setShowResolved(e.currentTarget.open)}>
          <summary>{resolved.length} resolved</summary>
          {list(resolved)}
        </details>
      )}
    </div>
  );
}

function NewComment({ branchId, draft, onCancel, onSaved }) {
  const [body, setBody] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.post(`/branches/${branchId}/comments`, { blockId: draft.blockId, body, ...draft.passage });
      onSaved(r.comment);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <form className="new-comment" onSubmit={submit}>
      <blockquote className="quote">{draft.passage ? draft.passage.quote : truncate(draft.text, 160)}</blockquote>
      <textarea autoFocus rows={3} maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write your comment" aria-label="Your comment" />
      {error && <div className="banner bad" role="alert">{error}</div>}
      <div className="comment-actions">
        <button className="btn small primary" disabled={busy || !body.trim()}>Add comment</button>
        <button type="button" className="btn small" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

const DID = { resolved: 'marked this as resolved', reopened: 'opened this again' };

function Comment({ c, canComment, active, onSelect, onChanged }) {
  const ref = useRef(null);
  const [reply, setReply] = useState(null); // text being written; null = closed
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // Only beside the draft: on small screens the panel is below it, and the page would jump away.
  useEffect(() => { if (active && window.matchMedia('(min-width: 1101px)').matches) ref.current?.scrollIntoView({ block: 'nearest' }); }, [active]);
  const act = async (path, body) => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post(`/comments/${c.id}/${path}`, body);
      setReply(null);
      onChanged(r.comment);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const label = ANCHOR_LABEL[c.anchorState];
  const gone = c.anchorState === 'unresolved';
  const thread = c.events.filter((e) => e.action === 'replied' || DID[e.action]);
  const quote = truncate(c.quote, 160);
  return (
    <li ref={ref} className={`comment${active ? ' active' : ''}`} data-testid="comment">
      <div className="comment-who">
        <Avatar name={c.authorName} />
        <strong>{c.authorName}</strong>
        <span className="muted" title={`${fmtDate(c.createdAt)}, on version ${c.revisionSeq}`}>{ago(c.createdAt)}</span>
      </div>
      {gone ? <blockquote className="quote">{quote}</blockquote>
        : <button type="button" className="quote" title="Show these words in the draft" onClick={() => onSelect(c)}>{quote}</button>}
      {label && <span className={`badge ${label[0]}`}>{label[1]}</span>}
      <p className="comment-body">{c.body}</p>
      {thread.length > 0 && (
        <ul className="plain comment-thread">
          {thread.map((e, i) => (
            <li key={i}>
              <strong>{e.actorName}</strong> {DID[e.action]} <span className="muted" title={fmtDate(e.at)}>{ago(e.at)}</span>
              {e.action === 'replied' && <p className="comment-body">{e.body}</p>}
            </li>
          ))}
        </ul>
      )}
      {error && <div className="banner bad" role="alert">{error}</div>}
      {canComment && reply === null && (
        <div className="comment-actions">
          <button type="button" className="btn small" disabled={busy} onClick={() => setReply('')}>Reply</button>
          {c.status === 'open'
            ? <button type="button" className="btn small" disabled={busy} onClick={() => act('resolve')}>Mark as resolved</button>
            : <button type="button" className="btn small" disabled={busy} onClick={() => act('reopen')}>Open again</button>}
        </div>
      )}
      {reply !== null && (
        <form onSubmit={(e) => { e.preventDefault(); act('replies', { body: reply }); }}>
          <textarea autoFocus rows={2} maxLength={5000} value={reply} onChange={(e) => setReply(e.target.value)} placeholder={`Reply to ${c.authorName}`} aria-label="Your reply" />
          <div className="comment-actions">
            <button className="btn small primary" disabled={busy || !reply.trim()}>Send reply</button>
            <button type="button" className="btn small" disabled={busy} onClick={() => setReply(null)}>Cancel</button>
          </div>
        </form>
      )}
    </li>
  );
}

const truncate = (s, n) => (s && s.length > n ? `${s.slice(0, n)}…` : s || '');
