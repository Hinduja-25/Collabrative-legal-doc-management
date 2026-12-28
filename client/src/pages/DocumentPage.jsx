// One editable document. The draft is the page: a sheet with autosave. Beside it,
// a side panel (comments, review table, references, AI, history) that can be
// closed, and the case's sources, opened on request or by clicking a citation
// (which shows the exact source version and sentence).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs } from '../lib/api.js';
import { draftName, fmtDate, ROLE_LABEL } from '../lib/format.js';
import { BackButton, BookIcon, CommentIcon, PanelIcon, SparkIcon, initials } from '../components/AppChrome.jsx';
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
import PanelResizer from '../components/PanelResizer.jsx';
import CompareView from '../components/CompareView.jsx';
import { Form, Window } from '../components/Window.jsx';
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
  const pickBranch = (id) => setParams({ branch: id });
  // Back to the panel it was opened from; a citation opens a version from another one.
  const back = <BackButton to={`/documents/${documentId}${qs({ branch: branchId })}`} state={params.get('block') ? null : { panel: 'history' }}>Back to the draft</BackButton>;
  const head = { doc, matter, role, branches, branchId, originFile, onPickBranch: pickBranch };
  if (branch && !params.get('compare') && !params.get('rev')) {
    return (
      <div className="doc-page">
        <BranchEditor key={branchId} head={head} documentId={doc.id} branchId={branchId} matterId={matter.id} permissions={permissions} originFileId={originFile?.id} canEdit={can('edit')} canComment={can('comment')} canBranch={can('create_branch')} />
      </div>
    );
  }
  return (
    <div className="doc-page">
      <DocHeader {...head} />
      <div className="doc-scroll">
        {(params.get('compare') || params.get('rev')) && <div className="version-back">{back}</div>}
        {params.get('compare') ? (
          <CompareView from={params.get('compare').split(',')[0]} to={params.get('compare').split(',')[1]} />
        ) : params.get('rev') ? (
          <RevisionView revisionId={params.get('rev')} blockId={params.get('block')} sentence={params.get('s')} />
        ) : <p className="error">This draft is not available.</p>}
      </div>
    </div>
  );
}

// Closes a menu or popover on Escape or a click outside it.
function useDismiss(ref, active, onClose) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!active) return undefined;
    const down = (e) => { if (!ref.current?.contains(e.target)) closeRef.current(); };
    const key = (e) => { if (e.key === 'Escape') closeRef.current(); };
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('keydown', key);
    };
  }, [ref, active]);
}

// One compact bar: where you are, which draft, whether it is saved, and the actions.
function DocHeader({ doc, matter, role, branches, branchId, originFile, onPickBranch, branchTool = null, status = null, actions = null, menu = null }) {
  return (
    <header className="doc-head">
      <div className="doc-head-main">
        <Link className="crumb" to={`/cases/${matter.id}`} title={`${matter.name} · ${matter.client_name}`}>← Back to workspace</Link>
        <h1 className="doc-page-title" title={doc.title}>{doc.title}</h1>
      </div>
      <label className="draft-pick">
        <span>Draft</span>
        <select value={branchId} onChange={(e) => onPickBranch(e.target.value)} aria-label="Branch">
          {branches.map((b) => <option key={b.id} value={b.id}>⎇ {b.name}</option>)}
        </select>
      </label>
      {branchTool}
      {status && <div className="doc-head-status">{status}</div>}
      <div className="doc-head-actions">
        {actions}
        <MoreMenu>
          {menu}
          {originFile && <ImportReport file={originFile} />}
          <div className="more-note">Your role: <strong>{ROLE_LABEL[role] || role}</strong></div>
        </MoreMenu>
      </div>
    </header>
  );
}

function MoreMenu({ children }) {
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  useDismiss(ref, open, () => setOpen(false));
  return (
    <div className="popover-anchor" ref={ref}>
      <button type="button" className="btn small more-btn" aria-label="More" title="More" aria-expanded={open} onClick={() => setOpen(!open)}>⋯</button>
      {open && <div className="popover more-menu">{children}</div>}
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
  offline: ['warn', '⚠ Offline', 'Changes are kept in this tab and will be sent when you reconnect'],
  denied: ['bad', '✖ Not saved'],
};

function SaveStatus({ state }) {
  if (!state) return null;
  const [kind, text, title] = STATUS_TEXT[state.status] || ['info', state.status];
  return (
    <span className={`badge ${kind}`} title={title} role="status" aria-live="polite" data-testid="save-status">
      {text}
      {state.status !== 'saved' && state.pendingCount ? ` (${state.pendingCount} unsent change${state.pendingCount === 1 ? '' : 's'})` : ''}
    </span>
  );
}

// Sends the latest typing now and waits (up to 5 s) until the server has it.
async function sendTyping(engine) {
  const until = Date.now() + 5000;
  while (engine?.status() === 'saving' && Date.now() < until) {
    engine.flush(); // does nothing while a save is on its way
    await new Promise((r) => { setTimeout(r, 50); });
  }
}

function BranchEditor({ head: headInfo, documentId, branchId, matterId, permissions, originFileId, canEdit, canComment, canBranch }) {
  const qc = useQueryClient();
  const editorRef = useRef(null);
  const [state, setState] = useState(null);
  const [side, setSide] = useState(useLocation().state?.panel || 'comments');
  const [draft, setDraft] = useState(null);
  const [aiDraft, setAiDraft] = useState(null); // selection to rewrite with AI
  const [activeId, setActiveId] = useState(null);
  const [hint, setHint] = useState(null);
  const [naming, setNaming] = useState(false); // the "Save this version" window is open
  const [citeTarget, setCiteTarget] = useState(null); // citation shown in the Sources pane
  const [showSources, setShowSources] = useState(() => localStorage.getItem('lw.doc.sources') === '1');
  useEffect(() => { localStorage.setItem('lw.doc.sources', showSources ? '1' : '0'); }, [showSources]);
  const [showPanel, setShowPanel] = useState(() => localStorage.getItem('lw.doc.panel') !== '0');
  useEffect(() => { localStorage.setItem('lw.doc.panel', showPanel ? '1' : '0'); }, [showPanel]);
  const openPanel = (tab) => { setSide(tab); setShowPanel(true); };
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
  // Anchors are re-checked on the server on every save.
  const savedKey = state?.savedKey;
  useEffect(() => { if (savedKey) refreshComments(); }, [savedKey, refreshComments]);
  // New text can make a merged branch mergeable again.
  useEffect(() => { if (savedKey) qc.invalidateQueries({ queryKey: ['doc-reviews', documentId] }); }, [savedKey, qc, documentId]);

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
    openPanel('comments');
    setDraft(a);
  };

  const startAi = () => {
    const a = selectionAnchor(editorRef.current?.root());
    if (!a || a.multi || !a.passage) { setHint('Select the words to rewrite inside one paragraph of the draft first.'); return; }
    if (state?.status !== 'saved') { setHint('Wait until your changes are saved (✔ Saved), then select the words again.'); return; }
    setHint(null);
    openPanel('ai');
    setAiDraft(a);
  };

  // Ctrl+S (Cmd+S on a Mac): send the latest typing now, then "Save version".
  const saveVersionRef = useRef(null);
  useEffect(() => {
    let busy = false;
    const onKey = async (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 's') return;
      e.preventDefault(); // not the browser's "Save page"
      if (busy || e.repeat || !canEdit) return;
      busy = true;
      try {
        const engine = editorRef.current?.engine();
        await sendTyping(engine);
        if (!engine || engine.destroyed) return;
        if (engine.status() === 'saved') saveVersionRef.current?.();
        else setHint('Your changes have not reached the server yet. Save the version when you see ✔ Saved.');
      } finally { busy = false; }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canEdit]);

  if (q.isLoading || q.error) {
    return (
      <>
        <DocHeader {...headInfo} />
        <div className="doc-scroll">{q.error ? <p className="error">This draft is not available.</p> : <p>Loading draft…</p>}</div>
      </>
    );
  }
  const { branch, head } = q.data;
  const openCount = comments.filter((c) => c.status === 'open').length;
  const canAi = permissions.includes('ai_request') && canEdit;
  const saveVersion = () => setNaming(true);
  saveVersionRef.current = saveVersion;
  // Keep the words selected in the draft while a tool button is pressed.
  const keepSelection = (e) => e.preventDefault();
  const tools = (
    <>
      {(canComment || canAi) && (
        <div className="tool-group">
          {canComment && <button type="button" className="tool" title="Comment on the selected words or paragraph" aria-label="Comment" onMouseDown={keepSelection} onClick={startComment}><CommentIcon /><span className="tool-label">Comment</span></button>}
          {canAi && <button type="button" className="tool" title="Ask the AI to rewrite the selected words. You review the proposal before anything changes." aria-label="Rewrite with AI" onMouseDown={keepSelection} onClick={startAi}><SparkIcon /><span className="tool-label">Rewrite with AI</span></button>}
        </div>
      )}
      <div className="tool-group tool-views">
        <button type="button" className={`tool${showSources ? ' active' : ''}`} title={showSources ? 'Hide sources' : 'Show the case sources beside the draft'} aria-label="Sources" aria-pressed={showSources} onClick={() => setShowSources((v) => !v)}><BookIcon /><span className="tool-label">Sources</span></button>
        <button type="button" className={`tool${showPanel ? ' active' : ''}`} title={showPanel ? 'Hide the side panel' : 'Show comments, AI and history'} aria-label="Side panel" aria-pressed={showPanel} onClick={() => setShowPanel((v) => !v)}><PanelIcon />{!showPanel && openCount > 0 && <span className="count">{openCount}</span>}</button>
      </div>
    </>
  );
  const notices = (
    <div className="doc-notices">
      {hint && <div className="banner info">{hint} <button type="button" className="link small" onClick={() => setHint(null)}>Dismiss</button></div>}
      {state?.status === 'denied' && (
        <div className="banner bad" role="alert">
          <strong>Not saved.</strong> {state.error} The text below is only in this tab. Copy anything you need now.{' '}
          <button className="btn small" onClick={() => editorRef.current?.engine()?.discardLocal()}>Discard my unsent changes</button>
        </div>
      )}
      {state?.error && state.status !== 'denied' && <div className="banner warn">{state.error}</div>}
      <ConflictsPanel conflicts={conflicts} canResolve={canEdit && state?.status !== 'denied'} onResolved={onConflicts} />
    </div>
  );
  const offlineToggle = (label) => (
    <label className={`toggle-chip${live.forcedOffline ? ' on' : ''}`} title="Demo: disconnect this tab to type offline, then reconnect">
      <input type="checkbox" checked={live.forcedOffline} onChange={(e) => live.setOffline(e.target.checked)} /> {label}
    </label>
  );
  return (
    <>
      <DocHeader
        {...headInfo}
        branchTool={canBranch && <NewBranch documentId={documentId} from={branch.name} getEngine={() => editorRef.current?.engine()} onCreated={headInfo.onPickBranch} />}
        status={(
          <>
            <SaveStatus state={state} />
            {state?.lastSavedSeq != null && (
              <span
                className="doc-version"
                title={state.working ? `Your edits are saved. They become version ${state.lastSavedSeq} when you click Save version, or by themselves after a break of 5 minutes.` : undefined}
              >{state.working ? `Working copy (v${state.lastSavedSeq})` : `Version ${state.lastSavedSeq}`}</span>
            )}
            {!canEdit && <span className="badge">Read only</span>}
            {live.forcedOffline && offlineToggle('Work offline')}
            <Presence users={live.users} me={user?.id} />
          </>
        )}
        actions={(
          <>
            <ReviewRequest documentId={documentId} branches={headInfo.branches} mainBranchId={headInfo.doc.mainBranchId} branchId={branchId} canRequest={permissions.includes('request_review')} />
            {canEdit && (
              <button
                className="btn small primary"
                disabled={state?.status !== 'saved'}
                title={state?.status !== 'saved' ? 'Wait until all changes are saved' : 'Save a named version with a change note (Ctrl+S)'}
                onClick={saveVersion}
              >Save version</button>
            )}
          </>
        )}
        menu={(
          <>
            <a className="more-item" href={`/branches/${branch.id}/export.docx`} onClick={() => editorRef.current?.flush()}>⬇ Export Word (.docx)</a>
            <p className="more-hint">Keeps text, headings, lists, bold, italic and Hindi. Fonts, margins and page breaks may differ.</p>
            {canEdit && offlineToggle('Work offline')}
            {live.lastRemote && <div className="more-note">Last update from {live.lastRemote.by}{live.lastRemote.latencyMs != null ? ` (${live.lastRemote.latencyMs} ms)` : ''}</div>}
          </>
        )}
      />
      <OpenReviews documentId={documentId} branchId={branchId} />
      <CitationOpener.Provider value={openCitation}>
        <div className="doc-work">
          {showSources && (
            <aside className="doc-col sources-col" aria-label="Sources">
              <SourcesPane matterId={matterId} defaultFileId={originFileId} target={citeTarget} onClearTarget={() => setCiteTarget(null)} canImport={canEdit} />
            </aside>
          )}
          {showSources && <PanelResizer panel="sources" />}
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
              tools={tools}
              notices={notices}
              onBlockClick={(blockId) => {
                const c = comments.find((x) => x.blockId === blockId && x.status === 'open');
                if (!c) return;
                setActiveId(c.id);
                if (!showPanel) openPanel('comments');
              }}
            />
          </div>
          {showPanel && <PanelResizer panel="side" />}
          <aside className="doc-col side-col" aria-label="Side panel" hidden={!showPanel}>
            <div className="tabs">
              {[['comments', openCount ? `Comments (${openCount})` : 'Comments'], ['review', 'Review table'], ['references', 'References'], ['ai', 'AI'], ['history', 'History']].map(([key, label]) => (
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
                onAdd={startComment}
                onSelect={(c) => { setActiveId(c.id); if (c.anchorState !== 'unresolved') editorRef.current?.scrollToBlock(c.blockId); }}
                onChanged={refreshComments}
              />
            )}
            {side === 'review' && <ReviewTablePanel ctx={{ matterId, permissions }} firstFileId={originFileId} />}
            {side === 'ai' && (
              <AiPanel
                branchId={branch.id}
                matterId={matterId}
                permissions={permissions}
                draft={aiDraft}
                setDraft={setAiDraft}
                onAsk={startAi}
                onShowBlock={(blockId) => editorRef.current?.scrollToBlock(blockId)}
              />
            )}
            {side === 'history' && <HistoryPanel documentId={documentId} branchId={branch.id} branchName={branch.name} canEdit={canEdit} canBranch={canBranch} savedKey={savedKey} />}
            {side === 'references' && (
              <ReferencesPanel
                branchId={branch.id}
                canRead={permissions.includes('correct_finding')}
                matterId={matterId}
                savedKey={savedKey}
                onShowComment={(c) => { setSide('comments'); setActiveId(c.id); if (c.anchorState !== 'unresolved') editorRef.current?.scrollToBlock(c.blockId); }}
              />
            )}
          </aside>
        </div>
      </CitationOpener.Provider>
      {naming && (
        <SaveVersion
          branchId={branch.id}
          onClose={() => setNaming(false)}
          onSaved={() => {
            setNaming(false);
            qc.invalidateQueries({ queryKey: ['history', documentId] });
            openPanel('history');
          }}
        />
      )}
    </>
  );
}

function SaveVersion({ branchId, onClose, onSaved }) {
  const [note, setNote] = useState('');
  return (
    <Window title="Save this version" onClose={onClose}>
      <Form
        submit="Save version"
        ready={!!note.trim()}
        onBack={onClose}
        onSubmit={async () => { await api.post(`/branches/${branchId}/checkpoints`, { note: note.trim() }); onSaved(); }}
      >
        <p>You can open this version, or bring it back, from the History panel at any time.</p>
        <label className="pop-field">What did you change?<input autoFocus value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Raised the liability cap" /></label>
      </Form>
    </Window>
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
      {list.map((u) => {
        const name = `${u.name}${u.userId === me ? ' (you)' : ''}`;
        return <span key={u.userId} className="peer" style={{ '--peer-color': u.color }} title={`${name} is on this draft`} role="img" aria-label={name}>{initials(u.name)}</span>;
      })}
    </span>
  );
}

// One exact saved version, read-only (citations open this, never "the latest").
function RevisionView({ revisionId, blockId, sentence }) {
  const q = useQuery({ queryKey: ['revision', revisionId], queryFn: () => api.get(`/revisions/${revisionId}`) });
  useEffect(() => {
    if (q.data && blockId) setTimeout(() => document.querySelector(`.revision-view [data-block-id="${CSS.escape(blockId)}"]`)?.scrollIntoView({ block: 'center' }), 50);
  }, [q.data, blockId]);
  if (q.isLoading) return <p className="muted" role="status">Loading the version…</p>;
  if (q.error) return <p className="error">This version is not available.</p>;
  const r = q.data.revision;
  return (
    <div>
      <div className="version-head">
        <div>
          <h2 className="version-title">Version {r.seq}</h2>
          <p className="muted">{draftName(r.branchName)}, {r.authorName}, {fmtDate(r.createdAt)}</p>
          <p>
            {r.working ? 'These changes are not saved as a version yet, so this text can still change.'
              : r.isHead ? 'This is the current text of the draft.'
                : 'This is an earlier text, exactly as it was. The draft has changed since.'}
          </p>
        </div>
        <a className="btn" href={`/revisions/${r.id}/export.docx`}>Download as Word</a>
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

// Review requests of this document, and the branches this one has nothing new for.
function useDocReviews(documentId, branchId) {
  return useQuery({ queryKey: ['doc-reviews', documentId, branchId], queryFn: () => api.get(`/documents/${documentId}/reviews${qs({ source: branchId })}`) });
}

function OpenReviews({ documentId, branchId }) {
  const q = useDocReviews(documentId, branchId);
  const reviews = (q.data?.reviews || []).filter((r) => r.state !== 'merged').slice(0, 5);
  if (!reviews.length) return null;
  return (
    <div className="reviews-strip small">
      <span className="muted">Open reviews</span>
      {reviews.map((r) => (
        <Link key={r.id} to={`/reviews/${r.id}`} className="review-chip">
          {r.title} <span className={`badge state-${r.state}`}>{r.state.replace('_', ' ')}</span> <span className="muted">{r.source_name} → {r.target_name}</span>
        </Link>
      ))}
    </div>
  );
}

// "Request review" for the current branch, or why there is nothing to merge.
// New branch from the draft exactly as it is on the screen, working copy included.
function NewBranch({ documentId, from, getEngine, onCreated }) {
  const qc = useQueryClient();
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useDismiss(ref, open, () => setOpen(false));
  const create = async (e) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const engine = getEngine();
      await sendTyping(engine);
      if (engine?.status() !== 'saved') throw new Error('Your changes have not reached the server yet. Try again when you see ✔ Saved.');
      const r = await api.post(`/revisions/${engine.head.id}/branches`, { name: name.trim() });
      await qc.invalidateQueries({ queryKey: ['document', documentId] }); // the draft list must have it before it opens
      onCreated(r.branchId);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <div className="popover-anchor new-branch" ref={ref}>
      <button type="button" className="btn small" aria-expanded={open} title="Create a separate draft from the current text" onClick={() => { setOpen(!open); setName(''); setError(null); }}>+ New branch</button>
      {open && (
        <form className="popover review-form" onSubmit={create}>
          <strong>New branch from {from}</strong>
          <p className="muted small">Starts with the text you see now, including edits not yet saved as a version. Changes there do not affect {from} until you merge.</p>
          <label>Branch name<input autoFocus maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. liability-cap-change" aria-label="Branch name" required /></label>
          {error && <div className="error small" role="alert">{error}</div>}
          <div className="row">
            <button className="btn small primary" disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create branch'}</button>
            <button type="button" className="btn small" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}

function ReviewRequest({ documentId, branches, mainBranchId, branchId, canRequest }) {
  const navigate = useNavigate();
  const q = useDocReviews(documentId, branchId);
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState('');
  const [title, setTitle] = useState('');
  const [error, setError] = useState(null);
  useDismiss(ref, open, () => setOpen(false));
  // Only branches this one has something new for ("main" first); the server checks again.
  const nothing = q.data?.nothingToMerge || {};
  const others = branches.filter((b) => b.id !== branchId).sort((a, b) => (b.id === mainBranchId) - (a.id === mainBranchId));
  const targets = others.filter((b) => !nothing[b.id]);
  const upToDate = others[0] && nothing[others[0].id] ? others[0] : null;
  return (
    <>
      {upToDate && (nothing[upToDate.id] === 'merged'
        ? <span className="badge ok merge-state">✔ Already merged into {upToDate.name}</span>
        : <span className="muted small merge-state">No new changes to merge into {upToDate.name}</span>)}
      {canRequest && !q.isLoading && targets.length > 0 && (
        <div className="popover-anchor" ref={ref}>
          <button type="button" className="btn small" aria-expanded={open} title="Request review of this branch" onClick={() => { setOpen(!open); setTarget(targets[0].id); setError(null); }}>⇢ Request review</button>
          {open && (
            <form
              className="popover review-form"
              onSubmit={async (e) => {
                e.preventDefault();
                setError(null);
                try {
                  const r = await api.post(`/documents/${documentId}/reviews`, { sourceBranchId: branchId, targetBranchId: target, title });
                  navigate(`/reviews/${r.id}`);
                } catch (err) { setError(err.message); }
              }}
            >
              <strong>Request review of this branch</strong>
              <label>Title<input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Raise the liability cap" aria-label="Review title" required /></label>
              <label>Merge into<select value={target} onChange={(e) => setTarget(e.target.value)}>{targets.map((b) => <option key={b.id} value={b.id}>⎇ {b.name}</option>)}</select></label>
              {error && <div className="error small">{error}</div>}
              <div className="row">
                <button className="btn small primary" disabled={!title.trim()}>Request review</button>
                <button type="button" className="btn small" onClick={() => setOpen(false)}>Cancel</button>
              </div>
            </form>
          )}
        </div>
      )}
    </>
  );
}
