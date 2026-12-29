// Every tool the assistant has. All of them only read. Each has a strict schema
// (checked with Zod; the same schema is what the AI service sees), and each finds
// its records through resolve.js or the list of cases the person can read now.
import { z } from 'zod';
import { ACTIONS, REVIEW_STATES as S, roleAllows } from '@legal-ws/shared';
import { db } from '../db.js';
import { membersOf, recentActivity } from '../routes/matters.js';
import { listHistory } from '../docs/history.js';
import { GUIDES } from './featureGuides.js';
import { caseRow, itemsByName, matches, openRef, pointed, resolveCase, resolveDocument, words } from './resolve.js';
import { Answer, RANGES, ROLE_LABEL, dateRange, draftName, fmtMoment, goButton, plural, reply, runButton } from './responseFormatter.js';

export const PAGE = 8;

const target = (what) => z.string().trim().min(1).max(200).optional()
  .describe(`Which ${what}: "current" (this, here), "last" (the one used last, "that one"), "previous" (the one before), "result N" (the Nth row of the last list), "last result", or its name as typed. Leave out if not said.`);
const caseArg = target('case');
const documentArg = target('document');
const page = z.number().int().min(1).max(50).optional().describe('Page of results, from 1');
const range = z.enum(Object.keys(RANGES)).optional();

/** What a role can do next with a review, as on the Review requests page. */
export function yourTurn(role, state) {
  if (state === S.IN_REVIEW) return roleAllows(role, ACTIONS.APPROVE) || !roleAllows(role, ACTIONS.EDIT);
  if (state === S.APPROVED) return roleAllows(role, ACTIONS.MERGE);
  return role === 'editor' && [S.DRAFT, S.CHANGES_REQUESTED].includes(state);
}

const pageOf = (rows, n = 1) => ({ rows: rows.slice((n - 1) * PAGE, n * PAGE), total: rows.length, offset: (n - 1) * PAGE });
const listing = ({ rows, total, offset }, extra = {}) => ({ results: rows, total, offset, more: offset + rows.length < total, ...extra });
const escapeLike = (w) => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
// Every word must be found in at least one of these columns.
const wordsIn = (q, cols, list) => {
  const text = `CONCAT_WS(' ', ${cols.map((c) => `REPLACE(REPLACE(${c}, '_', ' '), '-', ' ')`).join(', ')})`;
  for (const w of list) q.whereRaw(`${text} LIKE ?`, [escapeLike(w)]);
};

const DocumentFilters = z.object({
  name: z.string().trim().max(200).optional().describe('Words from the name of the document, its case or its client. Never a file type, a date or a person: those have their own filters.'),
  kind: z.enum(['pdf', 'word', 'draft', 'file']).optional().describe('pdf (portable document format) or word: that file type, however it is described. file: any uploaded file. draft: documents edited in the app. Leave out for all.'),
  case: caseArg,
  client: z.string().trim().max(200).optional().describe('Client name'),
  person: z.string().trim().max(120).optional().describe('Who created or uploaded it: a name, or "me"'),
  created: range.describe('When it was created, uploaded, added or put in the case'),
  changed: range.describe('When its text was last edited. Not for files that were added'),
  from: z.iso.date().optional().describe('Created on or after this date, YYYY-MM-DD'),
  to: z.iso.date().optional().describe('Created on or before this date, YYYY-MM-DD'),
  status: z.enum(['active', 'superseded', 'archived', 'draft', 'in_review', 'changes_requested', 'approved']).optional()
    .describe('active, superseded (older version) and archived are for files; the others are drafts with a review in that state'),
  sharedWithMe: z.boolean().optional().describe('Only those added by other people'),
  sort: z.enum(['match', 'changed']).optional(),
  refine: z.boolean().optional().describe('true: keep the filters of the last document search and add these'),
  page,
}).strict();

// When a draft was last changed: the newest text of any of its branches.
const headTimes = () => db('branches as b').join('revisions as r', 'r.id', 'b.head_revision_id').groupBy('b.document_id')
  .select('b.document_id').max({ at: 'r.created_at' }).as('h');

function documentQueries(ctx, a, caseIds, status) {
  const isFileState = ['active', 'superseded', 'archived'].includes(status);
  const w = a.name ? words(a.name) : [];
  const build = (table, nameCol, changedCol, byCol) => {
    const q = db(`${table} as x`).join('matters as m', 'm.id', 'x.matter_id').join('clients as c', 'c.id', 'm.client_id')
      .leftJoin('users as u', 'u.id', `x.${byCol}`).whereIn('x.matter_id', caseIds);
    if (table === 'documents') q.leftJoin(headTimes(), 'h.document_id', 'x.id');
    if (w.length) wordsIn(q, [`x.${nameCol}`, 'm.name', 'm.ext_ref', 'c.name'], w);
    if (a.client) wordsIn(q, ['c.name'], words(a.client));
    if (a.person === 'me') q.where('u.id', ctx.user.id);
    else if (a.person) wordsIn(q, ['u.name'], words(a.person));
    if (a.sharedWithMe) q.whereNot('u.id', ctx.user.id);
    if (a.created) { const [f, t] = dateRange(a.created, ctx.tz, ctx.now); q.where('x.created_at', '>=', f).where('x.created_at', '<', t); }
    if (a.changed) { const [f, t] = dateRange(a.changed, ctx.tz, ctx.now); q.whereRaw(`${changedCol} >= ? AND ${changedCol} < ?`, [f, t]); }
    if (a.from) q.where('x.created_at', '>=', new Date(Date.parse(a.from) + ctx.tz * 60_000));
    if (a.to) q.where('x.created_at', '<', new Date(Date.parse(a.to) + 86_400_000 + ctx.tz * 60_000));
    return { q, nameCol, changedCol };
  };
  const out = [];
  if (a.kind !== 'draft' && (!status || isFileState)) {
    const f = build('files', 'name', 'x.created_at', 'uploaded_by');
    if (a.kind === 'pdf') f.q.where('x.kind', 'pdf');
    if (a.kind === 'word') f.q.where('x.kind', 'docx');
    if (status) f.q.where('x.status', status);
    out.push({ ...f, type: 'file' });
  }
  if ((!a.kind || a.kind === 'draft') && (!status || status === 'active' || !isFileState)) {
    const d = build('documents', 'title', 'COALESCE(h.at, x.created_at)', 'created_by');
    if (status && !isFileState) d.q.whereExists(db('review_requests as rr').whereRaw('rr.document_id = x.id').where('rr.state', status));
    out.push({ ...d, type: 'document' });
  }
  return { out, w };
}

/** Files and drafts together, best match first, then newest. Reads only as many rows as the page needs. */
async function findDocuments(ctx, a, caseIds) {
  const n = a.page || 1;
  const run = async (status) => {
    const { out, w } = documentQueries(ctx, a, caseIds, status);
    const parts = await Promise.all(out.map(async ({ q, nameCol, changedCol, type }) => {
      const hit = w.length ? w.map(() => `REPLACE(REPLACE(x.${nameCol}, '_', ' '), '-', ' ') LIKE ?`).join(' AND ') : '1 = 1';
      const [{ n: count }] = await q.clone().count({ n: '*' });
      const rows = await q.clone().select('x.id', `x.${nameCol} as name`, 'x.matter_id', 'm.name as case_name', 'u.name as by_name', type === 'file' ? 'x.kind' : db.raw("'draft' as kind"),
        type === 'file' ? 'x.status' : db.raw('NULL as status'))
        .select(db.raw(`${changedCol} as at`), db.raw(`(${hit}) as hit`, w.length ? w.map(escapeLike) : []))
        .orderBy([...(a.sort === 'changed' ? [] : [{ column: 'hit', order: 'desc' }]), { column: 'at', order: 'desc' }, { column: 'x.id' }]).limit(n * PAGE);
      return { count: Number(count), rows: rows.map((r) => ({ type, id: r.id, name: r.name, kind: r.kind, status: r.status, caseId: r.matter_id, caseName: r.case_name, by: r.by_name, at: r.at, hit: Number(r.hit) })) };
    }));
    // Ties are settled by id, as in the query: otherwise a row could come on two pages.
    const rows = parts.flatMap((p) => p.rows).sort((x, y) => (a.sort === 'changed' ? 0 : y.hit - x.hit) || new Date(y.at) - new Date(x.at) || (x.id < y.id ? -1 : 1));
    return { rows: rows.slice((n - 1) * PAGE, n * PAGE).map(({ hit, ...r }) => r), total: parts.reduce((s, p) => s + p.count, 0), offset: (n - 1) * PAGE };
  };
  if (!caseIds.length) return { rows: [], total: 0, offset: 0 };
  // Older and archived files are left out, unless nothing else fits.
  const first = await run(a.status || 'active');
  return first.total || a.status ? first : run(null);
}

const KIND = { pdf: ['PDF file'], word: ['Word file'], file: ['file'], draft: ['draft'] };
function filterWords(a, theCase) {
  const day = (d) => d.split('-').reverse().map(Number).join('/');
  return [
    a.name && ` for “${a.name}”`,
    a.person && (a.person === 'me' ? ' added by you' : ` added by ${a.person}`),
    a.sharedWithMe && ' added by other people',
    a.created && ` created ${RANGES[a.created]}`,
    a.from && ` created from ${day(a.from)}`,
    a.to && ` created up to ${day(a.to)}`,
    a.changed && ` changed ${RANGES[a.changed]}`,
    a.status && ` with the status “${a.status.replace('_', ' ')}”`,
    a.client && ` for the client “${a.client}”`,
    theCase && ` in ${theCase.name}`,
  ].filter(Boolean).join('');
}

async function searchDocuments(a, ctx) {
  let args = a;
  if (a.refine) {
    const last = ['searchDocuments', 'getRecentDocuments'].includes(ctx.lastQuery?.tool) ? DocumentFilters.safeParse(ctx.lastQuery.args) : null;
    args = { ...(last?.success ? { ...last.data, page: undefined } : {}), ...a };
  }
  delete args.refine;
  args = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined));
  const cases = await ctx.cases();
  const theCase = args.case ? await resolveCase(ctx, args.case, { tool: 'searchDocuments', args }) : null;
  if (theCase) args = { ...args, case: `case:${theCase.id}` };
  const found = await findDocuments(ctx, args, theCase ? [theCase.id] : cases.map((c) => c.id));
  const query = { tool: 'searchDocuments', args };
  const about = filterWords(args, theCase);
  const [one, many] = [KIND[args.kind]?.[0] || 'document', KIND[args.kind] ? `${KIND[args.kind][0]}s` : 'documents'];
  // A name can be the name of a case too.
  const hitCases = args.name && !theCase ? cases.filter((c) => matches(`${c.name} ${c.ext_ref} ${c.client_name}`, words(args.name))).slice(0, 3) : [];
  const openCases = hitCases.map((c) => goButton(`Open the case ${c.name}`, 'case_documents', { caseId: c.id }));
  if (!found.total) {
    const actions = [...openCases];
    if (args.name) actions.push(goButton('Search inside the text of files', 'search', { q: args.name.slice(0, 100) }));
    return reply('empty_results', `I found no ${many}${about}.`, { actions, query });
  }
  if (!found.rows.length) return reply('empty_results', 'There are no more results.', { query });
  const message = found.offset ? `Result${found.rows.length > 1 ? `s ${found.offset + 1} to` : ''} ${found.offset + found.rows.length} of ${found.total}.` : `I found ${plural(found.total, one, many)}${about}.`;
  return reply('document_results', message, listing(found, { actions: openCases, query }));
}

async function searchCases(a, ctx) {
  let list = await ctx.cases();
  if (a.name) list = list.filter((c) => matches(`${c.name} ${c.ext_ref} ${c.client_name}`, words(a.name)));
  if (a.client) list = list.filter((c) => matches(c.client_name, words(a.client)));
  const last = list.length ? await db('activity_log').whereIn('matter_id', list.map((c) => c.id)).groupBy('matter_id').select('matter_id').max({ at: 'created_at' }) : [];
  const at = new Map(last.map((r) => [r.matter_id, r.at]));
  if (a.recent) list = [...list].sort((x, y) => new Date(at.get(y.id) || 0) - new Date(at.get(x.id) || 0));
  const about = `${a.name ? ` for “${a.name}”` : ''}${a.client ? ` for the client “${a.client}”` : ''}`;
  const query = { tool: 'searchCases', args: a };
  if (!list.length) {
    return about
      ? reply('empty_results', `I found no cases${about}.`, { query, actions: [runButton('Show all my cases', 'searchCases', {}), ...(a.name ? [runButton('Search documents instead', 'searchDocuments', { name: a.name })] : [])] })
      : reply('empty_results', 'You are not in any case yet. A partner has to invite you.', { query });
  }
  const p = pageOf(list, a.page);
  const what = about ? `I found ${plural(list.length, 'case')}${about}.` : a.recent ? 'Your cases, the latest activity first.' : `You have ${plural(list.length, 'case')}.`;
  return reply('case_results', what, listing({ ...p, rows: p.rows.map((c) => caseRow(c, { at: at.get(c.id) })) }, { query }));
}

async function searchClients(a, ctx) {
  const by = new Map();
  for (const c of await ctx.cases()) {
    if (a.name && !matches(c.client_name, words(a.name))) continue;
    const key = `${c.firm_name}|${c.client_name}`;
    if (!by.has(key)) by.set(key, { type: 'client', id: key, name: c.client_name, firm: c.firm_name, cases: [] });
    by.get(key).cases.push({ id: c.id, name: c.name });
  }
  const query = { tool: 'searchClients', args: a };
  const list = [...by.values()].sort((x, y) => x.name.localeCompare(y.name));
  if (!list.length) return reply('empty_results', a.name ? `I found no client called “${a.name}” in your cases.` : 'There are no clients in your cases.', { query });
  return reply('client_results', `I found ${plural(list.length, 'client')}${a.name ? ` for “${a.name}”` : ' in your cases'}.`, listing(pageOf(list, a.page), { query }));
}

const docResult = (d, theCase, extra = {}) => ({ type: 'document', id: d.id, name: d.title, kind: 'draft', caseId: theCase.id, caseName: theCase.name, ...extra });

async function branchesOf(documentId) {
  return db('branches as b').leftJoin('revisions as r', 'r.id', 'b.head_revision_id').leftJoin('users as u', 'u.id', 'r.author_id')
    .where('b.document_id', documentId).orderBy('b.created_at')
    .select('b.id', 'b.name', 'r.seq', 'r.created_at as at', 'u.name as by');
}
const openComments = (where) => db('comments as c').join('branches as b', 'b.id', 'c.branch_id').join('documents as d', 'd.id', 'c.document_id')
  .where(where).where('c.status', 'open').groupBy('c.branch_id', 'b.name', 'c.document_id', 'd.title', 'd.main_branch_id')
  .select('c.branch_id', 'b.name as branch_name', 'c.document_id', 'd.title', 'd.main_branch_id').count({ n: '*' }).orderBy('n', 'desc');

async function getDocumentDetails(a, ctx) {
  const d = await resolveDocument(ctx, a.document, { tool: 'getDocumentDetails', args: a }, { files: true });
  if (d.type === 'file') {
    const by = d.row.uploaded_by ? (await db('users').where({ id: d.row.uploaded_by }).first('name'))?.name : null;
    const state = { active: '', superseded: ' A newer version of it exists.', archived: ' It is archived.' }[d.row.status];
    return reply('document_results', `“${d.row.name}” was added to ${d.theCase.name}${by ? ` by ${by}` : ''} on ${fmtMoment(d.row.created_at, ctx.tz)}. The original file never changes.${state}`, {
      results: [{ type: 'file', id: d.id, name: d.row.name, kind: d.row.kind, status: d.row.status, caseId: d.theCase.id, caseName: d.theCase.name, by, at: d.row.created_at }],
    });
  }
  const [branches, comments, reviews, by] = await Promise.all([
    branchesOf(d.id), openComments({ 'c.document_id': d.id }),
    db('review_requests').where({ document_id: d.id }).whereNot({ state: S.MERGED }).count({ n: '*' }).first(),
    db('users').where({ id: d.row.created_by }).first('name'),
  ]);
  const latest = [...branches].sort((x, y) => new Date(y.at) - new Date(x.at))[0];
  const n = comments.reduce((s, c) => s + Number(c.n), 0);
  const message = `“${d.row.title}” is a document in ${d.theCase.name}${by ? `, created by ${by.name}` : ''}. ${latest ? `It was last changed by ${latest.by} on ${fmtMoment(latest.at, ctx.tz)}${branches.length > 1 ? `, in ${draftName(latest.name)}` : ''}. ` : ''}`
    + `It has ${plural(branches.length - 1, 'branch', 'branches')} besides the main draft, ${plural(n, 'open comment')} and ${plural(Number(reviews.n), 'open review')}.`;
  return reply('document_results', message, {
    results: [docResult(d.row, d.theCase, { by: latest?.by, at: latest?.at })],
    actions: [goButton('Open History', 'history', { documentId: d.id }), ...(n ? [goButton('Open Comments', 'comments', { documentId: d.id })] : [])],
  });
}

async function getDocumentHistory(a, ctx) {
  const d = await resolveDocument(ctx, a.document, { tool: 'getDocumentHistory', args: a });
  const branchId = d.branchId && (await db('branches').where({ id: d.branchId, document_id: d.id }).first('id'))?.id;
  const versions = (await listHistory(d.id)).filter((v) => !v.working && (!branchId || v.branchId === branchId));
  const query = { tool: 'getDocumentHistory', args: { ...a, document: `document:${d.id}` } };
  const rows = versions.map((v) => ({ type: 'version', id: v.id, documentId: d.id, branchId: v.branchId, branchName: v.branchName, seq: v.seq, kind: v.kind, note: v.note, by: v.authorName, at: v.createdAt }));
  if (!rows.length) return reply('empty_results', `“${d.row.title}” has no saved versions in this draft yet.`, { query });
  return reply('version_results', `“${d.row.title}” has ${plural(rows.length, 'saved version')}${branchId ? ' in this draft' : ''}, the newest first.`, listing(pageOf(rows, a.page), {
    query, actions: [goButton('Open History', 'history', { documentId: d.id, branchId })],
  }));
}

async function getDocumentBranches(a, ctx) {
  const d = await resolveDocument(ctx, a.document, { tool: 'getDocumentBranches', args: a });
  const list = await branchesOf(d.id);
  const rows = list.map((b) => ({ type: 'branch', id: b.id, documentId: d.id, name: b.name, by: b.by, at: b.at }));
  const message = rows.length === 1 ? `“${d.row.title}” has only the main draft, no other branches.` : `“${d.row.title}” has the main draft and ${plural(rows.length - 1, 'other branch', 'other branches')}.`;
  return reply('branch_results', message, listing(pageOf(rows, a.page), { query: { tool: 'getDocumentBranches', args: { ...a, document: `document:${d.id}` } } }));
}

async function getCaseMembers(a, ctx) {
  const c = await resolveCase(ctx, a.case, { tool: 'getCaseMembers', args: a });
  const list = (await membersOf(c.id)).map((m) => ({ type: 'member', id: m.id, name: m.name, title: m.title, role: m.role, you: m.id === ctx.user.id }));
  return reply('member_results', `${plural(list.length, 'person has', 'people have')} access to ${c.name}.`, listing(pageOf(list, a.page), {
    query: { tool: 'getCaseMembers', args: { ...a, case: `case:${c.id}` } }, actions: [goButton('Open Team', 'case_team', { caseId: c.id })],
  }));
}

async function getUserRole(a, ctx) {
  if (!a.case && !pointed(ctx, 'current')) {
    const cases = await ctx.cases();
    if (cases.length > 1) return reply('case_results', 'Your role can be different in each case.', listing({ rows: cases.slice(0, 40).map((c) => caseRow(c)), total: cases.length, offset: 0 }));
  }
  const c = await resolveCase(ctx, a.case, { tool: 'getUserRole', args: a });
  return reply('text', `You are ${c.role === 'partner' ? 'a partner' : c.role === 'editor' ? 'an editor' : 'an invited reviewer'} in ${c.name}.`, { actions: [runButton('What can each role do?', 'getFeatureGuide', { topic: 'roles' })] });
}

async function getPendingReviews(a, ctx) {
  const cases = await ctx.cases();
  const c = a.case ? await resolveCase(ctx, a.case, { tool: 'getPendingReviews', args: a }) : null;
  const ids = c ? [c.id] : cases.map((x) => x.id);
  const rows = ids.length ? await db('review_requests as r').join('documents as d', 'd.id', 'r.document_id').join('users as u', 'u.id', 'r.created_by')
    .whereIn('r.matter_id', ids).whereNot('r.state', S.MERGED).orderBy('r.updated_at', 'desc').limit(200)
    .select('r.id', 'r.title', 'r.state', 'r.matter_id', 'r.updated_at', 'd.title as document_title', 'u.name as by_name') : [];
  const all = rows.map((r) => {
    const own = cases.find((x) => x.id === r.matter_id);
    return { type: 'review', id: r.id, name: r.title, state: r.state, documentName: r.document_title, caseId: own.id, caseName: own.name, by: r.by_name, at: r.updated_at, yourTurn: yourTurn(own.role, r.state) };
  });
  const mine = all.filter((r) => r.yourTurn);
  const list = a.mine ? mine : [...mine, ...all.filter((r) => !r.yourTurn)];
  const where = c ? ` in ${c.name}` : '';
  const query = { tool: 'getPendingReviews', args: c ? { ...a, case: `case:${c.id}` } : a };
  const actions = c ? [goButton('Open Review requests', 'case_reviews', { caseId: c.id })] : [];
  if (!list.length) return reply('empty_results', a.mine && all.length ? `Nothing is waiting for you${where}. ${plural(all.length, 'review is', 'reviews are')} waiting for others.` : `There are no open reviews${where}.`, { query, actions });
  return reply('review_results', `${plural(all.length, 'open review')}${where}. ${mine.length ? `${plural(mine.length, 'is', 'are')} waiting for you.` : 'None is waiting for you.'}`, listing(pageOf(list, a.page), { query, actions }));
}

async function getUnresolvedComments(a, ctx) {
  const here = pointed(ctx, 'current');
  const useDocument = a.document || (!a.case && here && here.type === 'document');
  const query = { tool: 'getUnresolvedComments', args: a };
  let list; let where; let actions = [];
  if (useDocument) {
    const d = await resolveDocument(ctx, a.document, { tool: 'getUnresolvedComments', args: a });
    list = await openComments({ 'c.document_id': d.id });
    where = `“${d.row.title}”`;
    query.args = { document: `document:${d.id}` };
    actions = [goButton('Open Comments', 'comments', { documentId: d.id, branchId: list[0]?.branch_id })];
  } else {
    const c = await resolveCase(ctx, a.case, { tool: 'getUnresolvedComments', args: a });
    list = await openComments({ 'c.matter_id': c.id });
    where = c.name;
    query.args = { case: `case:${c.id}` };
  }
  const n = list.reduce((s, r) => s + Number(r.n), 0);
  if (!n) return reply('empty_results', `There are no open comments in ${where}.`, { query });
  const rows = list.map((r) => ({ type: 'comments', id: r.branch_id, documentId: r.document_id, branchId: r.branch_id, name: r.title, branchName: r.branch_name, count: Number(r.n) }));
  return reply('document_results', `${plural(n, 'open comment')} in ${where}.`, listing(pageOf(rows, a.page), { query, actions }));
}

async function getCaseActivity(a, ctx) {
  const c = await resolveCase(ctx, a.case, { tool: 'getCaseActivity', args: a });
  const rows = (await recentActivity(c.id, PAGE)).map((r) => ({ type: 'activity', ...r }));
  const actions = [goButton('Open Activity', 'case_activity', { caseId: c.id })];
  if (!rows.length) return reply('empty_results', `Nothing has happened in ${c.name} yet.`, { actions });
  return reply('activity_results', `The latest activity in ${c.name}.`, { results: rows, caseId: c.id, actions });
}

async function getFeatureGuide(a, ctx) {
  if (a.topic === 'overview') {
    return reply('feature_guide', 'I can find documents and cases, open pages, answer questions such as “who has access to this case?” and explain how things work. I only read: I never change anything, and I do not give legal advice.', {
      title: 'What you can do here',
      actions: ['upload_file', 'create_branch', 'request_review', 'merge_branch', 'restore_version', 'invite_member'].map((t) => runButton(GUIDES[t].title, 'getFeatureGuide', { topic: t })),
    });
  }
  const g = GUIDES[a.topic];
  // Say so when this person's role in the open case does not allow it.
  const ref = pointed(ctx, 'current') || pointed(ctx, 'last');
  let here = null;
  if (ref) here = await openRef(ctx, ref).catch(() => null);
  if (!here && (await ctx.cases()).length === 1) here = { theCase: (await ctx.cases())[0] };
  let note = null;
  if (g.action && here && !roleAllows(here.theCase.role, g.action)) note = `Your role in ${here.theCase.name} is ${ROLE_LABEL[here.theCase.role].toLowerCase()}, so this is not available to you there.`;
  const inDocument = ['document', 'comments', 'history', 'ai', 'review_table'].includes(g.go);
  const documentId = here?.type === 'document' ? here.id : null;
  const actions = [];
  if (g.go === 'my_cases') actions.push(goButton('Go to My cases', 'my_cases'));
  else if (g.go === 'search') actions.push(goButton('Open Search', 'search'));
  else if (inDocument && documentId) actions.push(goButton(g.go === 'document' ? 'Open the document' : `Open ${PAGES[g.go]}`, g.go, { documentId, branchId: here.branchId }));
  else if (inDocument && here) actions.push(goButton(`Open the documents of ${here.theCase.name}`, 'case_documents', { caseId: here.theCase.id }));
  else if (here) actions.push(goButton(`Open ${PAGES[g.go]}`, g.go, { caseId: here.theCase.id }));
  else actions.push(goButton('Go to My cases', 'my_cases'));
  return reply('feature_guide', g.about, { title: g.title, steps: g.steps, note, actions });
}

// The only pages there are. The browser turns a page and its ids into an address.
export const PAGES = {
  my_cases: 'My cases', search: 'Search',
  case_documents: 'Documents', case_files: 'Files', case_team: 'Team', case_reviews: 'Review requests', case_activity: 'Activity',
  document: 'the document', comments: 'Comments', review_table: 'the review table', references: 'References', ai: 'AI rewriting', history: 'History',
  item: 'it',
};
const DOC_PAGES = ['document', 'comments', 'review_table', 'references', 'ai', 'history'];

async function navigateToPage(a, ctx) {
  const again = { tool: 'navigateToPage', args: a };
  const go = (message, page, ids = {}) => reply('navigation', message, { navigate: { page, ...ids } });
  if (a.page === 'my_cases' || a.page === 'search') return go(`Opening ${PAGES[a.page]}.`, a.page);
  if (a.page.startsWith('case_')) {
    const c = await resolveCase(ctx, a.case || a.target, again);
    return go(`Opening ${PAGES[a.page]} in ${c.name}.`, a.page, { caseId: c.id });
  }
  if (DOC_PAGES.includes(a.page)) {
    const d = await resolveDocument(ctx, a.document || a.target, { tool: 'navigateToPage', args: { page: a.page } });
    const branchId = d.branchId && (await db('branches').where({ id: d.branchId, document_id: d.id }).first('id'))?.id;
    return go(a.page === 'document' ? `Opening “${d.row.title}”.` : `Opening ${PAGES[a.page]} in “${d.row.title}”.`, a.page, { documentId: d.id, branchId });
  }
  // item: whatever "it", "the second one" or a name stands for.
  const wanted = a.target || a.document || a.case || 'last';
  const ref = pointed(ctx, wanted);
  if (ref) {
    const r = await openRef(ctx, ref);
    if (r.type === 'case') return go(`Opening ${r.theCase.name}.`, 'case_documents', { caseId: r.id });
    if (r.type === 'review') return go(`Opening the review “${r.row.title}”.`, 'review', { reviewId: r.id });
    if (r.type === 'file') return go(`Opening “${r.row.name}”.`, 'file', { fileId: r.id, caseId: r.theCase.id });
    return go(`Opening “${r.row.title}”.`, 'document', { documentId: r.id, branchId: ref.branchId });
  }
  if (ref === null) return reply('clarification', 'I am not sure which one you mean. Tell me its name, or ask me to find it first.', { actions: [runButton('Show recent documents', 'getRecentDocuments', {}), runButton('Show my cases', 'searchCases', {})] });
  const cases = (await ctx.cases()).filter((c) => matches(`${c.name} ${c.ext_ref}`, words(wanted)));
  const items = await itemsByName(ctx, wanted);
  if (cases.length === 1 && (!items.length || cases[0].name.toLowerCase() === wanted.toLowerCase())) return go(`Opening ${cases[0].name}.`, 'case_documents', { caseId: cases[0].id });
  if (!cases.length && items.length === 1) return navigateToPage({ page: 'item', target: `${items[0].type}:${items[0].id}` }, ctx);
  if (!cases.length && !items.length) throw new Answer(reply('empty_results', `I could not find “${wanted}” among your cases, documents and files.`, { actions: [goButton('Search inside the text of files', 'search', { q: wanted.slice(0, 100) })] }));
  return reply('clarification', 'I found more than one. Which one shall I open?', {
    actions: [...cases.slice(0, 3).map((c) => runButton(`Case: ${c.name}`, 'navigateToPage', { page: 'item', target: `case:${c.id}` })),
      ...items.slice(0, 5).map((d) => runButton(`${d.type === 'file' ? 'File' : 'Document'}: ${d.name}`, 'navigateToPage', { page: 'item', target: `${d.type}:${d.id}` }))],
  });
}

const HELP = [runButton('Find a document', 'replyWithNotice', { notice: 'ask_document' }), runButton('Show my cases', 'searchCases', {}), runButton('What can you do?', 'getFeatureGuide', { topic: 'overview' })];
const NOTICES = {
  greeting: () => reply('text', 'Hello! Ask me to find a document or a case, open a page, or explain how something works.', { actions: HELP }),
  thanks: () => reply('text', 'You are welcome.'),
  ask_document: () => reply('text', 'Which document? Tell me part of its name, its case, who added it or when. For example: “PDFs uploaded yesterday”.'),
  ask_case: () => reply('text', 'Which case? Tell me part of its name, its reference or the client.', { actions: [runButton('Show all my cases', 'searchCases', {})] }),
  legal_advice: () => reply('text', 'I cannot give legal advice or judge what a document says. I can find the document for you.', { actions: HELP }),
  no_text_work: () => reply('text', 'I cannot write, change or summarise documents. For other wording, open the document, select the words and use “Rewrite with AI”.', { actions: [runButton('How AI rewriting works', 'getFeatureGuide', { topic: 'ai_rewrite' })] }),
  read_only: (a) => reply('text', 'I can only look things up. I cannot change anything, but I can show you how it is done.', { actions: [a.topic ? runButton(`How to: ${GUIDES[a.topic].title.toLowerCase()}`, 'getFeatureGuide', { topic: a.topic }) : runButton('Show the features', 'getFeatureGuide', { topic: 'overview' })] }),
  no_guide: () => reply('text', 'I have no guide for that. It may not exist in this app.', { actions: [runButton('Show the features', 'getFeatureGuide', { topic: 'overview' })] }),
  not_understood: () => reply('clarification', 'I did not understand that. I can find documents and cases, open pages and explain features.', { actions: HELP }),
};

const TOPICS = Object.keys(GUIDES);

export const TOOLS = {
  searchDocuments: { description: 'Find files and drafts, or count them, by name, type, case, client, person, date or status. Use it for any request to find, list or count documents.', schema: DocumentFilters, run: searchDocuments },
  getRecentDocuments: {
    description: 'The documents changed or added most recently, optionally in one case.',
    schema: z.object({ case: caseArg, page }).strict(), run: (a, ctx) => searchDocuments({ ...a, sort: 'changed' }, ctx),
  },
  searchCases: {
    description: 'Find or list cases by name, reference or client.',
    schema: z.object({ name: z.string().trim().max(200).optional().describe('Words from the name or reference'), client: z.string().trim().max(200).optional(), recent: z.boolean().optional().describe('Latest activity first'), page }).strict(), run: searchCases,
  },
  searchClients: { description: 'Find or list clients.', schema: z.object({ name: z.string().trim().max(200).optional(), page }).strict(), run: searchClients },
  getDocumentDetails: { description: 'About one document or file: its case, who changed it last and when, number of branches, comments and reviews.', schema: z.object({ document: documentArg }).strict(), run: getDocumentDetails },
  getDocumentHistory: { description: 'The saved versions of one document.', schema: z.object({ document: documentArg, page }).strict(), run: getDocumentHistory },
  getDocumentBranches: { description: 'The branches (separate drafts) of one document.', schema: z.object({ document: documentArg, page }).strict(), run: getDocumentBranches },
  getCaseMembers: { description: 'Who has access to or works on a case, and their roles.', schema: z.object({ case: caseArg, page }).strict(), run: getCaseMembers },
  getUserRole: { description: 'The role of the person asking.', schema: z.object({ case: caseArg }).strict(), run: getUserRole },
  getPendingReviews: { description: 'Open review requests, in all cases or in one.', schema: z.object({ case: caseArg, mine: z.boolean().optional().describe('Only the ones waiting for the person asking'), page }).strict(), run: getPendingReviews },
  getUnresolvedComments: { description: 'How many comments are open, and in which drafts.', schema: z.object({ document: documentArg, case: caseArg, page }).strict(), run: getUnresolvedComments },
  getCaseActivity: { description: 'What happened recently in a case.', schema: z.object({ case: caseArg }).strict(), run: getCaseActivity },
  getFeatureGuide: { description: 'Explain how to do something in the app, or what something is. Also when the person asks what the assistant can do (overview).', schema: z.object({ topic: z.enum(['overview', ...TOPICS]) }).strict(), run: getFeatureGuide },
  navigateToPage: {
    description: 'Open a page. page "item" opens the document, file, case or review named by target. Use case for case_ pages and document for the pages of a document.',
    schema: z.object({ page: z.enum(Object.keys(PAGES)), target: target('record'), case: caseArg, document: documentArg }).strict(), run: navigateToPage,
  },
  replyWithNotice: {
    description: 'Use when no other tool fits. greeting, thanks; legal_advice: asks for legal advice or an opinion; no_text_work: asks to write, edit, translate or summarise text; read_only: orders a change such as deleting, inviting, approving or merging (give the topic); no_guide: asks about a feature that has no topic; not_understood: anything else or not about this workspace.',
    schema: z.object({ notice: z.enum(Object.keys(NOTICES)), topic: z.enum(TOPICS).optional() }).strict(), run: async (a) => NOTICES[a.notice](a),
  },
};
