import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import ActivityList from './ActivityList.jsx';

export default function ActivityPanel({ ctx }) {
  const q = useQuery({ queryKey: ['activity', ctx.matterId], queryFn: () => api.get(`/api/matters/${ctx.matterId}/activity`) });
  if (q.isLoading) return <p>Loading…</p>;
  if (q.error) return <p className="error">{q.error.message}</p>;
  return (
    <section className="card">
      <h2>Activity</h2>
      <p className="muted">Who did what, on which document and version. Document text is never stored in this log.</p>
      <ActivityList items={q.data.activity} />
    </section>
  );
}
