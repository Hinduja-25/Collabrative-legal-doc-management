import { Link } from 'react-router-dom';

export default function SearchResults({ results, onOpenFile }) {
  if (!results.length) return <p className="muted">No results.</p>;
  return (
    <ul className="results">
      {results.map((r, i) => (
        <li key={i}>
          {r.type === 'document' ? (
            <Link to={`/documents/${r.documentId}`}>📝 {r.name}</Link>
          ) : onOpenFile ? (
            <button className="link" onClick={() => onOpenFile(r.fileId, r.paragraphIdx)}>📄 {r.name}</button>
          ) : (
            <Link to={`/cases/${r.matterId}/files?file=${r.fileId}${r.paragraphIdx !== undefined ? `&p=${r.paragraphIdx}` : ''}`}>📄 {r.name}</Link>
          )}
          {r.status && r.status !== 'active' && <span className="badge warn">{r.status === 'superseded' ? 'Older version' : r.status}</span>}
          {r.snippet && <div className="snippet">{r.snippet}</div>}
        </li>
      ))}
    </ul>
  );
}
