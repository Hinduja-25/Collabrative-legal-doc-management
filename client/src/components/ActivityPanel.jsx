// The case's Activity tab: every logged action, newest first, grouped by day,
// with filters by kind of action and by person.
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import ActivityList, { CATEGORIES, categoryOf, actorName } from './ActivityList.jsx';

const LIMIT = 200; // the server returns the latest 200 events

function dayLabel(d) {
  const day = new Date(d);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (day.toDateString() === today.toDateString()) return 'Today';
  if (day.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return day.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

export default function ActivityPanel({ ctx }) {
  const q = useQuery({ queryKey: ['activity', ctx.matterId], queryFn: () => api.get(`/matters/${ctx.matterId}/activity`) });
  const [cat, setCat] = useState('all');
  const [who, setWho] = useState('');
  const all = useMemo(() => q.data?.activity || [], [q.data]);
  const counts = useMemo(() => {
    const c = {};
    for (const a of all) c[categoryOf(a.action)] = (c[categoryOf(a.action)] || 0) + 1;
    return c;
  }, [all]);
  const people = useMemo(() => [...new Set(all.map(actorName))].sort(), [all]);
  const days = useMemo(() => {
    const out = [];
    for (const a of all) {
      if (cat !== 'all' && categoryOf(a.action) !== cat) continue;
      if (who && actorName(a) !== who) continue;
      const label = dayLabel(a.created_at);
      if (!out.length || out[out.length - 1].label !== label) out.push({ label, items: [] });
      out[out.length - 1].items.push(a);
    }
    return out;
  }, [all, cat, who]);

  if (q.isLoading) return <p className="muted">Loading…</p>;
  if (q.error) return <div className="banner bad" role="alert">{q.error.message}</div>;
  return (
    <section className="card activity-card">
      <div className="card-head">
        <h2>Activity</h2>
        <span className="count">{all.length}</span>
      </div>
      <p className="muted small activity-sub">Who did what, on which document and version. Document text is never stored in this log.</p>

      <div className="activity-toolbar">
        <div className="search-filters" aria-label="Show">
          <button type="button" className={`filter-chip${cat === 'all' ? ' active' : ''}`} aria-pressed={cat === 'all'} onClick={() => setCat('all')}>
            All <span className="count">{all.length}</span>
          </button>
          {Object.entries(CATEGORIES).filter(([k]) => counts[k]).map(([k, label]) => (
            <button key={k} type="button" className={`filter-chip${cat === k ? ' active' : ''}`} aria-pressed={cat === k} onClick={() => setCat(k)}>
              <span className={`cat-dot cat-${k}`} aria-hidden="true" />{label} <span className="count">{counts[k]}</span>
            </button>
          ))}
        </div>
        <label className="inline-label activity-person">Person
          <select value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Everyone</option>
            {people.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
      </div>

      {!days.length && (
        <div className="empty-state">
          <strong>Nothing matches these filters.</strong>
          <p><button type="button" className="link" onClick={() => { setCat('all'); setWho(''); }}>Show all activity</button></p>
        </div>
      )}
      {days.map((d) => (
        <div key={d.label} className="activity-day">
          <h3 className="section-label">{d.label}</h3>
          <ActivityList items={d.items} matterId={ctx.matterId} timeOnly />
        </div>
      ))}
      {all.length >= LIMIT && <p className="muted small">Shows the latest {LIMIT} events.</p>}
    </section>
  );
}
