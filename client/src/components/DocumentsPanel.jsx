import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { ROLE_LABEL, fmtDate } from '../lib/format.js';
import ActivityList from './ActivityList.jsx';
import { Avatar, DocIcon } from './AppChrome.jsx';

const STATE_LABEL = {
  draft: 'Draft', in_review: 'In review', changes_requested: 'Changes requested', approved: 'Approved', merged: 'Merged',
};

// Case overview: documents with their branches, review requests, team, recent activity.
export default function DocumentsPanel({ ctx }) {
  const q = useQuery({ queryKey: ['overview', ctx.matterId], queryFn: () => api.get(`/matters/${ctx.matterId}/overview`) });
  if (q.isLoading) return <p className="muted">Loading…</p>;
  if (q.error) return <p className="error">{q.error.message}</p>;
  const { documents, reviews, members, activity } = q.data;
  return (
    <div className="two-col overview">
      <div>
        <section className="card">
          <div className="card-head"><h2>Documents and branches</h2><span className="count">{documents.length}</span></div>
          {!documents.length && <p className="muted">No editable documents yet. Open a Word file under Files to start a draft.</p>}
          <ul className="plain doc-list">
            {documents.map((d) => (
              <li key={d.id} className="doc-item">
                <span className="doc-icon"><DocIcon size={22} /></span>
                <div className="doc-body">
                  <Link className="doc-title" to={`/documents/${d.id}`}>{d.title}</Link>
                  <ul className="plain branch-list">
                    {d.branches.map((b) => (
                      <li key={b.id}>
                        <Link className="branch-chip" to={`/documents/${d.id}?branch=${b.id}`}>⎇ {b.name}</Link>
                        <small className="muted">version #{b.head_seq} · {fmtDate(b.head_at)}{b.created_by_name ? ` · by ${b.created_by_name}` : ''}</small>
                      </li>
                    ))}
                  </ul>
                </div>
              </li>
            ))}
          </ul>
        </section>
        <section className="card">
          <div className="card-head"><h2>Review requests</h2><span className="count">{reviews.length}</span></div>
          {!reviews.length && <p className="muted">No review requests yet. Editors ask for one from a draft branch.</p>}
          <ul className="plain review-list">
            {reviews.map((r) => (
              <li key={r.id}>
                <div className="review-line">
                  <Link to={`/reviews/${r.id}`}>{r.title}</Link>
                  <span className={`badge state-${r.state}`}>{STATE_LABEL[r.state]}</span>
                </div>
                <small className="muted">⎇ {r.source_branch} → {r.target_branch} · {r.created_by_name}</small>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <div>
        <section className="card">
          <div className="card-head"><h2>Team</h2><span className="count">{members.length}</span></div>
          <ul className="plain member-list">
            {members.map((m) => (
              <li key={m.id}>
                <Avatar name={m.name} />
                <span className="member-name">{m.name}{m.firm_kind === 'guest' && <small className="muted"> · guest</small>}</span>
                <span className={`badge role-${m.role}`}>{ROLE_LABEL[m.role] || m.role}</span>
              </li>
            ))}
          </ul>
        </section>
        <section className="card">
          <div className="card-head"><h2>Recent activity</h2></div>
          <ActivityList items={activity.slice(0, 12)} matterId={ctx.matterId} />
        </section>
      </div>
    </div>
  );
}
