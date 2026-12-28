import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, qs } from '../lib/api.js';
import { ROLE_LABEL, can, fmtDate } from '../lib/format.js';
import ActivityList from './ActivityList.jsx';
import { ArrowIcon, Avatar, DocIcon } from './AppChrome.jsx';

const STATE_LABEL = {
  draft: 'Draft', in_review: 'In review', changes_requested: 'Changes requested', approved: 'Approved', merged: 'Merged',
};
const OPEN_STATES = ['draft', 'in_review', 'changes_requested', 'approved'];
const STATUS_KIND = { different: 'bad', unknown: 'warn', proposed_only: 'warn', consistent: 'ok' };

// "5 min ago" for recent times, the date otherwise (full time on hover).
function ago(d) {
  if (!d) return '';
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return new Date(d).toLocaleDateString();
}
const When = ({ at }) => <time dateTime={at} title={fmtDate(at)}>{ago(at)}</time>;

const mainFirst = (d) => [...d.branches].sort((a, b) => (b.id === d.main_branch_id) - (a.id === d.main_branch_id));
const lastChange = (d) => d.branches.map((b) => b.head_at).sort((a, b) => new Date(b) - new Date(a))[0];

function Stat({ label, value, sub, to, kind }) {
  const cls = `stat-tile${kind ? ` status-${kind}` : ''}`;
  const body = (
    <>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {sub && <span className="stat-sub">{sub}</span>}
    </>
  );
  return to ? <Link className={cls} to={to}>{body}</Link> : <div className={cls}>{body}</div>;
}

// Case overview: key numbers, documents with their branches, review requests,
// key details from the review table, team and recent activity.
export default function DocumentsPanel({ ctx }) {
  const base = `/cases/${ctx.matterId}`;
  // Checked every few seconds while the page is visible, so versions, branches and
  // reviews by others show up without a refresh.
  const q = useQuery({ queryKey: ['overview', ctx.matterId], queryFn: () => api.get(`/matters/${ctx.matterId}/overview`), refetchInterval: 5000 });
  // Same keys as the Files and Review table tabs, so the data is shared with them.
  const tree = useQuery({ queryKey: ['tree', ctx.matterId], queryFn: () => api.get(`/matters/${ctx.matterId}/tree`) });
  const rt = useQuery({
    queryKey: ['review-table', ctx.matterId, null, null],
    queryFn: () => api.get(`/matters/${ctx.matterId}/review-table${qs({})}`),
  });
  if (q.isLoading) return <p className="muted">Loading…</p>;
  // A dropped connection keeps the list; a refusal from the server (access removed) hides it.
  if (q.error && (q.error.status || !q.data)) return <div className="banner bad" role="alert">{q.error.message}</div>;
  const { documents, reviews, members, activity } = q.data;

  const branchCount = documents.reduce((n, d) => n + d.branches.length, 0);
  const openReviews = reviews.filter((r) => OPEN_STATES.includes(r.state));
  const sortedReviews = [...openReviews, ...reviews.filter((r) => !OPEN_STATES.includes(r.state))];
  const files = (tree.data?.files || []).filter((f) => f.status !== 'archived');
  const fields = rt.data?.fields || [];
  const needReview = fields.filter((f) => f.status !== 'consistent').length;
  // Branches with a review still open, flagged in the document list.
  const reviewOf = new Map(openReviews.map((r) => [`${r.document_id}:${r.source_branch}`, r]));

  return (
    <div className="overview">
      <div className="stat-row">
        <Stat label="Drafts" value={documents.length} sub={`${branchCount} ${branchCount === 1 ? 'branch' : 'branches'}`} />
        <Stat
          label="Source files"
          value={tree.data ? files.length : '–'}
          sub={tree.data ? `${tree.data.folders.length} ${tree.data.folders.length === 1 ? 'folder' : 'folders'}` : ''}
          to={`${base}/files`}
        />
        <Stat label="Open reviews" value={openReviews.length} sub={`${reviews.length - openReviews.length} closed`} kind={openReviews.length ? 'info' : null} />
        <Stat
          label="Key details"
          value={rt.data ? (needReview ? `${needReview} of ${fields.length}` : 'All agree') : '–'}
          sub={rt.data ? (needReview ? 'need review' : 'consistent in the sources') : ''}
          to={`${base}/review-table`}
          kind={rt.data ? (needReview ? 'bad' : 'ok') : null}
        />
      </div>

      <div className="overview-grid">
        <div className="overview-main">
          <section className="card">
            <div className="card-head"><h2>Documents and branches</h2><span className="count">{documents.length}</span></div>
            {!documents.length && (
              <div className="empty-state">
                <strong>No editable documents yet.</strong>
                <p>Open a Word file under <Link to={`${base}/files`}>Files</Link> to start a draft.</p>
              </div>
            )}
            <ul className="plain doc-list">
              {documents.map((d) => (
                <li key={d.id} className="doc-item">
                  <div className="doc-title-row">
                    <span className="doc-icon"><DocIcon size={20} /></span>
                    <div className="doc-name">
                      <Link className="doc-title" to={`/documents/${d.id}`}>{d.title}</Link>
                      <small className="muted">{d.branches.length} {d.branches.length === 1 ? 'draft' : 'drafts'} · last change <When at={lastChange(d)} /></small>
                    </div>
                    <Link className="btn small doc-open" to={`/documents/${d.id}`} aria-label={`Open ${d.title}`}>Open <ArrowIcon size={13} /></Link>
                  </div>
                  <ul className="plain branch-list" aria-label={`Drafts of ${d.title}`}>
                    {mainFirst(d).map((b) => {
                      const r = reviewOf.get(`${d.id}:${b.name}`);
                      return (
                        <li key={b.id} className="branch-row">
                          <span className="branch-name">
                            <Link className={`branch-chip${b.id === d.main_branch_id ? ' main' : ''}`} to={`/documents/${d.id}?branch=${b.id}`} title={b.name}>⎇ {b.name}</Link>
                            {r && <Link className={`badge state-${r.state}`} to={`/reviews/${r.id}`} title={r.title}>{STATE_LABEL[r.state]}</Link>}
                          </span>
                          <span className="branch-ver" title="Latest saved version">v{b.head_seq}</span>
                          <small className="muted branch-by" title={b.created_by_name}>{b.created_by_name ? `Created by ${b.created_by_name}` : ''}</small>
                          <small className="muted branch-when">Updated <When at={b.head_at} /></small>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              ))}
            </ul>
          </section>

          <section className="card">
            <div className="card-head"><h2>Review requests</h2><span className="count">{reviews.length}</span></div>
            {!reviews.length && (
              <div className="empty-state">
                <strong>No review requests yet.</strong>
                <p>Editors ask for one from a draft branch.</p>
              </div>
            )}
            <ul className="plain review-list">
              {sortedReviews.map((r) => (
                <li key={r.id} className={`review-row${OPEN_STATES.includes(r.state) ? '' : ' closed'}`}>
                  <Avatar name={r.created_by_name} />
                  <div className="review-row-body">
                    <div className="review-line">
                      <Link to={`/reviews/${r.id}`}>{r.title}</Link>
                      <span className={`badge state-${r.state}`}>{STATE_LABEL[r.state]}</span>
                    </div>
                    <small className="muted">
                      <span className="mini-branch">⎇ {r.source_branch}</span> → <span className="mini-branch">{r.target_branch}</span>
                      {' · '}{r.created_by_name} · <When at={r.updated_at} />
                    </small>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <div className="overview-side">
          {fields.length > 0 && (
            <section className="card key-details">
              <div className="card-head">
                <h2>Key details</h2>
                <Link className="card-link" to={`${base}/review-table`}>Review table <ArrowIcon size={13} /></Link>
              </div>
              <ul className="plain key-list">
                {fields.map((f) => (
                  <li key={f.field} className={`key-row status-${STATUS_KIND[f.status]}`}>
                    <span className="key-label">{f.label}</span>
                    <span className="key-values">
                      {f.values.length ? f.values.map((v) => (
                        <span key={v.valueNorm} className={v.proposedOnly ? 'is-proposed' : ''}>{v.display}</span>
                      )) : <span className="muted">Unknown</span>}
                    </span>
                    <span className={`badge ${STATUS_KIND[f.status]}`}>{f.statusLabel}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="card">
            <div className="card-head">
              <h2>Team</h2><span className="count">{members.length}</span>
              <Link className="card-link" to={`${base}/team`}>{can(ctx.permissions, 'manage_members') ? 'Manage' : 'View'} <ArrowIcon size={13} /></Link>
            </div>
            <ul className="plain member-list">
              {members.map((m) => (
                <li key={m.id}>
                  <Avatar name={m.name} />
                  <span className="member-name">
                    <span>{m.name}{m.firm_kind === 'guest' && <small className="muted"> · guest</small>}</span>
                    {m.title && <small className="muted member-title">{m.title}</small>}
                  </span>
                  <span className={`badge role-${m.role}`}>{ROLE_LABEL[m.role] || m.role}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="card">
            <div className="card-head">
              <h2>Recent activity</h2>
              <Link className="card-link" to={`${base}/activity`}>All activity <ArrowIcon size={13} /></Link>
            </div>
            <ActivityList items={activity.slice(0, 8)} matterId={ctx.matterId} stacked />
          </section>
        </div>
      </div>
    </div>
  );
}
