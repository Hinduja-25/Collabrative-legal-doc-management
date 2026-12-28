// Which references to this draft are still valid and which need review:
// comments (by paragraph id), review-table citations of this draft (pinned to a
// saved version), and citations of the case's source files (pinned to a file version).
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { Citation } from './ReviewTablePanel.jsx';
import { ANCHOR_LABEL } from './CommentsPanel.jsx';

export default function ReferencesPanel({ branchId, matterId, savedKey, onShowComment }) {
  const q = useQuery({ queryKey: ['references', branchId, savedKey], queryFn: () => api.get(`/branches/${branchId}/references`) });
  if (q.isLoading) return <p>Loading…</p>;
  if (q.error) return <p className="error">{q.error.message}</p>;
  const { comments, citations } = q.data;
  const draftCites = citations.filter((c) => c.source.type === 'draft');
  const fileCites = citations.filter((c) => c.source.type === 'file');
  const bad = [...comments.filter((c) => c.needsReview), ...draftCites.filter((c) => c.needsReview), ...fileCites.filter((c) => c.needsReview || c.source.state === 'older_version')];
  return (
    <div className="references">
      <p className="small">
        <span className="badge bad">{bad.length} need review</span>{' '}
        <span className="badge ok">{comments.length + citations.length - bad.length} still valid</span>
      </p>
      <h4>Comments</h4>
      {!comments.length && <p className="muted small">No comments.</p>}
      {comments.map((c) => {
        const label = ANCHOR_LABEL[c.anchorState];
        return (
          <div key={c.id} className="citation">
            <button type="button" className="link" onClick={() => onShowComment(c)}>{c.authorName}: {c.body.slice(0, 80)}</button>
            {label ? <span className={`badge ${label[0]}`}>{label[1]}</span> : <span className="badge ok">Anchored</span>}
            {c.status === 'resolved' && <span className="badge">resolved</span>}
          </div>
        );
      })}
      <h4>Values cited from this draft</h4>
      {!draftCites.length && <p className="muted small">None yet. Use “Read values from current version” in the <strong>Review table</strong> tab.</p>}
      {draftCites.map((c) => (
        <div key={c.id}><strong className="small">{c.fieldLabel}: {c.display || 'Unknown'}</strong><Citation matterId={matterId} c={c} /></div>
      ))}
      <h4>Source citations in this case</h4>
      {fileCites.map((c) => (
        <div key={c.id}><strong className="small">{c.fieldLabel}: {c.display || 'Not agreed / missing'}</strong><Citation matterId={matterId} c={c} /></div>
      ))}
    </div>
  );
}
