// The case's Documents tab: every document that can be edited, with
// its drafts folded below it.
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { ago, can, fmtDate } from '../lib/format.js';
import { ArrowIcon, Avatar, BranchIcon, DocIcon, SearchIcon } from './AppChrome.jsx';
import { STATE_LABEL, isOpen } from './ReviewsPanel.jsx';
import { Form, Window } from './Window.jsx';

const mainFirst = (d) => [...d.branches].sort((a, b) => (b.id === d.main_branch_id) - (a.id === d.main_branch_id));
const lastChange = (d) => d.branches.map((b) => b.head_at).sort((a, b) => new Date(b) - new Date(a))[0];
const When = ({ at }) => <time dateTime={at} title={fmtDate(at)}>{ago(at)}</time>;

const FIND_FROM = 6; // with this many documents, a search box is worth its place

export default function DocumentsPanel({ ctx }) {
  const [adding, setAdding] = useState(false);
  const [find, setFind] = useState('');
  // Only to name the Word file each document was made from.
  const tree = useQuery({ queryKey: ['tree', ctx.matterId], queryFn: () => api.get(`/matters/${ctx.matterId}/tree`) });
  // Checked every few seconds, so changes by others show up without a refresh.
  const q = useQuery({ queryKey: ['overview', ctx.matterId], queryFn: () => api.get(`/matters/${ctx.matterId}/overview`), refetchInterval: 5000 });
  if (q.isLoading) return <div className="skeleton files-skeleton" role="status" aria-label="Loading the documents" />;
  // A dropped connection keeps the list; a refusal from the server (access removed) hides it.
  if (q.error && (q.error.status || !q.data)) {
    return (
      <div className="banner bad" role="alert">
        The documents could not be loaded. {q.error.message} <button type="button" className="btn small" onClick={() => q.refetch()}>Try again</button>
      </div>
    );
  }
  const { documents, reviews } = q.data;
  const canAdd = can(ctx.permissions, 'edit');
  const reviewOf = new Map(reviews.filter((r) => isOpen(r.state)).map((r) => [`${r.document_id}:${r.source_branch}`, r]));

  // Shown on the closed list, so a waiting review is not hidden.
  const states = (d) => ['in_review', 'changes_requested', 'approved']
    .map((state) => [state, d.branches.filter((b) => reviewOf.get(`${d.id}:${b.name}`)?.state === state).length])
    .filter(([, n]) => n > 0);
  const fileOf = new Map((tree.data?.files || []).map((f) => [f.id, f]));
  const words = find.toLowerCase().split(/\s+/);
  const shown = documents.filter((d) => words.every((w) => d.title.toLowerCase().includes(w)));

  return (
    <div className="files">
      <div className="files-bar">
        <h2 className="people-title">Documents<span>{documents.length} {documents.length === 1 ? 'document' : 'documents'}</span></h2>
        {documents.length >= FIND_FROM && (
          <div className="files-search">
            <SearchIcon size={16} />
            <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a document" aria-label="Find a document" />
          </div>
        )}
        {canAdd && <button type="button" className="btn primary" onClick={() => setAdding(true)}>Add document</button>}
      </div>
      {!documents.length && (
        <div className="files-empty">
          <strong>There are no documents to edit yet.</strong>
          <p>{canAdd ? 'Choose “Add document” to start one from a Word file.' : 'An editor or partner can add one.'}</p>
        </div>
      )}
      {documents.length > 0 && !shown.length && <p className="muted" role="status">No document has this name.</p>}
      {shown.length > 0 && (
        <ul className="plain doc-list">
          {shown.map((d) => {
            const file = fileOf.get(d.origin_file_id);
            return (
              <li key={d.id} className="doc-item">
                <div className="doc-title-row">
                  <span className="item-icon" aria-hidden="true"><DocIcon size={20} /></span>
                  <div className="doc-name">
                    <Link className="doc-title" to={`/documents/${d.id}`}>{d.title}</Link>
                    <small className="muted">
                      Last change <When at={lastChange(d)} />
                      {file && <> · from <Link to={`/cases/${ctx.matterId}/files?file=${file.id}`}>{file.name}</Link></>}
                    </small>
                  </div>
                  <Link className="btn doc-open" to={`/documents/${d.id}`} aria-label={`Open ${d.title}`}>Open</Link>
                </div>
                {d.branches.length > 1 ? <Drafts d={d} states={states(d)} reviewOf={reviewOf} /> : <p className="doc-single">Only the main draft</p>}
              </li>
            );
          })}
        </ul>
      )}
      {adding && <AddWindow ctx={ctx} documents={documents} onClose={() => setAdding(false)} />}
    </div>
  );
}

// The drafts of a document, folded until someone wants one of them.
function Drafts({ d, states, reviewOf }) {
  return (
    <details className="branch-table">
      <summary>
        {d.branches.length} drafts
        {states.map(([state, n]) => <span key={state} className={`badge state-${state}`}>{n} {STATE_LABEL[state].toLowerCase()}</span>)}
      </summary>
      <div className="branch-heads" aria-hidden="true"><span>Draft</span><span>Created by</span><span>Last updated</span></div>
      <ul className="plain" aria-label={`Drafts of ${d.title}`}>
        {mainFirst(d).map((b) => {
          const isMain = b.id === d.main_branch_id;
          const review = reviewOf.get(`${d.id}:${b.name}`);
          return (
            <li key={b.id} className={`branch-row${isMain ? ' main' : ''}`}>
              <span className="branch-name">
                <span className="branch-mark" aria-hidden="true"><BranchIcon size={16} /></span>
                <Link className="branch-link" to={`/documents/${d.id}?branch=${b.id}`}>{isMain ? 'Main draft' : b.name}</Link>
                {review && <Link className={`badge state-${review.state}`} to={`/reviews/${review.id}`} title={`Open the review “${review.title}”`}>{STATE_LABEL[review.state]}</Link>}
              </span>
              <span className="branch-by">{b.created_by_name && <><Avatar name={b.created_by_name} /><span className="branch-label">Created by </span>{b.created_by_name}</>}</span>
              <span className="branch-when"><span className="branch-label">Updated </span><When at={b.head_at} /></span>
              <span className="branch-go" aria-hidden="true"><ArrowIcon size={15} /></span>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

// Starts an editable document from a Word file that is already in the case.
function AddWindow({ ctx, documents, onClose }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const tree = useQuery({ queryKey: ['tree', ctx.matterId], queryFn: () => api.get(`/matters/${ctx.matterId}/tree`) });
  const files = (tree.data?.files || []).filter((f) => f.kind === 'docx' && f.status === 'active');
  const [fileId, setFileId] = useState('');
  const [title, setTitle] = useState('');
  const existing = documents.filter((d) => fileId && d.origin_file_id === fileId);
  if (tree.data && !files.length) {
    return (
      <Window title="Add a document" onClose={onClose}>
        <p>A document starts from a Word file, and this case has none yet. Upload one under Files first, then come back here.</p>
        <div className="pop-actions">
          <button type="button" className="btn" onClick={onClose}>Close</button>
          <Link className="btn primary" to={`/cases/${ctx.matterId}/files`}>Go to Files</Link>
        </div>
      </Window>
    );
  }
  return (
    <Window title="Add a document" onClose={onClose}>
      <Form
        submit="Add document"
        busyText="Reading the Word file…"
        ready={!!fileId && !!title.trim()}
        onBack={onClose}
        onSubmit={async () => {
          const r = await api.post(`/matters/${ctx.matterId}/documents`, { fileId, title: title.trim() });
          qc.invalidateQueries({ queryKey: ['overview', ctx.matterId] });
          qc.invalidateQueries({ queryKey: ['review-table', ctx.matterId] });
          navigate(`/documents/${r.documentId}`);
        }}
      >
        {tree.error && <div className="banner bad" role="alert">{tree.error.message}</div>}
        <p>Choose a Word file from this case. You get a document you can edit, and the file itself stays unchanged.</p>
        <label className="pop-field">Word file
          <select value={fileId} onChange={(e) => { setFileId(e.target.value); setTitle((files.find((f) => f.id === e.target.value)?.name || '').replace(/\.docx$/i, '')); }}>
            <option value="">{tree.isLoading ? 'Loading…' : 'Choose a file'}</option>
            {files.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
        {existing.length > 0 && <p className="people-warning">This file was already used for “{existing[0].title}”. This will add another, separate document.</p>}
        <label className="pop-field">Name of the document<input value={title} maxLength={255} onChange={(e) => setTitle(e.target.value)} /></label>
      </Form>
    </Window>
  );
}
