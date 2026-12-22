// The case's source documents, kept beside the draft. A file and its newer
// replacements (same source id, e.g. 01 -> 07) are ONE document with several
// versions. Clicking a citation anywhere on the page opens that exact version
// here and highlights the cited sentence. A citation never jumps to "the latest".
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import FilePreview from './FilePreview.jsx';

const familyKey = (f) => f.source_id || f.id;

function versionLabel(f, latestId) {
  const v = f.source_revision ? `v${f.source_revision}` : 'v1';
  if (f.status === 'archived') return `${v} (archived)`;
  if (f.id === latestId && f.status === 'active') return `${v} (current)`;
  return `${v} (older version)`;
}

/**
 * target: { fileId, paragraphIdx, sentence, nonce } — the citation to show.
 */
export default function SourcesPane({ matterId, defaultFileId, target, onClearTarget }) {
  const tree = useQuery({ queryKey: ['tree', matterId], queryFn: () => api.get(`/matters/${matterId}/tree`) });
  const files = useMemo(() => tree.data?.files || [], [tree.data]);

  // One entry per document; its versions newest first.
  const families = useMemo(() => {
    const map = new Map();
    for (const f of files) {
      const k = familyKey(f);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(f);
    }
    for (const list of map.values()) list.sort((a, b) => (b.source_revision || 0) - (a.source_revision || 0));
    return [...map.entries()]
      .map(([key, versions]) => ({ key, versions, latest: versions.find((v) => v.status === 'active') || versions[0] }))
      .sort((a, b) => a.latest.name.localeCompare(b.latest.name));
  }, [files]);

  const [fileId, setFileId] = useState(defaultFileId || null);
  // A clicked citation opens its exact file version.
  useEffect(() => { if (target?.fileId) setFileId(target.fileId); }, [target]);

  const current = files.find((f) => f.id === fileId) || families[0]?.latest;
  const family = current ? families.find((fam) => fam.key === familyKey(current)) : null;
  const showTarget = target && current && target.fileId === current.id;

  if (tree.isLoading) return <div className="sources-pane"><p className="muted">Loading sources…</p></div>;
  if (!files.length) return <div className="sources-pane"><h3 className="pane-title">Sources</h3><p className="muted">This case has no source files yet.</p></div>;

  return (
    <div className="sources-pane">
      <div className="pane-title-row">
        <h3 className="pane-title">Sources</h3>
        <a className="small" href={`/files/${current.id}/download`} title="Download the original file, unchanged">⬇ Original</a>
      </div>
      <div className="sources-head">
        <label>Document
          <select
            value={family?.key || ''}
            onChange={(e) => { const fam = families.find((x) => x.key === e.target.value); setFileId(fam.latest.id); onClearTarget?.(); }}
            aria-label="Source document"
          >
            {families.map((fam) => <option key={fam.key} value={fam.key}>{fam.latest.name}</option>)}
          </select>
        </label>
        <label>Version
          <select value={current?.id || ''} onChange={(e) => { setFileId(e.target.value); onClearTarget?.(); }} aria-label="Source version">
            {(family?.versions || []).map((f) => <option key={f.id} value={f.id}>{versionLabel(f, family.latest.id)}</option>)}
          </select>
        </label>
      </div>
      {(current.id !== family.latest.id || current.status === 'archived') && (
        <div className="sources-file small">
          {current.id !== family.latest.id && <span className="badge warn">Older version</span>}
          {current.status === 'archived' && <span className="badge">Archived</span>}
          <span className="muted">{current.id !== family.latest.id ? `Showing ${current.name}; the current version is ${family.latest.name}.` : `${current.name} is archived.`}</span>
        </div>
      )}
      {showTarget && target.sentence && (
        <div className="cited-banner">
          <div className="cited-label">
            Cited sentence · v{current.source_revision || 1}
            <button type="button" className="link small" onClick={onClearTarget} aria-label="Clear the cited sentence">✕</button>
          </div>
          <div>{target.sentence}</div>
        </div>
      )}
      <FilePreview
        key={`${current.id}:${showTarget ? target.nonce : ''}`}
        fileId={current.id}
        highlight={showTarget ? target.paragraphIdx ?? null : null}
        sentence={showTarget ? target.sentence : null}
        compact
        bare
      />
    </div>
  );
}
