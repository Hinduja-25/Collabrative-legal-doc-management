import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, qs } from '../lib/api.js';
import SearchResults from '../components/SearchResults.jsx';

export default function SearchPage() {
  const [params] = useSearchParams();
  const q = params.get('q') || '';
  const res = useQuery({ queryKey: ['search', q], queryFn: () => api.get(`/api/search${qs({ q })}`), enabled: q.length >= 2 });
  return (
    <div className="page">
      <Link to="/">← My cases</Link>
      <h1>Search: “{q}”</h1>
      <p className="muted">Searches file names, document text and draft titles in the cases you can access.</p>
      {res.isLoading && <p>Searching…</p>}
      {res.error && <p className="error">{res.error.message}</p>}
      {res.data && <SearchResults results={res.data.results} />}
    </div>
  );
}
