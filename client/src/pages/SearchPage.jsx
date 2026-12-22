// Search across every case the user can access. Results are grouped by case and
// can be narrowed to drafts, file names or text inside files.
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, qs } from '../lib/api.js';
import SearchResults, { TYPE_LABEL } from '../components/SearchResults.jsx';
import { BriefcaseIcon, SearchIcon } from '../components/AppChrome.jsx';

const FILTERS = [['all', 'All'], ['document', 'Drafts'], ['file', 'File names'], ['text', 'Text in files']];
const TYPE_ORDER = { document: 0, file: 1, text: 2 };

export default function SearchPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const q = (params.get('q') || '').trim();
  const [text, setText] = useState(q);
  const [filter, setFilter] = useState('all');
  useEffect(() => { setText(q); setFilter('all'); }, [q]);
  const res = useQuery({ queryKey: ['search', q], queryFn: () => api.get(`/search${qs({ q })}`), enabled: q.length >= 2 });
  const cases = useQuery({ queryKey: ['matters'], queryFn: () => api.get('/matters') });

  const results = useMemo(() => res.data?.results || [], [res.data]);
  const counts = useMemo(() => {
    const c = { all: results.length, document: 0, file: 0, text: 0 };
    for (const r of results) c[r.type] += 1;
    return c;
  }, [results]);
  // One group per case, in the order of the user's case list; drafts first in each.
  const groups = useMemo(() => {
    const shown = filter === 'all' ? results : results.filter((r) => r.type === filter);
    const order = (cases.data?.matters || []).map((m) => m.id);
    const map = new Map();
    for (const r of shown) {
      if (!map.has(r.matterId)) map.set(r.matterId, []);
      map.get(r.matterId).push(r);
    }
    return [...map.entries()]
      .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
      .map(([matterId, items]) => ({ matterId, items: [...items].sort((x, y) => TYPE_ORDER[x.type] - TYPE_ORDER[y.type] || x.name.localeCompare(y.name) || (x.paragraphIdx ?? -1) - (y.paragraphIdx ?? -1)) }));
  }, [results, filter, cases.data]);
  const caseById = new Map((cases.data?.matters || []).map((m) => [m.id, m]));

  return (
    <div className="page search-page">
      <header className="search-head">
        <Link className="crumb" to="/">← My cases</Link>
        <div className="eyebrow">Search</div>
        <h1 className="search-title">{q ? <>Results for “{q}”</> : 'Search my cases'}</h1>
        <p className="muted">Searches file names, document text and draft titles in the cases you can access.</p>
        <form
          className="search-hero"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim().length >= 2) navigate(`/search?q=${encodeURIComponent(text.trim())}`);
          }}
        >
          <span className="search-hero-icon" aria-hidden="true"><SearchIcon size={20} /></span>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Words in a file, a file name or a draft title…" aria-label="Search my cases" />
          <button className="btn primary" disabled={text.trim().length < 2}>Search</button>
        </form>
      </header>

      {q.length === 1 && <p className="muted">Type at least 2 characters.</p>}
      {res.isLoading && <p className="muted">Searching…</p>}
      {res.error && <div className="banner bad" role="alert">{res.error.message}</div>}
      {res.data && (results.length ? (
        <>
          <div className="search-filters" aria-label="Show">
            {FILTERS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`filter-chip${filter === key ? ' active' : ''}`}
                aria-pressed={filter === key}
                disabled={!counts[key]}
                onClick={() => setFilter(key)}
              >{label} <span className="count">{counts[key]}</span></button>
            ))}
            <span className="muted small search-summary">
              {counts.all} result{counts.all === 1 ? '' : 's'} in {new Set(results.map((r) => r.matterId)).size} case{new Set(results.map((r) => r.matterId)).size === 1 ? '' : 's'}
            </span>
          </div>
          {groups.map((g) => {
            const m = caseById.get(g.matterId);
            return (
              <section key={g.matterId} className="card result-group">
                <div className="result-case">
                  <span className="result-case-icon" aria-hidden="true"><BriefcaseIcon /></span>
                  <div className="result-case-text">
                    {m && <div className="eyebrow">{m.ext_ref} · {m.client_name}</div>}
                    <Link className="result-case-name" to={`/cases/${g.matterId}`}>{m?.name || 'Case'}</Link>
                  </div>
                  <span className="count">{g.items.length}</span>
                </div>
                <SearchResults results={g.items} q={q} />
              </section>
            );
          })}
          <p className="muted small">Shows up to 20 file names, 30 text matches and 20 drafts. {filter !== 'all' && `Showing ${TYPE_LABEL[filter].toLowerCase()} matches only.`}</p>
        </>
      ) : (
        <section className="card empty-state">
          <strong>No results for “{q}”</strong>
          <p>Check the spelling or try a shorter word. Only cases you can access are searched.</p>
        </section>
      ))}
    </div>
  );
}
