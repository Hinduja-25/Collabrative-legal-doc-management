// Paragraph-by-paragraph comparison of two saved versions with word changes.
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { fmtDate } from '../lib/format.js';

const plain = (b) => (b?.runs || []).map((r) => r.text).join('');
const STATUS = {
  same: null,
  changed: ['warn', 'changed'],
  moved: ['info', 'moved'],
  moved_changed: ['warn', 'moved + changed'],
  added: ['ok', 'added'],
  removed: ['bad', 'removed'],
};

export function Diff({ diff }) {
  return diff.map(([op, t], i) => (op === 0 ? <span key={i}>{t}</span> : op === -1 ? <del key={i}>{t}</del> : <ins key={i}>{t}</ins>));
}

export default function CompareView({ from, to, onBack }) {
  const q = useQuery({ queryKey: ['compare', from, to], queryFn: () => api.get(`/api/compare?from=${from}&to=${to}`) });
  if (q.isLoading) return <p>Comparing…</p>;
  if (q.error) return <p className="error">{q.error.message}</p>;
  const { rows } = q.data;
  const label = (v) => `v${v.seq} (${v.branchName}) — ${v.note || v.kind}, ${v.authorName}, ${fmtDate(v.createdAt)}`;
  const changes = rows.filter((r) => r.status !== 'same').length;
  return (
    <div>
      <div className="banner info">
        Comparing <strong>{label(q.data.from)}</strong> → <strong>{label(q.data.to)}</strong> · {changes} change{changes === 1 ? '' : 's'}{' '}
        <button className="btn small" onClick={onBack}>Back to the draft</button>
      </div>
      <div className="card compare">
        {rows.map((r) => {
          const st = STATUS[r.status];
          return (
            <div key={`${r.status}-${r.blockId}`} className={`cmp-row ${r.status}`}>
              {st && <span className={`badge ${st[0]}`}>{st[1]}</span>}
              {r.status === 'removed' && <del>{plain(r.before)}</del>}
              {r.status === 'added' && <ins>{plain(r.after)}</ins>}
              {(r.status === 'same' || r.status === 'moved') && <span>{plain(r.after)}</span>}
              {r.diff && <span>{r.formatOnly ? <>{plain(r.after)} <em className="muted">(formatting changed)</em></> : <Diff diff={r.diff} />}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
