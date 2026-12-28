// The history of one draft, newest first: only what somebody did on purpose
// (saved, imported, merged, brought back, AI accepted). Automatic versions and
// the versions of other drafts are listed only when asked for.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs } from '../lib/api.js';
import { dayLabel, draftName, fmtDate } from '../lib/format.js';
import { NoteWindow } from './VersionNote.jsx';
import { Form, Window } from './Window.jsx';

// What happened, in a few words. A saved version is called by its note.
const WHAT = {
  import: 'Imported from Word',
  source_import: 'Imported from a file',
  restore: 'Brought back an earlier version',
  merge: 'Merged a draft',
  ai: 'AI suggestion accepted',
  ai_undo: 'AI suggestion undone',
  edit: 'Automatic version',
};
const what = (v) => (v.working ? 'Changes not saved as a version yet' : WHAT[v.kind] || v.note || 'Saved version');
const noteOf = (v) => (WHAT[v.kind] && v.note !== `Restored the text of version ${v.restoredFromSeq}` ? v.note?.replace(/^Imported from /, '') : null);
const time = (v) => new Date(v.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

// The versions this draft grew from, without the automatic ones.
function ofThisDraft(versions, head) {
  const byId = new Map(versions.map((v) => [v.id, v]));
  const out = [];
  for (let v = head; v; v = byId.get(v.parent1Id)) if (v.kind !== 'edit') out.push(v);
  return out;
}

function toDays(versions) {
  const days = [];
  for (const v of versions) {
    const label = dayLabel(v.createdAt);
    if (days[days.length - 1]?.label !== label) days.push({ label, items: [] });
    days[days.length - 1].items.push(v);
  }
  return days;
}

export default function HistoryPanel({ documentId, branchId, branchName, canEdit, canBranch, savedKey }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [picked, setPicked] = useState(null); // versions ticked to compare; null = not comparing
  const [asking, setAsking] = useState(null); // open window: { what: 'restore', 'branch' or 'note', v }
  const [text, setText] = useState('');
  const [everything, setEverything] = useState(false);
  const q = useQuery({
    queryKey: ['history', documentId, savedKey],
    queryFn: () => api.get(`/documents/${documentId}/history${qs({ all: 1 })}`),
    placeholderData: keepPreviousData, // no "Loading…" flash each time a version is saved
    refetchInterval: 5000, // versions saved on other branches
  });
  if (q.isLoading) return <p className="muted" role="status">Loading the history…</p>;
  if (q.error && !q.data) return <div className="banner bad" role="alert">{q.error.message}</div>;
  const { versions } = q.data;
  const head = versions.find((v) => v.headOf.includes(branchName));
  const own = ofThisDraft(versions, head);
  const shown = everything ? versions : own;
  const refresh = () => Promise.all([
    qc.invalidateQueries({ queryKey: ['history', documentId] }),
    qc.invalidateQueries({ queryKey: ['document', documentId] }),
  ]);
  const ask = (what, v) => { setText(''); setAsking({ what, v }); };
  const close = () => setAsking(null);
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p.slice(-1), id]));
  const compare = () => {
    const seq = (id) => versions.find((v) => v.id === id).seq;
    const [a, b] = [...picked].sort((x, y) => seq(x) - seq(y));
    navigate(`/documents/${documentId}${qs({ branch: branchId, compare: `${a},${b}` })}`);
  };
  const row = (v) => (
    <Version
      key={v.id}
      v={v}
      current={v === head}
      everything={everything}
      picked={picked && picked.includes(v.id)}
      onPick={() => toggle(v.id)}
      onOpen={() => navigate(`/documents/${documentId}${qs({ branch: branchId, rev: v.id })}`)}
      onRestore={canEdit && !v.working && v !== head ? () => ask('restore', v) : null}
      onBranch={canBranch ? () => ask('branch', v) : null}
      onNote={canEdit && v.kind === 'checkpoint' && !v.note ? () => ask('note', v) : null}
    />
  );
  return (
    <div className="history">
      {picked ? (
        <div className="history-bar comparing">
          <span role="status">{picked.length === 2 ? 'Two versions ticked.' : picked.length ? 'Tick one more version.' : 'Tick two versions.'}</span>
          <button type="button" className="btn small primary" disabled={picked.length !== 2} onClick={compare}>Compare</button>
          <button type="button" className="btn small" onClick={() => setPicked(null)}>Cancel</button>
        </div>
      ) : (
        <div className="history-bar">
          <h3>History</h3>
          {shown.length > 1 && <button type="button" className="btn small" onClick={() => setPicked([])}>Compare two versions</button>}
        </div>
      )}
      {!everything && head?.kind === 'edit' && (
        <p className="history-unsaved">The latest changes are safe, but not in this list yet.{canEdit && <> Choose <strong>Save version</strong> at the top to add them.</>}</p>
      )}
      {toDays(shown).map((d) => (
        <section key={d.label}>
          <h4>{d.label}</h4>
          <ul className="plain versions">{d.items.map(row)}</ul>
        </section>
      ))}
      {(everything || versions.length > own.length) && (
        <button type="button" className="link history-all" onClick={() => { setEverything(!everything); if (picked) setPicked([]); }}>
          {everything ? 'Show only the saved versions of this draft' : 'Show automatic versions and other drafts too'}
        </button>
      )}
      {asking?.what === 'restore' && (
        <Window title="Bring back this version?" onClose={close}>
          <Form
            submit="Yes, bring it back"
            onBack={close}
            onSubmit={async () => {
              await api.post(`/revisions/${asking.v.id}/restore`, { branchId, note: text.trim() || undefined });
              await refresh();
              close();
            }}
          >
            <p>The draft goes back to the text of <strong>{what(asking.v)}</strong> ({asking.v.authorName}, {fmtDate(asking.v.createdAt)}). Nothing is lost: the text you have now is kept too.</p>
            <label className="pop-field">Reason (optional)<input autoFocus value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder="e.g. The client prefers the earlier wording" /></label>
          </Form>
        </Window>
      )}
      {asking?.what === 'note' && <NoteWindow documentId={documentId} revisionId={asking.v.id} onClose={close} />}
      {asking?.what === 'branch' && (
        <Window title="New branch from this version" onClose={close}>
          <Form
            submit="Create branch"
            ready={!!text.trim()}
            onBack={close}
            onSubmit={async () => {
              const r = await api.post(`/revisions/${asking.v.id}/branches`, { name: text.trim() });
              await refresh(); // the draft list must have it before it opens
              navigate(`/documents/${documentId}${qs({ branch: r.branchId })}`);
            }}
          >
            <p>A separate draft that starts with the text of <strong>{what(asking.v)}</strong>. Changes there do not affect the other drafts until you merge.</p>
            <label className="pop-field">Branch name<input autoFocus value={text} maxLength={120} onChange={(e) => setText(e.target.value)} placeholder="e.g. Higher liability cap" /></label>
          </Form>
        </Window>
      )}
    </div>
  );
}

// picked: null when not comparing, otherwise whether this version is ticked.
function Version({ v, current, everything, picked, onPick, onOpen, onRestore, onBranch, onNote }) {
  const [more, setMore] = useState(false);
  const people = v.kind === 'edit' ? v.editors.join(', ') || v.authorName : v.authorName;
  const others = v.kind === 'edit' ? [] : v.editors.filter((e) => e !== v.authorName);
  const parents = [v.parent1Seq, v.parent2Seq].filter((s) => s != null);
  const note = noteOf(v);
  const about = (
    <span className="version-about">
      <span className="version-what">{what(v)}</span>
      {note && <span className="version-note">{note}</span>}
      <span className="version-meta">{people}, {time(v)}{everything && ` · ${draftName(v.branchName)}`}</span>
      {current && <span className="badge ok">Current text</span>}
    </span>
  );
  if (picked !== null) {
    return (
      <li className={`version${picked ? ' picked' : ''}`}>
        <label className="version-pick"><input type="checkbox" checked={picked} onChange={onPick} />{about}</label>
      </li>
    );
  }
  return (
    <li className="version">
      <div className="version-row">
        {about}
        <div className="version-actions">
          <button type="button" className="btn small" aria-label={`Open: ${what(v)}`} onClick={onOpen}>Open</button>
          <button type="button" className={`btn small version-more${more ? ' open' : ''}`} aria-expanded={more} onClick={() => setMore(!more)}>More</button>
        </div>
      </div>
      {more && (
        <div className="version-extra">
          {onNote && <button type="button" className="link" onClick={onNote}>Add a note</button>}
          {onRestore && <button type="button" className="link" onClick={onRestore}>Bring back this version</button>}
          {onBranch && <button type="button" className="link" onClick={onBranch}>New branch from here</button>}
          <a className="link" href={`/revisions/${v.id}/export.docx`}>Download as Word</a>
          <span className="muted">Version {v.seq}{parents.length > 0 && `, made from version ${parents.join(' and version ')}`}{others.length > 0 && `. Includes changes by ${others.join(', ')}`}.</span>
        </div>
      )}
    </li>
  );
}
