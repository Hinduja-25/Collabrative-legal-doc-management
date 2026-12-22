import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { ROLE_LABEL } from '../lib/format.js';
import { BrandIcon } from '../components/AuthLayout.jsx';
import { SearchBox, LogoutButton, initials, GridIcon, BriefcaseIcon, ArchiveIcon, ArrowIcon } from '../components/AppChrome.jsx';

// The dashboard: the first page after log-in. It lists only the cases the
// user is currently a member of, so each person sees a different set.
export default function CaseListPage() {
  const { user } = useAuth();
  const q = useQuery({ queryKey: ['matters'], queryFn: () => api.get('/matters') });
  const matters = q.data?.matters || [];
  const firms = new Set(matters.map((m) => m.firm_name));

  return (
    <div className="dash">
      <aside className="dash-side">
        <Link to="/" className="dash-brand"><BrandIcon size={28} /> Legal Workspace</Link>
        <nav className="dash-nav">
          <Link to="/" className="dash-nav-item active" aria-current="page"><GridIcon /> Dashboard</Link>
        </nav>
        <div className="dash-section">My cases</div>
        <ul className="dash-case-links">
          {matters.map((m) => (
            <li key={m.id}>
              <Link to={`/cases/${m.id}`} className="dash-nav-item" title={`${m.client_name} — ${m.name}`}><BriefcaseIcon /> {m.ext_ref}</Link>
            </li>
          ))}
        </ul>
        <div className="dash-user">
          <div className="dash-user-row">
            <span className="avatar" aria-hidden="true">{initials(user.name)}</span>
            <span className="dash-user-text"><strong>{user.name}</strong><small>{user.email}</small></span>
          </div>
          <LogoutButton className="dash-logout" />
        </div>
      </aside>

      <div className="dash-main">
        <div className="dash-top">
          <span className="dash-top-label"><ArchiveIcon /> Case workspace</span>
          <SearchBox className="dash-search" />
          <span className="dash-crumbs">Legal Workspace / Dashboard</span>
        </div>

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
              <Link key={m.id} to={`/cases/${m.id}`} className="dash-card">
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
      </div>
    </div>
  );
}
