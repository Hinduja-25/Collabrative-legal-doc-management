import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { ROLES, ROLE_LABEL } from '../lib/format.js';
import { ArrowIcon, BulletsIcon, FolderIcon, MailIcon, SearchIcon } from '../components/AppChrome.jsx';
import CourtDrawing from '../components/CourtDrawing.jsx';

const VIEW_KEY = 'lw.cases.view'; // 'folders' or 'list', remembered in this browser

// My cases: the first page after log-in. It lists only the cases the user is
// currently a member of, so each person sees a different set.
export default function CaseListPage() {
  const q = useQuery({ queryKey: ['matters'], queryFn: () => api.get('/matters') });
  const matters = q.data?.matters || [];
  const firms = [...new Set(matters.map((m) => m.firm_name))];
  const roles = ROLES.filter((r) => matters.some((m) => m.role === r.id));

  // What is typed and chosen is copied to the address, so Back from a case returns to the same list.
  const [params, setParams] = useSearchParams();
  const [find, setFind] = useState(params.get('find') || '');
  const [chosenRole, setRole] = useState(params.get('role') || '');
  const role = roles.some((r) => r.id === chosenRole) ? chosenRole : '';
  function filter(nextFind, nextRole) {
    setFind(nextFind);
    setRole(nextRole);
    setParams({ ...(nextFind && { find: nextFind }), ...(nextRole && { role: nextRole }) }, { replace: true });
  }

  const [view, setView] = useState(() => (localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'folders'));
  const show = (v) => { setView(v); localStorage.setItem(VIEW_KEY, v); };

  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = matters.filter((m) => {
    const text = `${m.name} ${m.ext_ref} ${m.client_name} ${m.firm_name}`.toLowerCase();
    return (!role || m.role === role) && words.every((w) => text.includes(w));
  });
  const count = `${matters.length} ${matters.length === 1 ? 'case' : 'cases'}`;

  return (
    <div className="dash ruled">
      <div className="dash-content">
        <header className="dash-head">
          <CourtDrawing />
          <div className="eyebrow">{firms.length === 1 ? firms[0] : 'Private case workspace'}</div>
          <h1>My cases</h1>
          <p className="muted">Only the cases you are a member of are listed.</p>
        </header>

        {q.isLoading && (
          <div className="dash-grid" role="status" aria-label="Loading your cases">
            {[1, 2, 3].map((n) => <div key={n} className="skeleton dash-skeleton" />)}
          </div>
        )}

        {q.error && (
          <div className="dash-message" role="alert">
            <h2>Your cases could not be loaded</h2>
            <p>{q.error.message}</p>
            <button type="button" className="btn" onClick={() => q.refetch()}>Try again</button>
          </div>
        )}

        {q.data && !matters.length && (
          <div className="dash-message">
            <h2>You are not in any case yet</h2>
            <p>A partner can invite you to a case. They will send you a code to enter here.</p>
            <Link className="btn primary" to="/invite">Use an invitation code</Link>
          </div>
        )}

        {!!matters.length && (
          <>
            <div className="dash-tools">
              <div className="dash-find">
                <SearchIcon />
                <input type="search" value={find} onChange={(e) => filter(e.target.value, role)} placeholder="Case, client or reference" aria-label="Find a case" />
              </div>
              {roles.length > 1 && (
                <select value={role} onChange={(e) => filter(find, e.target.value)} aria-label="Your role in the case">
                  <option value="">Any role</option>
                  {roles.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                </select>
              )}
              <span className="dash-count" role="status">{shown.length === matters.length ? count : `${shown.length} of ${count}`}</span>
              <Link className="btn dash-code" to="/invite"><MailIcon size={16} />Use an invitation code</Link>
              <div className="dash-view" role="group" aria-label="Show cases as">
                <button type="button" aria-pressed={view === 'folders'} onClick={() => show('folders')}><FolderIcon size={16} />Folders</button>
                <button type="button" aria-pressed={view === 'list'} onClick={() => show('list')}><BulletsIcon size={16} />List</button>
              </div>
            </div>

            {!shown.length && (
              <div className="dash-message">
                <h2>No case matches</h2>
                <p>Try fewer words, or show every case.</p>
                <button type="button" className="btn" onClick={() => filter('', '')}>Show all cases</button>
              </div>
            )}
            {!!shown.length && (
              <ul className={view === 'list' ? 'dash-list' : 'dash-grid'}>
                {shown.map((m) => (
                  <li key={m.id}>
                    <Link to={`/cases/${m.id}/team`} className="dash-card">
                      <span className="dash-ref">{m.ext_ref}</span>
                      <span className="dash-sheet">
                        <span className="dash-name">
                          <strong>{m.name}</strong>
                          <span>{m.client_name}{firms.length > 1 && <> · {m.firm_name}</>}</span>
                        </span>
                        <span className="dash-role">{ROLE_LABEL[m.role]}</span>
                        <ArrowIcon />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}
