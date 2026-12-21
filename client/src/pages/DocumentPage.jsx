// One editable document: branch picker, editor with autosave, save status,
// Word export, import report and edit conflicts.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { fmtDate } from '../lib/format.js';
import DocEditor from '../editor/DocEditor.jsx';

export default function DocumentPage() {
  const { documentId } = useParams();
  const [params, setParams] = useSearchParams();
  const q = useQuery({ queryKey: ['document', documentId], queryFn: () => api.get(`/api/documents/${documentId}`) });
  if (q.isLoading) return <div className="page">Loading…</div>;
  if (q.error) return <div className="page"><h2>Not found</h2><p className="muted">This document does not exist or you do not have access to it.</p></div>;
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
      {branch ? (
        <BranchEditor key={branchId} branchId={branchId} canEdit={can('edit')} />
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

function BranchEditor({ branchId, canEdit }) {
  const editorRef = useRef(null);
  const [state, setState] = useState(null);
  const q = useQuery({
    queryKey: ['branch', branchId],
    queryFn: () => api.get(`/api/branches/${branchId}`),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const [conflicts, setConflicts] = useState([]);
  useEffect(() => { if (q.data) setConflicts(q.data.conflicts || []); }, [q.data]);

  const send = useCallback((batch) => api.post(`/api/branches/${branchId}/ops`, batch), [branchId]);
  const onConflicts = useCallback(async () => {
    const r = await api.get(`/api/branches/${branchId}/conflicts`).catch(() => null);
    if (r) setConflicts(r.conflicts);
  }, [branchId]);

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

  if (q.isLoading) return <p>Loading draft…</p>;
  if (q.error) return <p className="error">This draft is not available.</p>;
  const { branch, head } = q.data;
  return (
    <>
      <div className="row space doc-bar">
        <div className="row">
          <SaveStatus state={state} />
          {state?.lastSavedSeq != null && <span className="muted small">Version {state.lastSavedSeq}</span>}
          {!canEdit && <span className="badge">Read only</span>}
        </div>
        <div className="row">
          <a className="btn small" href={`/api/branches/${branch.id}/export.docx`} onClick={() => editorRef.current?.flush()}>⬇ Export Word (.docx)</a>
        </div>
      </div>
      {state?.status === 'denied' && (
        <div className="banner bad" role="alert">
          <strong>Not saved.</strong> {state.error} The text below is only in this tab. Copy anything you need now.
        </div>
      )}
      {state?.error && state.status !== 'denied' && <div className="banner warn">{state.error}</div>}
      {conflicts.length > 0 && (
        <div className="banner warn">
          {conflicts.length} edit conflict{conflicts.length === 1 ? '' : 's'} on this draft — both versions are kept.
          <ul className="conflicts">
            {conflicts.map((c) => (
              <li key={c.id}>
                <strong>{conflictKind(c)}</strong> · {c.incomingUserName} · {fmtDate(c.createdAt)}
                <div className="small">Saved: “{plain(c.current)}”</div>
                <div className="small">Not applied: “{plain(c.incoming)}”</div>
              </li>
            ))}
          </ul>
        </div>
      )}
      <DocEditor
        ref={editorRef}
        branchId={branch.id}
        head={head}
        canEdit={canEdit}
        send={send}
        onState={setState}
        onConflicts={onConflicts}
      />
    </>
  );
}

const conflictKind = (c) => (!c.current ? 'Edited a paragraph someone else deleted' : !c.incoming ? 'Deleted a paragraph someone else edited' : 'Both changed the same words');
const plain = (b) => (b ? (b.runs || []).map((r) => r.text).join('') || '(empty)' : '(deleted)');
