// Versions of a document: view, compare any two, restore as a new version, or
// start a branch from one. Autosaves only update the working copy, listed until
// it becomes a version.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs } from '../lib/api.js';
import { fmtDate } from '../lib/format.js';

const KIND_LABEL = { import: 'Imported', edit: 'Automatic version', checkpoint: 'Saved version', restore: 'Restored', merge: 'Merge', ai: 'AI suggestion accepted', ai_undo: 'AI suggestion undone', revert: 'Undo', source_import: 'Source import' };

export default function HistoryPanel({ documentId, branchId, canEdit, canBranch, savedKey }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [all, setAll] = useState(false);
  const [picked, setPicked] = useState([]);
  const [error, setError] = useState(null);
  const q = useQuery({
    queryKey: ['history', documentId, all, savedKey],
    queryFn: () => api.get(`/documents/${documentId}/history${qs({ all: all ? 1 : undefined })}`),
    placeholderData: keepPreviousData, // no "Loading…" flash each time a version is saved
    refetchInterval: 5000, // versions saved on other branches
  });
  const run = async (fn) => {
    setError(null);
    try {
      await fn();
      qc.invalidateQueries({ queryKey: ['history', documentId] });
      qc.invalidateQueries({ queryKey: ['document', documentId] });
    } catch (e) {
      setError(e.message);
    }
  };
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p.slice(-1), id]));
  if (q.isLoading) return <p>Loading…</p>;
  if (q.error) return <p className="error">{q.error.message}</p>;
  const versions = q.data.versions;
  return (
    <div className="history">
      <div className="row space small">
        <label><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Show automatic versions</label>
        <button
          className="btn small"
          disabled={picked.length !== 2}
          onClick={() => {
            const [a, b] = [...picked].sort((x, y) => versions.find((v) => v.id === x).seq - versions.find((v) => v.id === y).seq);
            navigate(`/documents/${documentId}${qs({ branch: branchId, compare: `${a},${b}` })}`);
          }}
        >Compare selected ({picked.length}/2)</button>
      </div>
      {error && <div className="error small">{error}</div>}
      <ul className="versions">
        {versions.map((v) => {
          const editors = v.editors.join(', ');
          return (
          <li key={v.id} className={v.headOf.length ? 'head' : ''}>
            <div className="row space">
              <label className="small">
                <input type="checkbox" checked={picked.includes(v.id)} onChange={() => toggle(v.id)} aria-label={`Select version ${v.seq}`} />{' '}
                <strong>v{v.seq}</strong> <span className={`badge${v.working ? ' info' : ''}`}>{v.working ? 'Working copy' : KIND_LABEL[v.kind] || v.kind}</span>
                {v.headOf.map((h) => <span key={h} className="badge ok">current on {h}</span>)}
              </label>
              <span className="muted small">⎇ {v.branchName}</span>
            </div>
            {v.note && <div className="note">{v.note}</div>}
            <div className="muted small">
              {editors && v.kind === 'edit' ? `Edited by ${editors}` : v.authorName} · {fmtDate(v.createdAt)}
              {editors && v.kind !== 'edit' && ` · edits by ${editors}`}
              {v.parent1Seq != null && ` · after v${v.parent1Seq}`}
              {v.parent2Seq != null && ` + v${v.parent2Seq}`}
              {v.restoredFromSeq != null && ` · text of v${v.restoredFromSeq}`}
            </div>
            <div className="row small">
              <button className="link" onClick={() => navigate(`/documents/${documentId}${qs({ branch: branchId, rev: v.id })}`)}>View</button>
              {canEdit && !v.working && (
                <button
                  className="link"
                  onClick={() => {
                    const note = window.prompt(`Restore the text of v${v.seq} as a new version on this branch. Change note:`, `Restored the text of version ${v.seq}`);
                    if (note !== null) run(() => api.post(`/revisions/${v.id}/restore`, { branchId, note }));
                  }}
                >Restore as new version</button>
              )}
              {canBranch && (
                <button
                  className="link"
                  onClick={() => {
                    const name = window.prompt(`Name of the new branch starting at v${v.seq}:`);
                    if (name) {
                      run(async () => {
                        const r = await api.post(`/revisions/${v.id}/branches`, { name });
                        navigate(`/documents/${documentId}${qs({ branch: r.branchId })}`);
                      });
                    }
                  }}
                >New branch from here</button>
              )}
              <a className="link" href={`/revisions/${v.id}/export.docx`}>Export .docx</a>
            </div>
          </li>
          );
        })}
      </ul>
    </div>
  );
}
