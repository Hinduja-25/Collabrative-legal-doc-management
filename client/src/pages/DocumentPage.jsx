// One editable document. The draft is the page: a sheet with autosave. Beside it,
// a side panel (comments, review table, references, AI, history) that can be
// closed, and the case's sources, opened on request or by clicking a citation
// (which shows the exact source version and sentence).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs } from '../lib/api.js';
import { draftName, fmtDate, ROLE_LABEL } from '../lib/format.js';
import Breadcrumbs from '../components/Breadcrumbs.jsx';
import { BackButton, BookIcon, CommentIcon, PanelIcon, SparkIcon, initials } from '../components/AppChrome.jsx';
import DocEditor from '../editor/DocEditor.jsx';
import { useLiveBranch } from '../editor/useLiveBranch.js';
import { useAuth } from '../lib/auth.jsx';
import { useDismiss } from '../lib/useDismiss.js';
import { selectionAnchor } from '../editor/commentMarks.js';
import CommentsPanel from '../components/CommentsPanel.jsx';
import ConflictsPanel from '../components/ConflictsPanel.jsx';
import { outboxForDocument, clearOutbox } from '../editor/outbox.js';
import { STATE_LABEL, isOpen } from '../components/ReviewsPanel.jsx';
import SourcesPane from '../components/SourcesPane.jsx';
import ReviewTablePanel, { CitationOpener } from '../components/ReviewTablePanel.jsx';
import ReferencesPanel from '../components/ReferencesPanel.jsx';
import BlocksView from '../components/BlocksView.jsx';
import HistoryPanel from '../components/HistoryPanel.jsx';
import PanelResizer from '../components/PanelResizer.jsx';
import CompareView from '../components/CompareView.jsx';
import { NoteWindow, SavedMessage } from '../components/VersionNote.jsx';
import { Form, Window } from '../components/Window.jsx';
import AiPanel from '../components/AiPanel.jsx';

export default function DocumentPage() {
  const { documentId } = useParams();
  const [params, setParams] = useSearchParams();
  const q = useQuery({ queryKey: ['document', documentId], queryFn: () => api.get(`/documents/${documentId}`) });
  if (q.isLoading) {
    return (
      <div className="doc-page" role="status" aria-label="Loading the document">
        <div className="doc-head"><div className="skeleton doc-sk-title" /></div>
        <div className="skeleton doc-sk-sheet" />
      </div>
    );
  }
  if (q.error) {
    return (
      <div className="page">
        <div className="case-missing">
          <h1>{q.error.status === 404 ? 'Document not found' : 'The document could not be opened'}</h1>
          <p>{q.error.status === 404 ? 'This document does not exist, or you do not have access to it.' : q.error.message}</p>
          {q.error.status === 404 ? <Link className="btn primary" to="/">Go to My cases</Link> : <button type="button" className="btn primary" onClick={() => q.refetch()}>Try again</button>}
        </div>
        <UnsentWork documentId={documentId} />
      </div>
    );
  }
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

// One compact bar: where you are, which draft, whether it is saved, and the actions.
function DocHeader({ doc, matter, role, branches, branchId, originFile, onPickBranch, branchTool = null, status = null, actions = null, menu = null }) {
  return (
    <header className="doc-head">
      <div className="doc-head-main">
        <Breadcrumbs trail={[['My cases', '/'], [matter.name, `/cases/${matter.id}/team`], ['Documents', `/cases/${matter.id}`]]} />
        <h1 className="doc-page-title" title={doc.title}>{doc.title}</h1>
      </div>
      <label className="draft-pick">
        <span>Draft</span>
        <select value={branchId} onChange={(e) => onPickBranch(e.target.value)} aria-label="Draft">
          {branches.map((b) => <option key={b.id} value={b.id}>{draftName(b.name)}</option>)}
        </select>
      </label>
      {branchTool}
      {status && <div className="doc-head-status">{status}</div>}
      <div className="doc-head-actions">
        {actions}
        <MoreMenu>
          {menu}
          {originFile && <ImportReport file={originFile} />}
          <div className="more-note">Your role in this case: <strong>{ROLE_LABEL[role] || role}</strong></div>
        </MoreMenu>
      </div>
    </header>
  );
}

function MoreMenu({ children }) {
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  useDismiss(ref, open, () => {
    setOpen(false);
    if (ref.current?.contains(document.activeElement)) ref.current.querySelector('.more-btn').focus();
  });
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
        Made from <strong>{file.name}</strong>
        {r.notImported?.length ? <span className="badge warn">{r.notImported.length} thing{r.notImported.length === 1 ? '' : 's'} not kept</span> : null}
      </summary>
      <div className="import-report-pop">
        <div className="two-col">
          <div>
            <h4>Kept from the Word file</h4>
            <ul>{(r.preserved || []).map((x) => <li key={x}>{x}</li>)}</ul>
          </div>
          <div>
            <h4>Not kept, or may look different</h4>
            <ul>{(r.notImported || []).map((x) => <li key={x}>{x}</li>)}</ul>
          </div>
        </div>
        <p className="muted small import-report-note">The original Word file is never changed. Download as Word makes a new file from this draft.</p>
      </div>
    </details>
  );
}

const STATUS_TEXT = {
  saved: ['ok', '✔ Saved'],
  saving: ['info', 'Saving…'],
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
  const review = useReviewTargets(documentId, branchId, headInfo.branches, headInfo.doc.mainBranchId);
  const [requesting, setRequesting] = useState(false); // the "Request a review" window is open
  const [side, setSide] = useState(useLocation().state?.panel || 'comments');
  const [draft, setDraft] = useState(null);
  const [aiDraft, setAiDraft] = useState(null); // selection to rewrite with AI
  const [activeId, setActiveId] = useState(null);
  const [hint, setHint] = useState(null);
  const [saved, setSaved] = useState(null); // the version just saved, for the message at the bottom
  const [noting, setNoting] = useState(null); // id of the version whose note is being written
  const [citeTarget, setCiteTarget] = useState(null); // citation shown in the Sources pane
  const [showSources, setShowSources] = useState(() => localStorage.getItem('lw.doc.sources') === '1');
  useEffect(() => { localStorage.setItem('lw.doc.sources', showSources ? '1' : '0'); }, [showSources]);
  const [showPanel, setShowPanel] = useState(() => localStorage.getItem('lw.doc.panel') !== '0');
  useEffect(() => { localStorage.setItem('lw.doc.panel', showPanel ? '1' : '0'); }, [showPanel]);
  const openPanel = (tab) => { setSide(tab); setShowPanel(true); };
  // On a small screen the panels are below the draft: go to them instead of only showing them.
  const workRef = useRef(null);
  const goTo = (selector) => setTimeout(() => workRef.current?.querySelector(selector)?.scrollIntoView({ behavior: 'smooth' }), 50);
  const togglePanel = () => {
    if (!isSmall()) { setShowPanel((v) => !v); return; }
    setShowPanel(true);
    goTo('.side-col');
  };
  const toggleSources = () => {
    if (!showSources && isSmall()) goTo('.sources-col');
    setShowSources((v) => !v);
  };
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

  // "Save version" and Ctrl+S: send the latest typing, then save at once. The note is optional.
  const savingRef = useRef(false);
  const saveVersion = useCallback(async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    try {
      const engine = editorRef.current?.engine();
      await sendTyping(engine);
      if (!engine || engine.destroyed) return;
      if (engine.status() !== 'saved') {
        setHint('Your changes have not reached the server yet. Save the version when you see ✔ Saved.');
        return;
      }
      const r = await api.post(`/branches/${branchId}/checkpoints`, {});
      setHint(null);
      setSaved({ ...r, at: Date.now() });
      qc.invalidateQueries({ queryKey: ['history', documentId] });
    } catch (e) {
      setHint(`The version was not saved. ${e.message}`);
    } finally { savingRef.current = false; }
  }, [branchId, documentId, qc]);
  const closeSaved = useCallback(() => setSaved(null), []);
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 's') return;
      e.preventDefault(); // not the browser's "Save page"
      if (!e.repeat && canEdit && !document.querySelector('dialog[open]')) saveVersion();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canEdit, saveVersion]);

  if (q.isLoading || q.error) {
    return (
      <>
        <DocHeader {...headInfo} />
        <div className="doc-scroll">{q.error ? <p className="error">This draft is not available.</p> : <div className="skeleton doc-sk-sheet" role="status" aria-label="Loading the draft" />}</div>
      </>
    );
  }
  const { branch, head } = q.data;
  const isMain = branchId === headInfo.doc.mainBranchId;
  const canRequest = permissions.includes('request_review') && review.targets.length > 0;
  const openCount = comments.filter((c) => c.status === 'open').length;
  const canAi = permissions.includes('ai_request') && canEdit;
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
        <button type="button" className={`tool${showSources ? ' active' : ''}`} title={showSources ? 'Hide sources' : 'Show the case sources beside the draft'} aria-label="Sources" aria-pressed={showSources} onClick={toggleSources}><BookIcon /><span className="tool-label">Sources</span></button>
        <button type="button" className={`tool to-panel${showPanel ? ' active' : ''}`} title={showPanel ? 'Hide the side panel' : 'Show comments, AI and history'} aria-label="Side panel" aria-pressed={showPanel} onClick={togglePanel}><PanelIcon /><span className="tool-label">Side panel</span>{!showPanel && openCount > 0 && <span className="count">{openCount}</span>}</button>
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
  const offlineSwitch = (
    <label className="offline-switch" title="Disconnect this tab to type offline, then connect again">
      <input type="checkbox" checked={live.forcedOffline} onChange={(e) => live.setOffline(e.target.checked)} /> Work offline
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
            {state?.working && <span className="doc-version" title="Your edits are safe. Choose Save version to add them to the History, or they are added as an automatic version after a break of 5 minutes.">Not saved as a version yet</span>}
            {!canEdit && <span className="badge">{canComment ? 'Read and comment only' : 'Read only'}</span>}
            {live.forcedOffline && offlineSwitch}
            <Presence users={live.users} me={user?.id} />
          </>
        )}
        actions={(
          <>
            {!isMain && review.inMain && (review.inMain === 'merged'
              ? <span className="badge ok merge-state">✔ Already in the main draft</span>
              : <span className="muted small merge-state">No changes to review yet</span>)}
            {!isMain && !review.inMain && canRequest && <button type="button" className="btn small" title="Ask a partner to read your changes before they go into the main draft" onClick={() => setRequesting(true)}>Request review</button>}
            {canEdit && (
              <button
                className="btn small primary"
                disabled={!['saved', 'saving'].includes(state?.status)}
                title="Keep the text as it is now in the History (Ctrl+S)"
                onMouseDown={keepSelection}
                onClick={saveVersion}
              >Save version</button>
            )}
          </>
        )}
        menu={(
          <>
            <div>
              <a className="more-item" href={`/branches/${branch.id}/export.docx`} onClick={() => editorRef.current?.flush()}>Download as Word</a>
              <p className="more-hint">Keeps text, headings, lists, bold, italic and Hindi. Fonts, margins and page breaks may differ.</p>
            </div>
            {isMain && canRequest && (
              <div>
                <button type="button" className="link more-item" onClick={() => setRequesting(true)}>Send changes to another draft</button>
                <p className="more-hint">Asks for a review of the main draft’s changes before they go into that draft.</p>
              </div>
            )}
            {canEdit && offlineSwitch}
            {live.lastRemote && <div className="more-note" title={live.lastRemote.latencyMs != null ? `Arrived in ${live.lastRemote.latencyMs} ms` : undefined}>Last change from {live.lastRemote.by}</div>}
          </>
        )}
      />
      <OpenReviews documentId={documentId} branchId={branchId} />
      <CitationOpener.Provider value={openCitation}>
        <div className="doc-work" ref={workRef}>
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
            <SideTabs active={side} onPick={setSide} openCount={openCount} />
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
      {requesting && <RequestReview documentId={documentId} branch={branch} targets={review.targets} reviews={review.reviews} onClose={() => setRequesting(false)} />}
      <div role="status">
        {saved && <SavedMessage key={saved.at} unchanged={saved.unchanged} onAddNote={() => { setNoting(saved.revisionId); setSaved(null); }} onClose={closeSaved} />}
      </div>
      {noting && <NoteWindow documentId={documentId} revisionId={noting} onClose={() => setNoting(null)} />}
    </>
  );
}

const isSmall = () => window.matchMedia('(max-width: 1100px)').matches; // as in document.css

// The arrow keys go from tab to tab, as in other programs.
function SideTabs({ active, onPick, openCount }) {
  const tabs = [['comments', openCount ? `Comments (${openCount})` : 'Comments'], ['review', 'Review table'], ['references', 'References'], ['ai', 'AI'], ['history', 'History']];
  const onKeyDown = (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const i = (tabs.findIndex(([key]) => key === active) + step + tabs.length) % tabs.length;
    onPick(tabs[i][0]);
    e.currentTarget.children[i].focus();
  };
  return (
    <div className="tabs" role="tablist" aria-label="Side panel" onKeyDown={onKeyDown}>
      {tabs.map(([key, label]) => (
        <button key={key} type="button" role="tab" aria-selected={active === key} tabIndex={active === key ? 0 : -1} onClick={() => onPick(key)}>{label}</button>
      ))}
    </div>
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
  const reviews = (q.data?.reviews || []).filter((r) => isOpen(r.state)).slice(0, 5);
  if (!reviews.length) return null;
  return (
    <div className="reviews-strip small">
      <span className="muted">Open reviews</span>
      {reviews.map((r) => (
        <Link key={r.id} to={`/reviews/${r.id}`} className="review-chip" title={`Changes from ${draftName(r.source_name)} into ${draftName(r.target_name)}`}>
          {r.title} <span className={`badge state-${r.state}`}>{STATE_LABEL[r.state] || r.state}</span>
        </Link>
      ))}
    </div>
  );
}

// New branch from the draft exactly as it is on the screen, working copy included.
function NewBranch({ documentId, from, getEngine, onCreated }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const close = () => { setOpen(false); setName(''); };
  const create = async () => {
    const engine = getEngine();
    await sendTyping(engine);
    if (engine?.status() !== 'saved') throw new Error('Your changes have not reached the server yet. Try again when you see ✔ Saved.');
    const r = await api.post(`/revisions/${engine.head.id}/branches`, { name: name.trim() });
    await qc.invalidateQueries({ queryKey: ['document', documentId] }); // the draft list must have it before it opens
    onCreated(r.branchId);
  };
  return (
    <>
      <button type="button" className="btn small new-branch" title="Make a separate draft from the text you see now" onClick={() => setOpen(true)}>+ New branch</button>
      {open && (
        <Window title="New branch" onClose={close}>
          <Form submit="Create branch" ready={!!name.trim()} onBack={close} onSubmit={create}>
            <p>A separate draft that starts with the text you see now. Changes there do not affect {from === 'main' ? 'the main draft' : `“${from}”`} until you merge.</p>
            <label className="pop-field">Branch name<input autoFocus maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Higher liability cap" /></label>
          </Form>
        </Window>
      )}
    </>
  );
}

// The drafts this one has something new for, the main draft first; the server
// checks again. inMain: why nothing is new for the main draft, if so.
function useReviewTargets(documentId, branchId, branches, mainBranchId) {
  const q = useDocReviews(documentId, branchId);
  const nothing = q.data?.nothingToMerge || {};
  const targets = !q.data ? [] : branches.filter((b) => b.id !== branchId && !nothing[b.id]).sort((a, b) => (b.id === mainBranchId) - (a.id === mainBranchId));
  return { targets, inMain: nothing[mainBranchId], reviews: q.data?.reviews || [] };
}

function RequestReview({ documentId, branch, targets, reviews, onClose }) {
  const navigate = useNavigate();
  const [targetId, setTargetId] = useState('');
  const [title, setTitle] = useState('');
  const target = targets.find((b) => b.id === targetId) || targets[0];
  // Only one open request is allowed for the same draft and destination.
  const already = target && reviews.find((r) => isOpen(r.state) && r.source_name === branch.name && r.target_name === target.name);
  return (
    <Window title="Request a review" onClose={onClose}>
      <Form
        submit="Request review"
        ready={!!target && !already && !!title.trim()}
        onBack={onClose}
        onSubmit={async () => {
          const r = await api.post(`/documents/${documentId}/reviews`, { sourceBranchId: branch.id, targetBranchId: target.id, title: title.trim() });
          navigate(`/reviews/${r.id}`);
        }}
      >
        <p>A partner reads the changes in {branch.name === 'main' ? 'the main draft' : `“${branch.name}”`} and approves them before they are merged.</p>
        {targets.length > 1 && (
          <label className="pop-field">Where should the changes go?
            <select value={target.id} onChange={(e) => setTargetId(e.target.value)}>{targets.map((b) => <option key={b.id} value={b.id}>{draftName(b.name)}</option>)}</select>
          </label>
        )}
        {already ? <p className="people-warning">A review of these changes is already open: <Link to={`/reviews/${already.id}`}>{already.title}</Link></p>
          : <label className="pop-field">What did you change?<input autoFocus value={title} maxLength={200} placeholder="e.g. Raised the liability cap" onChange={(e) => setTitle(e.target.value)} /></label>}
      </Form>
    </Window>
  );
}
