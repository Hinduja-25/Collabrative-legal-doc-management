// Do the comments and values that point at this draft or at the case files still
// match the text? Problems first, with the reason; what still matches is folded.
// Comments follow a paragraph id; values are pinned to one saved or file version.
import { useContext } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { CitationOpener, citationLink } from './ReviewTablePanel.jsx';
import { ANCHOR_LABEL } from './CommentsPanel.jsx';

// [badge colour, words] for a value whose source is not simply unchanged.
const SOURCE_LABEL = {
  older_version: ['warn', 'The file has a newer version'],
  unavailable: ['bad', 'The file is not available'],
  moved: ['info', 'The clause was moved'],
  changed: ['bad', 'The wording was changed'],
  deleted: ['bad', 'The clause was deleted'],
};

const short = (s, n) => (s && s.length > n ? `${s.slice(0, n)}…` : s || '');

export default function ReferencesPanel({ branchId, matterId, savedKey, canRead, onShowComment }) {
  const openCitation = useContext(CitationOpener);
  const q = useQuery({ queryKey: ['references', branchId, savedKey], queryFn: () => api.get(`/branches/${branchId}/references`) });
  if (q.isLoading) return <div className="skeleton sources-sk" role="status" aria-label="Checking the references" />;
  if (q.error) return <div className="banner bad" role="alert">{q.error.message}</div>;

  const comments = q.data.comments.map((c) => ({
    key: c.id,
    group: 'comment',
    // a resolved comment needs nothing more
    check: c.needsReview && c.status === 'open',
    title: `Comment by ${c.authorName}`,
    text: short(c.body, 140),
    label: c.status === 'resolved' ? ['', 'Resolved'] : ANCHOR_LABEL[c.anchorState],
    open: <button type="button" className="btn small" onClick={() => onShowComment(c)}>Open</button>,
  }));
  const values = q.data.citations.map((c) => {
    const s = c.source;
    return {
      key: c.id,
      group: s.type === 'file' ? 'file' : 'draft',
      check: c.needsReview || s.state === 'older_version',
      title: `${c.fieldLabel}: ${c.display || 'not stated'}`,
      text: `“${short(c.sentence, 180)}”`,
      from: [s.type === 'file' ? s.name : 'This draft', c.location].filter(Boolean).join(', '),
      label: SOURCE_LABEL[s.state],
      proposed: c.proposed,
      open: <Link className="btn small" to={citationLink(matterId, c)} title="Open the exact version and sentence" onClick={(e) => { if (openCitation?.(c)) e.preventDefault(); }}>Open</Link>,
    };
  });
  const all = [...comments, ...values];
  const check = all.filter((r) => r.check);
  const fine = all.filter((r) => !r.check);
  const groups = [
    ['Comments', 'comment'],
    ['Values in this draft', 'draft'],
    ['Values in the case files', 'file'],
  ].map(([name, key]) => [name, fine.filter((r) => r.group === key)]).filter(([, rows]) => rows.length);
  return (
    <div className="references">
      <div className="history-bar"><h3>References</h3></div>
      <p className="muted small ai-help">Checks that comments and values still match the text they came from.</p>
      {check.length > 0 ? (
        <>
          <h4>{check.length} to check</h4>
          <Rows rows={check} />
        </>
      ) : <p className="ref-ok" role="status">{all.length ? 'Everything still matches.' : 'Nothing refers to this draft yet.'}</p>}
      {fine.length > 0 && (
        <details className="fold ref-fine">
          <summary>{fine.length} still match{fine.length === 1 ? 'es' : ''}</summary>
          <div>
            {groups.map(([name, rows]) => <section key={name}><h4>{name}</h4><Rows rows={rows} /></section>)}
          </div>
        </details>
      )}
      {canRead && !values.some((v) => v.group === 'draft') && (
        <p className="muted small ref-hint">To check the values in this draft too, open <strong>Review table</strong>, then <strong>Drafts</strong>, and choose <strong>Read values from current version</strong>.</p>
      )}
    </div>
  );
}

function Rows({ rows }) {
  return (
    <ul className="plain versions">
      {rows.map((r) => (
        <li key={r.key} className="version">
          <div className="version-row">
            <div className="version-about">
              <span className="version-what">{r.title}</span>
              {r.label && <span className={`badge ${r.label[0]}`}>{r.label[1]}</span>}
              {r.proposed && <span className="badge info">Proposed</span>}
              <span className="ref-text">{r.text}</span>
              {r.from && <span className="version-meta">{r.from}</span>}
            </div>
            <div className="version-actions">{r.open}</div>
          </div>
        </li>
      ))}
    </ul>
  );
}
