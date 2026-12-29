// The case's Review requests tab: first the ones waiting for this person, then the
// ones waiting for others. Finished ones are folded away.
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs } from '../lib/api.js';
import { ago, can, draftName, fmtDate } from '../lib/format.js';
import { Avatar } from './AppChrome.jsx';
import { Form, Window } from './Window.jsx';

export const STATE_LABEL = {
  draft: 'Not sent yet', in_review: 'In review', changes_requested: 'Changes requested', approved: 'Approved', merged: 'Finished',
};
export const isOpen = (state) => state !== 'merged';

// What this person can do now, or undefined when it waits for someone else.
const TODO = {
  partner: { in_review: 'Read the changes and approve them', approved: 'Merge the approved draft' },
  editor: { draft: 'Send it for review', changes_requested: 'Make the requested changes' },
  invited_reviewer: { in_review: 'Read the changes and comment' },
};
const WAITS = {
  draft: 'Waiting to be sent for review', in_review: 'Waiting for a partner to approve', changes_requested: 'Waiting for the changes', approved: 'Waiting for a partner to merge',
};

export default function ReviewsPanel({ ctx }) {
  const [asking, setAsking] = useState(false);
  const q = useQuery({ queryKey: ['overview', ctx.matterId], queryFn: () => api.get(`/matters/${ctx.matterId}/overview`), refetchInterval: 5000 });
  if (q.isLoading) return <div className="skeleton files-skeleton" role="status" aria-label="Loading the review requests" />;
  // A dropped connection keeps the list; a refusal from the server (access removed) hides it.
  if (q.error && (q.error.status || !q.data)) {
    return (
      <div className="banner bad" role="alert">
        The review requests could not be loaded. {q.error.message} <button type="button" className="btn small" onClick={() => q.refetch()}>Try again</button>
      </div>
    );
  }
  const { documents, reviews } = q.data;
  const canAsk = can(ctx.permissions, 'request_review');
  const todo = (r) => TODO[ctx.role]?.[r.state];
  const open = reviews.filter((r) => isOpen(r.state));
  const mine = open.filter(todo);
  const others = open.filter((r) => !todo(r));
  const finished = reviews.filter((r) => !isOpen(r.state));
  const list = (rows, label) => (
    <ul className="plain review-list" aria-label={label}>
      {rows.map((r) => <Row key={r.id} r={r} documentTitle={documents.find((d) => d.id === r.document_id)?.title} todo={todo(r)} />)}
    </ul>
  );
  return (
    <div className="files">
      <div className="files-bar">
        <h2 className="people-title">Review requests<span>{open.length} open</span></h2>
        {canAsk && <button type="button" className="btn primary" onClick={() => setAsking(true)}>Request a review</button>}
      </div>
      {!open.length && (
        <div className="files-empty">
          <strong>There are no open review requests.</strong>
          {canAsk && <p>Choose “Request a review” when a draft is ready to be checked.</p>}
        </div>
      )}
      {mine.length > 0 && <section><h3 className="review-group">Your turn <span>{mine.length}</span></h3>{list(mine, 'Your turn')}</section>}
      {others.length > 0 && <section><h3 className="review-group">Waiting for others <span>{others.length}</span></h3>{list(others, 'Waiting for others')}</section>}
      {finished.length > 0 && (
        <details className="review-finished">
          <summary>Finished reviews ({finished.length})</summary>
          {list(finished, 'Finished reviews')}
        </details>
      )}
      {asking && <AskWindow ctx={ctx} documents={documents} onClose={() => setAsking(false)} />}
    </div>
  );
}

function Row({ r, documentTitle, todo }) {
  return (
    <li className="review-row">
      <div className="review-what">
        <Link className="item-name" to={`/reviews/${r.id}`}>{r.title}</Link>
        <small>{documentTitle}: “{draftName(r.source_branch)}” into {r.target_branch === 'main' ? 'the main draft' : `“${r.target_branch}”`}</small>
      </div>
      <div className="review-state">
        <span className={`badge state-${r.state}`}>{STATE_LABEL[r.state]}</span>
        {isOpen(r.state) && <small className={todo ? 'your-turn' : undefined}>{todo || WAITS[r.state]}</small>}
      </div>
      <div className="review-who">
        <Avatar name={r.created_by_name} />
        <div><span className="sr-only">Asked by </span>{r.created_by_name}<small>Updated <time dateTime={r.updated_at} title={fmtDate(r.updated_at)}>{ago(r.updated_at)}</time></small></div>
      </div>
      <Link className="btn" to={`/reviews/${r.id}`} aria-label={`Open review ${r.title}`}>Open</Link>
    </li>
  );
}

function AskWindow({ ctx, documents, onClose }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const drafts = documents.flatMap((d) => d.branches.filter((b) => b.id !== d.main_branch_id).map((b) => ({ ...b, doc: d })));
  const [draftId, setDraftId] = useState(drafts.length === 1 ? drafts[0].id : '');
  const [targetId, setTargetId] = useState('');
  const [title, setTitle] = useState('');
  const draft = drafts.find((b) => b.id === draftId);
  // The server says which drafts already contain everything from this one.
  const check = useQuery({
    queryKey: ['doc-reviews', draft?.doc.id, draftId],
    queryFn: () => api.get(`/documents/${draft.doc.id}/reviews${qs({ source: draftId })}`),
    enabled: !!draft,
  });
  const nothing = check.data?.nothingToMerge || {};
  const targets = !check.data ? [] : draft.doc.branches
    .filter((b) => b.id !== draftId && !nothing[b.id])
    .sort((a, b) => (b.id === draft.doc.main_branch_id) - (a.id === draft.doc.main_branch_id));
  const target = targets.find((b) => b.id === targetId) || targets[0];
  // Only one open request is allowed for the same draft and destination.
  const already = target && check.data.reviews.find((r) => isOpen(r.state) && r.source_name === draft.name && r.target_name === target.name);
  if (!drafts.length) {
    return (
      <Window title="Request a review" onClose={onClose}>
        <p>There is no separate draft to review yet. Open a document under <Link to={`/cases/${ctx.matterId}`}>Documents</Link> and choose <strong>New branch</strong> at the top. Make your changes, then come back here.</p>
        <div className="pop-actions"><button type="button" className="btn" onClick={onClose}>Close</button></div>
      </Window>
    );
  }
  return (
    <Window title="Request a review" onClose={onClose}>
      <Form
        submit="Request review"
        ready={!!target && !already && !!title.trim()}
        onBack={onClose}
        onSubmit={async () => {
          const r = await api.post(`/documents/${draft.doc.id}/reviews`, { sourceBranchId: draftId, targetBranchId: target.id, title: title.trim() });
          qc.invalidateQueries({ queryKey: ['overview', ctx.matterId] });
          navigate(`/reviews/${r.id}`);
        }}
      >
        <label className="pop-field">Which draft is ready?
          <select value={draftId} onChange={(e) => { setDraftId(e.target.value); setTargetId(''); }}>
            <option value="">Choose a draft</option>
            {drafts.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.doc.title})</option>)}
          </select>
        </label>
        {check.error && <div className="banner bad" role="alert">{check.error.message}</div>}
        {check.data && !targets.length && <p className="people-warning">This draft has no new changes to review.</p>}
        {already && <p className="people-warning">A review of this draft is already open: <Link to={`/reviews/${already.id}`}>{already.title}</Link></p>}
        {targets.length > 1 && (
          <label className="pop-field">Where should the changes go?
            <select value={target.id} onChange={(e) => setTargetId(e.target.value)}>{targets.map((b) => <option key={b.id} value={b.id}>{draftName(b.name)}</option>)}</select>
          </label>
        )}
        <label className="pop-field">What did you change?<input value={title} maxLength={200} placeholder="e.g. Raised the liability cap" onChange={(e) => setTitle(e.target.value)} /></label>
      </Form>
    </Window>
  );
}
