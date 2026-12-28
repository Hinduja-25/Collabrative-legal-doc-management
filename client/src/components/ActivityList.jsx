// The case's activity log as readable sentences. The log stores ids only (never
// document text), so names of files, drafts, reviews and people are looked up
// from data this user can already see in the case. Used by the Activity tab.
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { fmtDate, ROLE_LABEL } from '../lib/format.js';
import { Avatar } from './AppChrome.jsx';

export const CATEGORIES = {
  docs: 'Documents and drafts',
  files: 'Files',
  reviews: 'Reviews',
  comments: 'Comments',
  table: 'Review table',
  ai: 'AI rewriting',
  team: 'Team',
};
const PREFIX_CATEGORY = {
  document: 'docs', version: 'docs', branch: 'docs', conflict: 'docs',
  file: 'files', folder: 'files',
  review: 'reviews',
  comment: 'comments',
  finding: 'table',
  ai: 'ai', ai_context: 'ai',
  member: 'team', invitation: 'team', auth: 'team',
};
export const categoryOf = (action) => PREFIX_CATEGORY[action.split('.')[0]] || 'docs';
export const actorName = (a) => a.actor_name || (a.action.startsWith('ai.') ? 'AI service' : 'System');

// Lookups for names, from queries the case pages already use (shared cache).
export function useActivityNames(matterId) {
  const opts = { enabled: !!matterId, staleTime: 30_000 };
  const tree = useQuery({ queryKey: ['tree', matterId], queryFn: () => api.get(`/matters/${matterId}/tree`), ...opts });
  const overview = useQuery({ queryKey: ['overview', matterId], queryFn: () => api.get(`/matters/${matterId}/overview`), ...opts });
  const members = useQuery({ queryKey: ['members', matterId], queryFn: () => api.get(`/matters/${matterId}/members`), ...opts });
  const byId = (list) => new Map((list || []).map((x) => [x.id, x]));
  const docs = overview.data?.documents || [];
  return {
    matterId,
    files: byId(tree.data?.files),
    folders: byId(tree.data?.folders),
    documents: byId(docs),
    branches: byId(docs.flatMap((d) => d.branches || [])),
    reviews: byId(overview.data?.reviews),
    users: byId(members.data?.members),
  };
}

function Ref({ to, children }) {
  return to ? <Link className="activity-ref" to={to}>{children}</Link> : <strong className="activity-ref">{children}</strong>;
}

// The words after the actor's name.
function describe(a, n) {
  const m = a.meta || {};
  const file = n.files?.get(a.target_id);
  const F = file ? <Ref to={`/cases/${n.matterId}/files?file=${file.id}`}>{file.name}</Ref> : 'a file';
  const folder = n.folders?.get(a.target_id);
  const Fo = folder ? <Ref>{folder.name}</Ref> : 'a folder';
  const doc = n.documents?.get(a.document_id);
  const branch = n.branches?.get(a.branch_id);
  const D = doc
    ? <Ref to={`/documents/${doc.id}${branch ? `?branch=${branch.id}` : ''}`}>{doc.title}</Ref>
    : 'a document';
  // The main draft is the document itself, so only other drafts are named.
  const B = branch && branch.id !== doc?.main_branch_id ? <> (draft “{branch.name}”)</> : null;
  const review = n.reviews?.get(a.target_id);
  const R = review ? <Ref to={`/reviews/${review.id}`}>{review.title}</Ref> : 'a review';
  const user = n.users?.get(a.target_id);
  const U = user ? <Ref>{user.name}</Ref> : 'a member';
  const V = (seq) => (seq != null ? <>version {seq}</> : null);
  const role = (r) => ROLE_LABEL[r] || r;
  const aRole = (r) => { const w = role(r).toLowerCase(); return `${/^[aeiou]/.test(w) ? 'an' : 'a'} ${w}`; };
  switch (a.action) {
    case 'auth.login': return ['logged in'];
    case 'file.imported': return ['added the file ', F];
    case 'file.uploaded': return ['uploaded ', F];
    case 'file.replaced': return ['uploaded ', F, ' as a newer version of a file'];
    case 'file.updated': return [m.renamed && m.moved ? 'renamed and moved ' : m.moved ? 'moved ' : 'renamed ', F];
    case 'file.archived': return ['archived ', F];
    case 'file.previewed': return ['opened ', F];
    case 'file.downloaded': return ['downloaded ', F];
    case 'folder.created': return ['created the folder ', Fo];
    case 'folder.updated': return ['renamed or moved the folder ', Fo];
    case 'document.created': return ['created the document ', D];
    case 'document.exported': return ['downloaded ', V(m.seq), ' of ', D, ' as a Word file'];
    case 'version.saved': return ['saved ', V(m.seq), ' of ', D, B];
    case 'version.noted': return ['added a note to ', V(m.seq), ' of ', D, B];
    case 'version.restored': return ['brought back ', V(m.fromSeq), ' of ', D, B];
    case 'branch.created': return ['made the draft ', branch ? <Ref to={doc && `/documents/${doc.id}?branch=${branch.id}`}>{branch.name}</Ref> : '', ' from ', doc ? <Ref to={`/documents/${doc.id}`}>{doc.title}</Ref> : 'a document'];
    case 'conflict.resolved': return ['settled conflicting edits in ', D, B];
    case 'comment.created': return ['commented on ', D, B];
    case 'comment.replied': return ['replied to a comment on ', D, B];
    case 'comment.resolved': return ['resolved a comment on ', D, B];
    case 'comment.reopened': return ['reopened a comment on ', D, B];
    case 'review.requested': return ['asked for a review: ', R];
    case 'review.submitted': return ['sent ', R, ' for review again'];
    case 'review.changes_requested': return ['asked for changes in ', R];
    case 'review.commented': return ['commented on the review ', R];
    case 'review.approved': return ['approved ', R];
    case 'review.merged': return ['merged the changes from ', R];
    case 'finding.corrected': return ['entered a lawyer correction for ', <Ref key="f">{(m.field || 'a value').replace(/_/g, ' ')}</Ref>, ' in the review table'];
    case 'finding.correction_withdrawn': return ['withdrew the lawyer correction for ', <Ref key="f">{(m.field || 'a value').replace(/_/g, ' ')}</Ref>];
    case 'finding.read_from_draft': return ['read ', m.count ?? '', ' values from ', D, ' into the review table'];
    case 'member.role_changed': return ['changed ', U, '’s role from ', role(m.from), ' to ', role(m.to)];
    case 'member.removed': return user
      ? ['removed ', U, m.role ? ` (${role(m.role)})` : '', ' from the case']
      : ['removed ', m.role ? aRole(m.role) : 'a member', ' from the case'];
    case 'invitation.created': return ['created an invitation code', m.role ? ` for ${aRole(m.role)}` : ''];
    case 'invitation.accepted': return ['accepted an invitation and joined as ', m.role ? aRole(m.role) : 'a member'];
    case 'ai.requested': return ['asked the AI to rewrite a passage in ', D, B];
    case 'ai.reply_received': return ['replied to a rewrite request in ', D];
    case 'ai.accepted': return ['accepted an AI suggestion in ', D];
    case 'ai.undone': return ['undid an AI suggestion in ', D];
    case 'ai.rejected': return ['rejected an AI suggestion in ', D];
    case 'ai.cancelled': return ['cancelled an AI request in ', D];
    case 'ai.retried': return ['asked the AI again in ', D];
    case 'ai.feedback': return ['gave feedback on an AI suggestion in ', D];
    case 'ai.not_applied': return ['tried to accept an AI suggestion that was out of date in ', D, ' — not applied'];
    case 'ai.failed': return ['could not complete a rewrite request in ', D];
    case 'ai.interrupted': return ['request was interrupted in ', D];
    case 'ai.reply_no_access': return ['reply was not shown: the person no longer has access'];
    case 'ai.reply_after_cancel': case 'ai.reply_after_finish': case 'ai.reply_duplicate': case 'ai.reply_old_attempt':
      return ['sent a late or repeated reply, which was ignored'];
    case 'ai_context.added': return ['added a case instruction for AI'];
    case 'ai_context.corrected': return ['corrected a case instruction for AI', m.version ? ` (now version ${m.version})` : ''];
    case 'ai_context.deleted': return ['deleted a case instruction for AI'];
    default: return [a.action.replace(/[._]/g, ' ')];
  }
}

const clock = (d) => new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

// lines: [{ event, times, since }], one per row; times > 1 when it was repeated.
export default function ActivityList({ lines, matterId }) {
  const names = useActivityNames(matterId);
  return (
    <ul className="activity">
      {lines.map(({ event: a, times, since }) => (
        <li key={a.id}>
          <Avatar name={actorName(a)} />
          <span className="activity-text">
            <strong>{actorName(a)}</strong>{' '}
            {describe(a, names).map((part, i) => <span key={i}>{part}</span>)}
            {times > 1 && <span className="muted"> ({times} times)</span>}
          </span>
          <time dateTime={a.created_at} title={fmtDate(a.created_at)}>
            {clock(since) !== clock(a.created_at) && `${clock(since)} to `}{clock(a.created_at)}
          </time>
        </li>
      ))}
    </ul>
  );
}
