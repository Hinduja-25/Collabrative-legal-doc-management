// The rows of an answer: documents, cases, people, reviews, versions, activity.
import { draftName, fmtDay, fmtUntil, ROLE_LABEL } from '../lib/format.js';
import { versionName, versionNote } from '../lib/versions.js';
import ActivityList from '../components/ActivityList.jsx';
import { STATE_LABEL } from '../components/ReviewsPanel.jsx';
import { Avatar, BranchIcon, BriefcaseIcon, CheckIcon, CommentIcon, DocIcon, FileIcon, PeopleIcon } from '../components/AppChrome.jsx';
import { useAssistant } from './AssistantContext.jsx';
import { targetOf } from './assistantNavigation.js';

const KIND = { pdf: 'PDF file', docx: 'Word file', draft: 'Draft' };
const OLD = { superseded: 'older version', archived: 'archived' };
const line = (...parts) => parts.filter(Boolean).join(' · ');

function show(r) {
  switch (r.type) {
    case 'document': case 'file':
      return { icon: r.type === 'file' ? <FileIcon /> : <DocIcon />, name: r.name, about: line(KIND[r.kind], OLD[r.status], r.caseName), more: line(r.by, r.at && fmtDay(r.at)) };
    case 'comments': return { icon: <CommentIcon />, name: r.name, about: line(draftName(r.branchName), `${r.count} open comment${r.count === 1 ? '' : 's'}`) };
    case 'case': return { icon: <BriefcaseIcon />, name: r.name, about: line(r.ref, r.client), more: line(ROLE_LABEL[r.role], r.at && `active ${fmtDay(r.at)}`) };
    case 'client': return { icon: <PeopleIcon />, name: r.name, about: line(r.firm, r.cases.map((c) => c.name).join(', ')) };
    case 'member': return { icon: <Avatar name={r.name} />, name: `${r.name}${r.you ? ' (you)' : ''}`, about: line(ROLE_LABEL[r.role], r.title) };
    case 'review': return { icon: <CheckIcon />, name: r.name, about: line(STATE_LABEL[r.state], r.yourTurn && 'waiting for you'), more: line(r.documentName, r.caseName) };
    case 'branch': return { icon: <BranchIcon />, name: draftName(r.name), about: r.by && `Last changed by ${r.by}, ${fmtUntil(r.at)}` };
    case 'version': return { icon: <DocIcon />, name: versionName(r), about: versionNote(r), more: line(r.by, fmtUntil(r.at)) };
    default: return { name: '' };
  }
}

export default function AssistantResults({ reply }) {
  const { goTo, ask, busy } = useAssistant();
  if (reply.type === 'activity_results') return <ActivityList matterId={reply.caseId} lines={reply.results.map((event) => ({ event, times: 1, since: event.created_at }))} />;
  const numbered = (reply.results.length > 1 || reply.offset > 0) && reply.results.every(targetOf); // so that "the second one" can be seen
  return (
    <ol className="assistant-results" start={(reply.offset || 0) + 1}>
      {reply.results.map((r, i) => {
        const v = show(r);
        const to = targetOf(r);
        return (
          <li key={r.id}>
            <span className="assistant-icon">{v.icon}{numbered && <small>{(reply.offset || 0) + i + 1}</small>}</span>
            <span className="assistant-row"><strong>{v.name}</strong>{v.about && <span>{v.about}</span>}{v.more && <span>{v.more}</span>}</span>
            {to && <button type="button" className="btn small" aria-label={`Open ${v.name}`} onClick={() => goTo(to)}>Open</button>}
            {r.type === 'client' && <button type="button" className="btn small" aria-label={`Cases of ${r.name}`} disabled={busy} onClick={() => ask({ label: `Cases of ${r.name}`, action: { tool: 'searchCases', args: { client: r.name } } })}>Cases</button>}
          </li>
        );
      })}
    </ol>
  );
}
