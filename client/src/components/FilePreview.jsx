import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { fmtDate } from '../lib/format.js';
import BlocksView from './BlocksView.jsx';

// Shows an original source exactly as uploaded (PDF in the browser viewer, DOCX
// rendered from its parsed content) plus the extracted paragraphs used for
// citations. `highlight` = paragraph index to highlight (sentence link target).
// `bare`: inside the Sources pane, which already shows the file name and the
// download link, so only the content is rendered.
export default function FilePreview({ fileId, highlight = null, sentence = null, onClose, compact = false, bare = false }) {
  const meta = useQuery({ queryKey: ['file', fileId], queryFn: () => api.get(`/files/${fileId}`), retry: false });
  const paras = useQuery({ queryKey: ['paras', fileId], queryFn: () => api.get(`/files/${fileId}/paragraphs`), retry: false });
  const [preview, setPreview] = useState({ state: 'loading' });
  const [view, setView] = useState(highlight !== null ? 'text' : 'original');

  useEffect(() => {
    if (highlight !== null) setView('text');
  }, [highlight, fileId]);

  useEffect(() => {
    let url = null;
    let cancelled = false;
    setPreview({ state: 'loading' });
    (async () => {
      try {
        const res = await api.raw(`/files/${fileId}/preview`);
        if (res.headers.get('content-type')?.includes('application/pdf')) {
          url = URL.createObjectURL(await res.blob());
          if (!cancelled) setPreview({ state: 'pdf', url });
        } else {
          const data = await res.json();
          if (!cancelled) setPreview({ state: 'docx', content: data.content });
        }
      } catch (e) {
        if (!cancelled) setPreview({ state: e.status === 410 ? 'unavailable' : 'error', message: e.message, status: e.status });
      }
    })();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [fileId]);

  useEffect(() => {
    if (view === 'text' && highlight !== null) {
      setTimeout(() => document.getElementById(`para-${fileId}-${highlight}`)?.scrollIntoView({ block: 'center' }), 50);
    }
  }, [view, highlight, paras.data, fileId]);

  if (meta.error) {
    return (
      <section className="card">
        <h3>Source unavailable</h3>
        <p className="muted">{meta.error.status === 404 ? 'This file does not exist or you no longer have access to it.' : meta.error.message}</p>
        {onClose && <button className="btn small" onClick={onClose}>Close</button>}
      </section>
    );
  }
  const f = meta.data?.file;
  return (
    <section className={`card preview ${compact ? 'compact' : ''} ${bare ? 'bare' : ''}`}>
      {!bare && (
        <div className="row space">
          <h3>{f ? f.name : 'Loading…'}</h3>
          {onClose && <button className="btn small" onClick={onClose}>Close</button>}
        </div>
      )}
      {f && (
        <p className="muted small">
          {f.sourceId && <>Source {f.sourceId}, version {f.sourceRevision} · </>}
          uploaded {fmtDate(f.createdAt)} · SHA-256 {f.sha256.slice(0, 12)}…{' '}
          {f.status === 'superseded' && <span className="badge warn">Older version{f.replacedBy ? ` — replaced by v${f.replacedBy.source_revision}` : ''}</span>}
          {f.status === 'archived' && <span className="badge">Archived</span>}
        </p>
      )}
      <div className="row">
        <button className={`btn small ${view === 'original' ? 'active' : ''}`} onClick={() => setView('original')}>Original</button>
        <button className={`btn small ${view === 'text' ? 'active' : ''}`} onClick={() => setView('text')}>Extracted text (citations)</button>
        {f && !bare && <a className="btn small" href={`/files/${fileId}/download`}>Download</a>}
      </div>
      {view === 'original' && (
        <div className="preview-body">
          {preview.state === 'loading' && <p>Loading…</p>}
          {preview.state === 'unavailable' && <p className="error">Source unavailable — the stored original could not be opened.</p>}
          {preview.state === 'error' && <p className="error">{preview.status === 404 ? 'Not found' : preview.message}</p>}
          {preview.state === 'pdf' && <iframe title="PDF preview" src={preview.url} className="pdf-frame" />}
          {preview.state === 'docx' && <div className="docx-view"><BlocksView content={preview.content} /></div>}
        </div>
      )}
      {view === 'text' && (
        <ol className="paras" start={0}>
          {paras.data?.paragraphs.map((p) => (
            <li key={p.idx} id={`para-${fileId}-${p.idx}`} className={`${p.kind} ${highlight === p.idx ? 'hl' : ''}`}>
              {highlight === p.idx && sentence ? <MarkSentence text={p.text} sentence={sentence} /> : p.text}
            </li>
          ))}
        </ol>
      )}
      {f?.importReport && (
        <details className="small">
          <summary>Import report</summary>
          <p><strong>Kept:</strong> {f.importReport.preserved?.join(', ')}</p>
          {!!f.importReport.notImported?.length && <p><strong>Not imported / may differ:</strong> {f.importReport.notImported.join('; ')}</p>}
        </details>
      )}
    </section>
  );
}

// Marks the cited sentence inside its paragraph.
function MarkSentence({ text, sentence }) {
  const i = text.indexOf(sentence);
  if (i === -1) return text;
  return <>{text.slice(0, i)}<mark className="cited">{sentence}</mark>{text.slice(i + sentence.length)}</>;
}
