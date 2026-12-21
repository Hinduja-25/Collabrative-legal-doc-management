// One editable document: branch picker, editor with autosave, save status,
// Word export, import report, edit conflicts, and a side panel with comments
// and the source documents shown beside the draft.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { fmtDate } from '../lib/format.js';
import DocEditor from '../editor/DocEditor.jsx';
import { useLiveBranch } from '../editor/useLiveBranch.js';
import { useAuth } from '../lib/auth.jsx';
import { selectionAnchor } from '../editor/commentMarks.js';
import CommentsPanel from '../components/CommentsPanel.jsx';
import ConflictsPanel from '../components/ConflictsPanel.jsx';
import { outboxForDocument, clearOutbox } from '../editor/outbox.js';
import FilePreview from '../components/FilePreview.jsx';
import ReferencesPanel from '../components/ReferencesPanel.jsx';
import BlocksView from '../components/BlocksView.jsx';
import HistoryPanel from '../components/HistoryPanel.jsx';
import CompareView from '../components/CompareView.jsx';

export default function DocumentPage() {
  const { documentId } = useParams();
  const [params, setParams] = useSearchParams();
  const q = useQuery({ queryKey: ['document', documentId], queryFn: () => api.get(`/api/documents/${documentId}`) });
  if (q.isLoading) return <div className="page">Loading…</div>;
  if (q.error) return <div className="page"><h2>Not found</h2><p className="muted">This document does not exist or you do not have access to it.</p><UnsentWork documentId={documentId} /></div>;
  const { document: doc, matter, role, permissions, branches, originFile } = q.data;
  const branchId = params.get('branch') || doc.mainBranchId;
  const branch = branches.find((b) => b.id === branchId);
  const can = (a) => permissions.includes(a);
  return (
    <div className="page wide">
      <div className="row space">
        <div>
          <div className="muted small"><Link to={`/cases/${matter.id}`}>{matter.client_name} · {matter.name}</Link></div>
          <h2 style={{ margin: '4px 0' }}>{doc.title}</h2>
        </div>
        <div className="row">
          <label className="small">Draft{' '}
            <select value={branchId} onChange={(e) => setParams({ branch: e.target.value })} aria-label="Branch">
              {branches.map((b) => <option key={b.id} value={b.id}>⎇ {b.name}</option>)}
            </select>
          </label>
          <span className="badge info">{role.replace('_', ' ')}</span>
        </div>
      </div>
      {originFile && <ImportReport file={originFile} />}
      <ReviewsStrip documentId={doc.id} branches={branches} branchId={branchId} canRequest={can('request_review')} />
      {params.get('compare') ? (
        <CompareView from={params.get('compare').split(',')[0]} to={params.get('compare').split(',')[1]} onBack={() => setParams({ branch: branchId })} />
      ) : params.get('rev') ? (
        <RevisionView revisionId={params.get('rev')} blockId={params.get('block')} sentence={params.get('s')} onBack={() => setParams({ branch: branchId })} />
      ) : branch ? (
        <BranchEditor key={branchId} documentId={doc.id} branchId={branchId} matterId={matter.id} originFileId={originFile?.id} canEdit={can('edit')} canComment={can('comment')} canBranch={can('create_branch')} />
      ) : <p className="error">This draft is not available.</p>}
    </div>
  );
}

function ImportReport({ file }) {
  const r = file.import_report;
  if (!r) return null;
  return (
    <details className="card import-report">
      <summary>
        Imported from <strong>{file.name}</strong> — Word import/export notes
        {r.notImported?.length ? <span className="badge warn" style={{ marginLeft: 8 }}>{r.notImported.length} not kept</span> : null}
      </summary>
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
      <p className="muted small">The original Word file is never changed. Export creates a new .docx from this draft.</p>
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

function BranchEditor({ documentId, branchId, matterId, originFileId, canEdit, canComment, canBranch }) {
  const qc = useQueryClient();
  const editorRef = useRef(null);
  const [state, setState] = useState(null);
  const [side, setSide] = useState('comments');
  const [draft, setDraft] = useState(null);
  const [activeId, setActiveId] = useState(null);
  const [hint, setHint] = useState(null);
  const q = useQuery({
    queryKey: ['branch', branchId],
    queryFn: () => api.get(`/api/branches/${branchId}`),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const cq = useQuery({ queryKey: ['comments', branchId], queryFn: () => api.get(`/api/branches/${branchId}/comments`) });
  const comments = useMemo(() => cq.data?.comments || [], [cq.data]);
  const [conflicts, setConflicts] = useState([]);
  useEffect(() => { if (q.data) setConflicts(q.data.conflicts || []); }, [q.data]);

  const refreshComments = useCallback(() => qc.invalidateQueries({ queryKey: ['comments', branchId] }), [qc, branchId]);
  const { user } = useAuth();
  const live = useLiveBranch(branchId, editorRef, { onComments: refreshComments, onConflicts: () => onConflictsRef.current?.() });
  const peers = useMemo(() => live.users.filter((p) => p.userId !== user?.id || false), [live.users, user]);
  const onConflicts = useCallback(async () => {
    const r = await api.get(`/api/branches/${branchId}/conflicts`).catch(() => null);
    if (r) setConflicts(r.conflicts);
  }, [branchId]);
  const onConflictsRef = useRef(onConflicts);
  onConflictsRef.current = onConflicts;
  // Anchors are re-checked on the server whenever a new version is saved.
  const lastSeq = state?.lastSavedSeq;
  useEffect(() => { if (lastSeq != null) refreshComments(); }, [lastSeq, refreshComments]);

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

  const startComment = () => {
    const a = selectionAnchor(editorRef.current?.root());
    if (!a) { setHint('Click a paragraph or select words in the draft first.'); return; }
    if (a.multi) { setHint('Select words inside one paragraph (or just click the paragraph).'); return; }
    setHint(null);
    editorRef.current?.flush();
    setSide('comments');
    setDraft(a);
  };

  if (q.isLoading) return <p>Loading draft…</p>;
  if (q.error) return <p className="error">This draft is not available.</p>;
  const { branch, head } = q.data;
  const openCount = comments.filter((c) => c.status === 'open').length;
  return (
    <>
      <div className="row space doc-bar">
        <div className="row">
          <SaveStatus state={state} />
          {state?.lastSavedSeq != null && <span className="muted small">Version {state.lastSavedSeq}</span>}
          {!canEdit && <span className="badge">Read only</span>}
          <Presence users={live.users} me={user?.id} />
          {live.lastRemote && <span className="muted small">Last update from {live.lastRemote.by}{live.lastRemote.latencyMs != null ? ` (${live.lastRemote.latencyMs} ms)` : ''}</span>}
        </div>
        <div className="row">
          <label className="small" title="Demo: disconnect this tab to type offline, then reconnect">
            <input type="checkbox" checked={live.forcedOffline} onChange={(e) => live.setOffline(e.target.checked)} /> Work offline
          </label>
          {canComment && <button className="btn small" onMouseDown={(e) => e.preventDefault()} onClick={startComment}>💬 Comment</button>}
          {canEdit && (
            <button
              className="btn small"
              disabled={state?.status !== 'saved'}
              title={state?.status !== 'saved' ? 'Wait until all changes are saved' : 'Save a named version with a change note'}
              onClick={async () => {
                const note = window.prompt('Change note for this saved version:');
                if (!note) return;
                try {
                  await api.post(`/api/branches/${branch.id}/checkpoints`, { note });
                  qc.invalidateQueries({ queryKey: ['history', documentId] });
                  setSide('history');
                } catch (e) { setHint(e.message); }
              }}
            >💾 Save version</button>
          )}
          <a className="btn small" href={`/api/branches/${branch.id}/export.docx`} onClick={() => editorRef.current?.flush()}>⬇ Export Word (.docx)</a>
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
      <div className="doc-layout">
        <div className="doc-main">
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
        </div>
        <aside className="doc-side">
          <div className="tabs">
            <a href="#comments" className={side === 'comments' ? 'active' : ''} onClick={(e) => { e.preventDefault(); setSide('comments'); }}>Comments ({openCount})</a>
            <a href="#source" className={side === 'source' ? 'active' : ''} onClick={(e) => { e.preventDefault(); setSide('source'); }}>Source</a>
            <a href="#references" className={side === 'references' ? 'active' : ''} onClick={(e) => { e.preventDefault(); setSide('references'); }}>References</a>
            <a href="#history" className={side === 'history' ? 'active' : ''} onClick={(e) => { e.preventDefault(); setSide('history'); }}>History</a>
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
          {side === 'source' && <SourcePane matterId={matterId} defaultFileId={originFileId} />}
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
      Online:{' '}
      {list.map((u) => (
        <span key={u.userId} className="peer" style={{ borderColor: u.color }}>{u.name.split(' ')[0]}{u.userId === me ? ' (you)' : ''}</span>
      ))}
    </span>
  );
}

// Any file of the case shown beside the draft (PDF original or extracted text).
function SourcePane({ matterId, defaultFileId }) {
  const tree = useQuery({ queryKey: ['tree', matterId], queryFn: () => api.get(`/api/matters/${matterId}/tree`) });
  const [fileId, setFileId] = useState(defaultFileId || null);
  const files = tree.data?.files || [];
  const current = fileId || files[0]?.id;
  return (
    <div className="source-pane">
      <select value={current || ''} onChange={(e) => setFileId(e.target.value)} aria-label="Source file">
        {files.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}{f.status !== 'active' ? ` (${f.status === 'superseded' ? 'older version' : f.status})` : ''}
          </option>
        ))}
      </select>
      {current && <FilePreview key={current} fileId={current} compact />}
    </div>
  );
}


// One exact saved version, read-only (citations open this, never "the latest").
function RevisionView({ revisionId, blockId, sentence, onBack }) {
  const q = useQuery({ queryKey: ['revision', revisionId], queryFn: () => api.get(`/api/revisions/${revisionId}`) });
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
        <a className="btn small" href={`/api/revisions/${r.id}/export.docx`}>⬇ Export this version (.docx)</a>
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
function ReviewsStrip({ documentId, branches, branchId, canRequest }) {
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['doc-reviews', documentId], queryFn: () => api.get(`/api/documents/${documentId}/reviews`) });
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState('');
  const [title, setTitle] = useState('');
  const [error, setError] = useState(null);
  const others = branches.filter((b) => b.id !== branchId);
  const reviews = (q.data?.reviews || []).filter((r) => r.state !== 'merged').slice(0, 5);
  return (
    <div className="row small reviews-strip">
      {reviews.map((r) => (
        <Link key={r.id} to={`/reviews/${r.id}`} className="review-chip">
          {r.title} <span className={`badge state-${r.state}`}>{r.state.replace('_', ' ')}</span> <span className="muted">{r.source_name} → {r.target_name}</span>
        </Link>
      ))}
      {canRequest && others.length > 0 && !open && <button className="btn small" onClick={() => { setOpen(true); setTarget(others[0].id); }}>⇢ Request review of this branch</button>}
      {open && (
        <form
          className="row"
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            try {
              const r = await api.post(`/api/documents/${documentId}/reviews`, { sourceBranchId: branchId, targetBranchId: target, title });
              navigate(`/reviews/${r.id}`);
            } catch (err) { setError(err.message); }
          }}
        >
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Review title" aria-label="Review title" required />
          <label>merge into <select value={target} onChange={(e) => setTarget(e.target.value)}>{others.map((b) => <option key={b.id} value={b.id}>⎇ {b.name}</option>)}</select></label>
          <button className="btn small primary" disabled={!title.trim()}>Request review</button>
          <button type="button" className="btn small" onClick={() => setOpen(false)}>Cancel</button>
          {error && <span className="error">{error}</span>}
        </form>
      )}
    </div>
  );
}
