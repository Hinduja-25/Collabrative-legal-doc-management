// Edit conflicts on a branch: both wordings are kept until a lawyer decides.
// The choice and the reason are recorded with the conflict.
import { useState } from 'react';
import { api } from '../lib/api.js';
import { fmtDate } from '../lib/format.js';

const plain = (b) => (b ? (b.runs || []).map((r) => r.text).join('') || '(empty)' : null);
const kindOf = (c) => (!c.current ? 'Edited a paragraph that someone else deleted' : !c.incoming ? 'Deleted a paragraph that someone else edited' : 'Both changed the same words');

export default function ConflictsPanel({ conflicts, canResolve, onResolved }) {
  if (!conflicts.length) return null;
  return (
    <details open className="banner warn conflicts-panel" role="region" aria-label="Edit conflicts">
      <summary><strong>{conflicts.length} edit conflict{conflicts.length === 1 ? '' : 's'} on this draft</strong> — both versions are kept until someone decides.</summary>
      {conflicts.map((c) => <Conflict key={c.id} c={c} canResolve={canResolve} onResolved={onResolved} />)}
    </details>
  );
}

function Conflict({ c, canResolve, onResolved }) {
  const [reason, setReason] = useState('');
  const [custom, setCustom] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const resolve = async (choice, text) => {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/conflicts/${c.id}/resolve`, { choice, text, reason: reason || undefined });
      onResolved();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const saved = plain(c.current);
  const other = plain(c.incoming);
  return (
    <div className="card conflict" data-testid="conflict">
      <div className="small"><strong>{kindOf(c)}</strong> · not applied: {c.incomingUserName}’s change · {fmtDate(c.createdAt)}</div>
      <div className="two-col">
        <div><div className="small muted">Saved now</div><div className="wording">{saved ?? <em>(paragraph deleted)</em>}</div></div>
        <div><div className="small muted">{c.incomingUserName}’s version (not applied)</div><div className="wording">{other ?? <em>(delete this paragraph)</em>}</div></div>
      </div>
      {canResolve ? (
        <>
          <input className="reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason for the decision (recorded)" aria-label="Reason" />
          <div className="row">
            <button className="btn small" disabled={busy} onClick={() => resolve('keep_saved')}>Keep saved version</button>
            <button className="btn small" disabled={busy} onClick={() => resolve('use_incoming')}>{other === null ? 'Delete the paragraph' : `Use ${c.incomingUserName}’s version`}</button>
            <button className="btn small" disabled={busy} onClick={() => setCustom(custom === null ? [saved, other].filter(Boolean).join(' / ') : null)}>Write combined wording…</button>
          </div>
          {custom !== null && (
            <div>
              <textarea rows={3} value={custom} onChange={(e) => setCustom(e.target.value)} aria-label="Combined wording" />
              <button className="btn small primary" disabled={busy || !custom.trim()} onClick={() => resolve('custom', custom)}>Save this wording</button>
            </div>
          )}
        </>
      ) : <div className="small muted">An editor or partner can resolve this.</div>}
      {error && <div className="error small">{error}</div>}
    </div>
  );
}
