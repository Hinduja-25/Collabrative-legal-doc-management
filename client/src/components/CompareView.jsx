// What changed between two versions, clause by clause, on its own page.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { blockText, draftName, fmtDate } from '../lib/format.js';
import WordDiff from './WordDiff.jsx';

const STATUS = {
  changed: ['warn', 'Changed'],
  moved: ['info', 'Moved'],
  moved_changed: ['warn', 'Moved and changed'],
  added: ['ok', 'Added'],
  removed: ['bad', 'Deleted'],
};

// Every paragraph is named after the heading it stands under.
function withHeadings(rows) {
  let heading = null;
  return rows.map((r) => {
    const b = r.after || r.before;
    if (b.type === 'title') return { ...r, name: 'Title' };
    if (b.type !== 'heading') return { ...r, name: heading || 'Start of the document' };
    heading = blockText(b);
    return { ...r, name: 'Heading' };
  });
}

function Side({ label, v }) {
  return (
    <div>
      <h3>{label}{v.note && `: ${v.note}`}</h3>
      <p>{v.authorName}, {fmtDate(v.createdAt)}</p>
      <p>{draftName(v.branchName)}, version {v.seq}</p>
    </div>
  );
}

export default function CompareView({ from, to }) {
  const [everything, setEverything] = useState(false);
  const q = useQuery({ queryKey: ['compare', from, to], queryFn: () => api.get(`/compare?from=${from}&to=${to}`) });
  if (q.isLoading) return <p className="muted" role="status">Comparing…</p>;
  if (q.error) return <div className="banner bad" role="alert">{q.error.message}</div>;
  const rows = withHeadings(q.data.rows);
  const changed = rows.filter((r) => r.status !== 'same');
  return (
    <div className="review-page">
      <h2 className="version-title">What changed between two versions</h2>
      <div className="card compare-sides"><Side label="Before" v={q.data.from} /><Side label="After" v={q.data.to} /></div>
      <section className="card review-changes">
        <div className="review-changes-head">
          <h2>{changed.length ? `${changed.length} change${changed.length === 1 ? '' : 's'}` : 'No changes'}</h2>
          <label><input type="checkbox" checked={everything} onChange={(e) => setEverything(e.target.checked)} /> Show the whole document</label>
        </div>
        {!changed.length && !everything && <p className="muted">Both versions have the same text.</p>}
        <ul className="plain">
          {(everything ? rows : changed).map((r) => {
            const st = STATUS[r.status];
            return (
              <li key={`${r.status}-${r.blockId}`} className={`change${st ? '' : ' same'}`}>
                {st && <div className="change-head"><strong>{r.name}</strong><span className={`badge ${st[0]}`}>{st[1]}</span></div>}
                <div className="change-text">
                  {r.status === 'removed' ? <del>{blockText(r.before)}</del>
                    : r.status === 'added' ? <ins>{blockText(r.after)}</ins>
                      : r.diff && !r.formatOnly ? <WordDiff a={blockText(r.before)} b={blockText(r.after)} /> : blockText(r.after)}
                </div>
                {r.formatOnly && <p className="change-comments">Only the formatting changed.</p>}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
