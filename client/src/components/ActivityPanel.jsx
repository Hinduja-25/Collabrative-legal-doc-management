import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import ActivityList from './ActivityList.jsx';

export default function ActivityPanel({ ctx }) {
  const q = useQuery({ queryKey: ['activity', ctx.matterId], queryFn: () => api.get(`/matters/${ctx.matterId}/activity`) });
  if (q.isLoading) return <p>Loading…</p>;
  if (q.error) return <p className="error">{q.error.message}</p>;
  return (
    <section className="card">
      <div className="card-head"><h2>Activity</h2><span className="count">{q.data.activity.length}</span></div>
      <p className="muted small">Who did what, on which document and version. Document text is never stored in this log.</p>
      <ActivityList items={q.data.activity} />
    </section>
  );
}
