// AI rewrite of selected text (Task 5), shown in the document page's "AI" tab.
//  - New request: the selected words, an instruction, the case instructions
//    to use, the service (only allowed ones can receive case data) and, in
//    demo mode, how the demo service should reply (cases from ai_cases.json).
//  - Each request: state, progress, sources, old vs proposed text, and
//    accept / reject / undo / cancel / retry / feedback. The server re-checks
//    permission, version, context and cancellation before anything is applied.
//  - Case instructions for the AI: add, correct, delete (kept per case).
import { useContext, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { fmtDate } from '../lib/format.js';
import { CitationOpener } from './ReviewTablePanel.jsx';

const DEFAULT_INSTRUCTION = 'Make this clearer without changing its meaning or any amounts.';

const STATE = {
  queued: ['info', 'Queued'],
  running: ['info', 'Running'],
  failed: ['bad', 'Failed'],
  waiting_for_review: ['warn', 'Waiting for review'],
  completed: ['ok', 'Completed'],
  cancelled: ['', 'Cancelled'],
};

export default function AiPanel({ branchId, matterId, permissions, draft, setDraft, onShowBlock }) {
  const can = (a) => permissions.includes(a);
  const cfg = useQuery({ queryKey: ['ai-config'], queryFn: () => api.get('/ai/config'), staleTime: Infinity });
  const reqs = useQuery({
    queryKey: ['ai', branchId],
    queryFn: () => api.get(`/branches/${branchId}/ai-requests`),
    // Live updates come over the socket ("ai:changed"); polling is only a fallback while something runs.
    refetchInterval: (q) => (q.state.data?.requests || []).some((r) => ['queued', 'running'].includes(r.state)) ? 1500 : false,
  });
  const ctx = useQuery({ queryKey: ['ai-context', matterId], queryFn: () => api.get(`/matters/${matterId}/ai-context`) });
  const requests = reqs.data?.requests || [];
  const items = ctx.data?.items || [];
  return (
    <div className="ai-panel">
      {cfg.data?.mode === 'demo' && (
        <p className="muted small">Demo mode: replies are prepared (no model, no API key). The checks before anything is applied are real.</p>
      )}
      {draft ? (
        <NewRequest branchId={branchId} draft={draft} items={items} cfg={cfg.data} onDone={() => setDraft(null)} />
      ) : can('ai_request') ? (
        <p className="muted small">Select words inside one paragraph of the draft and press <b>✨ Rewrite with AI</b>.</p>
      ) : (
        <p className="muted small">Your role can see AI suggestions but cannot ask for or apply them.</p>
      )}
      <h4>Requests on this draft ({requests.length})</h4>
      {!requests.length && <p className="muted small">No AI requests yet.</p>}
      {requests.map((r) => (
        <RequestCard key={r.id} r={r} cfg={cfg.data} canAsk={can('ai_request')} canApply={can('ai_apply') && can('edit')} onShowBlock={onShowBlock} />
      ))}
      <ContextSection matterId={matterId} items={items} canManage={can('manage_ai_context')} />
    </div>
  );
}

// ---------------------------------------------------------------- new request

function NewRequest({ branchId, draft, items, cfg, onDone }) {
  const qc = useQueryClient();
  const [instruction, setInstruction] = useState(DEFAULT_INSTRUCTION);
  // null = every case instruction (also ones that finish loading after the form opened)
  const [picked, setPicked] = useState(null);
  const chosen = picked ?? new Set(items.map((i) => i.id));
  const [service, setService] = useState('demo-local');
  const [scenario, setScenario] = useState('NORMAL');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const toggle = (id) => { const n = new Set(chosen); if (n.has(id)) n.delete(id); else n.add(id); setPicked(n); };
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post(`/branches/${branchId}/ai-requests`, {
        blockId: draft.blockId, start: draft.passage.start, end: draft.passage.end, selectionText: draft.passage.quote,
        instruction, contextIds: [...chosen].filter((id) => items.some((i) => i.id === id)), service, scenario,
      });
      qc.invalidateQueries({ queryKey: ['ai', branchId] });
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="card ai-new" onSubmit={submit}>
      <h4>✨ Rewrite selected text</h4>
      <blockquote className="quote">{draft.passage.quote}</blockquote>
      <label>Instruction
        <textarea rows={2} value={instruction} onChange={(e) => setInstruction(e.target.value)} maxLength={500} required />
      </label>
      <fieldset>
        <legend className="small">Case instructions to send (this case only)</legend>
        {!items.length && <p className="muted small">None. Add some under “Case instructions for AI” below.</p>}
        {items.map((i) => (
          <label key={i.id} className="small check">
            <input type="checkbox" checked={chosen.has(i.id)} onChange={() => toggle(i.id)} /> {i.title} <span className="muted">v{i.version}</span>
          </label>
        ))}
      </fieldset>
      <div className="row">
        <label className="small">Service
          <select value={service} onChange={(e) => setService(e.target.value)}>
            {(cfg?.services || []).map((s) => <option key={s.name} value={s.name}>{s.name}{s.allowed ? '' : ' (not allowed — will be blocked)'}</option>)}
          </select>
        </label>
        {cfg?.mode === 'demo' && (
          <label className="small">Demo reply behaviour
            <select value={scenario} onChange={(e) => setScenario(e.target.value)}>
              {cfg.scenarios.map((s) => <option key={s.id} value={s.id}>{s.id} — {s.label.split(' — ')[1] || s.label}</option>)}
            </select>
          </label>
        )}
      </div>
      <p className="muted small">Sent: only the selected words, the instruction and the ticked case instructions. Never the rest of the draft.</p>
      {error && <div className="banner bad" role="alert">{error}</div>}
      <div className="row">
        <button className="btn small primary" disabled={busy || !instruction.trim()}>Send request</button>
        <button type="button" className="btn small" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

// --------------------------------------------------------------- request card

function RequestCard({ r, cfg, canAsk, canApply, onShowBlock }) {
  const qc = useQueryClient();
  const open = useContext(CitationOpener);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState(null);
  const act = async (fn, after) => {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const out = await fn();
      if (after) setInfo(after(out));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
      qc.invalidateQueries({ queryKey: ['ai', r.branchId] });
    }
  };
  const [kind, label] = STATE[r.state] || ['', r.state];
  const p = r.proposal;
  const active = ['queued', 'running'].includes(r.state);
  return (
    <div className={`card ai-card state-${r.state}`} data-testid="ai-request">
      <div className="row space">
        <span>
          <span className={`badge ${kind}`}>{label}</span>
          {r.currentAttemptNo > 1 && <span className="badge">attempt {r.currentAttemptNo}</span>}
          {r.scenario !== 'NORMAL' && <span className="badge" title="Demo reply behaviour">{r.scenario}</span>}
        </span>
        <span className="muted small">{fmtDate(r.createdAt)}</span>
      </div>
      {active && (
        <div className="progress" title={`${r.progress}%`}>
          <div style={{ width: `${r.progress}%` }} />
          <span className="small">{r.waitingForDelivery ? `${r.progress}% — waiting for the service to reply` : `${r.progress}%`}</span>
        </div>
      )}
      <div className="small muted">By {r.createdByName} on ⎇ {r.branchName}, made for version v{r.inputSeq} · service {r.service}</div>
      <div className="small"><b>Instruction:</b> {r.instruction}</div>
      <div className="small"><b>Sources:</b>
        <ul className="plain sources-list">
          {r.sources.map((s, i) => (
            <li key={i}>
              {s.type === 'draft' ? (
                <button type="button" className="link" onClick={() => onShowBlock?.(s.blockId)}>📄 {s.label}</button>
              ) : (
                <>
                  📌 {s.label} <span className="muted">v{s.version}</span>
                  {s.fileName && (
                    <> — <button type="button" className="link" onClick={() => open?.({ source: { type: 'file', fileId: s.fileId, paragraphIdx: s.paragraphIdx }, sentence: null })}>
                      {s.fileName}{s.paragraphIdx != null ? ` ¶${s.paragraphIdx + 1}` : ''}
                    </button></>
                  )}
                  {s.state === 'changed' && <span className="badge warn">corrected since</span>}
                  {s.state === 'deleted' && <span className="badge bad">deleted since</span>}
                </>
              )}
            </li>
          ))}
        </ul>
      </div>

      {p ? (
        <div className="proposal">
          <div className="two-col">
            <div><div className="small muted">Current text (when asked)</div><div className="old">{p.oldText}</div></div>
            <div><div className="small muted">Proposed{p.attemptNo > 1 ? ` (attempt ${p.attemptNo})` : ''}</div><div className="new">{p.unchanged ? <em>No change suggested — {p.note || 'nothing to simplify'}.</em> : <WordDiff a={p.oldText} b={p.proposedText} />}</div></div>
          </div>
          {p.note && !p.unchanged && <div className="muted small">{p.note}</div>}
          {p.status === 'pending' && !p.safeToApply && (
            <div className="banner warn small" role="status"><b>Out of date — accepting will not apply it.</b> {p.problems.join(' ')}</div>
          )}
          {p.status === 'stale' && <div className="banner warn small"><b>Not applied.</b> {p.statusReason}</div>}
          {p.status === 'accepted' && <div className="banner ok small">Accepted by {p.decidedByName} — saved as version v{p.appliedSeq}.</div>}
          {p.status === 'undone' && <div className="banner info small">Accepted as v{p.appliedSeq}, then undone in v{p.undoSeq}.</div>}
          {p.status === 'rejected' && <div className="banner info small">Rejected by {p.decidedByName}. The draft was not changed.</div>}
        </div>
      ) : (
        r.statusReason && <div className={`banner ${r.state === 'failed' ? 'bad' : 'info'} small`}>{r.statusReason}</div>
      )}
      {error && <div className="banner bad small" role="alert">{error}</div>}
      {info && <div className="banner ok small">{info}</div>}

      <div className="row wrap">
        {p?.status === 'pending' && canApply && p.safeToApply && !p.unchanged && (
          <button className="btn small primary" disabled={busy} onClick={() => act(() => api.post(`/ai-proposals/${p.id}/accept`), (o) => `Saved as version v${o.seq}.`)}>✔ Accept</button>
        )}
        {p?.status === 'pending' && canApply && !p.safeToApply && (
          <button className="btn small" disabled={busy} title="The server re-checks and refuses an out-of-date proposal" onClick={() => act(() => api.post(`/ai-proposals/${p.id}/accept`))}>Try to accept anyway</button>
        )}
        {p?.status === 'pending' && canApply && <button className="btn small" disabled={busy} onClick={() => act(() => api.post(`/ai-proposals/${p.id}/reject`))}>✖ Reject</button>}
        {p?.status === 'accepted' && canApply && (
          <button className="btn small" disabled={busy} onClick={() => act(() => api.post(`/ai-proposals/${p.id}/undo`), (o) => `Undone — saved as version v${o.seq}.`)}>↶ Undo</button>
        )}
        {canAsk && ((p && (p.status === 'stale' || (p.status === 'pending' && !p.safeToApply)))) && (
          <button className="btn small" disabled={busy} onClick={() => act(() => api.post(`/ai-requests/${r.id}/ask-again`))}>↻ Ask again on the current text</button>
        )}
        {canAsk && active && <button className="btn small" disabled={busy} onClick={() => act(() => api.post(`/ai-requests/${r.id}/cancel`))}>Cancel</button>}
        {canAsk && ['failed', 'cancelled'].includes(r.state) && (
          <button className="btn small" disabled={busy} onClick={() => act(() => api.post(`/ai-requests/${r.id}/retry`))}>↻ Retry</button>
        )}
        {canAsk && (p || r.state === 'failed') && (
          <>
            <button className="btn small" title="Good suggestion" disabled={busy} onClick={() => act(() => api.post(`/ai-requests/${r.id}/feedback`, { rating: 'up' }), () => 'Thanks — feedback saved.')}>👍</button>
            <button className="btn small" title="Poor suggestion" disabled={busy} onClick={() => {
              const note = window.prompt('What was wrong with it? (optional)') ?? undefined;
              act(() => api.post(`/ai-requests/${r.id}/feedback`, { rating: 'down', note: note || undefined }), () => 'Thanks — feedback saved.');
            }}>👎</button>
          </>
        )}
      </div>

      {cfg?.mode === 'demo' && (
        <details className="demo-controls" open={r.waitingForDelivery}>
          <summary className="small">Demo service controls</summary>
          <p className="muted small">Simulates the AI service sending a reply for an attempt — also late, after a cancel or retry, or twice.</p>
          <div className="row wrap">
            {r.attempts.map((a) => (
              <button key={a.id} className="btn small" disabled={busy} onClick={() => act(() => api.post(`/ai/attempts/${a.id}/deliver`), (o) => OUTCOME[o.outcome] || o.outcome)}>
                ⇢ Deliver reply for attempt {a.attemptNo}{a.repliesReceived ? ' again' : ''}
              </button>
            ))}
          </div>
        </details>
      )}
      <details>
        <summary className="small">Attempts and history ({r.events.length})</summary>
        <ul className="plain small">
          {r.attempts.map((a) => (
            <li key={a.id}>Attempt {a.attemptNo}: {a.state}{a.error ? ` — ${a.error}` : ''}{a.repliesReceived ? ` · ${a.repliesReceived} repl${a.repliesReceived === 1 ? 'y' : 'ies'} received` : ''}</li>
          ))}
        </ul>
        <ul className="plain small events">
          {r.events.map((e) => <li key={e.id}><span className="muted">{fmtDate(e.at)}</span> {e.text}</li>)}
        </ul>
      </details>
    </div>
  );
}

const OUTCOME = {
  proposal: 'Reply delivered — the proposal is ready for review.',
  duplicate: 'Same reply delivered again — ignored, no second proposal.',
  ignored_old_attempt: 'Late reply from an old attempt — ignored.',
  ignored_cancelled: 'Reply arrived after cancel — ignored. The draft was not changed.',
  ignored_finished: 'Reply arrived after the request finished — ignored.',
  discarded_no_access: 'Reply discarded: the person who asked no longer has access to this case.',
  failed: 'The service returned an error. The draft was not changed.',
};

/** Word-level difference: removed words struck through, added words highlighted. */
function WordDiff({ a, b }) {
  const parts = useMemo(() => {
    const x = a.split(/(\s+)/);
    const y = b.split(/(\s+)/);
    const dp = Array.from({ length: x.length + 1 }, () => new Array(y.length + 1).fill(0));
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const out = [];
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      // removed words first, then the words that replace them
      if (i < x.length && j < y.length && x[i] === y[j]) { out.push(['=', x[i]]); i++; j++; } else if (i < x.length && (j >= y.length || dp[i + 1][j] >= dp[i][j + 1])) { out.push(['-', x[i]]); i++; } else { out.push(['+', y[j]]); j++; }
    }
    return out;
  }, [a, b]);
  return <span>{parts.map(([op, t], k) => (op === '=' ? <span key={k}>{t}</span> : op === '+' ? <ins key={k}>{t}</ins> : <del key={k}>{t}</del>))}</span>;
}

// ---------------------------------------------------------- case instructions

function ContextSection({ matterId, items, canManage }) {
  const qc = useQueryClient();
  const open = useContext(CitationOpener);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['ai-context', matterId] });
  const run = async (fn) => {
    setError(null);
    try { await fn(); refresh(); return true; } catch (e) { setError(e.message); return false; }
  };
  return (
    <details className="ai-context" open>
      <summary><h4 style={{ display: 'inline' }}>Case instructions for AI ({items.length})</h4></summary>
      <p className="muted small">Kept in this case only. Correcting or deleting one makes waiting proposals that used it out of date.</p>
      {error && <div className="banner bad small">{error}</div>}
      {items.map((i) => (
        <div key={i.id} className="card ctx-item">
          {editing === i.id ? (
            <ContextForm matterId={matterId} initial={i} onCancel={() => setEditing(null)} onSave={async (body) => { if (await run(() => api.patch(`/ai-context/${i.id}`, body))) setEditing(null); }} />
          ) : (
            <>
              <div className="row space"><b>{i.title}</b><span className="muted small">v{i.version} · {i.updatedByName || ''}</span></div>
              <div className="small">{i.text}</div>
              {i.source && (
                <div className="small muted">Source:{' '}
                  <button type="button" className="link" onClick={() => open?.({ source: { type: 'file', fileId: i.source.fileId, paragraphIdx: i.source.paragraphIdx }, sentence: null })}>
                    {i.source.fileName}{i.source.paragraphIdx != null ? ` ¶${i.source.paragraphIdx + 1}` : ''}
                  </button>
                  {i.source.fileStatus === 'superseded' && <span className="badge warn">Older version</span>}
                </div>
              )}
              {canManage && (
                <div className="row">
                  <button className="btn small" onClick={() => setEditing(i.id)}>Correct</button>
                  <button className="btn small" onClick={() => { if (window.confirm(`Delete “${i.title}”?`)) run(() => api.del(`/ai-context/${i.id}`)); }}>Delete</button>
                </div>
              )}
            </>
          )}
        </div>
      ))}
      {canManage && (adding
        ? <div className="card"><ContextForm matterId={matterId} onCancel={() => setAdding(false)} onSave={async (body) => { if (await run(() => api.post(`/matters/${matterId}/ai-context`, body))) setAdding(false); }} /></div>
        : <button className="btn small" onClick={() => setAdding(true)}>+ Add case instruction</button>)}
    </details>
  );
}

function ContextForm({ matterId, initial, onSave, onCancel }) {
  const [title, setTitle] = useState(initial?.title || '');
  const [text, setText] = useState(initial?.text || '');
  const [fileId, setFileId] = useState(initial?.source?.fileId || '');
  const [para, setPara] = useState(initial?.source?.paragraphIdx ?? '');
  const tree = useQuery({ queryKey: ['tree', matterId], queryFn: () => api.get(`/matters/${matterId}/tree`) });
  const paras = useQuery({ queryKey: ['paras', fileId], queryFn: () => api.get(`/files/${fileId}/paragraphs`), enabled: !!fileId });
  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      onSave({ title, text, sourceFileId: fileId || null, sourceParagraphIdx: fileId && para !== '' ? Number(para) : null });
    }}>
      <label className="small">Title <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required /></label>
      <label className="small">Instruction <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} maxLength={5000} required /></label>
      <label className="small">Source file (optional)
        <select value={fileId} onChange={(e) => { setFileId(e.target.value); setPara(''); }}>
          <option value="">— none —</option>
          {(tree.data?.files || []).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
      </label>
      {fileId && (
        <label className="small">Paragraph
          <select value={para} onChange={(e) => setPara(e.target.value)}>
            <option value="">— whole file —</option>
            {(paras.data?.paragraphs || []).map((p) => <option key={p.idx} value={p.idx}>¶{p.idx + 1}: {p.text.slice(0, 70)}</option>)}
          </select>
        </label>
      )}
      <div className="row">
        <button className="btn small primary" disabled={!title.trim() || !text.trim()}>{initial ? 'Save correction' : 'Add'}</button>
        <button type="button" className="btn small" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
