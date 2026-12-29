// Turns "this", "the second one" or a name into a record the person may read.
// Everything the browser or the AI service says about ids is only a hint: each
// record is looked up again inside the cases this person can read right now.
import { ACTIONS } from '@legal-ws/shared';
import { db } from '../db.js';
import { requireCaseAccess } from '../auth/access.js';
import { listCases } from '../routes/matters.js';
import { Answer, reply, runButton } from './responseFormatter.js';

const NOISE = new Set(['the', 'a', 'an', 'of', 'for', 'in', 'my', 'case', 'cases', 'matter', 'file', 'files', 'document', 'documents', 'draft', 'drafts', 'doc', 'docs', 'client', 'clients', 'and']);
const plain = (s) => String(s || '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

/** The words of a typed name that say something. */
export function words(name) {
  const all = plain(name).split(' ').filter(Boolean).slice(0, 10);
  const useful = all.filter((w) => !NOISE.has(w));
  return useful.length ? useful : all;
}
export const matches = (text, list) => { const t = plain(text); return list.every((w) => t.includes(w)); };

export const notFound = () => new Answer(reply('empty_results', 'I could not find that. It may not exist, or you may not have access to it.'));

/** Request data for one message. The case list is read once, from the current rows. */
export function makeContext(user, body, now = Date.now()) {
  let cases;
  return {
    user, now, tz: body.tzOffset, page: body.context, selected: body.selected, lastResults: body.lastResults, lastQuery: body.lastQuery,
    cases: () => (cases ??= listCases(user.id)),
  };
}

const TABLE = { document: 'documents', file: 'files', review: 'review_requests' };

/** "current" | "last" | "previous" | "result 2" | "case:<id>" -> { type, id }, null when there is none, undefined for a name. */
export function pointed(ctx, target, prefer = 'document') {
  const t = String(target || '').trim().toLowerCase();
  const id = /^(case|document|file|review):([0-9a-f-]{36})$/.exec(t);
  if (id) return { type: id[1], id: id[2] };
  const n = /^result (\d{1,2})$/.exec(t);
  if (n) return ctx.lastResults[Number(n[1]) - 1] || null;
  if (t === 'last result') return ctx.lastResults[ctx.lastResults.length - 1] || null;
  const p = ctx.page;
  const here = [
    p.documentId && { type: 'document', id: p.documentId, branchId: p.branchId },
    p.reviewId && { type: 'review', id: p.reviewId },
    p.fileId && { type: 'file', id: p.fileId },
    p.matterId && { type: 'case', id: p.matterId },
  ].filter(Boolean);
  if (t === 'current') return here.find((r) => prefer !== 'case' || r.type === 'case') || here[0] || null;
  if (t === 'last') return ctx.selected[0] || (ctx.lastResults.length === 1 ? ctx.lastResults[0] : null);
  if (t === 'previous') {
    const isHere = ctx.selected[0] && here.some((r) => r.id === ctx.selected[0].id);
    return (isHere ? ctx.selected[1] : ctx.selected[0]) || null;
  }
  return undefined;
}

/** The row behind a pointer and its case. Checked with requireCaseAccess: no access looks like "not found". */
export async function openRef(ctx, ref) {
  let row = null;
  let caseId = ref.id;
  if (ref.type !== 'case') {
    row = await db(TABLE[ref.type]).where({ id: ref.id }).first();
    if (!row) throw notFound();
    caseId = row.matter_id;
  }
  await requireCaseAccess(ctx.user.id, caseId, ACTIONS.READ);
  const theCase = (await ctx.cases()).find((c) => c.id === caseId);
  if (!theCase) throw notFound();
  return { type: ref.type, id: ref.id, row, theCase, branchId: ref.branchId };
}

export const caseRow = (c, extra = {}) => ({ type: 'case', id: c.id, name: c.name, ref: c.ext_ref, client: c.client_name, firm: c.firm_name, role: c.role, ...extra });

// "Which case?", with a button that runs the same tool again for each one.
function askCase(list, again) {
  if (!list.length) throw new Answer(reply('empty_results', 'You are not in any case yet. A partner has to invite you.'));
  throw new Answer(reply('clarification', 'Which case do you mean?', {
    actions: list.slice(0, 8).map((c) => runButton(c.name, again.tool, { ...again.args, case: `case:${c.id}` })),
  }));
}

/** One case, or a question. Without a target: the open case, then the last one used, then the only one. */
export async function resolveCase(ctx, target, again) {
  const list = await ctx.cases();
  let ref = pointed(ctx, target || 'current', 'case');
  if (ref === undefined) {
    const w = words(target);
    const found = list.filter((c) => matches(`${c.name} ${c.ext_ref} ${c.client_name}`, w));
    const exact = found.filter((c) => plain(c.name) === plain(target) || plain(c.ext_ref) === plain(target));
    const hit = exact.length === 1 ? exact : found;
    if (!hit.length) throw new Answer(reply('empty_results', `I could not find a case called “${target}” among your cases.`, { actions: [runButton('Show my cases', 'searchCases', {})] }));
    if (hit.length > 1) askCase(hit, again);
    return hit[0];
  }
  if (!ref && (!target || target === 'current')) ref = pointed(ctx, 'last');
  if (!ref) {
    if (list.length === 1) return list[0];
    askCase(list, again);
  }
  return (await openRef(ctx, ref)).theCase;
}

const docButton = (label, d, again) => runButton(label, again.tool, { ...again.args, document: `${d.type}:${d.id}` });

/** Drafts and files whose name holds these words, in readable cases. */
export async function itemsByName(ctx, name, { files = true, limit = 8 } = {}) {
  const list = await ctx.cases();
  const ids = list.map((c) => c.id);
  const w = words(name);
  if (!ids.length || !w.length) return [];
  const like = (q, col) => { for (const x of w) q.whereRaw(`REPLACE(REPLACE(${col}, '_', ' '), '-', ' ') LIKE ?`, [`%${x.replace(/[\\%_]/g, (c) => `\\${c}`)}%`]); };
  const [docs, fs] = await Promise.all([
    db('documents').whereIn('matter_id', ids).modify(like, 'title').orderBy('created_at', 'desc').limit(limit).select('id', 'title as name', 'matter_id'),
    files ? db('files').whereIn('matter_id', ids).where({ status: 'active' }).modify(like, 'name').orderBy('created_at', 'desc').limit(limit).select('id', 'name', 'matter_id') : [],
  ]);
  return [...docs.map((d) => ({ type: 'document', ...d })), ...fs.map((f) => ({ type: 'file', ...f }))];
}

/** One draft (or file, if allowed), or a question. */
export async function resolveDocument(ctx, target, again, { files = false } = {}) {
  let ref = pointed(ctx, target || 'current');
  if (ref === undefined) {
    const found = await itemsByName(ctx, target, { files });
    const exact = found.filter((d) => plain(d.name) === plain(target));
    const hit = exact.length === 1 ? exact : found;
    if (!hit.length) throw new Answer(reply('empty_results', `I could not find a document called “${target}”.`, { actions: [runButton('Search all names', 'searchDocuments', { name: target })] }));
    if (hit.length > 1) {
      const cases = await ctx.cases();
      throw new Answer(reply('clarification', 'Which one do you mean?', {
        actions: hit.slice(0, 8).map((d) => docButton(`${d.name}${d.type === 'file' ? ' (file)' : ''}, ${cases.find((c) => c.id === d.matter_id)?.name}`, d, again)),
      }));
    }
    ref = hit[0];
  }
  if ((!ref || ref.type === 'case') && (!target || target === 'current')) ref = pointed(ctx, 'last');
  if (ref?.type === 'review') {
    const r = await openRef(ctx, ref);
    ref = { type: 'document', id: r.row.document_id };
  }
  if (!ref || ref.type === 'case') {
    throw new Answer(reply('clarification', 'Which document do you mean? Open it, or tell me its name.', { actions: [runButton('Show recent documents', 'getRecentDocuments', {})] }));
  }
  const got = await openRef(ctx, ref);
  if (got.type === 'file' && !files) {
    throw new Answer(reply('text', `“${got.row.name}” is a file. Files are originals that never change, so they have no comments, versions or branches of their own.`, {
      results: [{ type: 'file', id: got.id, name: got.row.name, kind: got.row.kind, caseId: got.theCase.id, caseName: got.theCase.name, at: got.row.created_at }],
    }));
  }
  return got;
}
