import { fmtDate } from '../lib/format.js';
import { Avatar } from './AppChrome.jsx';

const LABELS = {
  'file.imported': 'imported a source file',
  'file.uploaded': 'uploaded a file',
  'file.replaced': 'uploaded a newer version of a source',
  'file.updated': 'renamed/moved a file',
  'file.archived': 'archived a file',
  'file.previewed': 'previewed a file',
  'file.downloaded': 'downloaded a file',
  'folder.created': 'created a folder',
  'folder.updated': 'renamed/moved a folder',
  'document.created': 'created a document',
  'member.role_changed': 'changed a member’s role',
  'member.removed': 'removed a member',
  'invitation.created': 'created an invitation',
  'invitation.accepted': 'accepted an invitation',
};

export default function ActivityList({ items }) {
  if (!items?.length) return <p className="muted">No activity yet.</p>;
  return (
    <ul className="plain activity">
      {items.map((a) => (
        <li key={a.id}>
          <Avatar name={a.actor_name || 'System'} />
          <div className="activity-body">
            <div>
              <strong>{a.actor_name || 'System'}</strong> {LABELS[a.action] || a.action.replace(/[._]/g, ' ')}
              {a.meta?.from && <> ({a.meta.from} → {a.meta.to})</>}
              {a.revision_id && a.meta?.seq && <span className="muted"> · version #{a.meta.seq}</span>}
            </div>
            <small className="muted">{fmtDate(a.created_at)}</small>
          </div>
        </li>
      ))}
    </ul>
  );
}
