// AI rewriting of selected words, in the document page's "AI" tab.
//  - Ask: the selected words, what the AI should do, and the case instructions
//    to send along. Only an allowed service can receive case data.
//  - Each suggestion: current and suggested wording, accept / reject / undo, and
//    behind "Details" what was sent and what happened. The server re-checks
//    permission, version, context and cancellation before anything is applied.
//  - Case instructions for the AI: add, correct, delete (kept per case).
// In demo mode, "Demo tools" control how and when the prepared replies arrive.
import { useContext, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { ago, fmtDate } from '../lib/format.js';
import { CitationOpener } from './ReviewTablePanel.jsx';
import { Form, Window } from './Window.jsx';
import WordDiff from './WordDiff.jsx';

const DEFAULT_INSTRUCTION = 'Make this clearer without changing its meaning or any amounts.';
const PAGE = 5; // suggestions shown at first

// Server messages without version numbers.
const words = (s) => (s || '')
  .replace(/ \((input )?v\d+(, now| →) v\d+\)/g, '')
  .replace(/\bPress Retry\b/g, 'Choose Try again')
  .replace(/\bproposal\b/g, 'suggestion');
const short = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);

export default function AiPanel({ branchId, matterId, permissions, draft, setDraft, onAsk, onShowBlock }) {
  const can = (a) => permissions.includes(a);
  const [shown, setShown] = useState(PAGE);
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
      <div className="history-bar">
        <h3>AI rewriting</h3>
        {/* the words selected in the draft must stay selected */}
        {can('ai_request') && !draft && <button type="button" className="btn small" onMouseDown={(e) => e.preventDefault()} onClick={onAsk}>Rewrite selected words</button>}
      </div>
      {draft ? <NewRequest branchId={branchId} draft={draft} items={items} cfg={cfg.data} onDone={() => setDraft(null)} /> : (
        <p className="muted small ai-help">
          {can('ai_request') ? 'Select some words in the draft first. The AI only suggests: nothing changes until you accept.' : 'You can read the suggestions, but not ask for or accept them.'}
          {cfg.data?.mode === 'demo' && ' This is a demo: the replies are prepared in advance.'}
        </p>
      )}
      {reqs.error && <div className="banner bad" role="alert">{reqs.error.message}</div>}
      {reqs.isSuccess && !requests.length && !draft && <p className="muted comment-none">No suggestions yet.</p>}
      {requests.length > 0 && (
        <ul className="plain ai-list">
          {requests.slice(0, shown).map((r) => (
            <Suggestion key={r.id} r={r} demo={cfg.data?.mode === 'demo'} canAsk={can('ai_request')} canApply={can('ai_apply') && can('edit')} onShowBlock={onShowBlock} />
          ))}
        </ul>
      )}
      {requests.length > shown && <button type="button" className="link history-all" onClick={() => setShown(shown + 20)}>Show earlier suggestions</button>}
      <CaseInstructions matterId={matterId} items={items} canManage={can('manage_ai_context')} />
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
  const sent = items.filter((i) => chosen.has(i.id));
  const [service, setService] = useState('demo-local');
  const [scenario, setScenario] = useState('NORMAL');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const demo = cfg?.mode === 'demo';
  const toggle = (id) => { const n = new Set(chosen); if (n.has(id)) n.delete(id); else n.add(id); setPicked(n); };
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post(`/branches/${branchId}/ai-requests`, {
        blockId: draft.blockId, start: draft.passage.start, end: draft.passage.end, selectionText: draft.passage.quote,
        instruction, contextIds: sent.map((i) => i.id), service, scenario,
      });
      await qc.invalidateQueries({ queryKey: ['ai', branchId] }); // the new one is in the list before the form closes
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <form className="ai-new" onSubmit={submit}>
      <blockquote className="quote">{draft.passage.quote}</blockquote>
      <label>What should the AI do?
        <textarea autoFocus rows={2} value={instruction} onChange={(e) => setInstruction(e.target.value)} maxLength={500} required />
      </label>
      {items.length > 0 && (
        <details className="fold">
          <summary>Case instructions <span className="muted">{sent.length} of {items.length} sent along</span></summary>
          <div className="ai-options">
            {items.map((i) => <label key={i.id} className="ai-check"><input type="checkbox" checked={chosen.has(i.id)} onChange={() => toggle(i.id)} /> {i.title}</label>)}
          </div>
        </details>
      )}
      <details className="fold">
        <summary>{demo ? 'AI service and demo tools' : 'AI service'}</summary>
        <div className="ai-options">
          <label>Service
            <select value={service} onChange={(e) => setService(e.target.value)}>
              {(cfg?.services || []).map((s) => <option key={s.name} value={s.name}>{s.name}{s.allowed ? '' : ' (not allowed, will be refused)'}</option>)}
            </select>
          </label>
          {demo && (
            <label>How the demo replies
              <select value={scenario} onChange={(e) => setScenario(e.target.value)}>
                {cfg.scenarios.map((s) => <option key={s.id} value={s.id}>{s.id}: {s.label.split(' — ')[1] || s.label}</option>)}
              </select>
            </label>
          )}
        </div>
      </details>
      <p className="muted small">Only the selected words, your request and the ticked case instructions are sent. Never the rest of the draft.</p>
      {error && <div className="banner bad" role="alert">{error}</div>}
      <div className="comment-actions">
        <button className="btn small primary" disabled={busy || !instruction.trim()}>Ask for a suggestion</button>
        <button type="button" className="btn small" disabled={busy} onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

// ----------------------------------------------------------------- suggestion

// [badge colour, words] for where a request stands.
function standing(r, canApply) {
  const p = r.proposal;
  if (r.state === 'queued' || r.state === 'running') return ['info', 'The AI is working'];
  if (r.state === 'failed') return ['bad', 'Did not work'];
  if (r.state === 'cancelled') return ['', 'Cancelled'];
  if (p?.status === 'accepted') return ['ok', 'Accepted'];
  if (p?.status === 'undone') return ['', 'Accepted, then undone'];
  if (p?.status === 'rejected') return ['', p.unchanged ? 'Closed' : 'Rejected'];
  if (p?.status === 'stale') return ['warn', 'Not applied'];
  if (p && !p.safeToApply) return ['warn', 'Out of date'];
  if (p?.unchanged) return ['', 'No change suggested'];
  return ['warn', canApply ? 'Needs your decision' : 'Waiting for a decision'];
}

function Suggestion({ r, demo, canAsk, canApply, onShowBlock }) {
  const qc = useQueryClient();
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState(null);
  const [more, setMore] = useState(null); // open section: 'details', 'demo' or '' for none
  const act = async (path, after) => {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const out = await api.post(path);
      if (after) setInfo(after(out));
    } catch (err) {
      setError(words(err.message));
    } finally {
      await qc.invalidateQueries({ queryKey: ['ai', r.branchId] }); // the buttons fit the new state before they work again
      setBusy(false);
    }
  };
  const p = r.proposal;
  const [colour, label] = standing(r, canApply);
  const active = r.state === 'queued' || r.state === 'running';
  const pending = p?.status === 'pending';
  const outdated = p && (p.status === 'stale' || (pending && !p.safeToApply));
  const section = more ?? (demo && canAsk && r.waitingForDelivery ? 'demo' : '');
  const button = (text, path, primary = false) => <button type="button" className={`btn small${primary ? ' primary' : ''}`} disabled={busy} onClick={() => act(path)}>{text}</button>;
  const fold = (key, text) => <button type="button" className={`link version-more${section === key ? ' open' : ''}`} aria-expanded={section === key} onClick={() => setMore(section === key ? '' : key)}>{text}</button>;
  return (
    <li className="suggestion" data-testid="ai-request">
      <div className="suggestion-head">
        <span className={`badge ${colour}`}>{label}</span>
        <span className="muted" title={fmtDate(r.createdAt)}>{r.createdByName}, {ago(r.createdAt)}</span>
      </div>
      {active && (
        <>
          <div className="progress" role="progressbar" aria-label="The AI is working" aria-valuemin={0} aria-valuemax={100} aria-valuenow={r.progress}><div style={{ width: `${r.progress}%` }} /></div>
          {r.waitingForDelivery && <p className="muted small">Waiting for the AI service to reply.</p>}
        </>
      )}
      {pending && !p.unchanged ? (
        <div className="proposal">
          <h5>Now</h5>
          <p>{p.oldText}</p>
          <h5>Suggested</h5>
          <p className="new"><WordDiff a={p.oldText} b={p.proposedText} /></p>
          {p.note && <div className="muted small">{p.note}</div>}
        </div>
      ) : (
        <p className="suggestion-words">“{short(p?.status === 'accepted' ? p.proposedText : p?.oldText ?? r.selectionText ?? r.instruction, 140)}”</p>
      )}
      {pending && p.unchanged && <p>The AI has no better wording{p.note ? `: ${p.note}` : ''}.</p>}
      {pending && outdated && <div className="ai-note" role="status">This can no longer be accepted. {words(p.problems.join(' '))}</div>}
      {p?.status === 'stale' && <div className="ai-note">{words(p.statusReason)}</div>}
      {!p && r.statusReason && <p className="muted small">{words(r.statusReason)}</p>}
      {['accepted', 'rejected'].includes(p?.status) && !p.unchanged && (
        <p className="muted small">{p.status === 'accepted' ? `${p.decidedByName} accepted this. The draft has the new wording.` : `${p.decidedByName} rejected this. The draft was not changed.`}</p>
      )}
      {p?.status === 'undone' && <p className="muted small">The draft has the old wording again.</p>}
      {/* a refused suggestion already says why */}
      {error && p?.status !== 'stale' && <div className="banner bad" role="alert">{error}</div>}
      {info && <div className="ai-note info" role="status">{info}</div>}

      <div className="comment-actions">
        {pending && canApply && p.safeToApply && !p.unchanged && button('Accept', `/ai-proposals/${p.id}/accept`, true)}
        {canAsk && outdated && button('Ask again', `/ai-requests/${r.id}/ask-again`, true)}
        {pending && canApply && button(p.unchanged || outdated ? 'Close' : 'Reject', `/ai-proposals/${p.id}/reject`)}
        {p?.status === 'accepted' && canApply && button('Undo', `/ai-proposals/${p.id}/undo`)}
        {canAsk && active && button('Cancel', `/ai-requests/${r.id}/cancel`)}
        {canAsk && ['failed', 'cancelled'].includes(r.state) && button('Try again', `/ai-requests/${r.id}/retry`)}
        <span className="suggestion-folds">{fold('details', 'Details')}{demo && canAsk && fold('demo', 'Demo tools')}</span>
      </div>
      {section === 'details' && <Details r={r} canAsk={canAsk} onShowBlock={onShowBlock} />}
      {section === 'demo' && (
        <div className="version-extra">
          <span className="muted">Only in this demo: send the AI’s reply yourself, also late or twice, to see that the draft stays safe.</span>
          {r.attempts.map((a) => (
            <button key={a.id} type="button" className="btn small" disabled={busy} onClick={() => act(`/ai/attempts/${a.id}/deliver`, (o) => OUTCOME[o.outcome] || o.outcome)}>
              Send the reply for try {a.attemptNo}{a.repliesReceived ? ' again' : ''}
            </button>
          ))}
          {pending && canApply && !p.safeToApply && button('Try to accept anyway', `/ai-proposals/${p.id}/accept`)}
        </div>
      )}
    </li>
  );
}

const OUTCOME = {
  proposal: 'The reply arrived.',
  duplicate: 'The same reply arrived again and was ignored.',
  ignored_old_attempt: 'A late reply from an earlier try was ignored.',
  ignored_cancelled: 'The reply came after the request was cancelled and was ignored. The draft was not changed.',
  ignored_finished: 'The reply came after the request was finished and was ignored.',
  discarded_no_access: 'The reply was thrown away: the person who asked no longer has access to this case.',
  failed: 'The AI service returned an error. The draft was not changed.',
};

// What was asked and sent, what happened since, and feedback.
function Details({ r, canAsk, onShowBlock }) {
  const open = useContext(CitationOpener);
  const [rated, setRated] = useState(false);
  const [asking, setAsking] = useState(false); // the "what was wrong" window is open
  const [note, setNote] = useState('');
  const [error, setError] = useState(null);
  const p = r.proposal;
  const rate = async (body) => { await api.post(`/ai-requests/${r.id}/feedback`, body); setRated(true); setAsking(false); };
  return (
    <div className="version-extra ai-details">
      <div><h5>Request</h5>{r.instruction}</div>
      {p && p.status !== 'pending' && !p.unchanged && <div><h5>Suggested wording</h5><WordDiff a={p.oldText} b={p.proposedText} /></div>}
      <div>
        <h5>Sent to the AI</h5>
        <ul className="plain">
          {r.sources.map((s, i) => (
            <li key={i}>
              {s.type === 'draft' ? <button type="button" className="link" onClick={() => onShowBlock?.(s.blockId)}>The words in the draft</button> : (
                <>
                  {s.label}
                  {s.fileName && <>, from <button type="button" className="link" onClick={() => open?.({ source: { type: 'file', fileId: s.fileId, paragraphIdx: s.paragraphIdx }, sentence: null })}>{s.fileName}{s.paragraphIdx != null ? `, paragraph ${s.paragraphIdx + 1}` : ''}</button></>}
                  {s.state === 'changed' && <span className="badge warn">Corrected since</span>}
                  {s.state === 'deleted' && <span className="badge bad">Deleted since</span>}
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h5>What happened</h5>
        <ul className="plain">
          {r.events.map((e) => <li key={e.id}><span className="muted">{new Date(e.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span> {e.text}</li>)}
          {r.attempts.filter((a) => a.error).map((a) => <li key={a.id}>Try {a.attemptNo}: {words(a.error)}</li>)}
        </ul>
        <p className="muted small">Made for version {r.inputSeq}, with the service {r.service}{r.scenario !== 'NORMAL' && ` (demo: ${r.scenario})`}.</p>
      </div>
      {canAsk && (p || r.state === 'failed') && (rated ? <span role="status">Thank you for your feedback.</span> : (
        <div className="ai-rate">
          Was this helpful?
          <button type="button" className="btn small" onClick={() => rate({ rating: 'up' }).catch((e) => setError(e.message))}>Yes</button>
          <button type="button" className="btn small" onClick={() => { setNote(''); setAsking(true); }}>No</button>
        </div>
      ))}
      {error && <div className="banner bad" role="alert">{error}</div>}
      {asking && (
        <Window title="What was wrong with it?" onClose={() => setAsking(false)}>
          <Form submit="Send feedback" onBack={() => setAsking(false)} onSubmit={() => rate({ rating: 'down', note: note.trim() || undefined })}>
            <label className="pop-field">Your feedback (optional)<textarea autoFocus rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
          </Form>
        </Window>
      )}
    </div>
  );
}

// ---------------------------------------------------------- case instructions

function CaseInstructions({ matterId, items, canManage }) {
  const qc = useQueryClient();
  const open = useContext(CitationOpener);
  const [asking, setAsking] = useState(null); // open window: { what: 'edit' or 'delete', item }
  const close = () => setAsking(null);
  const save = async (fn) => { await fn(); await qc.invalidateQueries({ queryKey: ['ai-context', matterId] }); close(); };
  return (
    <details className="fold ai-context">
      <summary>Case instructions for the AI <span className="muted">{items.length}</span></summary>
      <div className="ai-context-body">
        <p className="muted small">What the AI should know about this case, for example an agreed amount. They stay in this case.</p>
        <ul className="plain">
          {items.map((i) => (
            <li key={i.id} className="ctx-item">
              <strong>{i.title}</strong>
              <p>{i.text}</p>
              {i.source && (
                <p className="small">From <button type="button" className="link" onClick={() => open?.({ source: { type: 'file', fileId: i.source.fileId, paragraphIdx: i.source.paragraphIdx }, sentence: null })}>
                  {i.source.fileName}{i.source.paragraphIdx != null ? `, paragraph ${i.source.paragraphIdx + 1}` : ''}
                </button>{i.source.fileStatus === 'superseded' && <span className="badge warn">Older version of the file</span>}</p>
              )}
              {canManage && (
                <div className="comment-actions">
                  <button type="button" className="btn small" onClick={() => setAsking({ what: 'edit', item: i })}>Correct</button>
                  <button type="button" className="btn small" onClick={() => setAsking({ what: 'delete', item: i })}>Delete</button>
                </div>
              )}
            </li>
          ))}
        </ul>
        {!items.length && <p>None yet.</p>}
        {canManage && <button type="button" className="btn small" onClick={() => setAsking({ what: 'edit' })}>+ Add an instruction</button>}
      </div>
      {asking?.what === 'edit' && (
        <InstructionWindow
          matterId={matterId}
          initial={asking.item}
          onClose={close}
          onSave={(body) => save(() => (asking.item ? api.patch(`/ai-context/${asking.item.id}`, body) : api.post(`/matters/${matterId}/ai-context`, body)))}
        />
      )}
      {asking?.what === 'delete' && (
        <Window title={`Delete “${asking.item.title}”?`} onClose={close}>
          <Form submit="Yes, delete" back="Keep it" focusBack danger onBack={close} onSubmit={() => save(() => api.del(`/ai-context/${asking.item.id}`))}>
            <p>The AI will no longer get this instruction. Waiting suggestions that used it can no longer be accepted.</p>
          </Form>
        </Window>
      )}
    </details>
  );
}

function InstructionWindow({ matterId, initial, onSave, onClose }) {
  const [title, setTitle] = useState(initial?.title || '');
  const [text, setText] = useState(initial?.text || '');
  const [fileId, setFileId] = useState(initial?.source?.fileId || '');
  const [para, setPara] = useState(initial?.source?.paragraphIdx ?? '');
  const tree = useQuery({ queryKey: ['tree', matterId], queryFn: () => api.get(`/matters/${matterId}/tree`) });
  const paras = useQuery({ queryKey: ['paras', fileId], queryFn: () => api.get(`/files/${fileId}/paragraphs`), enabled: !!fileId });
  return (
    <Window title={initial ? 'Correct the instruction' : 'Add an instruction'} onClose={onClose}>
      <Form
        submit={initial ? 'Save' : 'Add'}
        ready={!!title.trim() && !!text.trim()}
        onBack={onClose}
        onSubmit={() => onSave({ title, text, sourceFileId: fileId || null, sourceParagraphIdx: fileId && para !== '' ? Number(para) : null })}
      >
        {initial && <p>Waiting suggestions that used the earlier wording can no longer be accepted.</p>}
        <label className="pop-field">Title<input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="e.g. Agreed liability cap" /></label>
        <label className="pop-field">What the AI should know<textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} maxLength={5000} /></label>
        <label className="pop-field">Which file says so? (optional)
          <select value={fileId} onChange={(e) => { setFileId(e.target.value); setPara(''); }}>
            <option value="">No file</option>
            {(tree.data?.files || []).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
        {fileId && (
          <label className="pop-field">Where in the file?
            <select value={para} onChange={(e) => setPara(e.target.value)}>
              <option value="">The whole file</option>
              {(paras.data?.paragraphs || []).map((p) => <option key={p.idx} value={p.idx}>{p.idx + 1}: {p.text.slice(0, 70)}</option>)}
            </select>
          </label>
        )}
      </Form>
    </Window>
  );
}
