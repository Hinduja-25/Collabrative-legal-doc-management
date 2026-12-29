// The case's Activity tab: who did what, newest first, day by day, with a
// choice of the kind of action and the person.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { dayLabel } from '../lib/format.js';
import ActivityList, { CATEGORIES, categoryOf, actorName } from './ActivityList.jsx';

const LIMIT = 200; // the server returns the latest 200 events
const PAGE = 30; // lines shown at first, and added by "Show earlier activity"

// The same person doing exactly the same thing again and again is one line.
const sameThing = (a) => JSON.stringify([dayLabel(a.created_at), actorName(a), a.action, a.target_id, a.document_id, a.branch_id, a.meta]);
function toLines(events) {
  const lines = [];
  for (const a of events) {
    const last = lines[lines.length - 1];
    if (last && last.key === sameThing(a)) { last.times += 1; last.since = a.created_at; }
    else lines.push({ key: sameThing(a), event: a, times: 1, since: a.created_at });
  }
  return lines;
}

export default function ActivityPanel({ ctx }) {
  const q = useQuery({ queryKey: ['activity', ctx.matterId], queryFn: () => api.get(`/matters/${ctx.matterId}/activity`), refetchInterval: 10_000 });
  const [cat, setCat] = useState('');
  const [who, setWho] = useState('');
  const [shown, setShown] = useState(PAGE);
  const all = useMemo(() => q.data?.activity || [], [q.data]);
  // Something new happened: it can name a review, file or person not looked up yet.
  const qc = useQueryClient();
  const newest = all[0]?.id;
  const seen = useRef(newest);
  useEffect(() => {
    if (seen.current && newest !== seen.current) for (const key of ['tree', 'overview', 'members']) qc.invalidateQueries({ queryKey: [key, ctx.matterId] });
    seen.current = newest;
  }, [newest, qc, ctx.matterId]);
  const people = useMemo(() => [...new Set(all.map(actorName))].sort(), [all]);
  const kinds = useMemo(() => new Set(all.map((a) => categoryOf(a.action))), [all]);
  const lines = useMemo(
    () => toLines(all.filter((a) => (!cat || categoryOf(a.action) === cat) && (!who || actorName(a) === who))),
    [all, cat, who],
  );
  if (q.isLoading) return <div className="skeleton files-skeleton" role="status" aria-label="Loading the activity" />;
  // A dropped connection keeps the list; a refusal from the server (access removed) hides it.
  if (q.error && (q.error.status || !q.data)) {
    return (
      <div className="banner bad" role="alert">
        The activity could not be loaded. {q.error.message} <button type="button" className="btn small" onClick={() => q.refetch()}>Try again</button>
      </div>
    );
  }

  const days = [];
  for (const line of lines.slice(0, shown)) {
    const label = dayLabel(line.event.created_at);
    if (days[days.length - 1]?.label !== label) days.push({ label, lines: [] });
    days[days.length - 1].lines.push(line);
  }
  const choose = (set) => (e) => { set(e.target.value); setShown(PAGE); };
  return (
    <div className="files">
      <div className="files-bar activity-bar">
        <h2 className="people-title">Activity</h2>
        <label>Show
          <select value={cat} onChange={choose(setCat)}>
            <option value="">Everything</option>
            {Object.entries(CATEGORIES).filter(([k]) => kinds.has(k)).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </label>
        <label>By
          <select value={who} onChange={choose(setWho)}>
            <option value="">Everyone</option>
            {people.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
      </div>
      {!lines.length && (
        <div className="files-empty">
          <strong>{all.length ? 'Nothing matches your choice.' : 'Nothing has happened in this case yet.'}</strong>
          {all.length > 0 && <p><button type="button" className="link" onClick={() => { setCat(''); setWho(''); }}>Show everything</button></p>}
        </div>
      )}
      {days.map((d) => (
        <section key={d.label} className="activity-day">
          <h3>{d.label}</h3>
          <ActivityList lines={d.lines} matterId={ctx.matterId} />
        </section>
      ))}
      {lines.length > shown && <button type="button" className="btn activity-more" onClick={() => setShown(shown + PAGE)}>Show earlier activity</button>}
      {lines.length <= shown && all.length >= LIMIT && <p className="muted activity-end">Only the latest {LIMIT} actions are shown here.</p>}
    </div>
  );
}
