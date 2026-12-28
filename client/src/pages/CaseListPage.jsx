import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { ROLE_LABEL } from '../lib/format.js';
import { BriefcaseIcon, ArrowIcon } from '../components/AppChrome.jsx';

// The dashboard: the first page after log-in. It lists only the cases the
// user is currently a member of, so each person sees a different set.
export default function CaseListPage() {
  const q = useQuery({ queryKey: ['matters'], queryFn: () => api.get('/matters') });
  const matters = q.data?.matters || [];
  const firms = new Set(matters.map((m) => m.firm_name));

  return (
    <div className="dash-content">
      <div className="eyebrow">Dashboard</div>
      <h1 className="dash-title">My cases</h1>
      <p className="muted">Only the cases you are currently a member of are listed.</p>

      <div className="dash-directory-head">
        <span className="eyebrow">Case directory</span>
        {!q.isLoading && !q.error && <span className="muted small">{matters.length} accessible</span>}
      </div>

      {q.isLoading && <p className="muted">Loading…</p>}
      {q.error && <p className="error">{q.error.message}</p>}
      {!q.isLoading && !q.error && !matters.length && (
        <div className="card dash-empty">You do not have access to any cases yet. A partner can invite you with an invitation code.</div>
      )}
      <div className="dash-grid">
        {matters.map((m) => (
          <Link key={m.id} to={`/cases/${m.id}/team`} className="dash-card">
            <div className="dash-card-top">
              <span className="dash-card-icon"><BriefcaseIcon size={26} /></span>
              <span className="dash-card-ref">{m.ext_ref}</span>
            </div>
            <h2 className="dash-card-title">{m.name}</h2>
            <p className="dash-card-client">{m.client_name}{firms.size > 1 && <> · {m.firm_name}</>}</p>
            <div className="dash-card-foot">
              <span>{ROLE_LABEL[m.role]}</span>
              <ArrowIcon />
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
