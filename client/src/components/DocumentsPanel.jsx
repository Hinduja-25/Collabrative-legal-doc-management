// The case's Documents tab: every document that can be edited, with
// its drafts in a small table below it. This is the first page of a case.
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { ago, can, fmtDate } from '../lib/format.js';
import { ArrowIcon, Avatar, BranchIcon, DocIcon } from './AppChrome.jsx';
import { STATE_LABEL, isOpen } from './ReviewsPanel.jsx';
import { Form, Window } from './Window.jsx';

const mainFirst = (d) => [...d.branches].sort((a, b) => (b.id === d.main_branch_id) - (a.id === d.main_branch_id));
const lastChange = (d) => d.branches.map((b) => b.head_at).sort((a, b) => new Date(b) - new Date(a))[0];
const When = ({ at }) => <time dateTime={at} title={fmtDate(at)}>{ago(at)}</time>;

export default function DocumentsPanel({ ctx }) {
  const [adding, setAdding] = useState(false);
  // Checked every few seconds, so changes by others show up without a refresh.
  const q = useQuery({ queryKey: ['overview', ctx.matterId], queryFn: () => api.get(`/matters/${ctx.matterId}/overview`), refetchInterval: 5000 });
  if (q.isLoading) return <p className="muted" role="status">Loading the documents…</p>;
  // A dropped connection keeps the list; a refusal from the server (access removed) hides it.
  if (q.error && (q.error.status || !q.data)) return <div className="banner bad" role="alert">{q.error.message}</div>;
  const { documents, reviews } = q.data;
  const canAdd = can(ctx.permissions, 'edit');
  const reviewOf = new Map(reviews.filter((r) => isOpen(r.state)).map((r) => [`${r.document_id}:${r.source_branch}`, r]));

  // Shown on the closed list, so a waiting review is not hidden.
  const inReview = (d) => d.branches.filter((b) => reviewOf.get(`${d.id}:${b.name}`)?.state === 'in_review').length;

  return (
    <div className="files">
      <div className="files-bar">
        <h2 className="people-title">Documents<span>{documents.length} {documents.length === 1 ? 'document' : 'documents'}</span></h2>
        {canAdd && <button type="button" className="btn primary" onClick={() => setAdding(true)}>Add document</button>}
      </div>
      {!documents.length && (
        <div className="files-empty">
          <strong>There are no documents to edit yet.</strong>
          <p>{canAdd ? 'Choose “Add document” to start one from a Word file.' : 'An editor or partner can add one.'}</p>
        </div>
      )}
      {documents.length > 0 && (
        <section className="card">
          <ul className="plain doc-list">
            {documents.map((d) => (
              <li key={d.id} className="doc-item">
                <div className="doc-title-row">
                  <span className="doc-icon"><DocIcon size={20} /></span>
                  <div className="doc-name">
                    <Link className="doc-title" to={`/documents/${d.id}`}>{d.title}</Link>
                    <small className="muted">Last change <When at={lastChange(d)} /></small>
                  </div>
                  <Link className="btn doc-open" to={`/documents/${d.id}`} aria-label={`Open ${d.title}`}>Open <ArrowIcon size={13} /></Link>
                </div>
                <details className="fold branch-table">
                  <summary>
                    Drafts <span className="muted">{d.branches.length}</span>
                    {inReview(d) > 0 && <span className="badge state-in_review">{inReview(d)} in review</span>}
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
                            {review && <Link className={`badge state-${review.state}`} to={`/reviews/${review.id}`} title={review.title}>{STATE_LABEL[review.state]}</Link>}
                          </span>
                          <span className="branch-by">{b.created_by_name && <><Avatar name={b.created_by_name} /><span className="branch-label">Created by </span>{b.created_by_name}</>}</span>
                          <span className="branch-when"><span className="branch-label">Updated </span><When at={b.head_at} /></span>
                          <span className="branch-go" aria-hidden="true"><ArrowIcon size={15} /></span>
                        </li>
                      );
                    })}
                  </ul>
                </details>
              </li>
            ))}
          </ul>
        </section>
      )}
      {adding && <AddWindow ctx={ctx} documents={documents} onClose={() => setAdding(false)} />}
    </div>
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
  return (
    <Window title="Add a document" onClose={onClose}>
      <Form
        submit="Add document"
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
        {tree.data && !files.length ? (
          <p>This case has no Word files yet. Upload one under <Link to={`/cases/${ctx.matterId}/files`}>Files</Link> first.</p>
        ) : (
          <>
            <p>Choose a Word file from this case. You get a document you can edit, and the file itself stays unchanged.</p>
            <label className="pop-field">Word file
              <select value={fileId} onChange={(e) => { setFileId(e.target.value); setTitle((files.find((f) => f.id === e.target.value)?.name || '').replace(/\.docx$/i, '')); }}>
                <option value="">{tree.isLoading ? 'Loading…' : 'Choose a file'}</option>
                {files.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </label>
            {existing.length > 0 && <p className="people-warning">This file was already used for “{existing[0].title}”. This will add another, separate document.</p>}
            <label className="pop-field">Name of the document<input value={title} maxLength={255} onChange={(e) => setTitle(e.target.value)} /></label>
          </>
        )}
      </Form>
    </Window>
  );
}
