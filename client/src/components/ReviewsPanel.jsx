// The case's Review requests tab: open requests first, with the ones waiting for
// this person on top. Finished ones are folded away.
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs } from '../lib/api.js';
import { ago, can } from '../lib/format.js';
import { DocIcon } from './AppChrome.jsx';
import { Form, Window } from './Window.jsx';

export const STATE_LABEL = {
  draft: 'Not sent yet', in_review: 'In review', changes_requested: 'Changes requested', approved: 'Approved', merged: 'Finished',
};
export const isOpen = (state) => state !== 'merged';
const draftName = (name) => (name === 'main' ? 'Main draft' : name);

// What this person can do now, or undefined when it waits for someone else.
const TODO = {
  partner: { in_review: 'read the changes and approve them', approved: 'merge the approved draft' },
  editor: { draft: 'send it for review', changes_requested: 'make the requested changes' },
  invited_reviewer: { in_review: 'read the changes and comment' },
};

export default function ReviewsPanel({ ctx }) {
  const [asking, setAsking] = useState(false);
  const q = useQuery({ queryKey: ['overview', ctx.matterId], queryFn: () => api.get(`/matters/${ctx.matterId}/overview`), refetchInterval: 5000 });
  if (q.isLoading) return <p className="muted" role="status">Loading the review requests…</p>;
  if (q.error && (q.error.status || !q.data)) return <div className="banner bad" role="alert">{q.error.message}</div>;
  const { documents, reviews } = q.data;
  const canAsk = can(ctx.permissions, 'request_review');
  const todo = (r) => TODO[ctx.role]?.[r.state];
  const open = reviews.filter((r) => isOpen(r.state)).sort((a, b) => !!todo(b) - !!todo(a));
  const finished = reviews.filter((r) => !isOpen(r.state));
  const row = (r) => (
    <li key={r.id}>
      <span className="item-icon" aria-hidden="true"><DocIcon size={20} /></span>
      <span className="item-text">
        <Link className="item-name" to={`/reviews/${r.id}`}>{r.title}</Link>
        <small>{documents.find((d) => d.id === r.document_id)?.title}, draft “{draftName(r.source_branch)}” by {r.created_by_name}, {ago(r.updated_at)}</small>
        {todo(r) && <span className="your-turn">Your turn: {todo(r)}</span>}
      </span>
      <span className={`badge state-${r.state}`}>{STATE_LABEL[r.state]}</span>
      <span className="item-actions"><Link className="btn" to={`/reviews/${r.id}`} aria-label={`Open review ${r.title}`}>Open</Link></span>
    </li>
  );
  return (
    <div className="files">
      <div className="files-bar">
        <h2 className="people-title">Review requests<span>{open.length} open</span></h2>
        {canAsk && <button type="button" className="btn primary" onClick={() => setAsking(true)}>Request a review</button>}
      </div>
      {open.length > 0 ? <ul className="files-list">{open.map(row)}</ul> : (
        <div className="files-empty">
          <strong>There are no open review requests.</strong>
          {canAsk && <p>Choose “Request a review” when a draft is ready to be checked.</p>}
        </div>
      )}
      {finished.length > 0 && (
        <details className="files-older">
          <summary>Finished reviews ({finished.length})</summary>
          <ul className="files-list">{finished.map(row)}</ul>
        </details>
      )}
      {asking && <AskWindow ctx={ctx} documents={documents} onClose={() => setAsking(false)} />}
    </div>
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
        <p>There is no separate draft to review yet. Open a document under <Link to={`/cases/${ctx.matterId}`}>Documents</Link>, open <strong>History</strong> in the side panel and choose <strong>New branch from here</strong>. Make your changes, then come back here.</p>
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
