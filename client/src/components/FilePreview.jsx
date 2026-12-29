import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { fmtDate } from '../lib/format.js';
import BlocksView from './BlocksView.jsx';
import { FileIcon } from './AppChrome.jsx';

// Shows an original source exactly as uploaded (PDF in the browser viewer, DOCX
// rendered from its parsed content) plus the extracted paragraphs used for
// citations. `highlight` = paragraph index to highlight (sentence link target).
// `bare`: inside the Sources pane, which already shows the file name and the
// download link, so only the content is rendered.
export default function FilePreview({ fileId, highlight = null, sentence = null, onClose, onOpenFile, compact = false, bare = false }) {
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
        <div className="preview-head">
          <span className={`preview-icon ${f?.kind || ''}`} aria-hidden="true"><FileIcon size={22} /></span>
          <div className="preview-title">
            <h3>{f ? f.name : <span className="skeleton preview-sk-name" />}</h3>
            {f && <div className="muted small">{f.kind === 'pdf' ? 'PDF' : 'Word document'}{f.sourceId && <> · version {f.sourceRevision}</>}</div>}
          </div>
          <div className="preview-actions">
            {f && <a className="btn" href={`/files/${fileId}/download`}>Download</a>}
            {onClose && <button className="btn small" onClick={onClose} aria-label="Close preview">Close</button>}
          </div>
        </div>
      )}
      {f && (
        <p className="muted small preview-meta">
          {bare && f.sourceId && <>Source {f.sourceId}, version {f.sourceRevision} · </>}
          {bare ? 'uploaded' : 'Uploaded'} {fmtDate(f.createdAt)}{bare && <> · SHA-256 <code>{f.sha256.slice(0, 12)}…</code></>}{' '}
          {f.status === 'superseded' && <span className="badge warn">Older version{f.replacedBy ? ` — replaced by v${f.replacedBy.source_revision}` : ''}</span>}
          {f.status === 'archived' && <span className="badge">Archived</span>}
          {onOpenFile && f.replacedBy && <> <button type="button" className="link" onClick={() => onOpenFile(f.replacedBy.id)}>Open the newer version</button></>}
        </p>
      )}
      <div className="seg" role="group" aria-label="View">
        <button type="button" className={`seg-btn${view === 'original' ? ' active' : ''}`} aria-pressed={view === 'original'} onClick={() => setView('original')}>Original</button>
        <button type="button" className={`seg-btn${view === 'text' ? ' active' : ''}`} aria-pressed={view === 'text'} onClick={() => setView('text')}>Numbered paragraphs</button>
      </div>
      {view === 'original' && (
        <div className="preview-body">
          {preview.state === 'loading' && <div className="skeleton preview-sk" role="status" aria-label="Loading the file" />}
          {preview.state === 'unavailable' && <p className="error">Source unavailable — the stored original could not be opened.</p>}
          {preview.state === 'error' && <p className="error">{preview.status === 404 ? 'Not found' : preview.message}</p>}
          {preview.state === 'pdf' && <iframe title="PDF preview" src={preview.url} className="pdf-frame" />}
          {preview.state === 'docx' && <div className="docx-view"><BlocksView content={preview.content} /></div>}
        </div>
      )}
      {view === 'text' && paras.isLoading && <div className="skeleton preview-sk" role="status" aria-label="Loading the text" />}
      {view === 'text' && paras.error && <p className="error" role="alert">{paras.error.message}</p>}
      {view === 'text' && paras.data && (
        <ol className="paras" start={0}>
          {paras.data.paragraphs.map((p) => (
            <li key={p.idx} id={`para-${fileId}-${p.idx}`} className={`${p.kind} ${highlight === p.idx ? 'hl' : ''}`}>
              {highlight === p.idx && sentence ? <MarkSentence text={p.text} sentence={sentence} /> : p.text}
            </li>
          ))}
        </ol>
      )}
      {f && (f.importReport || !bare) && (
        <details className="small preview-report">
          <summary>{bare ? 'Import report' : 'Technical details'}</summary>
          {!bare && <p>{f.sourceId && <>Source {f.sourceId}, version {f.sourceRevision} · </>}SHA-256 <code>{f.sha256}</code></p>}
          {f.importReport && <p><strong>Kept:</strong> {f.importReport.preserved?.join(', ')}</p>}
          {!!f.importReport?.notImported?.length && <p><strong>Not imported / may differ:</strong> {f.importReport.notImported.join('; ')}</p>}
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
