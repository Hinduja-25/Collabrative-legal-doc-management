// Audit trail: who did what, in which case, on which document/branch/version.
// `meta` must contain ids, counts and states only — never document text.
import { db } from '../db.js';

export async function logActivity(trx, entry) {
  const {
    matterId = null, actorId = null, action, targetType = null, targetId = null,
    documentId = null, branchId = null, revisionId = null, meta = null,
  } = entry;
  await (trx || db)('activity_log').insert({
    matter_id: matterId,
    actor_id: actorId,
    action,
    target_type: targetType,
    target_id: targetId,
    document_id: documentId,
    branch_id: branchId,
    revision_id: revisionId,
    meta: meta ? JSON.stringify(meta) : null,
  });
}
