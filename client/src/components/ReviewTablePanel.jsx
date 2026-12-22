// Review table: effective date, liability cap and notice period, with every
// value linked to the exact source version and sentence it came from.
import { createContext, useContext, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs } from '../lib/api.js';
import { can, fmtDate } from '../lib/format.js';

export const CITATION_STATE = {
  current: null,
  valid: null,
  older_version: ['warn', 'Older version'],
  unavailable: ['bad', 'Source unavailable'],
  moved: ['info', 'Clause moved — still valid'],
  changed: ['bad', 'Wording changed — needs review'],
  deleted: ['bad', 'Clause deleted — needs review'],
};

export function citationLink(matterId, c) {
  const s = c.source;
  if (s.type === 'file') return `/cases/${matterId}/files${qs({ file: s.fileId, p: s.paragraphIdx, s: c.sentence })}`;
  return `/documents/${s.documentId}${qs({ branch: s.branchId, rev: s.revisionId, block: s.blockId, s: c.sentence })}`;
}

// On the document page, citations open beside the draft (Sources pane or the
// editor) instead of leaving the page. The opener returns true when it handled it.
export const CitationOpener = createContext(null);

export function Citation({ matterId, c }) {
  const open = useContext(CitationOpener);
  const s = c.source;
  const label = CITATION_STATE[s.state];
  return (
    <div className="citation">
      <Link
        to={citationLink(matterId, c)}
        title="Open the exact version and sentence"
        onClick={(e) => { if (open && open(c)) e.preventDefault(); }}
      >
        {s.type === 'file' ? `${s.name}${s.sourceRevision ? ` (v${s.sourceRevision})` : ''}` : s.name}
        {c.location ? ` · ${c.location}` : ''}
      </Link>
      {c.proposed && <span className="badge info">proposed</span>}
      {label && <span className={`badge ${label[0]}`}>{label[1]}</span>}
      <div className="sentence">“{c.sentence}”</div>
    </div>
  );
}

const STATUS_KIND = { different: 'bad', unknown: 'warn', proposed_only: 'warn', consistent: 'ok' };

// compact: card layout for the narrow column next to a draft.
export default function ReviewTablePanel({ ctx, compact = false }) {
  const qc = useQueryClient();
  const [fileIds, setFileIds] = useState(null); // null = all sources
  const [branchIds, setBranchIds] = useState(null);
  const key = ['review-table', ctx.matterId, fileIds, branchIds];
  const q = useQuery({
    queryKey: key,
    queryFn: () => api.get(`/matters/${ctx.matterId}/review-table${qs({ files: fileIds ? fileIds.join(',') || '-' : undefined, branches: branchIds ? branchIds.join(',') || '-' : undefined })}`),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['review-table', ctx.matterId] });
  const canCorrect = can(ctx.permissions, 'correct_finding');
  if (q.isLoading) return <p>Loading…</p>;
  if (q.error) return <p className="error">{q.error.message}</p>;
  const { fields, sources, drafts, needsReview } = q.data;
  const selFiles = fileIds || sources.map((s) => s.id);
  const selBranches = branchIds || drafts.map((d) => d.id);
  const toggle = (list, setList, all, id) => {
    const cur = list || all;
    setList(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
  };
  return (
    <div className={`review-table ${compact ? 'compact' : ''}`}>
      <details className="card" open>
        <summary><strong>{compact ? 'Compare these documents' : 'Sources reviewed'}</strong> <span className="muted small">({selFiles.length} files, {selBranches.length} drafts)</span></summary>
        <div className="source-picks">
          {sources.map((s) => (
            <label key={s.id} className="small">
              <input type="checkbox" checked={selFiles.includes(s.id)} onChange={() => toggle(fileIds, setFileIds, sources.map((x) => x.id), s.id)} />{' '}
              {s.name}{s.source_revision ? ` (v${s.source_revision})` : ''}
              {s.status === 'superseded' && <span className="badge warn">Older version</span>}
              {s.status === 'archived' && <span className="badge">Archived</span>}
            </label>
          ))}
          {drafts.map((d) => (
            <label key={d.id} className="small">
              <input type="checkbox" checked={selBranches.includes(d.id)} onChange={() => toggle(branchIds, setBranchIds, drafts.map((x) => x.id), d.id)} />{' '}
              Draft: {d.title} ({d.name})
              {canCorrect && (
                <button
                  type="button"
                  className="btn small"
                  onClick={async () => { await api.post(`/branches/${d.id}/findings`); refresh(); }}
                  title="Read the values from the current saved version of this draft"
                >Read values from current version</button>
              )}
            </label>
          ))}
        </div>
        <div className="row small">
          <button type="button" className="link" onClick={() => { setFileIds(null); setBranchIds(null); }}>Select all</button>
          <button type="button" className="link" onClick={() => { setFileIds([]); setBranchIds([]); }}>Clear</button>
        </div>
      </details>

      {compact ? (
        fields.map((f) => (
          <div key={f.field} className="card field-card" data-testid={`row-${f.field}`}>
            <div className="field-head">
              <strong>{f.label}</strong>
              <span className={`badge ${STATUS_KIND[f.status]}`}>{f.statusLabel}</span>
            </div>
            <FieldValues f={f} matterId={ctx.matterId} canCorrect={canCorrect} onDone={refresh} />
          </div>
        ))
      ) : (
        <div className="card table-card">
        <table className="table">
          <thead>
            <tr><th style={{ width: '14%' }}>Detail</th><th>Values found and their sources</th><th style={{ width: '24%' }}>Review status</th></tr>
          </thead>
          <tbody>
            {fields.map((f) => (
              <tr key={f.field} data-testid={`row-${f.field}`}>
                <td><strong>{f.label}</strong></td>
                <td><FieldValues f={f} matterId={ctx.matterId} canCorrect={canCorrect} onDone={refresh} /></td>
                <td>
                  <span className={`badge ${STATUS_KIND[f.status]}`}>{f.statusLabel}</span>
                  {f.correction && <div className="small" style={{ marginTop: 6 }}>Lawyer correction entered — <strong>not partner approval</strong>.</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}

      {needsReview.length > 0 && (
        <div className="card">
          <h4>References that need attention ({needsReview.length})</h4>
          {needsReview.map((c) => <Citation key={c.id} matterId={ctx.matterId} c={c} />)}
        </div>
      )}
      <p className="muted small">
        Values are found by code in the document text (dates, INR amounts, days). Each value links to the exact file version
        and sentence; replacing a file never redirects existing links. A missing value is shown as Unknown, never as 0.
      </p>
    </div>
  );
}

// The values of one detail (with their sources), unknown statements, and the
// lawyer correction box.
function FieldValues({ f, matterId, canCorrect, onDone }) {
  return (
    <>
      {f.values.map((v) => (
        <div key={v.valueNorm} className="value-group">
          <div className="value">{v.display}{v.proposedOnly && <span className="muted small"> (proposed)</span>}</div>
          {v.citations.map((c) => <Citation key={c.id} matterId={matterId} c={c} />)}
        </div>
      ))}
      {f.unknownStatements.map((c) => (
        <div key={c.id} className="value-group">
          <div className="value muted">Not agreed / missing</div>
          <Citation matterId={matterId} c={c} />
        </div>
      ))}
      {!f.values.length && !f.unknownStatements.length && <div className="muted">No value found in the reviewed sources.</div>}
      {f.notStatedIn.length > 0 && <div className="muted small">Not stated in: {f.notStatedIn.join(', ')}</div>}
      <CorrectionBox field={f} matterId={matterId} canCorrect={canCorrect} onDone={onDone} />
    </>
  );
}

function CorrectionBox({ field, matterId, canCorrect, onDone }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState(null);
  const history = useMemo(() => field.correctionHistory.filter((c) => c.withdrawnAt), [field]);
  const c = field.correction;
  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api.post(`/matters/${matterId}/corrections`, { field: field.field, value, note: note || undefined });
      setOpen(false);
      setValue('');
      setNote('');
      onDone();
    } catch (err) {
      setError(err.message);
    }
  };
  return (
    <div className="correction">
      {c && (
        <div className="value-group corrected">
          <div className="value">{c.display} <span className="badge info">Lawyer correction</span></div>
          <div className="small muted">
            by {c.createdByName} · {fmtDate(c.createdAt)}{c.note ? ` · “${c.note}”` : ''} — not partner approval; the document values above are unchanged.
          </div>
          {canCorrect && (
            <button type="button" className="link small" onClick={async () => { await api.post(`/findings/${c.id}/withdraw`); onDone(); }}>Withdraw correction</button>
          )}
        </div>
      )}
      {history.length > 0 && (
        <details className="small muted">
          <summary>Earlier corrections ({history.length})</summary>
          {history.map((h) => <div key={h.id}>{h.display} by {h.createdByName} · {fmtDate(h.createdAt)} — withdrawn {fmtDate(h.withdrawnAt)}{h.withdrawnByName ? ` by ${h.withdrawnByName}` : ''}</div>)}
        </details>
      )}
      {canCorrect && !open && <button type="button" className="link small" onClick={() => setOpen(true)}>✎ Enter lawyer correction</button>}
      {open && (
        <form className="row small" onSubmit={submit}>
          <input value={value} onChange={(e) => setValue(e.target.value)} placeholder={field.field === 'effective_date' ? '1 July 2027' : field.field === 'liability_cap' ? 'INR 4,000,000' : '30 days'} aria-label="Corrected value" />
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason / source (optional)" aria-label="Reason" />
          <button className="btn small primary" disabled={!value.trim()}>Save correction</button>
          <button type="button" className="btn small" onClick={() => setOpen(false)}>Cancel</button>
          {error && <span className="error">{error}</span>}
        </form>
      )}
    </div>
  );
}
