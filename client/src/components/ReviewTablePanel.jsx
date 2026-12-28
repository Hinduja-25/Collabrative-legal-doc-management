// Review table: effective date, liability cap and notice period, with every
// value linked to the exact source version and sentence it came from.
import { createContext, useContext, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs } from '../lib/api.js';
import { can, fmtDate } from '../lib/format.js';
import { DocIcon, FileIcon } from './AppChrome.jsx';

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
  const Icon = s.type === 'file' ? FileIcon : DocIcon;
  return (
    <div className="citation">
      <div className="citation-src">
        <Link
          className="citation-link"
          to={citationLink(matterId, c)}
          title="Open the exact version and sentence"
          onClick={(e) => { if (open && open(c)) e.preventDefault(); }}
        >
          <Icon size={14} />
          <span className="cite-name">{s.type === 'file' ? `${s.name}${s.sourceRevision ? ` (v${s.sourceRevision})` : ''}` : s.name}</span>
          {c.location ? <span className="cite-loc"> · {c.location}</span> : ''}
        </Link>
        {c.proposed && <span className="badge info">proposed</span>}
        {label && <span className={`badge ${label[0]}`}>{label[1]}</span>}
      </div>
      <div className="sentence">“{c.sentence}”</div>
    </div>
  );
}

// Two to compare at the start: the file the document came from (if any) and the
// first files in use, then drafts when the case has fewer than two files.
function firstPick(choices, firstFileId) {
  const { sources = [], drafts = [] } = choices || {};
  const rank = (s) => (s.id === firstFileId ? 0 : s.status === 'active' ? 1 : 2);
  const files = [...sources].sort((a, b) => rank(a) - rank(b)).slice(0, 2).map((s) => s.id);
  return { files, branches: drafts.slice(0, 2 - files.length).map((d) => d.id) };
}

const STATUS_KIND = { different: 'bad', unknown: 'warn', proposed_only: 'warn', consistent: 'ok' };
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// compact: one column for the narrow side panel next to a draft.
// firstFileId: the file the open document came from, ticked at the start.
export default function ReviewTablePanel({ ctx, compact = false, firstFileId }) {
  const qc = useQueryClient();
  const [picked, setPicked] = useState(null); // { files, branches }, null = not chosen yet
  const [reading, setReading] = useState(null);
  const load = (files, branches) => api.get(`/matters/${ctx.matterId}/review-table${qs({ files: files.join(',') || '-', branches: branches.join(',') || '-' })}`);
  // What can be compared, without any values. Two are ticked at the start.
  const choices = useQuery({ queryKey: ['review-table', ctx.matterId, 'choices'], queryFn: () => load([], []) });
  const { files: selFiles, branches: selBranches } = picked || firstPick(choices.data, firstFileId);
  const q = useQuery({
    queryKey: ['review-table', ctx.matterId, selFiles, selBranches],
    queryFn: () => load(selFiles, selBranches),
    enabled: !!choices.data,
    placeholderData: (prev) => prev, // keep the table on screen while a new selection loads
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['review-table', ctx.matterId] });
  const canCorrect = can(ctx.permissions, 'correct_finding');
  if (choices.error) return <div className="banner bad" role="alert">{choices.error.message}</div>;
  if (!choices.data || q.isLoading) return <p className="muted">Loading…</p>;
  if (q.error) return <div className="banner bad" role="alert">{q.error.message}</div>;
  const { fields, sources, drafts, needsReview } = q.data;
  const flip = (list, id) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const readValues = async (id) => {
    setReading(id);
    try { 
      await api.post(`/branches/${id}/findings`);
      // Tick the draft, so the values just read are shown.
      if (!selBranches.includes(id)) setPicked({ files: selFiles, branches: [...selBranches, id] });
      refresh();
    } finally { setReading(null); }
  };
  const nothingPicked = !selFiles.length && !selBranches.length;
  const jump = (field) => document.getElementById(`field-${field}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <div className={`review-table ${compact ? 'compact' : ''}`}>
      {!compact && (
        <div className="rt-summary" aria-label="Summary">
          {fields.map((f) => (
            <button key={f.field} type="button" className={`rt-tile status-${STATUS_KIND[f.status]}`} onClick={() => jump(f.field)}>
              <span className="rt-tile-label">{f.label}</span>
              <span className="rt-tile-values">
                {f.values.length
                  ? f.values.map((v) => <span key={v.valueNorm} className={v.proposedOnly ? 'is-proposed' : ''}>{v.display}</span>)
                  : <span className="muted">Unknown</span>}
              </span>
              {f.correction && <span className="rt-tile-corr">Lawyer correction: {f.correction.display}</span>}
              <span className={`badge ${STATUS_KIND[f.status]}`}>{f.statusLabel}</span>
            </button>
          ))}
          {needsReview.length > 0 && (
            <button type="button" className="rt-tile status-bad attention" onClick={() => document.getElementById('rt-attention')?.scrollIntoView({ behavior: 'smooth' })}>
              <span className="rt-tile-label">References</span>
              <span className="rt-tile-values"><span>{needsReview.length}</span></span>
              <span className="badge bad">Need attention</span>
            </button>
          )}
        </div>
      )}

      <section className="card rt-sources">
        <strong>Compare these documents</strong>
        <details className="rt-pick-group">
          <summary>Source files <span className="muted">{selFiles.length} of {sources.length} ticked</span></summary>
          <div className="source-picks">
            {sources.map((s) => (
              <label key={s.id} className={`pick${selFiles.includes(s.id) ? ' on' : ''}`}>
                <input type="checkbox" checked={selFiles.includes(s.id)} onChange={() => setPicked({ files: flip(selFiles, s.id), branches: selBranches })} />
                <span className="pick-icon" aria-hidden="true"><FileIcon size={15} /></span>
                <span className="pick-name">{s.name}{s.source_revision ? ` (v${s.source_revision})` : ''}</span>
                {s.status === 'superseded' && <span className="badge warn">Older version</span>}
                {s.status === 'archived' && <span className="badge">Archived</span>}
              </label>
            ))}
          </div>
        </details>
        {drafts.length > 0 && (
          <details className="rt-pick-group">
            <summary>Drafts <span className="muted">{selBranches.length} of {drafts.length} ticked</span></summary>
            <div className="source-picks">
              {drafts.map((d) => (
                <div key={d.id} className={`pick draft${selBranches.includes(d.id) ? ' on' : ''}`}>
                  <label>
                    <input type="checkbox" checked={selBranches.includes(d.id)} onChange={() => setPicked({ files: selFiles, branches: flip(selBranches, d.id) })} />
                    <span className="pick-icon" aria-hidden="true"><DocIcon size={15} /></span>
                    <span className="pick-name">Draft: {d.title} <span className="branch-pill">⎇ {d.name}</span></span>
                  </label>
                  {canCorrect && (
                    <button
                      type="button"
                      className="btn small"
                      disabled={reading === d.id}
                      onClick={() => readValues(d.id)}
                      title="Read the values from the current saved version of this draft"
                    >{reading === d.id ? 'Reading…' : 'Read values from current version'}</button>
                  )}
                </div>
              ))}
            </div>
          </details>
        )}
        <div className="rt-pick-actions small">
          <button type="button" className="link" onClick={() => setPicked({ files: sources.map((s) => s.id), branches: drafts.map((d) => d.id) })}>Select all</button>
          <button type="button" className="link" onClick={() => setPicked({ files: [], branches: [] })}>Clear</button>
          {q.isFetching && <span className="muted">Updating…</span>}
        </div>
      </section>

      {nothingPicked && <div className="banner warn">Tick at least one file or draft to compare.</div>}

      {fields.map((f) => (
        <section key={f.field} id={`field-${f.field}`} className={`card field-card status-${STATUS_KIND[f.status]}`} data-testid={`row-${f.field}`}>
          <div className="field-head">
            <h3 className="field-title">{f.label}</h3>
            <span className={`badge ${STATUS_KIND[f.status]}`}>{f.statusLabel}</span>
          </div>
          {f.correction && (
            <p className="small correction-note">Lawyer correction entered — <strong>not partner approval</strong>.</p>
          )}
          <FieldValues f={f} matterId={ctx.matterId} canCorrect={canCorrect} onDone={refresh} />
        </section>
      ))}

      {needsReview.length > 0 && (
        <section className="card rt-attention" id="rt-attention">
          <div className="card-head">
            <h2>References that need attention</h2>
            <span className="count">{needsReview.length}</span>
          </div>
          {needsReview.map((c) => <Citation key={c.id} matterId={ctx.matterId} c={c} />)}
        </section>
      )}
      <p className="muted small rt-note">
        Values are found by code in the document text (dates, INR amounts, days). Each value links to the exact file version
        and sentence; replacing a file never redirects existing links. A missing value is shown as Unknown, never as 0.
      </p>
    </div>
  );
}

// The values of one detail (each with its sources side by side), the statements
// that say it is not agreed, and the lawyer correction box.
function FieldValues({ f, matterId, canCorrect, onDone }) {
  const unknown = f.unknownStatements;
  return (
    <>
      {(f.values.length > 0 || unknown.length > 0) && (
        <div className="value-grid">
          {f.values.map((v) => (
            <div key={v.valueNorm} className={`value-group${v.proposedOnly ? ' proposed' : ''}`}>
              <div className="value-head">
                <div className="value">{v.display}{v.proposedOnly && <span className="value-tag"> (proposed)</span>}</div>
                <span className="muted small">{plural(v.citations.length, 'source')}</span>
              </div>
              {v.citations.map((c) => <Citation key={c.id} matterId={matterId} c={c} />)}
            </div>
          ))}
          {unknown.length > 0 && (
            <div className="value-group unknown">
              <div className="value-head">
                <div className="value">Not agreed / missing</div>
                <span className="muted small">{plural(unknown.length, 'statement')}</span>
              </div>
              {unknown.map((c) => <Citation key={c.id} matterId={matterId} c={c} />)}
            </div>
          )}
        </div>
      )}
      {!f.values.length && !unknown.length && <div className="value-empty muted">No value found in the reviewed sources.</div>}
      {f.notStatedIn.length > 0 && (
        <div className="not-stated small">
          <span className="muted">Not stated in:</span>
          {f.notStatedIn.map((n) => <span key={n} className="not-stated-file">{n}</span>)}
        </div>
      )}
      <CorrectionBox field={f} matterId={matterId} canCorrect={canCorrect} onDone={onDone} />
    </>
  );
}

const PLACEHOLDER = { effective_date: '1 July 2027', liability_cap: 'INR 4,000,000' };

function CorrectionBox({ field, matterId, canCorrect, onDone }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const history = useMemo(() => field.correctionHistory.filter((c) => c.withdrawnAt), [field]);
  const c = field.correction;
  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api.post(`/matters/${matterId}/corrections`, { field: field.field, value, note: note || undefined });
      setOpen(false);
      setValue('');
      setNote('');
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  if (!c && !history.length && !canCorrect) return null;
  return (
    <div className="correction">
      {c && (
        <div className="value-group corrected">
          <div className="value-head">
            <div className="value">{c.display} <span className="badge info">Lawyer correction</span></div>
            {canCorrect && (
              <button type="button" className="link small" onClick={async () => { await api.post(`/findings/${c.id}/withdraw`); onDone(); }}>Withdraw correction</button>
            )}
          </div>
          <div className="small muted">
            by {c.createdByName} · {fmtDate(c.createdAt)}{c.note ? ` · “${c.note}”` : ''} — not partner approval; the document values above are unchanged.
          </div>
        </div>
      )}
      {history.length > 0 && (
        <details className="small muted correction-history">
          <summary>Earlier corrections ({history.length})</summary>
          {history.map((h) => <div key={h.id}>{h.display} by {h.createdByName} · {fmtDate(h.createdAt)} — withdrawn {fmtDate(h.withdrawnAt)}{h.withdrawnByName ? ` by ${h.withdrawnByName}` : ''}</div>)}
        </details>
      )}
      {canCorrect && !open && <button type="button" className="btn small correction-open" onClick={() => setOpen(true)}>✎ Enter lawyer correction</button>}
      {open && (
        <form className="correction-form" onSubmit={submit}>
          <label className="inline-label">Corrected value
            <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder={PLACEHOLDER[field.field] || '30 days'} aria-label="Corrected value" />
          </label>
          <label className="inline-label">Reason / source (optional)
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. agreed on the call of 20 June" aria-label="Reason" />
          </label>
          <div className="correction-actions">
            <button className="btn small primary" disabled={!value.trim() || busy}>Save correction</button>
            <button type="button" className="btn small" onClick={() => { setOpen(false); setError(null); }}>Cancel</button>
          </div>
          <p className="muted small correction-hint">Saved as a lawyer correction next to the document values. It is not a partner approval.</p>
          {error && <div className="banner bad" role="alert">{error}</div>}
        </form>
      )}
    </div>
  );
}
