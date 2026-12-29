// A list of search hits: document titles, file names and passages of extracted
// file text. The searched words are highlighted. Used by the Search page and
// by the search box on a case's Files tab (onOpenFile opens the preview there).
import { Link } from 'react-router-dom';
import { DocIcon, FileIcon } from './AppChrome.jsx';

export const TYPE_LABEL = { document: 'Document', file: 'File', text: 'Text in file' };
const kindOf = (name = '') => (/\.pdf$/i.test(name) ? 'pdf' : /\.docx$/i.test(name) ? 'docx' : 'file');

// Marks every occurrence of q in text (case-insensitive).
export function Highlight({ text, q }) {
  if (!text || !q) return text || null;
  const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${esc})`, 'gi'));
  return parts.map((p, i) => (i % 2 ? <mark key={i} className="hit">{p}</mark> : p));
}

export default function SearchResults({ results, onOpenFile, q = '' }) {
  if (!results.length) return <p className="muted">No results.</p>;
  return (
    <ul className="results">
      {results.map((r, i) => <ResultRow key={i} r={r} q={q} onOpenFile={onOpenFile} />)}
    </ul>
  );
}

function ResultRow({ r, q, onOpenFile }) {
  const kind = r.type === 'document' ? 'draft' : kindOf(r.name);
  const name = <Highlight text={r.name} q={q} />;
  let title;
  if (r.type === 'document') title = <Link className="result-title" to={`/documents/${r.documentId}`}>{name}</Link>;
  else if (onOpenFile) title = <button type="button" className="link result-title" onClick={() => onOpenFile(r.fileId, r.paragraphIdx)}>{name}</button>;
  else title = <Link className="result-title" to={`/cases/${r.matterId}/files?file=${r.fileId}${r.paragraphIdx !== undefined ? `&p=${r.paragraphIdx}` : ''}`}>{name}</Link>;
  return (
    <li className="result-row">
      <span className={`result-icon ${kind}`} aria-hidden="true">{r.type === 'document' ? <DocIcon /> : <FileIcon />}</span>
      <div className="result-body">
        <div className="result-line">
          {title}
          <span className="result-type">{TYPE_LABEL[r.type]}{r.type === 'text' && r.paragraphIdx != null ? `, paragraph ${r.paragraphIdx}` : ''}</span>
          {r.status && r.status !== 'active' && <span className="badge warn">{r.status === 'superseded' ? 'Older version' : r.status}</span>}
        </div>
        {r.snippet && <div className="snippet"><Highlight text={r.snippet} q={q} /></div>}
      </div>
    </li>
  );
}
