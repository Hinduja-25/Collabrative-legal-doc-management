// The pages that open in place of the draft: one version, read-only, and what
// changed between two versions. A narrow bar on top leads back to the draft.
import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, qs } from '../lib/api.js';
import { draftName, fmtUntil } from '../lib/format.js';
import { versionName, versionNote } from '../lib/versions.js';
import { ArrowIcon } from './AppChrome.jsx';
import BlocksView from './BlocksView.jsx';
import CompareView from './CompareView.jsx';

export default function VersionPages({ documentId, branchId, compare, revisionId, blockId, sentence }) {
  // The draft as it is now; asked for again each time, because it changes while people write.
  const now = useQuery({ queryKey: ['draft-now', branchId, compare || revisionId], queryFn: () => api.get(`/branches/${branchId}`) });
  const nowId = now.data?.head.id;
  const q = useQuery({ queryKey: ['revision', revisionId], queryFn: () => api.get(`/revisions/${revisionId}`), enabled: !compare });
  const r = compare ? null : q.data?.revision;
  const compareLink = (from, to) => `/documents/${documentId}${qs({ branch: branchId, compare: `${from},${to}` })}`;
  const [from, to] = (compare || '').split(',');
  return (
    <>
      <div className="version-bar">
        {/* Back to the panel it was opened from; a citation opens a version from another one. */}
        <Link className="btn version-back" to={`/documents/${documentId}${qs({ branch: branchId })}`} state={blockId ? null : { panel: 'history' }}><ArrowIcon size={16} />Back to the draft</Link>
        {r && (
          <div className="version-bar-actions">
            {r.parent1Id && <Link className="btn" to={compareLink(r.parent1Id, r.id)} title="Compare this version with the one it was made from">What changed here</Link>}
            {nowId && nowId !== r.id && <Link className="btn" to={compareLink(r.id, nowId)}>Compare with the draft now</Link>}
            <a className="btn" href={`/revisions/${r.id}/export.docx`}>Download as Word</a>
          </div>
        )}
      </div>
      <div className="doc-scroll" key={compare || revisionId}>
        {compare ? <CompareView from={from} to={to} nowId={nowId} openLink={(id) => `/documents/${documentId}${qs({ branch: branchId, rev: id })}`} />
          : q.isLoading ? <div className="skeleton doc-sk-sheet" role="status" aria-label="Loading the version" />
            : q.error ? <p className="error">This version is not available.</p>
              : <OneVersion r={r} branchId={branchId} nowId={nowId} blockId={blockId} sentence={sentence} />}
      </div>
    </>
  );
}

// One exact version (citations open this, never "the latest").
function OneVersion({ r, branchId, nowId, blockId, sentence }) {
  useEffect(() => {
    if (blockId) setTimeout(() => document.querySelector(`.revision-view [data-block-id="${CSS.escape(blockId)}"]`)?.scrollIntoView({ block: 'center' }), 50);
  }, [blockId]);
  const note = versionNote(r);
  const isNow = nowId ? nowId === r.id : r.isHead;
  return (
    <>
      <div className="version-head">
        <span className="eyebrow">Version {r.seq}</span>
        <h2 className="version-title">{versionName(r)}</h2>
        {note && <p>{note}</p>}
        <p className="muted">{r.authorName}, {fmtUntil(r.createdAt)} · {draftName(r.branchName)}</p>
        <p className="version-state">
          {r.working ? 'These changes are not saved as a version yet, so this text can still change.'
            : isNow ? 'This is the text of the draft now.'
              : r.isHead && r.branchId !== branchId ? `This is the text of ${r.branchName === 'main' ? 'the main draft' : `“${r.branchName}”`} now.`
                : 'This is an earlier text, exactly as it was. You can read it here, but not change it.'}
        </p>
      </div>
      <div className="revision-view">
        <BlocksView
          content={r.content}
          renderExtra={(b) => (b.blockId === blockId ? <span className="badge info">{sentence ? 'Cited' : 'Cited paragraph'}</span> : null)}
        />
      </div>
      {blockId && <style>{`.revision-view [data-block-id="${CSS.escape(blockId)}"] { background: var(--mark); }`}</style>}
    </>
  );
}
