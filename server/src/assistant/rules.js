// The built-in understanding: works without any AI service. `sure` means the words
// leave no doubt, so the AI service is not asked. Otherwise the result is the best
// guess, used when there is no AI service or it does not answer.
import { guideFor } from './featureGuides.js';

const clean = (s) => s.toLowerCase().normalize('NFKC').replace(/[’‘]/g, "'").replace(/[“”"?!,;]/g, ' ').replace(/\.(\s|$)/g, ' ').replace(/\s+/g, ' ').trim()
  .replace(/^(hey|ok|okay|so|and|then)\s+(?=\S)/, '')
  .replace(/^(please |can you |could you |would you |will you |i want to |i want |i would like to |i'd like to |i need to |i need |help me |let me )+/, '')
  .replace(/( please| now)+$/, '').replace(/^(find|show|open|get|list|search)\b(.*) for me$/, '$1$2');

const ORDINAL = { first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4, fifth: 5, '5th': 5, sixth: 6, seventh: 7, eighth: 8 };
const call = (tool, args = {}, sure = true) => ({ tool, args, sure });

// "this document", "that case", "the second one" -> the way tools name a record.
function pointer(t) {
  let m = /\b(?:the )?(first|second|third|fourth|fifth|sixth|seventh|eighth|[1-5](?:st|nd|rd|th)) (?:one|result|document|file|case|draft|review|pdf)?\b/.exec(`${t} `);
  if (m) return `result ${ORDINAL[m[1]]}`;
  m = /\b(?:number|result|no) (\d{1,2})\b/.exec(t);
  if (m) return `result ${Number(m[1])}`;
  if (/\b(the last one|last result)\b/.test(t)) return 'last result';
  if (/\b(the previous one|the one before|previous (document|case|file|draft))\b/.test(t)) return 'previous';
  if (/\b(that (one|document|case|file|draft|matter|review)|those|them)\b/.test(t)) return 'last';
  if (/\b(this|here|current)\b/.test(t)) return 'current';
  return null;
}

const DOC = '(?:documents?|docs?|files?|pdfs?|drafts?|agreements?|contracts?|notes?|word files?)';

// "in the Sharma case", "documents of Sahyadri acquisition"
function caseIn(t) {
  if (/\b(this|current) (case|matter)\b|\b(in|of|on|to|for) here\b/.test(t)) return ['current', /\b(in|of|on|for|from|to)?\s*(this|the current|current) (case|matter)\b|\b(in|of|on|to|for)? ?here\b/];
  if (/\b(that|the last) (case|matter)\b/.test(t)) return ['last', /\b(in|of|on|for|from|to)?\s*(that|the last) (case|matter)\b/];
  const m = /\b(?:in|of|on|for|from|to|inside|under)\s+(?:the |my )?(?!the\b|my\b|this\b|that\b|which\b)([^\s].*?)\s+(?:case|matter)\b/.exec(t);
  if (m && m[1].split(' ').length <= 6) return [m[1], new RegExp(m[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))];
  return [null, null];
}

const TIMES = [['yesterday', /\byesterday\b/], ['today', /\btoday\b/], ['this_week', /\bthis week\b/], ['last_week', /\b(last|previous) week\b/], ['this_month', /\bthis month\b/], ['last_month', /\b(last|previous) month\b/],
  ['last_7_days', /\b(in )?(the )?(last|past) (7|seven) days\b/], ['last_30_days', /\b(in )?(the )?(last|past) (30|thirty) days\b/]];

/** The filters inside a request for documents; what is left over is the name. */
export function documentFilters(text) {
  let t = ` ${text} `;
  const a = {};
  const take = (re) => { const m = re.exec(t); if (m) t = t.replace(re, ' '); return m; };
  const [c, re] = caseIn(t);
  if (c) { a.case = c; take(re); }
  if (take(/\b(shared with me|added by others|by other people)\b/)) a.sharedWithMe = true;
  let m = take(/\b(?:created|uploaded|added|written|made|drafted) by (me|[\p{L}\p{M}.]+(?: (?!yesterday|today|last|this|in|on|and|for|from)[\p{L}\p{M}.]+)?)/u);
  if (m) a.person = m[1] === 'me' ? 'me' : m[1];
  else if (take(/\bi (created|uploaded|added|made)\b/)) a.person = 'me';
  else {
    m = take(/\b(?:did|has) ([\p{L}\p{M}.]+(?: [\p{L}\p{M}.]+)?) (?:create|upload|add|make)(?:d|ed)?\b/u);
    if (m) a.person = m[1] === 'i' ? 'me' : m[1];
  }
  const changed = /\b(edited|changed|modified|updated|worked on)\b/.test(t);
  for (const [id, r] of TIMES) if (take(r)) { a[changed ? 'changed' : 'created'] = id; break; }
  if (take(/\b(recently|recent|latest|newest|last edited)\b/)) a.sort = 'changed';
  if (take(/\bpdfs?\b/)) a.kind = 'pdf';
  else if (take(/\b(word (files?|documents?)|docx)\b/)) a.kind = 'word';
  else if (take(/\bdrafts?\b/)) a.kind = 'draft';
  else if (take(/\bfiles?\b/)) a.kind = 'file';
  if (take(/\b(archived)\b/)) a.status = 'archived';
  else if (take(/\b(superseded|older versions?)\b/)) a.status = 'superseded';
  else if (take(/\bin review\b/)) a.status = 'in_review';
  else if (take(/\bapproved\b/)) a.status = 'approved';
  m = take(/\bclient (?:called |named )?(.+)$/);
  if (m) a.client = m[1].trim();
  m = take(/\b(?:called|named|titled|about|matching|with the name)\s+(.+)$/);
  const rest = (m ? m[1] : t)
    .replace(/\b(find|search|show|list|get|give|see|open|look|looking|where|locate|which|what|how many|count|number|there|have|has|do|does|is|are|was|were|be|all|any|every|everything|me|my|i|we|our|us|the|a|an|of|for|in|on|at|to|from|by|with|and|that|those|these|this|just|only|it|its|created|uploaded|added|edited|changed|modified|updated|made|been|recently|documents?|docs?|case|cases|matter|matters|related|belonging|contains?|exists?)\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
  if (rest) a.name = rest;
  return a;
}

// Page names people use, for "open ..." and "go to ...".
const PLACES = [
  ['my_cases', /\b(dashboard|home|my cases|case list|cases|all cases|cases page)$/], ['search', /\bsearch( page)?$/],
  ['case_team', /\b(team|members?|people)( (page|tab|list))?$/], ['case_activity', /\b(activity|activity log|audit log|log)( (page|tab))?$/],
  ['case_reviews', /\b(review requests?|reviews?|pending reviews?|approvals?)( (page|tab))?$/], ['case_files', /\b(files|folders|sources|files (page|tab))$/], ['case_documents', /\b(documents|drafts|documents (page|tab))$/],
  ['history', /\b(version history|history|versions?|saved versions)( (panel|tab|page))?$/], ['comments', /\bcomments?( (panel|tab))?$/], ['review_table', /\breview table( (panel|tab))?$/],
  ['references', /\breferences?( (panel|tab))?$/], ['ai', /\b(ai|ai rewriting|rewriting)( (panel|tab))?$/],
];
const IN_DOCUMENT = ['history', 'comments', 'review_table', 'references', 'ai'];
const POINT = /\s*\b(of|in|for|to|on|from)?\s*(?:the )?(this|that|current|last|previous|here)( (document|draft|file|case|matter|one))?$/;

function place(t, ctx) {
  let s = t.replace(/^(open|show|view|go|take|bring|navigate|get|back|return|see)\b/, '').replace(/^\s*(me )?(back )?(to )?/, '').trim();
  let target = null;
  let m = POINT.exec(s);
  if (m && (m[1] || m[3] || m[2] === 'here') && s.slice(0, m.index).trim()) { target = m[2] === 'that' || m[2] === 'last' ? 'last' : m[2] === 'previous' ? 'previous' : 'current'; s = s.slice(0, m.index).trim(); }
  if (!target) {
    m = /^(.+?)\s+(?:of|in|for|from)\s+(?:the )?(.+)$/.exec(s);
    if (m) { target = m[2].replace(/\s+(case|matter)$/, ''); s = m[1]; }
  }
  if (!target) {
    m = /^(?:the )?(this|that) (?:case|document|draft|matter)'s (.+)$/.exec(s);
    if (m) { target = m[1] === 'that' ? 'last' : 'current'; s = m[2]; }
  }
  s = s.replace(/^(the |my )(?!cases)/, '');
  const hit = PLACES.find(([, re]) => { const x = re.exec(s); return x && x.index === 0; });
  if (!hit) return null;
  let id = hit[0];
  // "Open the documents of ..." is a page, "show the documents of ..." a list in the chat.
  if (/^(show|view|see)\b/.test(t) && (id === 'my_cases' || (/\bmy\b/.test(t) && ['case_documents', 'case_files'].includes(id)) || (target && ['case_documents', 'case_files'].includes(id)))) return null;
  if (id === 'case_reviews' && !target && !ctx.page.matterId && !ctx.page.documentId) return call('getPendingReviews');
  if (IN_DOCUMENT.includes(id)) return call('navigateToPage', { page: id, document: target || undefined });
  if (id === 'my_cases' && target) id = 'case_documents';
  return call('navigateToPage', { page: id, case: id.startsWith('case_') ? target || undefined : undefined });
}

export function understand(message, ctx) {
  const t = clean(message);
  if (!t) return call('replyWithNotice', { notice: 'not_understood' }, false);
  if (/^(hi|hello|hey|good (morning|afternoon|evening)|namaste)( there)?$/.test(t)) return call('replyWithNotice', { notice: 'greeting' });
  if (/^(thanks|thank you|thx|great|perfect|cool)( .{0,12})?$/.test(t)) return call('replyWithNotice', { notice: 'thanks' });
  if (/^(help|what can you do|who are you|explore( workspace)? features|what (features|can i do).*)$/.test(t)) return call('getFeatureGuide', { topic: 'overview' });
  if (/^find (a|my) document$/.test(t)) return call('replyWithNotice', { notice: 'ask_document' });
  if (/^find (a|my) case$/.test(t)) return call('replyWithNotice', { notice: 'ask_case' });

  if (/^(yes|no|ok|okay|cancel|stop|(go )?back)$/.test(t)) return call('replyWithNotice', { notice: 'not_understood' }, false);

  // ---- the next page, or a narrower list ----
  const last = ctx.lastQuery;
  if (/^(show )?(me )?(more|next|the next( ones?| page)?|more results|the rest)$/.test(t)) {
    if (!last) return call('replyWithNotice', { notice: 'not_understood' });
    return call(last.tool, { ...last.args, page: (Number(last.args.page) || 1) + 1 });
  }
  if (last && ['searchDocuments', 'getRecentDocuments'].includes(last.tool) && (/^(show )?(me )?(only|just)\b/.test(t) || /\bonly$/.test(t) || /^(from|and|what about|how about|uploaded|created|added|changed|edited|in) /.test(t) || /\b(from|of|among|which of) (those|these|them)\b/.test(t))) {
    const { name, sort, ...f } = documentFilters(t.replace(/^(what|how) about /, ' ').replace(/\b(from|of|among|which of) (those|these|them)( files| documents)?\b/, ' '));
    if (Object.keys(f).length) return call('searchDocuments', { ...f, ...(name ? { name } : {}), refine: true });
    if (name) return call('searchDocuments', { name, refine: true }, false);
  }

  // ---- how things work ----
  const asksCount = /^how many\b|\bhow many\b/.test(t);
  if (!asksCount && (/^(how (do|can|to|does|should|would|is|are)|explain|what('s| is) (a|an|the difference)|what does .* (do|mean)|why (can't|can i not)|is it possible|can i |tell me (about|how))\b/.test(t) || /\bdifference between\b/.test(t))) {
    const topic = guideFor(t);
    return topic ? call('getFeatureGuide', { topic }) : call('replyWithNotice', { notice: 'no_guide' }, false);
  }

  const at = pointer(t);
  const [inCase] = caseIn(t);
  const it = ctx.selected.length || ctx.lastResults.length === 1 ? 'last' : 'current';
  const caseArg = inCase || undefined;
  const docHere = /\b(this|current) (document|draft|file)\b/.test(t) ? 'current' : /\b(that|the) (document|draft|file)\b/.test(t) && !caseArg ? 'last' : undefined;

  // ---- orders to change something: never done, only explained ----
  if (/^(delete|remove|approve|reject|merge|invite|rename|create|make|upload|import|restore|bring back|resolve|archive|move|revoke|edit|change|assign|save|undo|revert|submit|request|add)\b/.test(t)) {
    return call('replyWithNotice', { notice: 'read_only', topic: guideFor(t) || undefined });
  }
  if (/^(summari[sz]e|draft|write|rewrite|translate|proofread|shorten|compose)\b/.test(t)) return call('replyWithNotice', { notice: 'no_text_work' });
  if (/\b(legal advice|enforceable|legally|is it legal|lawful|liable|should (we|i|my client) (sign|sue|accept)|can (we|i|my client) (sue|terminate)|section \d+|case law|precedent)\b/.test(t)) return call('replyWithNotice', { notice: 'legal_advice' }, false);

  // ---- questions about the workspace ----
  if (/\b(my|do i have|am i).*\b(role|permission|rights)|\bwhat am i\b|\bam i (a|an|the) (partner|editor|reviewer)\b/.test(t)) return call('getUserRole', { case: caseArg });
  if (/\bwho\b.*\b(access|works?|working|member|on (this|that|the)|in (this|that|the)|see|team)\b/.test(t) || /^(members|team|people) (of|in|on)\b/.test(t)) {
    if (!/\b(created|uploaded|changed|edited|modified)\b/.test(t)) return call('getCaseMembers', { case: caseArg || (at ?? undefined) || (/\b(on|in|to|see) it$/.test(t) ? it : undefined) || (/\b(?:of|on|in|to) (?:the )?(.+)$/.exec(t)?.[1]) || undefined });
  }
  if (/\b(who|when)\b.*\b(last |created|uploaded|changed|edited|modified|updated|wrote|touched)/.test(t)) {
    const named = /\b(?:changed|edited|modified|updated|created|uploaded|wrote|touched) (?:the )?(?!this|that|it\b)(.+)$/.exec(t)?.[1];
    return call('getDocumentDetails', { document: at || named || (/\bit$/.test(t) ? it : undefined) }, !named);
  }
  const opens = /^(open|go|take|bring|navigate|back|return)\b/.test(t);
  if (/\bcomments?\b/.test(t) && !opens && (asksCount || /\b(unresolved|open|pending|any|unanswered)\b/.test(t))) return call('getUnresolvedComments', { case: caseArg, document: docHere });
  if (/\breviews?\b/.test(t) && !/\breview table\b/.test(t) && !opens && (asksCount || /\b(pending|waiting|open|my|any|outstanding|unfinished|show|view|list|which)\b/.test(t))) {
    return call('getPendingReviews', { case: caseArg, mine: /\b(my|for me|on me)\b/.test(t) || undefined });
  }
  if (/^compare\b/.test(t)) return call('getFeatureGuide', { topic: 'compare_versions' });
  if (/\b(previous|earlier|latest|last) versions?\b/.test(t) && !opens) return call('getDocumentHistory', { document: docHere });
  if (/\bbranch(es)?\b/.test(t)) return call('getDocumentBranches', { document: docHere || (at ?? undefined) || /\bof (?:the )?(.+)$/.exec(t)?.[1] });
  if (/\b(recent activity|latest activity|what happened|what's new|what has happened|what changed)\b/.test(t)) return call('getCaseActivity', { case: caseArg || (/\bin (?:the )?(?!this|that)(.+)$/.exec(t)?.[1]) || undefined });
  if (!opens && /\b(saved versions|versions|history)\b/.test(t) && !/\bolder versions?\b/.test(t) && (asksCount || /\b(list|what|which|show)\b/.test(t)) && !/\bpanel\b|^(show|view)( me)? (the )?(version )?history$/.test(t)) return call('getDocumentHistory', { document: docHere || (at ?? undefined) || /\bof (?:the )?(.+)$/.exec(t)?.[1] });

  // ---- going somewhere ----
  const ref = /^(?:open|show|view|go|take me|back|return)(?: back)?(?: to)? (the|this|that|current|last|previous) (case|matter)$/.exec(t);
  if (ref) return call('navigateToPage', { page: 'case_documents', case: { that: 'last', last: 'last', previous: 'previous' }[ref[1]] || 'current' });
  const theDoc = /^(?:open|show|view|go|take me|back|return)(?: me)?(?: back)?(?: to)? (the|this|that|current) (document|draft)$/.exec(t);
  if (theDoc) {
    if (theDoc[1] !== 'that' && ctx.page.reviewId) return call('navigateToPage', { page: 'document', document: 'current' }); // the document under review
    return call('navigateToPage', { page: 'item', target: theDoc[1] !== 'that' && ctx.page.documentId ? 'current' : 'last' });
  }
  if (/^(open|show|view|go|take|bring|navigate|back|return|see)\b/.test(t)) {
    const p = place(t, ctx);
    // "show documents created yesterday" is a search, not a page.
    if (p) return p;
  }
  if (/^(open|go to|take me to|show|view|preview)\b/.test(t) && at && t.replace(/^(open|go to|take me to|show me|show|view|preview)\s+/, '').split(' ').length <= 4 && !/\bdocuments|files|cases|pdfs\b/.test(t)) return call('navigateToPage', { page: 'item', target: at });
  if (/^(open|view|preview) (it|them)$/.test(t)) return call('navigateToPage', { page: 'item', target: ctx.lastResults.length === 1 ? 'result 1' : 'last' });
  if (/^(the )?(first|second|third|fourth|fifth|last|previous|1st|2nd|3rd|4th|5th)( one| result)?$|^(that|this) one$/.test(t)) return call('navigateToPage', { page: 'item', target: at || 'last' });
  if (/^(open|go to|take me to|preview)\b/.test(t)) {
    const named = t.replace(/^(open|go to|take me to|preview)\s+/, '').replace(/^(the|my)\s+/, '');
    return call('navigateToPage', { page: 'item', target: named.replace(/\s+(case|matter|document|file|draft)$/, '') || undefined }, false);
  }

  // ---- finding ----
  if (/\bclients?\b/.test(t) && !/\bcases?\b|\bmatters?\b/.test(t) && !new RegExp(`\\b${DOC}\\b`).test(t.replace(/\bclients?\b/g, ''))) {
    const name = t.replace(/\b(find|search|show|list|me|my|all|the|a|an|for|clients?|called|named|who|are|our|which|what|do|we|have|i)\b/g, ' ').replace(/\s+/g, ' ').trim();
    return call('searchClients', { name: name || undefined }, !name);
  }
  const wantsDocs = new RegExp(`\\b${DOC}\\b`).test(t);
  const listsCases = /\bcases\b|\bmatters\b/.test(t) || /\b(find|search|show|where is|look for).*\b(case|matter)$/.test(t) || /^[^ ]+( [^ ]+){0,3} (case|matter)$/.test(t);
  if (listsCases && (!wantsDocs || !caseArg) && !/\b(documents?|files?|pdfs?|drafts?)\b/.test(t)) {
    const client = /\b(?:of|for) (?:the )?client (.+)$/.exec(t)?.[1];
    const name = t.replace(/\b(find|search|show|list|open|where|is|look|for|me|my|all|the|a|an|cases?|matters?|recent|latest|which|what|do|i|have|am|in|on|working|how many|of|client|are|there|with)\b/g, ' ').replace(/\s+/g, ' ').trim();
    return call('searchCases', { client, name: client ? undefined : name || undefined, recent: /\b(recent|latest)\b/.test(t) || undefined }, !name);
  }
  if (wantsDocs || /^(find|search|show|list|where|look|get)\b/.test(t) || /\b(uploaded|shared with me|created by|recently edited)\b/.test(t)) {
    const f = documentFilters(t);
    // Only a list with plain filters is certain; a name may hold words the rules do not know.
    return call('searchDocuments', f, !f.name && Object.keys(f).length > 0);
  }
  // A short phrase is most likely a name.
  if (t.split(' ').length <= 5) return call('searchDocuments', { name: documentFilters(t).name || t }, false);
  return call('replyWithNotice', { notice: 'not_understood' }, false);
}
