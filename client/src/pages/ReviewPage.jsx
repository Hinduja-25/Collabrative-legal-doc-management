// One review request: state, review comments, merge preview (with the shared
// starting version used), conflict decisions, approval history and merge.
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { can, fmtDate } from '../lib/format.js';
import { getSocket } from '../lib/socket.js';
import { Diff } from '../components/CompareView.jsx';
import { Avatar } from '../components/AppChrome.jsx';

const STATE_LABEL = { draft: 'Draft', in_review: 'In review', changes_requested: 'Changes requested', approved: 'Approved', merged: 'Merged' };
const KIND = {
  unchanged: [null, 'unchanged'],
  both_same: ['ok', 'same change in both'],
  left: ['info', 'changed in target only — kept'],
  right: ['info', 'changed in source only — taken'],
  combined: ['ok', 'both changed different words — combined'],
  added_left: ['ok', 'added in target'],
  added_right: ['ok', 'added in source'],
  deleted_left: ['warn', 'deleted in target'],
  deleted_right: ['warn', 'deleted in source'],
  deleted_both: ['warn', 'deleted in both'],
  conflict_edit: ['bad', 'CONFLICT — both changed the same words'],
  conflict_delete: ['bad', 'CONFLICT — deleted on one side, changed on the other'],
  deleted_with_comments: ['bad', 'DECISION NEEDED — deleted clause has open comments'],
};
const STEPS = [['draft', 'Requested'], ['in_review', 'In review'], ['approved', 'Approved'], ['merged', 'Merged']];
const plain = (b) => (b ? (b.runs || []).map((r) => r.text).join('') : null);
const idem = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()));

export default function ReviewPage() {
  const { reviewId } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['review', reviewId], queryFn: () => api.get(`/reviews/${reviewId}`) });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [comment, setComment] = useState('');
  useEffect(() => {
    const s = getSocket();
    const h = (m) => { if (m.reviewId === reviewId) qc.invalidateQueries({ queryKey: ['review', reviewId] }); };
    const d = () => qc.invalidateQueries({ queryKey: ['review', reviewId] }); // a branch changed: stale flags
    s.on('review:changed', h);
    s.on('doc:changed', d);
    return () => { s.off('review:changed', h); s.off('doc:changed', d); };
  }, [qc, reviewId]);
  // Listen to both branches so the page sees new versions (stale preview/approval) live.
  useEffect(() => {
    if (!q.data) return undefined;
    const s = getSocket();
    const { source, target } = q.data.review;
    const join = () => { s.emit('branch:join', { branchId: source.id }, () => {}); s.emit('branch:join', { branchId: target.id }, () => {}); };
    join();
    s.on('connect', join);
    return () => s.off('connect', join);
  }, [q.data?.review.source.id, q.data?.review.target.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (q.isLoading) return <div className="page">Loading…</div>;
  if (q.error) return <div className="page"><h2>Not found</h2><p className="muted">This review does not exist or you do not have access to it.</p></div>;
  const { review, events, approvals, merges, preview, role } = q.data;
  const perms = { partner: ['request_review', 'review', 'prepare_merge', 'approve', 'merge'], editor: ['request_review', 'review', 'prepare_merge'], invited_reviewer: ['review'] }[role] || [];
  const allowed = (a) => can(perms, a);
  const act = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      const r = await fn();
      if (r?.review) qc.setQueryData(['review', reviewId], { ...r, role });
      else qc.invalidateQueries({ queryKey: ['review', reviewId] });
    } catch (e) {
      setError(e.message);
      qc.invalidateQueries({ queryKey: ['review', reviewId] });
    } finally {
      setBusy(false);
    }
  };
  const validApproval = approvals.find((a) => a.status === 'valid' && preview && a.previewId === preview.id);
  const merged = merges[0];

  return (
    <div className="page wide review-page">
      <header className="review-head">
        <Link className="crumb" to={`/documents/${review.documentId}?branch=${review.source.id}`}>← {review.documentTitle}</Link>
        <div className="eyebrow">Review request</div>
        <div className="review-title-row">
          <h1 className="review-title">{review.title}</h1>
          <span className={`state-pill state-${review.state}`}>{STATE_LABEL[review.state]}</span>
        </div>
        <div className="merge-path">
          <span className="branch-pill" title="Source draft">⎇ {review.source.name}</span>
          <span className="merge-arrow" aria-label="into">→</span>
          <span className="branch-pill target" title="Target draft">⎇ {review.target.name}</span>
          <span className="muted merge-by">Requested by {review.createdByName} · {fmtDate(review.createdAt)}</span>
        </div>
        {review.description && <p className="review-desc">{review.description}</p>}
      </header>
      <Steps state={review.state} />
      {error && <div className="banner bad" role="alert">{error}</div>}

      <div className="review-actions">
        {allowed('request_review') && ['draft', 'changes_requested'].includes(review.state) && (
          <button className="btn" disabled={busy} onClick={() => act(() => api.post(`/reviews/${reviewId}/submit`, {}))}>Submit for review</button>
        )}
        {allowed('review') && ['in_review', 'approved'].includes(review.state) && (
          <button className="btn" disabled={busy} onClick={() => {
            const body = window.prompt('What needs to change?');
            if (body) act(() => api.post(`/reviews/${reviewId}/request-changes`, { body }));
          }}>Request changes</button>
        )}
        {allowed('prepare_merge') && review.state !== 'merged' && (
          <button className="btn" disabled={busy} onClick={() => act(() => api.post(`/reviews/${reviewId}/previews`, {}))}>
            {preview ? 'Make a fresh merge preview' : 'Prepare merge preview'}
          </button>
        )}
        {allowed('approve') && preview && !preview.stale && preview.status === 'open' && !preview.unresolved && !validApproval && ['in_review', 'approved'].includes(review.state) && (
          <button className="btn primary" disabled={busy} onClick={() => act(() => api.post(`/reviews/${reviewId}/approve`, { previewId: preview.id }, { headers: { 'Idempotency-Key': idem() } }))}>
            ✔ Approve this combined text
          </button>
        )}
        {allowed('merge') && validApproval && review.state === 'approved' && (
          <button className="btn primary" disabled={busy} onClick={() => act(() => api.post(`/reviews/${reviewId}/merge`, { approvalId: validApproval.id }))}>
            ⇢ Merge into {review.target.name}
          </button>
        )}
        {merged && <a className="btn" href={`/revisions/${merged.resultRevisionId}/export.docx`}>⬇ Export approved merged version v{merged.resultSeq} (.docx)</a>}
        {!merged && validApproval && <a className="btn" href={`/previews/${preview.id}/export.docx`}>⬇ Export approved text (.docx)</a>}
        {!allowed('approve') && review.state !== 'merged' && <span className="muted small review-actions-note">Only a partner with current access to this case can approve and merge.</span>}
      </div>

      {merged && (
        <div className="banner ok merged-banner">
          <strong>✔ Merged</strong> by {merged.mergedByName} {fmtDate(merged.at)} as version v{merged.resultSeq} (records both drafts as parents; shared starting version v{merged.baseSeq}).{' '}
          <Link to={`/documents/${review.documentId}?branch=${review.target.id}`}>Open {review.target.name}</Link>
        </div>
      )}

      <div className="review-layout">
        <div className="review-main">
          {preview
            ? <PreviewView preview={preview} merged={merged} canResolve={allowed('prepare_merge') && review.state !== 'merged'} onDone={(r) => act(async () => r)} setError={setError} />
            : (
              <section className="card empty-state">
                <strong>No merge preview yet</strong>
                <p>{allowed('prepare_merge') ? 'Press Prepare merge preview to see the combined text, clause by clause.' : 'An editor or partner prepares the merge preview.'}</p>
              </section>
            )}
        </div>
        <aside className="review-side">
          <section className="card">
            <div className="card-head"><h2>Approvals</h2><span className="count">{approvals.length}</span></div>
            {!approvals.length && <p className="muted small">No approvals yet.</p>}
            <ul className="plain approval-list">
              {approvals.map((a) => (
                <li key={a.id} className={`approval ${a.status}`}>
                  <div className="approval-line">
                    <Avatar name={a.approverName} />
                    <span className="approval-who"><strong>{a.approverName}</strong><span className="muted small">{fmtDate(a.at)}</span></span>
                    <span className={`badge ${a.status === 'valid' ? 'ok' : a.status === 'used' ? 'info' : 'warn'}`}>{a.status === 'used' ? 'used for merge' : a.status}</span>
                  </div>
                  <div className="small muted approval-covers">
                    Covers {review.target.name} v{a.leftSeq} + {review.source.name} v{a.rightSeq} (shared start v{a.baseSeq}) · combined text <code>{a.combinedHash.slice(0, 12)}…</code>
                  </div>
                  {a.reason && <div className="small">{a.reason}</div>}
                </li>
              ))}
            </ul>
          </section>
          <section className="card">
            <div className="card-head"><h2>Discussion and history</h2><span className="count">{events.length}</span></div>
            <ul className="plain events">
              {events.map((e) => (
                <li key={e.id} className={e.body ? 'has-body' : ''}>
                  <Avatar name={e.actorName} />
                  <div className="event-body">
                    <div><strong>{e.actorName}</strong> <span className="muted small">{e.action.replace(/_/g, ' ')} · {fmtDate(e.at)}</span></div>
                    {e.body && <div className="event-text">{e.body}</div>}
                  </div>
                </li>
              ))}
            </ul>
            {allowed('review') && (
              <form className="review-comment" onSubmit={(e) => { e.preventDefault(); if (comment.trim()) act(() => api.post(`/reviews/${reviewId}/comments`, { body: comment })).then(() => setComment('')); }}>
                <input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Review comment…" aria-label="Review comment" />
                <button className="btn small" disabled={!comment.trim()}>Comment</button>
              </form>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

// Where the review is: requested -> in review -> approved -> merged.
function Steps({ state }) {
  const at = state === 'changes_requested' ? 1 : STEPS.findIndex(([k]) => k === state);
  return (
    <ol className="review-steps" aria-label="Review progress">
      {STEPS.map(([key, label], i) => {
        const cls = i < at || state === 'merged' ? 'done' : i === at ? (state === 'changes_requested' ? 'current warn' : 'current') : '';
        return (
          <li key={key} className={cls} aria-current={i === at ? 'step' : undefined}>
            <span className="step-dot">{i < at || state === 'merged' ? '✓' : i + 1}</span>
            {i === 1 && state === 'changes_requested' ? 'Changes requested' : label}
          </li>
        );
      })}
    </ol>
  );
}

function PreviewView({ preview, merged, canResolve, onDone, setError }) {
  const [onlyChanges, setOnlyChanges] = useState(true);
  const items = onlyChanges ? preview.items.filter((i) => i.kind !== 'unchanged' || i.moved) : preview.items;
  return (
    <section className="card merge">
      <div className="card-head">
        <h2>Merge preview</h2>
        <span className="muted small">made {fmtDate(preview.createdAt)}</span>
      </div>
      <div className="merge-facts">
        <div className="fact wide">
          <div className="fact-label">Shared starting version used</div>
          <div><strong>v{preview.base.seq}</strong> on {preview.base.branchName} — “{preview.base.note || preview.base.kind}” by {preview.base.authorName}, {fmtDate(preview.base.createdAt)}</div>
        </div>
        <div className="fact">
          <div className="fact-label">Target</div>
          <div><strong>⎇ {preview.targetBranch.name}</strong> at v{preview.left.seq}</div>
        </div>
        <div className="fact">
          <div className="fact-label">Source</div>
          <div><strong>⎇ {preview.sourceBranch.name}</strong> at v{preview.right.seq}</div>
        </div>
      </div>
      {merged ? (
        <div className="banner info">This is the combined text that was approved and merged as v{merged.resultSeq}.</div>
      ) : preview.stale ? (
        <div className="banner warn">This preview is out of date: {preview.staleReasons.join('; ')}. Make a fresh preview; approvals of this one no longer count.</div>
      ) : preview.status !== 'open' ? <div className="banner info">This preview was {preview.status}.</div> : null}
      <div className="merge-toolbar">
        {preview.unresolved ? <span className="badge bad">{preview.unresolved} decision(s) needed before approval</span> : <span className="badge ok">No open conflicts</span>}
        <label className={`toggle-chip${onlyChanges ? ' on-neutral' : ''}`}><input type="checkbox" checked={onlyChanges} onChange={(e) => setOnlyChanges(e.target.checked)} /> show only changes</label>
      </div>
      <table className="table merge-table">
        <thead><tr><th style={{ width: '15%' }}>Clause</th><th>Result</th><th style={{ width: '30%' }}>What happened</th></tr></thead>
        <tbody>
          {items.map((it) => (
            <MergeRow key={it.blockId} it={it} previewId={preview.id} canResolve={canResolve && preview.status === 'open' && !preview.stale} onDone={onDone} setError={setError} />
          ))}
        </tbody>
      </table>
    </section>
  );
}

function MergeRow({ it, previewId, canResolve, onDone, setError }) {
  const [reason, setReason] = useState('');
  const [custom, setCustom] = useState(null);
  const k = KIND[it.kind] || [null, it.kind];
  const result = it.resolution ? it.resolution.block : it.result;
  const resolve = (choice, text) => onDone(api.post(`/previews/${previewId}/resolve`, { blockId: it.blockId, choice, text, reason: reason || undefined }).catch((e) => { setError(e.message); }));
  return (
    <tr className={it.conflict && !it.resolution ? 'needs-decision' : it.resolution ? 'decided' : ''}>
      <td className="small clause-cell">{it.label || '—'}</td>
      <td>
        {it.conflict ? (
          <div className="conflict-grid">
            <div className="wording base"><div className="wording-label">Starting copy</div>{plain(it.base) ?? <em>(not present)</em>}</div>
            <div className="wording target"><div className="wording-label">Target draft</div>{plain(it.left) ?? <em>(deleted)</em>}</div>
            <div className="wording source"><div className="wording-label">Source draft</div>{plain(it.right) ?? <em>(deleted)</em>}</div>
          </div>
        ) : result ? (
          it.base && plain(it.base) !== plain(result) ? <DiffText a={plain(it.base)} b={plain(result)} /> : plain(result)
        ) : <del>{plain(it.base || it.left || it.right)}</del>}
        {it.resolution && (
          <div className="resolution small">
            <strong>Decision:</strong> {it.resolution.choice} by {it.resolution.resolvedBy} — {result ? `“${plain(result)}”` : 'clause removed'}
            {it.resolution.reason && <> · Reason: {it.resolution.reason}</>}
            {it.resolution.openComments?.length > 0 && <> · Open comments kept: {it.resolution.openComments.map((c) => `“${c.body}” (${c.authorName})`).join('; ')}</>}
          </div>
        )}
      </td>
      <td className="small what-cell">
        {k[0] ? <span className={`badge ${k[0]}`}>{k[1]}</span> : <span className="muted">{k[1]}</span>}
        {it.moved && <span className="badge info">moved{it.moved === 'both' ? ' in both (target position kept)' : ` in ${it.moved === 'left' ? 'target' : 'source'}`}</span>}
        {it.reason && <div>{it.reason}</div>}
        {it.openComments?.length > 0 && <div>💬 {it.openComments.length} open comment(s): {it.openComments.map((c) => `“${c.body}”`).join('; ')}</div>}
        {it.conflict && canResolve && (
          <div className="decide">
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (recorded)" aria-label="Reason" />
            <div className="decide-buttons">
              {it.kind === 'deleted_with_comments' ? (
                <>
                  <button className="btn small" onClick={() => resolve('delete')}>Confirm deletion</button>
                  <button className="btn small" onClick={() => resolve('keep')}>Keep clause</button>
                </>
              ) : (
                <>
                  <button className="btn small" onClick={() => resolve('left')}>Use target</button>
                  <button className="btn small" onClick={() => resolve('right')}>Use source</button>
                  <button className="btn small" onClick={() => setCustom(custom === null ? [plain(it.left), plain(it.right)].filter(Boolean).join(' ') : null)}>Write wording…</button>
                </>
              )}
            </div>
            {custom !== null && (
              <div>
                <textarea rows={3} value={custom} onChange={(e) => setCustom(e.target.value)} aria-label="Chosen wording" />
                <button className="btn small primary" disabled={!custom.trim()} onClick={() => resolve('custom', custom)}>Use this wording</button>
              </div>
            )}
          </div>
        )}
      </td>
    </tr>
  );
}

function DiffText({ a, b }) {
  // simple word diff for display
  const aw = a.split(/(\s+)/);
  const bw = b.split(/(\s+)/);
  let i = 0;
  while (i < aw.length && i < bw.length && aw[i] === bw[i]) i++;
  let j = 0;
  while (j < aw.length - i && j < bw.length - i && aw[aw.length - 1 - j] === bw[bw.length - 1 - j]) j++;
  const diff = [[0, aw.slice(0, i).join('')], [-1, aw.slice(i, aw.length - j).join('')], [1, bw.slice(i, bw.length - j).join('')], [0, aw.slice(aw.length - j).join('')]].filter(([, t]) => t);
  return <Diff diff={diff} />;
}
