import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { ROLE_LABEL } from '../lib/format.js';

export default function CaseListPage() {
  const q = useQuery({ queryKey: ['matters'], queryFn: () => api.get('/matters') });
  if (q.isLoading) return <div className="page">Loading…</div>;
  if (q.error) return <div className="page error">{q.error.message}</div>;
  const byFirm = {};
  for (const m of q.data.matters) (byFirm[m.firm_name] ||= []).push(m);
  return (
    <div className="page">
      <header className="page-head">
        <h1>My cases</h1>
        <p className="muted">Only the cases you are currently a member of are listed.</p>
      </header>
      {!q.data.matters.length && <p className="card">You do not have access to any cases.</p>}
      {Object.entries(byFirm).map(([firm, matters]) => (
        <section key={firm}>
          <h2 className="firm-name">{firm}</h2>
          <div className="grid">
            {matters.map((m) => (
              <Link key={m.id} to={`/cases/${m.id}`} className="card case-card">
                <strong className="case-client">{m.client_name}</strong>
                <span>{m.name}</span>
                <span className="case-meta">
                  <small className="muted">{m.ext_ref}</small>
                  <span className={`badge role-${m.role}`}>{ROLE_LABEL[m.role]}</span>
                </span>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
