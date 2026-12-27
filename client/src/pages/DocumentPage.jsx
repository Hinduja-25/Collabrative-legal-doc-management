// One editable document in three columns: the case's sources (left, always
// beside the draft), the draft editor with autosave (middle), and comments,
// review table, references and history (right). Citations clicked anywhere open
// the exact source version and sentence in the left column.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs } from '../lib/api.js';
import { fmtDate, ROLE_LABEL } from '../lib/format.js';
import { DocIcon } from '../components/AppChrome.jsx';
import DocEditor from '../editor/DocEditor.jsx';
import { useLiveBranch } from '../editor/useLiveBranch.js';
import { useAuth } from '../lib/auth.jsx';
import { selectionAnchor } from '../editor/commentMarks.js';
import CommentsPanel from '../components/CommentsPanel.jsx';
import ConflictsPanel from '../components/ConflictsPanel.jsx';
import { outboxForDocument, clearOutbox } from '../editor/outbox.js';
import SourcesPane from '../components/SourcesPane.jsx';
import ReviewTablePanel, { CitationOpener } from '../components/ReviewTablePanel.jsx';
import ReferencesPanel from '../components/ReferencesPanel.jsx';
import BlocksView from '../components/BlocksView.jsx';
import HistoryPanel from '../components/HistoryPanel.jsx';
import CompareView from '../components/CompareView.jsx';
import AiPanel from '../components/AiPanel.jsx';

export default function DocumentPage() {
  const { documentId } = useParams();
  const [params, setParams] = useSearchParams();
  const q = useQuery({ queryKey: ['document', documentId], queryFn: () => api.get(`/documents/${documentId}`) });
  if (q.isLoading) return <div className="page">Loading…</div>;
  if (q.error) return <div className="page"><h2>Not found</h2><p className="muted">This document does not exist or you do not have access to it.</p><UnsentWork documentId={documentId} /></div>;
  const { document: doc, matter, role, permissions, branches, originFile } = q.data;
  const branchId = params.get('branch') || doc.mainBranchId;
  const branch = branches.find((b) => b.id === branchId);
  const can = (a) => permissions.includes(a);
  return (
    <div className="page full">
      <header className="doc-head">
        <div className="doc-head-main">
          <Link className="crumb" to={`/cases/${matter.id}`}>← {matter.name}</Link>
          <div className="row doc-head-title">
            <span className="doc-head-icon" aria-hidden="true"><DocIcon /></span>
            <h1 className="doc-page-title">{doc.title}</h1>
          </div>
          <div className="doc-head-meta">
            <span>{matter.client_name}</span>
            {originFile && <ImportReport file={originFile} />}
          </div>
        </div>
        <div className="doc-head-side">
          <label className="draft-pick">
            <span>Draft</span>
            <select value={branchId} onChange={(e) => setParams({ branch: e.target.value })} aria-label="Branch">
              {branches.map((b) => <option key={b.id} value={b.id}>⎇ {b.name}</option>)}
            </select>
          </label>
          <span className="role-chip">Your role: <strong>{ROLE_LABEL[role] || role}</strong></span>
        </div>
      </header>
      <ReviewsStrip documentId={doc.id} branches={branches} mainBranchId={doc.mainBranchId} branchId={branchId} canRequest={can('request_review')} />
      {params.get('compare') ? (
        <CompareView from={params.get('compare').split(',')[0]} to={params.get('compare').split(',')[1]} onBack={() => setParams({ branch: branchId })} />
      ) : params.get('rev') ? (
        <RevisionView revisionId={params.get('rev')} blockId={params.get('block')} sentence={params.get('s')} onBack={() => setParams({ branch: branchId })} />
      ) : branch ? (
        <BranchEditor key={branchId} documentId={doc.id} branchId={branchId} matterId={matter.id} permissions={permissions} originFileId={originFile?.id} canEdit={can('edit')} canComment={can('comment')} canBranch={can('create_branch')} />
      ) : <p className="error">This draft is not available.</p>}
    </div>
  );
}

function ImportReport({ file }) {
  const r = file.import_report;
  if (!r) return null;
  return (
    <details className="import-report">
      <summary>
        Imported from <strong>{file.name}</strong> · Word notes
        {r.notImported?.length ? <span className="badge warn">{r.notImported.length} not kept</span> : null}
      </summary>
      <div className="import-report-pop">
        <div className="two-col">
          <div>
            <h4>Kept</h4>
            <ul>{(r.preserved || []).map((x) => <li key={x}>✔ {x}</li>)}</ul>
          </div>
          <div>
            <h4>Not kept / may differ</h4>
            <ul>{(r.notImported || []).map((x) => <li key={x}>✖ {x}</li>)}</ul>
          </div>
        </div>
        <p className="muted small import-report-note">The original Word file is never changed. Export creates a new .docx from this draft.</p>
      </div>
    </details>
  );
}

const STATUS_TEXT = {
  saved: ['ok', '✔ Saved'],
  saving: ['info', '… Saving'],
  offline: ['warn', '⚠ Offline — changes are kept in this tab and will be sent when you reconnect'],
  denied: ['bad', '✖ Not saved'],
};

function SaveStatus({ state }) {
  if (!state) return null;
  const [kind, text] = STATUS_TEXT[state.status] || ['info', state.status];
  return (
    <span className={`badge ${kind}`} role="status" aria-live="polite" data-testid="save-status">
      {text}
      {state.status !== 'saved' && state.pendingCount ? ` (${state.pendingCount} unsent change${state.pendingCount === 1 ? '' : 's'})` : ''}
    </span>
  );
}

function BranchEditor({ documentId, branchId, matterId, permissions, originFileId, canEdit, canComment, canBranch }) {
  const qc = useQueryClient();
  const editorRef = useRef(null);
  const [state, setState] = useState(null);
  const [side, setSide] = useState('comments');
  const [draft, setDraft] = useState(null);
  const [aiDraft, setAiDraft] = useState(null); // selection to rewrite with AI
  const [activeId, setActiveId] = useState(null);
  const [hint, setHint] = useState(null);
  const [citeTarget, setCiteTarget] = useState(null); // citation shown in the Sources pane
  const [showSources, setShowSources] = useState(() => localStorage.getItem('lw.showSources') !== '0');
  useEffect(() => { localStorage.setItem('lw.showSources', showSources ? '1' : '0'); }, [showSources]);
  const q = useQuery({
    queryKey: ['branch', branchId],
    queryFn: () => api.get(`/branches/${branchId}`),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const cq = useQuery({ queryKey: ['comments', branchId], queryFn: () => api.get(`/branches/${branchId}/comments`) });
  const comments = useMemo(() => cq.data?.comments || [], [cq.data]);
  const [conflicts, setConflicts] = useState([]);
  useEffect(() => { if (q.data) setConflicts(q.data.conflicts || []); }, [q.data]);

  const refreshComments = useCallback(() => qc.invalidateQueries({ queryKey: ['comments', branchId] }), [qc, branchId]);
  const { user } = useAuth();
  const refreshAi = useCallback((msg) => {
    qc.invalidateQueries({ queryKey: ['ai', branchId] });
    if (msg?.context) qc.invalidateQueries({ queryKey: ['ai-context', matterId] });
  }, [qc, branchId, matterId]);
  const live = useLiveBranch(branchId, editorRef, { onComments: refreshComments, onConflicts: () => onConflictsRef.current?.(), onAi: refreshAi });
  const peers = useMemo(() => live.users.filter((p) => p.userId !== user?.id || false), [live.users, user]);
  const onConflicts = useCallback(async () => {
    const r = await api.get(`/branches/${branchId}/conflicts`).catch(() => null);
    if (r) setConflicts(r.conflicts);
  }, [branchId]);
  const onConflictsRef = useRef(onConflicts);
  onConflictsRef.current = onConflicts;
  // Anchors are re-checked on the server whenever a new version is saved.
  const lastSeq = state?.lastSavedSeq;
  useEffect(() => { if (lastSeq != null) refreshComments(); }, [lastSeq, refreshComments]);
  // A new version can make a merged branch mergeable again.
  useEffect(() => { if (lastSeq != null) qc.invalidateQueries({ queryKey: ['doc-reviews', documentId] }); }, [lastSeq, qc, documentId]);

  // Warn before closing the tab while something is not yet confirmed saved.
  useEffect(() => {
    const h = (e) => {
      if (state && state.status !== 'saved') {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [state]);

  const marks = useMemo(() => comments
    .filter((c) => c.status === 'open' && c.anchorState !== 'unresolved')
    .map((c) => ({
      blockId: c.blockId,
      start: c.target === 'passage' && c.anchorState !== 'changed' ? c.start : null,
      end: c.target === 'passage' && c.anchorState !== 'changed' ? c.end : null,
      active: c.id === activeId,
    })), [comments, activeId]);

  // Open a citation beside the draft. Source files: Sources pane, exact version
  // and sentence. This draft's own paragraphs (still present): scroll the editor.
  // Anything else (another draft, a changed or deleted clause): the exact saved
  // version page, via the normal link.
  const openCitation = useCallback((c) => {
    const s = c.source;
    if (s.type === 'file') {
      setShowSources(true);
      setCiteTarget({ fileId: s.fileId, paragraphIdx: s.paragraphIdx, sentence: c.sentence, nonce: Date.now() });
      return true;
    }
    if (s.type === 'draft' && s.branchId === branchId && (s.state === 'valid' || s.state === 'moved')) {
      editorRef.current?.scrollToBlock(s.blockId);
      return true;
    }
    return false;
  }, [branchId]);

  const startComment = () => {
    const a = selectionAnchor(editorRef.current?.root());
    if (!a) { setHint('Click a paragraph or select words in the draft first.'); return; }
    if (a.multi) { setHint('Select words inside one paragraph (or just click the paragraph).'); return; }
    setHint(null);
    editorRef.current?.flush();
    setSide('comments');
    setDraft(a);
  };

  const startAi = () => {
    const a = selectionAnchor(editorRef.current?.root());
    if (!a || a.multi || !a.passage) { setHint('Select the words to rewrite inside one paragraph of the draft first.'); return; }
    if (state?.status !== 'saved') { setHint('Wait until your changes are saved (✔ Saved), then select the words again.'); return; }
    setHint(null);
    setSide('ai');
    setAiDraft(a);
  };

  if (q.isLoading) return <p>Loading draft…</p>;
  if (q.error) return <p className="error">This draft is not available.</p>;
  const { branch, head } = q.data;
  const openCount = comments.filter((c) => c.status === 'open').length;
  return (
    <>
      <div className="doc-bar">
        <div className="doc-bar-status">
          <SaveStatus state={state} />
          {state?.lastSavedSeq != null && <span className="doc-bar-version">Version {state.lastSavedSeq}</span>}
          {!canEdit && <span className="badge">Read only</span>}
          <Presence users={live.users} me={user?.id} />
          {live.lastRemote && <span className="muted small">Last update from {live.lastRemote.by}{live.lastRemote.latencyMs != null ? ` (${live.lastRemote.latencyMs} ms)` : ''}</span>}
        </div>
        <div className="doc-bar-actions">
          {(canComment || (permissions.includes('ai_request') && canEdit)) && (
            <div className="btn-group">
              {canComment && <button className="btn small" onMouseDown={(e) => e.preventDefault()} onClick={startComment}>💬 Comment</button>}
              {permissions.includes('ai_request') && canEdit && (
                <button className="btn small" onMouseDown={(e) => e.preventDefault()} onClick={startAi} title="Ask the AI to rewrite the selected words. You review the proposal before anything changes.">✨ Rewrite with AI</button>
              )}
            </div>
          )}
          <div className="btn-group">
            {canEdit && (
              <button
                className="btn small"
                disabled={state?.status !== 'saved'}
                title={state?.status !== 'saved' ? 'Wait until all changes are saved' : 'Save a named version with a change note'}
                onClick={async () => {
                  const note = window.prompt('Change note for this saved version:');
                  if (!note) return;
                  try {
                    await api.post(`/branches/${branch.id}/checkpoints`, { note });
                    qc.invalidateQueries({ queryKey: ['history', documentId] });
                    setSide('history');
                  } catch (e) { setHint(e.message); }
                }}
              >💾 Save version</button>
            )}
            <a className="btn small" href={`/branches/${branch.id}/export.docx`} onClick={() => editorRef.current?.flush()}>⬇ Export Word (.docx)</a>
          </div>
          <div className="btn-group">
            <label className={`toggle-chip${live.forcedOffline ? ' on' : ''}`} title="Demo: disconnect this tab to type offline, then reconnect">
              <input type="checkbox" checked={live.forcedOffline} onChange={(e) => live.setOffline(e.target.checked)} /> Work offline
            </label>
            <button className="btn small" onClick={() => setShowSources((v) => !v)} aria-pressed={showSources}>{showSources ? 'Hide sources' : 'Show sources'}</button>
          </div>
        </div>
      </div>
      {hint && <div className="banner info">{hint}</div>}
      {state?.status === 'denied' && (
        <div className="banner bad" role="alert">
          <strong>Not saved.</strong> {state.error} The text below is only in this tab. Copy anything you need now.{' '}
          <button className="btn small" onClick={() => editorRef.current?.engine()?.discardLocal()}>Discard my unsent changes</button>
        </div>
      )}
      {state?.error && state.status !== 'denied' && <div className="banner warn">{state.error}</div>}
      <ConflictsPanel conflicts={conflicts} canResolve={canEdit && state?.status !== 'denied'} onResolved={onConflicts} />
      <CitationOpener.Provider value={openCitation}>
        <div className={`doc-3col ${showSources ? '' : 'no-sources'}`}>
          {showSources && (
            <aside className="doc-col sources-col" aria-label="Sources">
              <SourcesPane matterId={matterId} defaultFileId={originFileId} target={citeTarget} onClearTarget={() => setCiteTarget(null)} />
            </aside>
          )}
          <div className="doc-col editor-col">
            <DocEditor
              ref={editorRef}
              branchId={branch.id}
              head={head}
              canEdit={canEdit && state?.status !== 'denied'}
              send={live.send}
              onState={setState}
              onConflicts={onConflicts}
              meta={{ documentId: branch.documentId, title: branch.name }}
              marks={marks}
              peers={peers}
              onFocusBlock={live.focus}
              onBlockClick={(blockId) => {
                const c = comments.find((x) => x.blockId === blockId && x.status === 'open');
                if (c) setActiveId(c.id);
              }}
            />
            <p className="muted small export-note">Word export keeps text, headings, bulleted and numbered lists, bold, italic and Hindi. Fonts, margins and page breaks may differ.</p>
          </div>
          <aside className="doc-col side-col">
            <div className="tabs">
              {[['comments', `Comments (${openCount})`], ['review', 'Review table'], ['references', 'References'], ['ai', 'AI'], ['history', 'History']].map(([key, label]) => (
                <a key={key} href={`#${key}`} className={side === key ? 'active' : ''} onClick={(e) => { e.preventDefault(); setSide(key); }}>{label}</a>
              ))}
            </div>
            {side === 'comments' && (
              <CommentsPanel
                branchId={branch.id}
                comments={comments}
                canComment={canComment}
                draft={draft}
                setDraft={setDraft}
                activeId={activeId}
                onSelect={(c) => { setActiveId(c.id); if (c.anchorState !== 'unresolved') editorRef.current?.scrollToBlock(c.blockId); }}
                onChanged={refreshComments}
              />
            )}
            {side === 'review' && <ReviewTablePanel ctx={{ matterId, permissions }} compact />}
            {side === 'ai' && (
              <AiPanel
                branchId={branch.id}
                matterId={matterId}
                permissions={permissions}
                draft={aiDraft}
                setDraft={setAiDraft}
                onShowBlock={(blockId) => editorRef.current?.scrollToBlock(blockId)}
              />
            )}
            {side === 'history' && <HistoryPanel documentId={documentId} branchId={branch.id} canEdit={canEdit} canBranch={canBranch} lastSeq={state?.lastSavedSeq} />}
            {side === 'references' && (
              <ReferencesPanel
                branchId={branch.id}
                matterId={matterId}
                lastSeq={state?.lastSavedSeq}
                onShowComment={(c) => { setSide('comments'); setActiveId(c.id); if (c.anchorState !== 'unresolved') editorRef.current?.scrollToBlock(c.blockId); }}
              />
            )}
          </aside>
        </div>
      </CitationOpener.Provider>
    </>
  );
}

// Who else has this branch open.
function Presence({ users, me }) {
  const seen = new Map();
  for (const u of users) if (!seen.has(u.userId)) seen.set(u.userId, u);
  const list = [...seen.values()];
  if (!list.length) return null;
  return (
    <span className="presence small" aria-label="Online on this draft">
      <span className="presence-label">Online</span>
      {list.map((u) => (
        <span key={u.userId} className="peer" style={{ '--peer-color': u.color }} title={u.name}>
          <span className="peer-dot" aria-hidden="true" />{u.name.split(' ')[0]}{u.userId === me ? ' (you)' : ''}
        </span>
      ))}
    </span>
  );
}

// One exact saved version, read-only (citations open this, never "the latest").
function RevisionView({ revisionId, blockId, sentence, onBack }) {
  const q = useQuery({ queryKey: ['revision', revisionId], queryFn: () => api.get(`/revisions/${revisionId}`) });
  useEffect(() => {
    if (q.data && blockId) setTimeout(() => document.querySelector(`.revision-view [data-block-id="${CSS.escape(blockId)}"]`)?.scrollIntoView({ block: 'center' }), 50);
  }, [q.data, blockId]);
  if (q.isLoading) return <p>Loading saved version…</p>;
  if (q.error) return <p className="error">This version is not available.</p>;
  const r = q.data.revision;
  return (
    <div>
      <div className="banner info">
        Viewing saved version <strong>v{r.seq}</strong> of “{r.branchName}” by {r.authorName}, {fmtDate(r.createdAt)}
        {r.isHead ? ' (this is the current version)' : ' — the draft has changed since; this view shows the exact cited version'}.{' '}
        <button className="btn small" onClick={onBack}>Back to the live draft</button>
        <a className="btn small" href={`/revisions/${r.id}/export.docx`}>⬇ Export this version (.docx)</a>
      </div>
      <div className="card docx-view revision-view">
        <BlocksView
          content={r.content}
          renderExtra={(b) => (b.blockId === blockId ? <span className="badge info" style={{ marginLeft: 6 }}>cited{sentence ? '' : ' paragraph'}</span> : null)}
        />
      </div>
      <style>{blockId ? `.revision-view [data-block-id="${blockId}"] { background: #fff3bf; }` : ''}</style>
    </div>
  );
}

// Shown when the document can no longer be opened (e.g. access removed while
// offline) but this browser still holds edits that were never saved.
function UnsentWork({ documentId }) {
  const [items, setItems] = useState([]);
  useEffect(() => { outboxForDocument(documentId).then(setItems); }, [documentId]);
  if (!items.length) return null;
  return (
    <div className="banner bad" role="alert">
      <strong>Not saved.</strong> This browser still has changes you made to this document that were never saved,
      because you no longer have access. They exist only here:
      {items.map((it) => (
        <div key={it.branchId} className="card">
          <div className="small muted">Last typed {new Date(it.savedAt).toLocaleString()}</div>
          {(it.editor || []).filter((b) => !(it.server || []).some((s) => s.blockId === b.blockId && JSON.stringify(s.runs) === JSON.stringify(b.runs)))
            .map((b) => <p key={b.blockId}>{b.runs.map((r) => r.text).join('')}</p>)}
          <button className="btn small" onClick={async () => { await clearOutbox(it.branchId); setItems((x) => x.filter((y) => y !== it)); }}>Discard</button>
        </div>
      ))}
    </div>
  );
}

// Review requests of this document + "Request review" for the current branch.
function ReviewsStrip({ documentId, branches, mainBranchId, branchId, canRequest }) {
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['doc-reviews', documentId, branchId], queryFn: () => api.get(`/documents/${documentId}/reviews${qs({ source: branchId })}`) });
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState('');
  const [title, setTitle] = useState('');
  const [error, setError] = useState(null);
  // Only branches this one has something new for ("main" first); the server checks again.
  const nothing = q.data?.nothingToMerge || {};
  const others = branches.filter((b) => b.id !== branchId).sort((a, b) => (b.id === mainBranchId) - (a.id === mainBranchId));
  const targets = others.filter((b) => !nothing[b.id]);
  const upToDate = others[0] && nothing[others[0].id] ? others[0] : null;
  const reviews = (q.data?.reviews || []).filter((r) => r.state !== 'merged').slice(0, 5);
  return (
    <div className="row small reviews-strip">
      {reviews.map((r) => (
        <Link key={r.id} to={`/reviews/${r.id}`} className="review-chip">
          {r.title} <span className={`badge state-${r.state}`}>{r.state.replace('_', ' ')}</span> <span className="muted">{r.source_name} → {r.target_name}</span>
        </Link>
      ))}
      {upToDate && (nothing[upToDate.id] === 'merged'
        ? <span className="badge ok">✔ Already merged into {upToDate.name}</span>
        : <span className="muted">No new changes to merge into {upToDate.name}</span>)}
      {canRequest && !q.isLoading && targets.length > 0 && !open && <button className="btn small" onClick={() => { setOpen(true); setTarget(targets[0].id); }}>⇢ Request review of this branch</button>}
      {open && (
        <form
          className="row"
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            try {
              const r = await api.post(`/documents/${documentId}/reviews`, { sourceBranchId: branchId, targetBranchId: target, title });
              navigate(`/reviews/${r.id}`);
            } catch (err) { setError(err.message); }
          }}
        >
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Review title" aria-label="Review title" required />
          <label>merge into <select value={target} onChange={(e) => setTarget(e.target.value)}>{targets.map((b) => <option key={b.id} value={b.id}>⎇ {b.name}</option>)}</select></label>
          <button className="btn small primary" disabled={!title.trim()}>Request review</button>
          <button type="button" className="btn small" onClick={() => setOpen(false)}>Cancel</button>
          {error && <span className="error">{error}</span>}
        </form>
      )}
    </div>
  );
}
