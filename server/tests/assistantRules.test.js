// The assistant's built-in understanding, guides and dates (no database needed).
import { describe, it, expect } from 'vitest';
import { understand } from '../src/assistant/rules.js';
import { GUIDES, guideFor } from '../src/assistant/featureGuides.js';
import { checkCall } from '../src/assistant/toolExecutor.js';
import { TOOLS, yourTurn } from '../src/assistant/toolRegistry.js';
import { dateRange } from '../src/assistant/responseFormatter.js';
import { functionDeclarations } from '../src/assistant/gemini.js';

const ctx = (more = {}) => ({ page: {}, lastResults: [], selected: [], lastQuery: null, ...more });
const ask = (text, more) => { const { sure, ...c } = understand(text, ctx(more)); return checkCall(c); };

const CASES = [
  ['Find the Sharma agreement', 'searchDocuments', { name: 'sharma agreement' }],
  ['Show documents in the Sharma case', 'searchDocuments', { case: 'sharma' }],
  ['Find all PDFs in this case', 'searchDocuments', { case: 'current', kind: 'pdf' }],
  ['Show documents created last week', 'searchDocuments', { created: 'last_week' }],
  ['Find documents shared with me', 'searchDocuments', { sharedWithMe: true }],
  ['Show recently edited documents', 'searchDocuments', { sort: 'changed' }],
  ['Find the draft created by Rahul', 'searchDocuments', { person: 'rahul', kind: 'draft' }],
  ['Find the file uploaded yesterday', 'searchDocuments', { created: 'yesterday', kind: 'file' }],
  ['Find documents changed this week by others', 'searchDocuments', { changed: 'this_week' }],
  ['How many documents are in this case?', 'searchDocuments', { case: 'current' }],
  ['Which documents did Arjun upload?', 'searchDocuments', { person: 'arjun' }],
  ['Show my drafts', 'searchDocuments', { kind: 'draft' }],
  ['How many reviews are waiting for me?', 'getPendingReviews', { mine: true }],
  ['Show the previous versions of this document', 'getDocumentHistory', { document: 'current' }],
  ['Go back to the case', 'navigateToPage', { page: 'case_documents', case: 'current' }],
  ['Compare versions', 'getFeatureGuide', { topic: 'compare_versions' }],
  ['Find the Sharma case', 'searchCases', { name: 'sharma' }],
  ['Show all cases for client Malabar Trading', 'searchCases', { client: 'malabar trading' }],
  ['Show my recent cases', 'searchCases', { recent: true }],
  ['Open the documents of the Sharma case', 'navigateToPage', { page: 'case_documents', case: 'sharma' }],
  ['Who is working on this case?', 'getCaseMembers', { case: 'current' }],
  ['Take me to the dashboard', 'navigateToPage', { page: 'my_cases' }],
  ['Go back to my cases', 'navigateToPage', { page: 'my_cases' }],
  ['Open the members of this case', 'navigateToPage', { page: 'case_team', case: 'current' }],
  ['Open version history', 'navigateToPage', { page: 'history' }],
  ['Open the comments panel', 'navigateToPage', { page: 'comments' }],
  ['Open the activity log', 'navigateToPage', { page: 'case_activity' }],
  ['View pending reviews', 'getPendingReviews', {}],
  ['Show the branches of this document', 'getDocumentBranches', { document: 'current' }],
  ['Who has access to this case?', 'getCaseMembers', { case: 'current' }],
  ['What is my role?', 'getUserRole', {}],
  ['How many unresolved comments are there?', 'getUnresolvedComments', {}],
  ['Who last modified this document?', 'getDocumentDetails', { document: 'current' }],
  ['What happened recently in this case?', 'getCaseActivity', { case: 'current' }],
  ['How do I create a case?', 'getFeatureGuide', { topic: 'create_case' }],
  ['How can I invite a lawyer?', 'getFeatureGuide', { topic: 'invite_member' }],
  ['How do I upload a document?', 'getFeatureGuide', { topic: 'upload_file' }],
  ['How do I create a branch?', 'getFeatureGuide', { topic: 'create_branch' }],
  ['How do I merge a branch?', 'getFeatureGuide', { topic: 'merge_branch' }],
  ['How do I resolve conflicts?', 'getFeatureGuide', { topic: 'resolve_conflicts' }],
  ['How do I restore a previous version?', 'getFeatureGuide', { topic: 'restore_version' }],
  ['How do I request a review?', 'getFeatureGuide', { topic: 'request_review' }],
  ['What is the difference between a branch and a version?', 'getFeatureGuide', { topic: 'branch_vs_version' }],
];

describe('built-in understanding', () => {
  it.each(CASES)('%s', (text, tool, args) => {
    const c = ask(text);
    expect(c.tool).toBe(tool);
    expect(c.args).toMatchObject(args);
  });

  it('follow-ups use the last list', () => {
    const lastQuery = { tool: 'searchDocuments', args: { case: 'case:x', page: 2 } };
    expect(ask('show more', { lastQuery })).toEqual({ tool: 'searchDocuments', args: { case: 'case:x', page: 3 } });
    expect(ask('only PDFs', { lastQuery })).toEqual({ tool: 'searchDocuments', args: { kind: 'pdf', refine: true } });
    expect(ask('from last week', { lastQuery })).toEqual({ tool: 'searchDocuments', args: { created: 'last_week', refine: true } });
    expect(ask('what about word files?', { lastQuery })).toEqual({ tool: 'searchDocuments', args: { kind: 'word', refine: true } });
    expect(ask('open the second one')).toEqual({ tool: 'navigateToPage', args: { page: 'item', target: 'result 2' } });
    expect(ask('the previous one')).toEqual({ tool: 'navigateToPage', args: { page: 'item', target: 'previous' } });
    expect(ask('Who is working on it?', { selected: [{}] }).args).toEqual({ case: 'last' });
  });

  it('“the document” on a review page is the one under review', () => {
    expect(ask('Open the document', { page: { reviewId: 'x' } })).toEqual({ tool: 'navigateToPage', args: { page: 'document', document: 'current' } });
    expect(ask('Open the document', { page: { documentId: 'x' } }).args).toEqual({ page: 'item', target: 'current' });
    expect(ask('Open the document').args).toEqual({ page: 'item', target: 'last' });
  });

  it('orders are only explained, legal questions are declined', () => {
    for (const t of ['delete this document', 'approve the review', 'merge this branch', 'invite Rahul', 'Please create a new case']) {
      expect(ask(t)).toMatchObject({ tool: 'replyWithNotice', args: { notice: 'read_only' } });
    }
    expect(ask('is this clause enforceable?').args.notice).toBe('legal_advice');
    expect(ask('summarise this agreement').args.notice).toBe('no_text_work');
  });
});

describe('tools', () => {
  it('there is no tool that changes anything', () => {
    expect(Object.keys(TOOLS).sort()).toEqual(['getCaseActivity', 'getCaseMembers', 'getDocumentBranches', 'getDocumentDetails', 'getDocumentHistory', 'getFeatureGuide', 'getPendingReviews', 'getRecentDocuments', 'getUnresolvedComments', 'getUserRole', 'navigateToPage', 'replyWithNotice', 'searchCases', 'searchClients', 'searchDocuments']);
  });

  it('unknown tools and wrong arguments are refused', () => {
    expect(checkCall({ tool: 'dropTable', args: {} })).toBeNull();
    expect(checkCall({ tool: 'constructor', args: {} })).toBeNull();
    expect(checkCall({ tool: 'searchDocuments', args: { userId: 'x' } })).toBeNull();
    expect(checkCall({ tool: 'navigateToPage', args: { page: 'https://evil.example' } })).toBeNull();
    expect(checkCall({ tool: 'searchDocuments', args: { page: 0 } })).toBeNull();
    expect(checkCall({ tool: 'searchDocuments', args: { name: '', kind: null } })).toEqual({ tool: 'searchDocuments', args: {} });
  });

  it('the schemas for the AI service hold only simple parts', () => {
    const text = JSON.stringify(functionDeclarations());
    expect(functionDeclarations()).toHaveLength(Object.keys(TOOLS).length);
    expect(text).not.toMatch(/additionalProperties|\$schema|pattern|"format"/);
  });

  it('the same people as on the Review requests page have the next step', () => {
    expect([yourTurn('partner', 'in_review'), yourTurn('editor', 'in_review'), yourTurn('invited_reviewer', 'in_review')]).toEqual([true, false, true]);
    expect([yourTurn('partner', 'approved'), yourTurn('editor', 'approved'), yourTurn('editor', 'changes_requested'), yourTurn('partner', 'draft')]).toEqual([true, false, true, false]);
  });

  it('every guide can be found and none promises a case can be created', () => {
    for (const g of Object.values(GUIDES)) expect(g.about.length).toBeGreaterThan(20);
    expect(guideFor('how do i create a case')).toBe('create_case');
    expect(GUIDES.create_case.about).toMatch(/cannot be created/);
  });

  it('days follow the time zone of the reader', () => {
    // 29 December 2026, 20:00 UTC is already 30 December in India (UTC+5:30).
    const [from, to] = dateRange('yesterday', -330, Date.parse('2026-12-29T20:00:00Z'));
    expect([from.toISOString(), to.toISOString()]).toEqual(['2026-12-28T18:30:00.000Z', '2026-12-29T18:30:00.000Z']);
    const [mon] = dateRange('last_week', 0, Date.parse('2026-12-29T12:00:00Z'));
    expect(mon.toISOString().slice(0, 10)).toBe('2026-12-21');
  });
});
