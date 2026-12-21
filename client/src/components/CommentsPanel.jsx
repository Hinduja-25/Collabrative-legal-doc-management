// Comments for one branch: new comment form (paragraph or passage), open and
// resolved lists, and comments whose paragraph was deleted ("needs review").
import { useState } from 'react';
import { api } from '../lib/api.js';
import { fmtDate } from '../lib/format.js';

export const ANCHOR_LABEL = {
  ok: null,
  moved: ['info', 'Paragraph moved — comment followed it'],
  changed: ['warn', 'Quoted words changed — check the comment still applies'],
  unresolved: ['bad', 'Paragraph deleted or not found — needs review'],
};

export default function CommentsPanel({ branchId, comments, canComment, draft, setDraft, activeId, onSelect, onChanged }) {
  const [showResolved, setShowResolved] = useState(false);
  const anchored = comments.filter((c) => c.anchorState !== 'unresolved');
  const orphaned = comments.filter((c) => c.anchorState === 'unresolved');
  const open = anchored.filter((c) => c.status === 'open');
  const resolved = anchored.filter((c) => c.status === 'resolved');
  return (
    <div className="comments-panel">
      {draft && <NewComment branchId={branchId} draft={draft} onCancel={() => setDraft(null)} onSaved={(c) => { setDraft(null); onChanged(c); }} />}
      {!draft && canComment && <p className="muted small">Select words in the draft (or click a paragraph) and press <b>💬 Comment</b>.</p>}
      {orphaned.length > 0 && (
        <section>
          <h4 className="bad-text">Needs review — paragraph deleted ({orphaned.length})</h4>
          {orphaned.map((c) => <CommentCard key={c.id} c={c} canComment={canComment} active={c.id === activeId} onSelect={onSelect} onChanged={onChanged} />)}
        </section>
      )}
      <section>
        <h4>Open ({open.length})</h4>
        {!open.length && <p className="muted small">No open comments.</p>}
        {open.map((c) => <CommentCard key={c.id} c={c} canComment={canComment} active={c.id === activeId} onSelect={onSelect} onChanged={onChanged} />)}
      </section>
      <section>
        <button type="button" className="link" onClick={() => setShowResolved((v) => !v)}>
          {showResolved ? '▾' : '▸'} Resolved ({resolved.length})
        </button>
        {showResolved && resolved.map((c) => <CommentCard key={c.id} c={c} canComment={canComment} active={c.id === activeId} onSelect={onSelect} onChanged={onChanged} />)}
      </section>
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
      const payload = { blockId: draft.blockId, body };
      if (draft.passage) Object.assign(payload, draft.passage);
      const r = await api.post(`/api/branches/${branchId}/comments`, payload);
      onSaved(r.comment);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="card new-comment" onSubmit={submit}>
      <div className="small muted">{draft.passage ? 'Comment on the selected words' : 'Comment on the paragraph'}</div>
      <blockquote className="quote">{draft.passage ? draft.passage.quote : truncate(draft.text, 160)}</blockquote>
      <textarea autoFocus rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write a comment…" aria-label="Comment" />
      {error && <div className="error small">{error}</div>}
      <div className="row">
        <button className="btn primary small" disabled={busy || !body.trim()}>Add comment</button>
        <button type="button" className="btn small" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function CommentCard({ c, canComment, active, onSelect, onChanged }) {
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const act = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      const r = await fn();
      onChanged(r.comment);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const label = ANCHOR_LABEL[c.anchorState];
  const replies = c.events.filter((e) => e.action === 'replied');
  const history = c.events.filter((e) => e.action === 'resolved' || e.action === 'reopened');
  return (
    <div className={`card comment${active ? ' active' : ''}${c.status === 'resolved' ? ' resolved' : ''}`} onClick={() => onSelect(c)} data-testid="comment">
      <div className="row space small">
        <strong>{c.authorName}</strong>
        <span className="muted">{fmtDate(c.createdAt)} · v{c.revisionSeq}</span>
      </div>
      <blockquote className="quote">{c.target === 'passage' ? `“${c.quote}”` : `¶ ${truncate(c.quote, 120)}`}</blockquote>
      <div className="body">{c.body}</div>
      {label && <div className={`badge ${label[0]}`}>{label[1]}</div>}
      {c.status === 'resolved' && <div className="badge ok">Resolved</div>}
      {replies.map((r, i) => (
        <div key={i} className="reply small"><strong>{r.actorName}:</strong> {r.body} <span className="muted">· {fmtDate(r.at)}</span></div>
      ))}
      {history.length > 0 && (
        <div className="muted small">{history.map((h) => `${h.action} by ${h.actorName} ${fmtDate(h.at)}`).join(' · ')}</div>
      )}
      {error && <div className="error small">{error}</div>}
      {canComment && (
        <div className="row" onClick={(e) => e.stopPropagation()}>
          {c.status === 'open'
            ? <button className="btn small" disabled={busy} onClick={() => act(() => api.post(`/api/comments/${c.id}/resolve`))}>✔ Resolve</button>
            : <button className="btn small" disabled={busy} onClick={() => act(() => api.post(`/api/comments/${c.id}/reopen`))}>↺ Reopen</button>}
          <form
            className="row grow"
            onSubmit={(e) => {
              e.preventDefault();
              if (reply.trim()) act(() => api.post(`/api/comments/${c.id}/replies`, { body: reply })).then(() => setReply(''));
            }}
          >
            <input value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Reply…" aria-label="Reply" />
          </form>
        </div>
      )}
    </div>
  );
}

const truncate = (s, n) => (s && s.length > n ? `${s.slice(0, n)}…` : s || '');
