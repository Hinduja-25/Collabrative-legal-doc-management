// One review request: state, review comments, merge preview (with the shared
// starting version used), conflict decisions, approval history and merge.
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { can, fmtDate } from '../lib/format.js';
import { getSocket } from '../lib/socket.js';
import { Diff } from '../components/CompareView.jsx';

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
const plain = (b) => (b ? (b.runs || []).map((r) => r.text).join('') : null);
const idem = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()));

export default function ReviewPage() {
  const { reviewId } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['review', reviewId], queryFn: () => api.get(`/api/reviews/${reviewId}`) });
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
      <Link to={`/documents/${review.documentId}?branch=${review.source.id}`}>← {review.documentTitle}</Link>
      <h1>{review.title} <span className={`badge state-${review.state}`}>{STATE_LABEL[review.state]}</span></h1>
      <p className="muted">
        Merge <strong>⎇ {review.source.name}</strong> into <strong>⎇ {review.target.name}</strong> · requested by {review.createdByName} {fmtDate(review.createdAt)}
      </p>
      {review.description && <p>{review.description}</p>}
      {error && <div className="banner bad" role="alert">{error}</div>}

      <div className="row">
        {allowed('request_review') && ['draft', 'changes_requested'].includes(review.state) && (
          <button className="btn" disabled={busy} onClick={() => act(() => api.post(`/api/reviews/${reviewId}/submit`, {}))}>Submit for review</button>
        )}
        {allowed('review') && ['in_review', 'approved'].includes(review.state) && (
          <button className="btn" disabled={busy} onClick={() => {
            const body = window.prompt('What needs to change?');
            if (body) act(() => api.post(`/api/reviews/${reviewId}/request-changes`, { body }));
          }}>Request changes</button>
        )}
        {allowed('prepare_merge') && review.state !== 'merged' && (
          <button className="btn" disabled={busy} onClick={() => act(() => api.post(`/api/reviews/${reviewId}/previews`, {}))}>
            {preview ? 'Make a fresh merge preview' : 'Prepare merge preview'}
          </button>
        )}
        {allowed('approve') && preview && !preview.stale && preview.status === 'open' && !preview.unresolved && !validApproval && ['in_review', 'approved'].includes(review.state) && (
          <button className="btn primary" disabled={busy} onClick={() => act(() => api.post(`/api/reviews/${reviewId}/approve`, { previewId: preview.id }, { headers: { 'Idempotency-Key': idem() } }))}>
            ✔ Approve this combined text
          </button>
        )}
        {allowed('merge') && validApproval && review.state === 'approved' && (
          <button className="btn primary" disabled={busy} onClick={() => act(() => api.post(`/api/reviews/${reviewId}/merge`, { approvalId: validApproval.id }))}>
            ⇢ Merge into {review.target.name}
          </button>
        )}
        {merged && <a className="btn" href={`/api/revisions/${merged.resultRevisionId}/export.docx`}>⬇ Export approved merged version v{merged.resultSeq} (.docx)</a>}
        {!merged && validApproval && <a className="btn" href={`/api/previews/${preview.id}/export.docx`}>⬇ Export approved text (.docx)</a>}
      </div>
      {!allowed('approve') && review.state !== 'merged' && <p className="muted small">Only a partner with current access to this case can approve and merge.</p>}

      {merged && (
        <div className="banner ok">
          Merged by {merged.mergedByName} {fmtDate(merged.at)} as version v{merged.resultSeq} (records both drafts as parents; shared starting version v{merged.baseSeq}).{' '}
          <Link to={`/documents/${review.documentId}?branch=${review.target.id}`}>Open {review.target.name}</Link>
        </div>
      )}

      {preview && <PreviewView preview={preview} canResolve={allowed('prepare_merge') && review.state !== 'merged'} onDone={(r) => act(async () => r)} setError={setError} />}

      <div className="two-col">
        <section className="card">
          <h3>Approvals</h3>
          {!approvals.length && <p className="muted small">No approvals yet.</p>}
          <ul className="plain">
            {approvals.map((a) => (
              <li key={a.id} className={`approval ${a.status}`}>
                <span className={`badge ${a.status === 'valid' ? 'ok' : a.status === 'used' ? 'info' : 'warn'}`}>{a.status === 'used' ? 'used for merge' : a.status}</span>{' '}
                {a.approverName} · {fmtDate(a.at)}
                <div className="small muted">
                  Covers {review.target.name} v{a.leftSeq} + {review.source.name} v{a.rightSeq} (shared start v{a.baseSeq}) · combined text {a.combinedHash.slice(0, 12)}…
                </div>
                {a.reason && <div className="small">{a.reason}</div>}
              </li>
            ))}
          </ul>
        </section>
        <section className="card">
          <h3>Review discussion and history</h3>
          <ul className="plain events">
            {events.map((e) => (
              <li key={e.id}>
                <strong>{e.actorName}</strong> <span className="muted small">{e.action.replace(/_/g, ' ')} · {fmtDate(e.at)}</span>
                {e.body && <div>{e.body}</div>}
              </li>
            ))}
          </ul>
          {allowed('review') && (
            <form className="row" onSubmit={(e) => { e.preventDefault(); if (comment.trim()) act(() => api.post(`/api/reviews/${reviewId}/comments`, { body: comment })).then(() => setComment('')); }}>
              <input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Review comment…" aria-label="Review comment" style={{ flex: 1 }} />
              <button className="btn small" disabled={!comment.trim()}>Comment</button>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}

function PreviewView({ preview, canResolve, onDone, setError }) {
  const [onlyChanges, setOnlyChanges] = useState(true);
  const items = onlyChanges ? preview.items.filter((i) => i.kind !== 'unchanged' || i.moved) : preview.items;
  return (
    <section className="card merge">
      <h3>Merge preview <span className="muted small">made {fmtDate(preview.createdAt)}</span></h3>
      <p className="small">
        <strong>Shared starting version used:</strong> v{preview.base.seq} on {preview.base.branchName} — “{preview.base.note || preview.base.kind}” by {preview.base.authorName}, {fmtDate(preview.base.createdAt)}.<br />
        Target <strong>{preview.targetBranch.name}</strong> at v{preview.left.seq} · Source <strong>{preview.sourceBranch.name}</strong> at v{preview.right.seq}
      </p>
      {preview.stale && (
        <div className="banner warn">This preview is out of date: {preview.staleReasons.join('; ')}. Make a fresh preview; approvals of this one no longer count.</div>
      )}
      {preview.status !== 'open' && !preview.stale && <div className="banner info">This preview was {preview.status}.</div>}
      <p className="small">
        {preview.unresolved ? <span className="badge bad">{preview.unresolved} decision(s) needed before approval</span> : <span className="badge ok">No open conflicts</span>}{' '}
        <label><input type="checkbox" checked={onlyChanges} onChange={(e) => setOnlyChanges(e.target.checked)} /> show only changes</label>
      </p>
      <table className="table">
        <thead><tr><th style={{ width: '16%' }}>Clause</th><th>Result</th><th style={{ width: '30%' }}>What happened</th></tr></thead>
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
  const resolve = (choice, text) => onDone(api.post(`/api/previews/${previewId}/resolve`, { blockId: it.blockId, choice, text, reason: reason || undefined }).catch((e) => { setError(e.message); }));
  return (
    <tr className={it.conflict && !it.resolution ? 'needs-decision' : ''}>
      <td className="small">{it.label || '—'}</td>
      <td>
        {it.conflict ? (
          <div className="two-col">
            <div><div className="small muted">Starting copy</div>{plain(it.base) ?? <em>(not present)</em>}</div>
            <div />
            <div><div className="small muted">Target draft</div>{plain(it.left) ?? <em>(deleted)</em>}</div>
            <div><div className="small muted">Source draft</div>{plain(it.right) ?? <em>(deleted)</em>}</div>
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
      <td className="small">
        {k[0] ? <span className={`badge ${k[0]}`}>{k[1]}</span> : <span className="muted">{k[1]}</span>}
        {it.moved && <span className="badge info">moved{it.moved === 'both' ? ' in both (target position kept)' : ` in ${it.moved === 'left' ? 'target' : 'source'}`}</span>}
        {it.reason && <div>{it.reason}</div>}
        {it.openComments?.length > 0 && <div>💬 {it.openComments.length} open comment(s): {it.openComments.map((c) => `“${c.body}”`).join('; ')}</div>}
        {it.conflict && canResolve && (
          <div className="decide">
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (recorded)" aria-label="Reason" />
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
