// Review table: effective date, liability cap and notice period.
//
// A finding is one of
//   document          — a value read from a source sentence (pinned to file version
//                       + paragraph, or to a draft revision + paragraph id)
//   unknown           — a sentence saying the detail is missing / not agreed
//   lawyer_correction — a value typed by a lawyer. Labelled as a correction,
//                       NOT partner approval. Original values stay visible.
// Citations never point to "the latest" file: they keep the exact file id.
// When a source is replaced, the old citation still opens the old file and is
// labelled "Older version"; if it cannot be opened it shows "Source unavailable".
import crypto from 'node:crypto';
import { FINDING_FIELDS as F, FINDING_KINDS as K } from '@legal-ws/shared';
import { db } from '../db.js';
import { blockText } from '../docs/blocks.js';
import { getRevision } from '../docs/revisions.js';
import { readDecrypted, sha256 } from '../files/crypto.js';
import { extractFindings, displayDate, displayAmount } from './extract.js';
import { stableIds } from './comments.js';

export const FIELD_LABEL = {
  [F.EFFECTIVE_DATE]: 'Effective date',
  [F.LIABILITY_CAP]: 'Liability cap',
  [F.NOTICE_PERIOD]: 'Notice period',
};

export function displayValue(field, norm) {
  if (norm === null || norm === undefined) return null;
  if (field === F.EFFECTIVE_DATE) return displayDate(norm);
  if (field === F.LIABILITY_CAP) return displayAmount(norm);
  return `${norm} days`;
}

const row = (matterId, f, extra) => ({
  id: crypto.randomUUID(), matter_id: matterId, field: f.field, kind: f.kind, value_text: f.valueText,
  value_norm: f.valueNorm, proposed: !!f.proposed, sentence: f.sentence, location: f.location ? f.location.slice(0, 255) : null, ...extra,
});

/** Called when a file is imported/uploaded. */
export async function saveSourceFindings(trx, { matterId, fileId, paragraphs }) {
  const found = extractFindings(paragraphs);
  if (!found.length) return 0;
  await trx('findings').insert(found.map((f) => row(matterId, f, { file_id: fileId, paragraph_idx: f.idx })));
  return found.length;
}

/** Reads values from the CURRENT saved version of a draft and pins them to that version. */
export async function saveDraftFindings(trx, { branch, head, userId }) {
  // Earlier readings of this draft are kept in history but no longer shown.
  await trx('findings').where({ branch_id: branch.id }).whereIn('kind', [K.DOCUMENT, K.UNKNOWN])
    .whereNull('withdrawn_at').update({ withdrawn_at: new Date(), withdrawn_by: userId });
  const paragraphs = head.content.blocks.map((b) => ({ blockId: b.blockId, type: b.type, text: blockText(b) }));
  const found = extractFindings(paragraphs);
  if (found.length) {
    await trx('findings').insert(found.map((f) => row(branch.matter_id, f, {
      document_id: branch.document_id, branch_id: branch.id, revision_id: head.id, block_id: f.blockId, created_by: userId,
    })));
  }
  return found.length;
}

// ---- citation states ----
async function fileAvailability(file) {
  try {
    const buf = await readDecrypted(file);
    return sha256(buf) === file.sha256 ? 'available' : 'unavailable';
  } catch {
    return 'unavailable';
  }
}

/** current | older_version | unavailable (for source-file citations). */
function fileCitationState(file, availability) {
  if (availability !== 'available') return 'unavailable';
  return file.status === 'active' ? 'current' : 'older_version';
}

/** valid | moved | changed | deleted (for citations of a draft version, checked against the branch head). */
export function draftCitationState(finding, headBlocks, citedOrder) {
  const pos = headBlocks.findIndex((b) => b.blockId === finding.block_id);
  if (pos === -1) return 'deleted';
  if (finding.sentence && !blockText(headBlocks[pos]).includes(finding.sentence)) return 'changed';
  if (citedOrder && !stableIds(citedOrder, headBlocks.map((b) => b.blockId)).has(finding.block_id)) return 'moved';
  return 'valid';
}

export const CITATION_NEEDS_REVIEW = new Set(['unavailable', 'changed', 'deleted']);

/** Loads all active findings of a case with their citation state. */
export async function loadFindings(matterId) {
  const rows = await db('findings as f')
    .leftJoin('users as u', 'u.id', 'f.created_by')
    .leftJoin('users as w', 'w.id', 'f.withdrawn_by')
    .where('f.matter_id', matterId)
    .orderBy('f.created_at')
    .select('f.*', 'u.name as created_by_name', 'w.name as withdrawn_by_name');
  const fileIds = [...new Set(rows.filter((r) => r.file_id).map((r) => r.file_id))];
  const files = fileIds.length ? await db('files').whereIn('id', fileIds) : [];
  const fileById = new Map();
  for (const f of files) fileById.set(f.id, { ...f, availability: await fileAvailability(f) });

  const branchIds = [...new Set(rows.filter((r) => r.branch_id && !r.withdrawn_at).map((r) => r.branch_id))];
  const heads = new Map();
  const revOrder = new Map();
  for (const bid of branchIds) {
    const b = await db('branches as b').join('documents as d', 'd.id', 'b.document_id').where('b.id', bid)
      .first('b.id', 'b.name', 'b.head_revision_id', 'd.id as document_id', 'd.title');
    const head = await getRevision(b.head_revision_id);
    heads.set(bid, { ...b, head });
  }
  for (const r of rows) {
    if (r.revision_id && !revOrder.has(r.revision_id)) {
      const rev = await getRevision(r.revision_id);
      revOrder.set(r.revision_id, { seq: rev.seq, order: rev.content.blocks.map((x) => x.blockId) });
    }
  }
  return rows.map((r) => {
    const base = {
      id: r.id, field: r.field, kind: r.kind, valueText: r.value_text, valueNorm: r.value_norm,
      display: displayValue(r.field, r.value_norm), proposed: !!r.proposed, sentence: r.sentence, location: r.location,
      note: r.note, createdAt: r.created_at, createdByName: r.created_by_name,
      withdrawnAt: r.withdrawn_at, withdrawnByName: r.withdrawn_by_name,
    };
    if (r.file_id) {
      const f = fileById.get(r.file_id);
      return {
        ...base,
        source: {
          type: 'file', fileId: f.id, name: f.name, sourceId: f.source_id, sourceRevision: f.source_revision,
          fileStatus: f.status, paragraphIdx: r.paragraph_idx, state: fileCitationState(f, f.availability),
        },
      };
    }
    if (r.revision_id) {
      const h = heads.get(r.branch_id);
      const rev = revOrder.get(r.revision_id);
      return {
        ...base,
        source: {
          type: 'draft', documentId: r.document_id, branchId: r.branch_id, revisionId: r.revision_id, revisionSeq: rev?.seq,
          blockId: r.block_id, name: h ? `${h.title} (${h.name}) v${rev?.seq}` : 'Draft',
          state: h ? draftCitationState(r, h.head.content.blocks, rev?.order) : 'valid',
        },
      };
    }
    return { ...base, source: null };
  });
}

/**
 * Builds the review table for the chosen sources.
 * @param include { fileIds?: string[], branchIds?: string[] } — null = all
 */
export async function buildReviewTable(matterId, include = {}) {
  const all = await loadFindings(matterId);
  const active = all.filter((f) => !f.withdrawnAt);
  const inScope = (f) => {
    if (!f.source) return true; // corrections
    if (f.source.type === 'file') return !include.fileIds || include.fileIds.includes(f.source.fileId);
    return !include.branchIds || include.branchIds.includes(f.source.branchId);
  };
  const reviewedFiles = await db('files').where({ matter_id: matterId })
    .modify((q) => { if (include.fileIds) q.whereIn('id', include.fileIds.length ? include.fileIds : ['-']); })
    .orderBy('name').select('id', 'name', 'status', 'source_id', 'source_revision');

  const fields = Object.values(F).map((field) => {
    const mine = active.filter((f) => f.field === field && inScope(f));
    const docs = mine.filter((f) => f.kind === K.DOCUMENT);
    const unknown = mine.filter((f) => f.kind === K.UNKNOWN);
    const corrections = all.filter((f) => f.field === field && f.kind === K.LAWYER_CORRECTION);
    const groups = new Map();
    for (const f of docs) {
      if (!groups.has(f.valueNorm)) groups.set(f.valueNorm, { valueNorm: f.valueNorm, display: f.display, citations: [] });
      groups.get(f.valueNorm).citations.push(f);
    }
    const values = [...groups.values()].map((g) => ({ ...g, proposedOnly: g.citations.every((c) => c.proposed) }));
    const filesWithValue = new Set(docs.filter((d) => d.source?.type === 'file').map((d) => d.source.fileId));
    const filesWithStatement = new Set(unknown.filter((d) => d.source?.type === 'file').map((d) => d.source.fileId));
    const notStatedIn = reviewedFiles.filter((f) => !filesWithValue.has(f.id) && !filesWithStatement.has(f.id)).map((f) => f.name);

    let status;
    let statusLabel;
    if (values.length > 1) {
      status = 'different';
      statusLabel = 'Different values — needs review';
    } else if (values.length === 1) {
      status = values[0].proposedOnly ? 'proposed_only' : 'consistent';
      statusLabel = values[0].proposedOnly ? 'Proposed only — not agreed' : 'One value found';
      if (unknown.length) {
        status = 'different';
        statusLabel = 'Different values — needs review (one source says it is not agreed)';
      }
    } else {
      status = 'unknown';
      statusLabel = field === F.NOTICE_PERIOD ? 'Unknown — not 0 days' : 'Unknown — not stated in the reviewed sources';
    }
    const currentCorrection = corrections.filter((c) => !c.withdrawnAt).at(-1) || null;
    return {
      field, label: FIELD_LABEL[field], status, statusLabel, values, unknownStatements: unknown, notStatedIn,
      correction: currentCorrection, correctionHistory: corrections,
    };
  });

  const citations = active.filter((f) => f.source && inScope(f));
  return {
    fields,
    reviewedFiles,
    needsReview: citations.filter((c) => CITATION_NEEDS_REVIEW.has(c.source.state) || c.source.state === 'older_version'),
  };
}
