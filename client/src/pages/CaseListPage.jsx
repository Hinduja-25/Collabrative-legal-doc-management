import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { ROLE_LABEL } from '../lib/format.js';

export default function CaseListPage() {
  const q = useQuery({ queryKey: ['matters'], queryFn: () => api.get('/api/matters') });
  if (q.isLoading) return <div className="page">Loading…</div>;
  if (q.error) return <div className="page error">{q.error.message}</div>;
  const byFirm = {};
  for (const m of q.data.matters) (byFirm[m.firm_name] ||= []).push(m);
  return (
    <div className="page">
      <h1>My cases</h1>
      <p className="muted">Only the cases you are currently a member of are listed.</p>
      {!q.data.matters.length && <p className="card">You do not have access to any cases.</p>}
      {Object.entries(byFirm).map(([firm, matters]) => (
        <section key={firm}>
          <h2>{firm}</h2>
          <div className="grid">
            {matters.map((m) => (
              <Link key={m.id} to={`/cases/${m.id}`} className="card case-card">
                <strong>{m.client_name}</strong>
                <span>{m.name}</span>
                <small className="muted">{m.ext_ref} · your role: {ROLE_LABEL[m.role]}</small>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
