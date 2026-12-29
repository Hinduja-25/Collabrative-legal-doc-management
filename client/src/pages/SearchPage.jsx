// Search across every case the user can access. Cases with a matching name come
// first, then what was found inside each case: documents, files and text in files.
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, qs } from '../lib/api.js';
import { caseMatches } from '../lib/format.js';
import SearchResults, { Highlight } from '../components/SearchResults.jsx';
import { BriefcaseIcon, SearchIcon } from '../components/AppChrome.jsx';
import Breadcrumbs from '../components/Breadcrumbs.jsx';

const FILTERS = [['all', 'All'], ['case', 'Cases'], ['document', 'Documents'], ['file', 'Files'], ['text', 'Text in files']];
const LIMIT = { document: 20, file: 20, text: 30 }; // the server sends no more than this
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
  const foundCases = useMemo(() => (q.length >= 2 ? (cases.data?.matters || []).filter((m) => caseMatches(m, q)) : []), [cases.data, q]);
  const counts = useMemo(() => {
    const c = { all: results.length + foundCases.length, case: foundCases.length, document: 0, file: 0, text: 0 };
    for (const r of results) c[r.type] += 1;
    return c;
  }, [results, foundCases]);
  // One group per case, in the order of the user's case list; documents first in each.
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
  const inCases = new Set([...results.map((r) => r.matterId), ...foundCases.map((m) => m.id)]).size;
  const cut = Object.keys(LIMIT).some((k) => counts[k] >= LIMIT[k]);

  return (
    <div className="page search-page">
      <Breadcrumbs trail={[['My cases', '/cases'], ['Search']]} />
      <h1 className="search-title">{q ? <>Results for “{q}”</> : 'Search my cases'}</h1>
      <form
        className="search-hero"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim().length >= 2) navigate(`/search?q=${encodeURIComponent(text.trim())}`);
        }}
      >
        <SearchIcon size={18} />
        <input value={text} autoFocus={!q} maxLength={100} onChange={(e) => setText(e.target.value)} placeholder="A case, a client, a file or words in a file" aria-label="Words to search for" />
        <button className="btn primary" disabled={text.trim().length < 2}>Search</button>
      </form>
      <p className="muted search-help">{q.length === 1 ? 'Type at least 2 characters.' : 'Only the cases you can open are searched. The text of the case files is included, the text of drafts is not.'}</p>

      {(res.isLoading || (q.length >= 2 && cases.isLoading)) && <div className="skeleton search-sk" role="status" aria-label="Searching" />}
      {res.error && (
        <div className="banner bad" role="alert">The search did not work. {res.error.message} <button type="button" className="btn small" onClick={() => res.refetch()}>Try again</button></div>
      )}
      {res.data && !cases.isLoading && (counts.all ? (
        <>
          <div className="search-filters">
            <div className="seg" role="group" aria-label="What to show">
              {FILTERS.filter(([key]) => counts[key]).map(([key, label]) => (
                <button key={key} type="button" className={`seg-btn${filter === key ? ' active' : ''}`} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label} <span>{counts[key]}</span></button>
              ))}
            </div>
            <p className="muted" role="status">{counts.all} {counts.all === 1 ? 'result' : 'results'} in {inCases} {inCases === 1 ? 'case' : 'cases'}</p>
          </div>
          {foundCases.length > 0 && ['all', 'case'].includes(filter) && (
            <section className="result-group">
              <div className="result-case"><h2>Cases</h2></div>
              <ul className="results">
                {foundCases.map((m) => (
                  <li key={m.id} className="result-row">
                    <span className="result-icon draft" aria-hidden="true"><BriefcaseIcon /></span>
                    <div className="result-body">
                      <div className="result-line">
                        <Link className="result-title" to={`/cases/${m.id}/team`}><Highlight text={m.name} q={q} /></Link>
                        <span className="result-type"><Highlight text={m.ext_ref} q={q} />, client <Highlight text={m.client_name} q={q} /></span>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {groups.map((g) => {
            const m = caseById.get(g.matterId);
            return (
              <section key={g.matterId} className="result-group">
                <div className="result-case">
                  {m && <div className="eyebrow">{m.ext_ref} · {m.client_name}</div>}
                  <h2><Link className="result-case-name" to={`/cases/${g.matterId}/team`}>{m?.name || 'Case'}</Link></h2>
                </div>
                <SearchResults results={g.items} q={q} />
              </section>
            );
          })}
          {cut && <p className="muted search-help">There may be more: up to {LIMIT.document} documents, {LIMIT.file} files and {LIMIT.text} passages are shown. Use a more exact phrase to narrow it down.</p>}
        </>
      ) : (
        <div className="files-empty">
          <strong>Nothing found for “{q}”.</strong>
          <p>Check the spelling, or try a shorter word.</p>
        </div>
      ))}
    </div>
  );
}
