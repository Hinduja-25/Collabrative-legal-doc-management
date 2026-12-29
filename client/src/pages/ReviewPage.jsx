// One review request. A box at the top says what happens next and who has to do
// it; below are the changes, the comments and the record of approvals.
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { ago, can, fmtDate, fmtUntil } from '../lib/format.js';
import { getSocket } from '../lib/socket.js';
import { Avatar } from '../components/AppChrome.jsx';
import Breadcrumbs from '../components/Breadcrumbs.jsx';
import ReviewChanges, { showDecision } from '../components/ReviewChanges.jsx';
import { STATE_LABEL } from '../components/ReviewsPanel.jsx';
import { Form, Window } from '../components/Window.jsx';

const PERMISSIONS = {
  partner: ['request_review', 'review', 'prepare_merge', 'approve', 'merge'],
  editor: ['request_review', 'review', 'prepare_merge'],
  invited_reviewer: ['review'],
};
const EVENT = {
  created: 'asked for this review',
  submitted: 'sent it for review',
  changes_requested: 'asked for changes',
  comment: 'commented',
  preview_created: 'compared the drafts',
  conflict_resolved: 'decided a wording',
  approved: 'approved the changes',
  approval_superseded: 'made a change, so the approval no longer counts',
  merge_rejected: 'tried to merge, but the approval no longer counted',
  merged: 'merged the changes',
};
const APPROVAL = { valid: ['ok', 'Counts'], used: ['info', 'Used for the merge'], superseded: ['warn', 'No longer counts'] };
const idem = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()));
const draftName = (name) => (name === 'main' ? 'the main draft' : `“${name}”`);
const capital = (s) => s[0].toUpperCase() + s.slice(1); // “The main draft”; a name in quotes stays as it is
// The server's messages in the words of this page. The buttons here say "Compare again".
const words = (s) => s
  .replace(/Create a fresh (merge )?preview/gi, 'Choose “Compare again”')
  .replace(/after this preview was made/g, 'after the drafts were compared')
  .replace(/This preview/g, 'This comparison')
  .replace(/A branch changed/g, 'A draft changed')
  .replace(/Branch (?=“)/g, '')
  .replace(/ \(new version v\d+\)/g, '')
  .replace(/“main”/g, 'the main draft')
  .replace(/^./, (c) => c.toUpperCase());

export default function ReviewPage() {
  const { reviewId } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['review', reviewId], queryFn: () => api.get(`/reviews/${reviewId}`) });
  const matterId = q.data?.review.matterId;
  // Only for the name of the case in the path on top.
  const info = useQuery({ queryKey: ['matter', matterId], queryFn: () => api.get(`/matters/${matterId}`), enabled: !!matterId, retry: false });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(null); // open window: 'changes', 'again' or 'merge'
  const [whole, setWhole] = useState(false); // the whole document instead of only the changes
  const errorRef = useRef(null);
  useEffect(() => { if (error) errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, [error]);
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
    // Load the review again once we are listening: a change made between loading the page
    // and joining (or while the connection was lost) would otherwise not be shown.
    const joined = (r) => { if (r?.ok) qc.invalidateQueries({ queryKey: ['review', reviewId] }); };
    const join = () => { s.emit('branch:join', { branchId: source.id }, joined); s.emit('branch:join', { branchId: target.id }, joined); };
    join();
    s.on('connect', join);
    return () => s.off('connect', join);
  }, [q.data?.review.source.id, q.data?.review.target.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (q.isLoading) {
    return (
      <div className="page wide review-page" role="status" aria-label="Loading the review">
        <div className="skeleton review-sk-title" />
        <div className="skeleton review-sk-next" />
        <div className="skeleton review-sk-body" />
      </div>
    );
  }
  // A dropped connection keeps the page; a refusal from the server (access removed) hides it.
  if (q.error && (q.error.status || !q.data)) {
    const missing = q.error.status === 404;
    return (
      <div className="page wide review-page">
        <Breadcrumbs trail={[['My cases', '/cases'], [missing ? 'Not found' : 'Not loaded']]} />
        <div className="case-missing" role="alert">
          <h1>{missing ? 'Review not found' : 'The review could not be loaded'}</h1>
          <p>{missing ? 'This review does not exist or you do not have access to it.' : q.error.message}</p>
          {missing
            ? <Link className="btn primary" to="/cases">Go to My cases</Link>
            : <button type="button" className="btn" onClick={() => q.refetch()}>Try again</button>}
        </div>
      </div>
    );
  }
  const { review, events, approvals, merges, preview, role } = q.data;
  const allowed = (a) => can(PERMISSIONS[role] || [], a);

  // Sends an action and shows the new state. Throws the server's refusal in plain words.
  const send = async (fn) => {
    try {
      const r = await fn();
      if (r?.review) qc.setQueryData(['review', reviewId], { ...r, role });
      else qc.invalidateQueries({ queryKey: ['review', reviewId] });
    } catch (e) {
      qc.invalidateQueries({ queryKey: ['review', reviewId] });
      throw new Error(words(e.message));
    }
  };
  // The same for a button on the page: the refusal is shown at the top. True when it worked.
  const act = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      await send(fn);
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const from = draftName(review.source.name);
  const into = draftName(review.target.name);
  const merged = merges[0];
  const current = preview && !preview.stale && preview.status === 'open'; // the comparison still matches both drafts
  const approval = approvals.find((a) => a.status === 'valid' && preview && a.previewId === preview.id);
  const openDraft = `/documents/${review.documentId}?branch=${review.source.id}`;
  const openTarget = `/documents/${review.documentId}?branch=${review.target.id}`;
  const compare = () => act(() => api.post(`/reviews/${reviewId}/previews`, {}));
  const next = whatNext();

  function whatNext() {
    const button = (label, onClick) => <button type="button" className="btn primary" disabled={busy} onClick={onClick}>{label}</button>;
    if (merged) {
      return {
        title: 'Finished',
        text: `${merged.mergedByName} merged the changes into ${into}, ${fmtUntil(merged.at)}.`,
        main: <Link className="btn primary" to={openTarget}>Open {into}</Link>,
      };
    }
    if (['draft', 'changes_requested'].includes(review.state)) {
      const asked = review.state === 'changes_requested' && [...events].reverse().find((e) => e.action === 'changes_requested');
      return {
        title: asked ? `${asked.actorName} asked for changes` : 'Not sent for review yet',
        quote: asked?.body,
        text: allowed('request_review') ? `Make your changes in ${from}, then send it for review.` : `Waiting for an editor to change ${from} and send it for review.`,
        main: allowed('request_review') && button(asked ? 'Send for review again' : 'Send for review', () => act(() => api.post(`/reviews/${reviewId}/submit`, {}))),
        side: allowed('request_review') && <Link className="btn" to={openDraft}>Open the draft</Link>,
      };
    }
    if (!current) {
      return {
        title: preview ? 'The drafts have changed' : 'Compare the drafts first',
        text: preview
          ? `Someone edited a draft after the last comparison${approvals.some((a) => a.previewId === preview.id) ? ', so the earlier approval no longer counts' : ''}. ${allowed('prepare_merge') ? 'Compare them again to continue.' : 'An editor or partner has to compare them again.'}`
          : allowed('prepare_merge') ? `This shows what ${from} would change in ${into}. Nothing is changed yet.` : 'Waiting for an editor or partner to compare the drafts.',
        main: allowed('prepare_merge') && button(preview ? 'Compare again' : 'Compare the drafts', compare),
      };
    }
    if (preview.unresolved) {
      const n = preview.unresolved;
      return {
        title: n === 1 ? 'One place needs a decision' : `${n} places need a decision`,
        text: allowed('prepare_merge') ? 'Choose the wording to use. After that, a partner can approve.' : 'Waiting for an editor or partner to choose the wording.',
        main: button('Show me where', () => { setWhole(false); showDecision(); }),
      };
    }
    if (!approval || review.state !== 'approved') {
      return {
        title: allowed('approve') ? 'Ready for your approval' : 'Waiting for a partner to approve',
        text: allowed('approve') ? 'Read the changes below. Approve them if you agree with every one.' : 'Only a partner in this case can approve and merge.',
        main: allowed('approve') && button('Approve the changes', () => act(() => api.post(`/reviews/${reviewId}/approve`, { previewId: preview.id }, { headers: { 'Idempotency-Key': idem() } }))),
      };
    }
    return {
      title: `Approved by ${approval.approverName}`,
      text: allowed('merge') ? `Merge to put the approved changes into ${into}.` : `Waiting for a partner to merge the changes into ${into}.`,
      main: allowed('merge') && button(`Merge into ${into}`, () => setAsking('merge')),
    };
  }

  return (
    <div className="page wide review-page">
      <header className="review-head">
        <Breadcrumbs trail={[['My cases', '/cases'], [info.data?.matter.name || 'Case', `/cases/${review.matterId}/team`], ['Review requests', `/cases/${review.matterId}/reviews`], [review.title]]} />
        <div className="review-title-row">
          <h1 className="review-title">{review.title}</h1>
          <span className={`badge state-${review.state}`}>{STATE_LABEL[review.state]}</span>
        </div>
        <p className="muted">
          {review.createdByName} wants to put the changes from <Link to={openDraft}>{from}</Link> into <Link to={openTarget}>{into}</Link> of <strong>{review.documentTitle}</strong>. Asked <time dateTime={review.createdAt} title={fmtDate(review.createdAt)}>{ago(review.createdAt)}</time>.
        </p>
        {review.description && <p className="review-desc">{review.description}</p>}
      </header>

      {error && <div ref={errorRef} className="banner bad" role="alert">{error}</div>}

      <section className={`review-next${merged || (current && approval) ? ' good' : ''}`} aria-labelledby="review-next-title">
        <Steps done={[!['draft', 'changes_requested'].includes(review.state), !!merged || !!(current && !preview.unresolved), !!merged || (!!approval && review.state === 'approved'), !!merged]} />
        <div className="review-next-body" aria-live="polite">
          <div>
            <h2 id="review-next-title">{next.title}</h2>
            {next.quote && <blockquote>{next.quote}</blockquote>}
            <p>{next.text}</p>
          </div>
          <div className="review-next-actions">
            {next.side}
            {allowed('review') && ['in_review', 'approved'].includes(review.state) && <button type="button" className="btn" disabled={busy} onClick={() => setAsking('changes')}>Ask for changes</button>}
            {merged && <a className="btn" href={`/revisions/${merged.resultRevisionId}/export.docx`}>Download as Word</a>}
            {!merged && approval && <a className="btn" href={`/previews/${preview.id}/export.docx`}>Download as Word</a>}
            {next.main}
          </div>
        </div>
      </section>

      <div className="review-layout">
        <div className="review-main">
          {preview ? (
            <>
              {!merged && !current && <div className="banner warn">This is the earlier comparison. {words(preview.staleReasons.join('; '))}{preview.staleReasons.length > 0 && '.'}</div>}
              <ReviewChanges key={preview.id} preview={preview} from={from} into={into} canDecide={allowed('prepare_merge') && !!current && !merged} act={act} whole={whole} onWhole={setWhole} />
            </>
          ) : (
            <div className="files-empty"><strong>The changes appear here after the drafts are compared.</strong></div>
          )}
          {/* Also possible while changes are being made, or to start the decisions over. */}
          {allowed('prepare_merge') && !merged && (current || ['draft', 'changes_requested'].includes(review.state)) && (
            <button type="button" className="link" disabled={busy} onClick={current && (approval || preview.items.some((i) => i.resolution)) ? () => setAsking('again') : compare}>{preview ? 'Compare again' : 'Compare the drafts'}</button>
          )}
        </div>
        <aside className="review-side">
          <Comments events={events} canComment={allowed('review')} onSend={(body) => send(() => api.post(`/reviews/${reviewId}/comments`, { body }))} />
          <Record review={review} approvals={approvals} preview={preview} merged={merged} />
        </aside>
      </div>

      {asking === 'changes' && <AskChanges onClose={() => setAsking(null)} onSend={(body) => send(() => api.post(`/reviews/${reviewId}/request-changes`, { body }))} />}
      {asking === 'again' && (
        <Window title="Compare the drafts again?" onClose={() => setAsking(null)}>
          <Form submit="Yes, compare again" onBack={() => setAsking(null)} onSubmit={async () => { await send(() => api.post(`/reviews/${reviewId}/previews`, {})); setAsking(null); }}>
            <p className="people-warning">The decisions made below{approval && ' and the approval'} will have to be made again.</p>
          </Form>
        </Window>
      )}
      {asking === 'merge' && (
        <Window title={`Merge into ${into}?`} onClose={() => setAsking(null)}>
          <Form
            submit="Yes, merge"
            onBack={() => setAsking(null)}
            onSubmit={async () => { await send(() => api.post(`/reviews/${reviewId}/merge`, { approvalId: approval?.id || '' })); setAsking(null); }}
          >
            <p>The approved changes become part of {into}, and everyone in the case sees them. This finishes the review.</p>
          </Form>
        </Window>
      )}
    </div>
  );
}

// Send -> compare -> approve -> merge.
function Steps({ done }) {
  const now = done.indexOf(false);
  return (
    <ol className="review-steps" aria-label="Progress">
      {['Send for review', 'Compare', 'Approve', 'Merge'].map((label, i) => {
        const past = now === -1 || i < now;
        return (
          <li key={label} className={past ? 'done' : i === now ? 'current' : ''} aria-current={i === now ? 'step' : undefined}>
            <span className="step-dot" aria-hidden="true">{past ? '✓' : i + 1}</span>{label}
          </li>
        );
      })}
    </ol>
  );
}

function AskChanges({ onClose, onSend }) {
  const [body, setBody] = useState('');
  return (
    <Window title="Ask for changes" onClose={onClose}>
      <Form submit="Ask for changes" ready={!!body.trim()} onBack={onClose} onSubmit={async () => { await onSend(body.trim()); onClose(); }}>
        <label className="pop-field">What needs to change?<textarea rows={4} autoFocus maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} /></label>
      </Form>
    </Window>
  );
}

function Comments({ events, canComment, onSend }) {
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // Asking for a review also sends it, so that is one line.
  const shown = events.filter((e, i) => !(e.action === 'submitted' && events[i - 1]?.action === 'created'));
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try { await onSend(body.trim()); setBody(''); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <section className="review-talk">
      <h2>Comments and history</h2>
      <ul className="plain review-events">
        {shown.map((e) => (
          <li key={e.id}>
            <Avatar name={e.actorName} />
            <div>
              <strong>{e.actorName}</strong> {EVENT[e.action] || e.action.replace(/_/g, ' ')}{' '}
              <time dateTime={e.at} title={fmtDate(e.at)}>{ago(e.at)}</time>
              {e.body && <p>{['merge_rejected', 'approval_superseded'].includes(e.action) ? words(e.body) : e.body}</p>}
            </div>
          </li>
        ))}
      </ul>
      {canComment && (
        <form className="review-comment" onSubmit={submit}>
          <textarea rows={2} maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write a comment" aria-label="Write a comment" />
          {error && <div className="banner bad" role="alert">{error}</div>}
          <button className="btn" disabled={busy || !body.trim()}>Add comment</button>
        </form>
      )}
    </section>
  );
}

// Exactly which versions were compared and approved. Rarely needed, so folded away.
function Record({ review, approvals, preview, merged }) {
  if (!preview && !approvals.length) return null;
  return (
    <details className="fold review-record">
      <summary>Approvals and versions {approvals.length > 0 && <span className="muted">{approvals.length}</span>}</summary>
      <div>
        {!approvals.length && <p className="muted">No approvals yet.</p>}
        {approvals.map((a) => {
          const [colour, label] = APPROVAL[a.status] || ['', a.status];
          return (
            <div key={a.id} className="review-approval">
              <strong>{a.approverName}</strong> <span className={`badge ${colour}`}>{label}</span>
              <div className="muted small">{fmtUntil(a.at)}</div>
              {a.reason && <div className="small">{words(a.reason)}</div>}
              <div className="muted small">Approved {draftName(review.target.name)} version {a.leftSeq} with {draftName(review.source.name)} version {a.rightSeq}, both started from version {a.baseSeq}. Text code <code>{a.combinedHash.slice(0, 12)}</code></div>
            </div>
          );
        })}
        {preview && (
          <dl>
            <dt>{capital(draftName(review.target.name))}</dt><dd>Version {preview.left.seq}</dd>
            <dt>{capital(draftName(review.source.name))}</dt><dd>Version {preview.right.seq}</dd>
            <dt>Shared starting version</dt><dd>Version {preview.base.seq} of {draftName(preview.base.branchName)}, by {preview.base.authorName}, {fmtUntil(preview.base.createdAt)}{preview.base.note && `: “${preview.base.note}”`}</dd>
            <dt>Compared</dt><dd>{fmtUntil(preview.createdAt)}</dd>
            {merged && <><dt>Merged as</dt><dd>Version {merged.resultSeq} of {draftName(review.target.name)}, which records both drafts</dd></>}
          </dl>
        )}
      </div>
    </details>
  );
}
