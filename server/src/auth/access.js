// THE permission check. Every HTTP route and every Socket.IO message that reads
// or changes case data goes through requireCaseAccess(). It reads the CURRENT
// rows from the database on every call (no cache), so removing a member or
// changing a role takes effect on the very next request, live message,
// reconnect or retried edit.
//
// Two checks, both required:
//   1. firm membership: the user is an active member/guest of the firm that owns the case
//   2. case permission: the user has a matter_members row whose role allows the action
// A failed check is reported as "Not found" (404) so the caller cannot tell a
// private case/document from one that does not exist.
import { roleAllows } from '@legal-ws/shared';
import { db } from '../db.js';
import { notFound } from '../lib/errors.js';

/** Returns { matter, role } or null. Never throws. */
export async function getCaseAccess(userId, matterId, trx = db) {
  if (!userId || !matterId) return null;
  const row = await trx('matters as m')
    .join('matter_members as mm', function joinMember() {
      this.on('mm.matter_id', '=', 'm.id').andOn('mm.user_id', '=', trx.raw('?', [userId]));
    })
    .join('firm_members as fm', function joinFirm() {
      this.on('fm.firm_id', '=', 'm.firm_id').andOn('fm.user_id', '=', trx.raw('?', [userId]));
    })
    .where('m.id', matterId)
    .where('fm.active', true)
    .first('m.id', 'm.firm_id', 'm.client_id', 'm.name', 'mm.role', 'fm.kind as firm_kind');
  if (!row) return null;
  return { matter: { id: row.id, firmId: row.firm_id, clientId: row.client_id, name: row.name }, role: row.role, firmKind: row.firm_kind };
}

/**
 * Throws 404 unless the user currently has access to the case AND their role
 * allows `action`. Use inside transactions by passing `trx` so the check and
 * the change see the same data (re-checked at apply time).
 */
export async function requireCaseAccess(userId, matterId, action, trx = db) {
  const access = await getCaseAccess(userId, matterId, trx);
  if (!access || !roleAllows(access.role, action)) throw notFound();
  return access;
}

/** Case ids the user can currently read (used to scope lists and search). */
export async function readableMatterIds(userId, trx = db) {
  const rows = await trx('matters as m')
    .join('matter_members as mm', 'mm.matter_id', 'm.id')
    .join('firm_members as fm', function j() {
      this.on('fm.firm_id', '=', 'm.firm_id').andOn('fm.user_id', '=', 'mm.user_id');
    })
    .where('mm.user_id', userId)
    .where('fm.active', true)
    .select('m.id');
  return rows.map((r) => r.id);
}

// ---- Resolve the case that owns a resource, then check access ----
// Each helper returns the resource only if the user may perform `action` on its case.

async function owned(table, id, userId, action, trx) {
  if (!id || typeof id !== 'string') throw notFound();
  const row = await trx(table).where({ id }).first();
  if (!row) throw notFound();
  const access = await requireCaseAccess(userId, row.matter_id, action, trx);
  return { row, access };
}

export const accessFile = (userId, id, action, trx = db) => owned('files', id, userId, action, trx);
export const accessFolder = (userId, id, action, trx = db) => owned('folders', id, userId, action, trx);
export const accessDocument = (userId, id, action, trx = db) => owned('documents', id, userId, action, trx);
export const accessBranch = (userId, id, action, trx = db) => owned('branches', id, userId, action, trx);
export const accessComment = (userId, id, action, trx = db) => owned('comments', id, userId, action, trx);
export const accessReview = (userId, id, action, trx = db) => owned('review_requests', id, userId, action, trx);
export const accessAiRequest = (userId, id, action, trx = db) => owned('ai_requests', id, userId, action, trx);
export const accessAiContext = (userId, id, action, trx = db) => owned('ai_context_items', id, userId, action, trx);

export async function accessRevision(userId, id, action, trx = db) {
  if (!id || typeof id !== 'string') throw notFound();
  const row = await trx('revisions as r').join('documents as d', 'd.id', 'r.document_id')
    .where('r.id', id).first('r.*', 'd.matter_id');
  if (!row) throw notFound();
  const access = await requireCaseAccess(userId, row.matter_id, action, trx);
  return { row, access };
}
