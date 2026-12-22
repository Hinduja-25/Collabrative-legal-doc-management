// The case's activity log as readable sentences. The log stores ids only (never
// document text), so names of files, drafts, reviews and people are looked up
// from data this user can already see in the case. Used by the Activity tab and
// the Overview's "Recent activity".
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { fmtDate, ROLE_LABEL } from '../lib/format.js';
import { Avatar } from './AppChrome.jsx';

export const CATEGORIES = {
  docs: 'Drafts and versions',
  files: 'Files',
  reviews: 'Reviews',
  comments: 'Comments',
  table: 'Review table',
  ai: 'AI',
  team: 'Team and access',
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
    : 'a draft';
  const B = branch ? <span className="activity-branch">⎇ {branch.name}</span> : null;
  const review = n.reviews?.get(a.target_id);
  const R = review ? <Ref to={`/reviews/${review.id}`}>{review.title}</Ref> : 'a review';
  const user = n.users?.get(a.target_id);
  const U = user ? <Ref>{user.name}</Ref> : 'a member';
  const V = (seq) => (seq != null ? <span className="activity-ver">v{seq}</span> : null);
  const role = (r) => ROLE_LABEL[r] || r;
  const aRole = (r) => { const w = role(r).toLowerCase(); return `${/^[aeiou]/.test(w) ? 'an' : 'a'} ${w}`; };
  switch (a.action) {
    case 'auth.login': return ['logged in'];
    case 'file.imported': return ['imported the source ', F];
    case 'file.uploaded': return ['uploaded ', F];
    case 'file.replaced': return ['uploaded ', F, ' as a newer version of a source'];
    case 'file.updated': return [m.renamed && m.moved ? 'renamed and moved ' : m.moved ? 'moved ' : 'renamed ', F];
    case 'file.archived': return ['archived ', F];
    case 'file.previewed': return ['opened ', F];
    case 'file.downloaded': return ['downloaded ', F];
    case 'folder.created': return ['created the folder ', Fo];
    case 'folder.updated': return ['renamed or moved the folder ', Fo];
    case 'document.created': return ['created the draft ', D];
    case 'document.exported': return ['exported ', V(m.seq), ' of ', D, ' to Word'];
    case 'version.saved': return ['saved ', V(m.seq), ' of ', D, ' ', B];
    case 'version.restored': return ['restored the text of ', V(m.fromSeq), ' as ', V(m.seq), ' in ', D, ' ', B];
    case 'branch.created': return ['started the branch ', B, ' from ', V(m.fromSeq), ' of ', D];
    case 'conflict.resolved': return ['resolved an edit conflict in ', D, ' ', B];
    case 'comment.created': return ['commented on ', D, ' ', B];
    case 'comment.replied': return ['replied to a comment on ', D, ' ', B];
    case 'comment.resolved': return ['resolved a comment on ', D, ' ', B];
    case 'comment.reopened': return ['reopened a comment on ', D, ' ', B];
    case 'review.requested': return ['requested the review ', R];
    case 'review.submitted': return ['submitted ', R, ' for review'];
    case 'review.changes_requested': return ['requested changes on ', R];
    case 'review.commented': return ['commented on the review ', R];
    case 'review.approved': return ['approved ', R];
    case 'review.merged': return ['merged ', R, m.seq != null ? ' as ' : '', V(m.seq)];
    case 'finding.corrected': return ['entered a lawyer correction for ', <Ref key="f">{m.field || 'a field'}</Ref>, ' in the review table'];
    case 'finding.correction_withdrawn': return ['withdrew the lawyer correction for ', <Ref key="f">{m.field || 'a field'}</Ref>];
    case 'finding.read_from_draft': return ['read ', m.count ?? '', ' values from ', D, ' into the review table'];
    case 'member.role_changed': return ['changed ', U, '’s role: ', role(m.from), ' → ', role(m.to)];
    case 'member.removed': return user
      ? ['removed ', U, m.role ? ` (${role(m.role)})` : '', ' from the case']
      : ['removed ', m.role ? aRole(m.role) : 'a member', ' from the case'];
    case 'invitation.created': return ['created an invitation code', m.role ? ` for ${aRole(m.role)}` : ''];
    case 'invitation.accepted': return ['accepted an invitation and joined as ', m.role ? aRole(m.role) : 'a member'];
    case 'ai.requested': return ['asked the AI to rewrite a passage in ', D, ' ', B];
    case 'ai.reply_received': return ['replied to a rewrite request in ', D];
    case 'ai.accepted': return ['accepted an AI suggestion in ', D, m.seq != null ? ' as ' : '', V(m.seq)];
    case 'ai.undone': return ['undid an AI suggestion in ', D, m.seq != null ? ' as ' : '', V(m.seq)];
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
    case 'ai_context.corrected': return ['corrected a case instruction for AI', m.version ? ` (now v${m.version})` : ''];
    case 'ai_context.deleted': return ['deleted a case instruction for AI'];
    default: return [a.action.replace(/[._]/g, ' ')];
  }
}

const TIME = { hour: '2-digit', minute: '2-digit' };

export default function ActivityList({ items, matterId, timeOnly = false, stacked = false }) {
  const names = useActivityNames(matterId);
  if (!items?.length) return <p className="muted">No activity yet.</p>;
  return (
    <ul className={`plain activity${timeOnly ? ' timeline' : ''}${stacked ? ' stacked' : ''}`}>
      {items.map((a) => {
        const cat = categoryOf(a.action);
        return (
          <li key={a.id} className={`cat-${cat}`}>
            <Avatar name={actorName(a)} />
            <div className="activity-body">
              <div className="activity-text">
                <strong>{actorName(a)}</strong>{' '}
                {describe(a, names).map((part, i) => <span key={i}>{part}</span>)}
              </div>
              <div className="activity-meta">
                <span className={`cat-tag cat-${cat}`}>{CATEGORIES[cat]}</span>
                <time dateTime={a.created_at} title={fmtDate(a.created_at)}>
                  {timeOnly ? new Date(a.created_at).toLocaleTimeString([], TIME) : fmtDate(a.created_at)}
                </time>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
