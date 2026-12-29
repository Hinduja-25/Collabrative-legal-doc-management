// The only place that turns the assistant's answers into addresses. The server
// sends a page name and ids; anything else opens nothing.
import { qs } from '../lib/api.js';

const CASE_PAGES = { case_documents: '', case_files: '/files', case_team: '/team', case_reviews: '/reviews', case_activity: '/activity' };
const PANELS = { document: null, comments: 'comments', review_table: 'review', references: 'references', ai: 'ai', history: 'history' };
const PARTS = { '': 'case_documents', files: 'case_files', team: 'case_team', reviews: 'case_reviews', activity: 'case_activity' };

/** { to, state } for the router, or null. `here`: a draft that is open stays the open draft. */
export function routeFor(t, here = {}) {
  if (!t) return null;
  if (t.page === 'my_cases') return { to: '/cases' };
  if (t.page === 'search') return { to: `/search${qs({ q: t.q })}` };
  if (t.page === 'file' && t.caseId && t.fileId) return { to: `/cases/${t.caseId}/files${qs({ file: t.fileId })}` };
  if (t.page === 'review' && t.reviewId) return { to: `/reviews/${t.reviewId}` };
  if (t.page in CASE_PAGES && t.caseId) return { to: `/cases/${t.caseId}${CASE_PAGES[t.page]}` };
  if (t.page in PANELS && t.documentId) {
    const branch = t.branchId || (here.documentId === t.documentId ? here.branchId : null);
    return { to: `/documents/${t.documentId}${qs({ branch, rev: t.revisionId })}`, state: PANELS[t.page] ? { panel: PANELS[t.page], show: true } : undefined };
  }
  return null;
}

/** What a row of a list opens. */
export function targetOf(r) {
  if (r.type === 'case') return { page: 'case_documents', caseId: r.id };
  if (r.type === 'document') return { page: 'document', documentId: r.id };
  if (r.type === 'file') return { page: 'file', caseId: r.caseId, fileId: r.id };
  if (r.type === 'review') return { page: 'review', reviewId: r.id };
  if (r.type === 'branch') return { page: 'document', documentId: r.documentId, branchId: r.id };
  if (r.type === 'comments') return { page: 'comments', documentId: r.documentId, branchId: r.branchId };
  if (r.type === 'version') return { page: 'document', documentId: r.documentId, branchId: r.branchId, revisionId: r.id };
  return null;
}

/** How "the second one" and "that document" name a page later on. */
export function refOf(t) {
  if (!t) return null;
  if (t.reviewId) return { type: 'review', id: t.reviewId };
  if (t.fileId) return { type: 'file', id: t.fileId };
  if (t.documentId) return { type: 'document', id: t.documentId, branchId: t.branchId || null };
  if (t.caseId) return { type: 'case', id: t.caseId };
  return null;
}

const ID = /^[0-9a-f-]{36}$/;
// The side panel that is open in the document page, reported by that page.
let openPanel = null;
export const reportPanel = (panel) => { openPanel = panel; };

/** Where the person is now. Only a hint for the server, which checks every id. */
export function pageContext({ pathname, search }) {
  const [root, id, part = ''] = pathname.split('/').filter(Boolean);
  const params = new URLSearchParams(search);
  const known = (v) => (ID.test(v || '') ? v : null);
  if (root === 'cases' && known(id)) return { currentPage: PARTS[part] || 'case_documents', matterId: id, fileId: known(params.get('file')) };
  if (root === 'cases') return { currentPage: 'my_cases' };
  if (root === 'documents' && known(id)) return { currentPage: 'document', documentId: id, branchId: known(params.get('branch')), activePanel: openPanel === 'review' ? 'review_table' : openPanel };
  if (root === 'reviews' && known(id)) return { currentPage: 'review', reviewId: id };
  return { currentPage: root === 'search' ? 'search' : 'other' };
}
