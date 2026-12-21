import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { fmtDate } from '../lib/format.js';
import ActivityList from './ActivityList.jsx';

const STATE_LABEL = {
  draft: 'Draft', in_review: 'In review', changes_requested: 'Changes requested', approved: 'Approved', merged: 'Merged',
};

// Case overview: documents with their branches, review requests, team, recent activity.
export default function DocumentsPanel({ ctx }) {
  const q = useQuery({ queryKey: ['overview', ctx.matterId], queryFn: () => api.get(`/api/matters/${ctx.matterId}/overview`) });
  if (q.isLoading) return <p>Loading…</p>;
  if (q.error) return <p className="error">{q.error.message}</p>;
  const { documents, reviews, members, activity } = q.data;
  return (
    <div className="two-col">
      <div>
        <section className="card">
          <h2>Documents and branches</h2>
          {!documents.length && <p className="muted">No editable documents yet.</p>}
          {documents.map((d) => (
            <div key={d.id} className="doc-row">
              <Link to={`/documents/${d.id}`}><strong>📝 {d.title}</strong></Link>
              <ul className="plain branches">
                {d.branches.map((b) => (
                  <li key={b.id}>
                    <Link to={`/documents/${d.id}?branch=${b.id}`}>⎇ {b.name}</Link>{' '}
                    <small className="muted">version #{b.head_seq} · {fmtDate(b.head_at)}{b.created_by_name ? ` · by ${b.created_by_name}` : ''}</small>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
        <section className="card">
          <h2>Review requests</h2>
          {!reviews.length && <p className="muted">No review requests yet.</p>}
          <ul className="plain">
            {reviews.map((r) => (
              <li key={r.id}>
                <Link to={`/documents/${r.document_id}?review=${r.id}`}>{r.title}</Link>{' '}
                <span className={`badge state-${r.state}`}>{STATE_LABEL[r.state]}</span>{' '}
                <small className="muted">{r.source_branch} → {r.target_branch} · {r.created_by_name}</small>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <div>
        <section className="card">
          <h2>Team</h2>
          <ul className="plain">
            {members.map((m) => (
              <li key={m.id}>{m.name} <small className="muted">— {m.role.replace('_', ' ')}{m.firm_kind === 'guest' ? ' (guest)' : ''}</small></li>
            ))}
          </ul>
        </section>
        <section className="card">
          <h2>Recent activity</h2>
          <ActivityList items={activity.slice(0, 12)} />
        </section>
      </div>
    </div>
  );
}
