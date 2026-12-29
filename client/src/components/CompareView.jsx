// What changed between two versions: only the changes, clause by clause, or the
// whole document as a page with the changes marked in it.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { blockText, draftName, fmtUntil } from '../lib/format.js';
import { versionName, versionNote } from '../lib/versions.js';
import MarkedSheet, { ViewSwitch } from './MarkedSheet.jsx';
import WordDiff from './WordDiff.jsx';

const STATUS = {
  changed: ['warn', 'Changed'],
  moved: ['info', 'Moved'],
  moved_changed: ['warn', 'Moved and changed'],
  added: ['ok', 'Added'],
  removed: ['bad', 'Deleted'],
};

// Every paragraph is named after the heading it stands under.
function describe(rows) {
  let heading = null;
  return rows.map((r) => {
    const b = r.after || r.before;
    if (b.type === 'title') return { ...r, name: 'Title' };
    if (b.type !== 'heading') return { ...r, name: heading || 'Start of the document' };
    heading = blockText(b);
    return { ...r, name: 'Heading' };
  });
}

function Words({ r }) {
  if (r.status === 'removed') return <del>{blockText(r.before)}</del>;
  if (r.status === 'added') return <ins>{blockText(r.after)}</ins>;
  return r.diff && !r.formatOnly ? <WordDiff a={blockText(r.before)} b={blockText(r.after)} /> : blockText(r.after);
}

function Side({ label, v, isNow, link }) {
  const note = versionNote(v);
  return (
    <div>
      <span className="eyebrow">{label}</span>
      <h3>{isNow ? 'The draft now' : versionName(v)}</h3>
      {note && <p>{note}</p>}
      <p>{v.authorName}, {fmtUntil(v.createdAt)}</p>
      <p>{draftName(v.branchName)}, version {v.seq}</p>
      <Link to={link} aria-label={`Open the version ${label.toLowerCase()}`}>Open this version</Link>
    </div>
  );
}

export default function CompareView({ from, to, nowId, openLink }) {
  const [whole, setWhole] = useState(false);
  const q = useQuery({ queryKey: ['compare', from, to], queryFn: () => api.get(`/compare?from=${from}&to=${to}`) });
  if (q.isLoading) return <div className="skeleton doc-sk-sheet" role="status" aria-label="Comparing the two versions" />;
  if (q.error) return <div className="banner bad" role="alert">{q.error.status === 404 ? 'One of these versions is not available.' : q.error.message}</div>;
  const rows = describe(q.data.rows);
  const changed = rows.filter((r) => r.status !== 'same');
  return (
    <div className="compare-page">
      <h2 className="version-title">What changed</h2>
      <div className="compare-sides">
        <Side label="Before" v={q.data.from} isNow={from === nowId} link={openLink(from)} />
        <Side label="After" v={q.data.to} isNow={to === nowId} link={openLink(to)} />
      </div>
      <div className="compare-bar">
        <h3 role="status">{changed.length ? `${changed.length} change${changed.length === 1 ? '' : 's'}` : 'No changes: both versions have the same text'}</h3>
        {changed.length > 0 && <p><del>Removed words</del> <ins>New words</ins></p>}
        <ViewSwitch whole={whole} onChange={setWhole} />
      </div>
      {whole ? (
        <MarkedSheet
          items={rows.map((r) => ({
            key: `${r.status}-${r.blockId}`,
            block: r.after || r.before,
            removed: r.status === 'removed',
            tag: r.formatOnly ? ['warn', 'Formatting changed'] : STATUS[r.status] || null,
            content: <Words r={r} />,
          }))}
        />
      ) : changed.length > 0 && (
        <ul className="plain compare-list">
          {changed.map((r) => (
            <li key={`${r.status}-${r.blockId}`} className="change">
              <div className="change-head"><strong>{r.name}</strong><span className={`badge ${STATUS[r.status][0]}`}>{STATUS[r.status][1]}</span></div>
              <div className="change-text"><Words r={r} /></div>
              {r.formatOnly && <p className="change-comments">Only the formatting changed, for example bold or the heading style.</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
