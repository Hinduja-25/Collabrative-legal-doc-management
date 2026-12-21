// Shared constants used by both the Express server and the React client.
// The SERVER is the only place permissions are enforced; the client uses these
// only to hide buttons the user cannot use.

export const ROLES = Object.freeze({
  PARTNER: 'partner',
  EDITOR: 'editor',
  INVITED_REVIEWER: 'invited_reviewer',
});

// Every action the server checks with requireCaseAccess(userId, matterId, action).
export const ACTIONS = Object.freeze({
  READ: 'read', // open/preview/download/search/subscribe to live updates
  UPLOAD: 'upload',
  MANAGE_FILES: 'manage_files', // folders, move, rename, archive, replace source
  EDIT: 'edit', // live edits, save version, restore
  COMMENT: 'comment', // add comment, resolve, reopen
  CREATE_BRANCH: 'create_branch',
  REQUEST_REVIEW: 'request_review',
  REVIEW: 'review', // review comments, request changes
  PREPARE_MERGE: 'prepare_merge', // merge preview + conflict resolution
  APPROVE: 'approve',
  MERGE: 'merge',
  CORRECT_FINDING: 'correct_finding',
  MANAGE_MEMBERS: 'manage_members', // invite, change role, remove
  AI_REQUEST: 'ai_request',
  AI_APPLY: 'ai_apply',
  MANAGE_AI_CONTEXT: 'manage_ai_context',
});

const A = ACTIONS;

// Role -> allowed actions. Documented in README "Roles and permissions".
export const ROLE_PERMISSIONS = Object.freeze({
  [ROLES.PARTNER]: Object.values(A),
  [ROLES.EDITOR]: [
    A.READ, A.UPLOAD, A.MANAGE_FILES, A.EDIT, A.COMMENT, A.CREATE_BRANCH,
    A.REQUEST_REVIEW, A.REVIEW, A.PREPARE_MERGE, A.CORRECT_FINDING,
    A.AI_REQUEST, A.AI_APPLY, A.MANAGE_AI_CONTEXT,
  ],
  [ROLES.INVITED_REVIEWER]: [A.READ, A.COMMENT, A.REVIEW],
});

export function roleAllows(role, action) {
  const allowed = ROLE_PERMISSIONS[role];
  return Array.isArray(allowed) && allowed.includes(action);
}

export const REVIEW_STATES = Object.freeze({
  DRAFT: 'draft',
  IN_REVIEW: 'in_review',
  CHANGES_REQUESTED: 'changes_requested',
  APPROVED: 'approved',
  MERGED: 'merged',
});

export const AI_STATES = Object.freeze({
  QUEUED: 'queued',
  RUNNING: 'running',
  FAILED: 'failed',
  WAITING_FOR_REVIEW: 'waiting_for_review',
  COMPLETED: 'completed', // accepted or rejected by a person
  CANCELLED: 'cancelled',
});

export const BLOCK_TYPES = Object.freeze({
  TITLE: 'title',
  HEADING: 'heading',
  PARAGRAPH: 'paragraph',
  BULLET: 'bullet',
  NUMBER: 'number',
});

export const FINDING_KINDS = Object.freeze({
  DOCUMENT: 'document', // value read from a source document
  LAWYER_CORRECTION: 'lawyer_correction', // value typed by a lawyer; NOT partner approval
  UNKNOWN: 'unknown', // value missing from the source; never shown as 0
});

export const FINDING_FIELDS = Object.freeze({
  EFFECTIVE_DATE: 'effective_date',
  LIABILITY_CAP: 'liability_cap',
  NOTICE_PERIOD: 'notice_period',
});

export const ALLOWED_UPLOAD_MIME = Object.freeze({
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
});
