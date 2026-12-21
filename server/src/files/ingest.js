// One path for every file that enters the system (seed import and uploads):
// validate type + size, hash, encrypt, store, extract text for citations/search.
import crypto from 'node:crypto';
import { fileTypeFromBuffer } from 'file-type';
import { ALLOWED_UPLOAD_MIME } from '@legal-ws/shared';
import { config } from '../config.js';
import { badRequest } from '../lib/errors.js';
import { storeEncrypted, sha256 } from './crypto.js';
import { importDocx, blocksToParagraphs } from './importDocx.js';
import { extractPdfParagraphs } from './pdfText.js';
import { saveSourceFindings } from '../evidence/findings.js';

/** Checks real file type (magic bytes, not the name) and size. Returns 'pdf' | 'docx'. */
export async function validateUpload(buffer, originalName = '') {
  if (!buffer?.length) throw badRequest('The file is empty');
  if (buffer.length > config.maxUploadBytes) {
    throw badRequest(`File too large (max ${config.maxUploadBytes / 1024 / 1024} MB)`);
  }
  const detected = await fileTypeFromBuffer(buffer);
  const ext = detected?.ext;
  if (ext !== 'pdf' && ext !== 'docx') {
    throw badRequest('Only PDF and Word (.docx) files are accepted');
  }
  const nameExt = originalName.toLowerCase().split('.').pop();
  if (nameExt && nameExt !== ext) throw badRequest('The file name extension does not match its content');
  return ext;
}

/** Parses the file into paragraphs (and blocks for DOCX). Never modifies the original. */
export async function parseSource(kind, buffer) {
  if (kind === 'docx') {
    const { content, report } = await importDocx(buffer);
    return { paragraphs: blocksToParagraphs(content), content, report };
  }
  const paragraphs = await extractPdfParagraphs(buffer);
  return {
    paragraphs,
    content: null,
    report: { preserved: ['Text (for preview, citations and search)'], notImported: ['PDF is read-only: preview only, not editable'], stats: { paragraphs: paragraphs.length } },
  };
}

/**
 * Stores a validated file inside an open transaction and saves its paragraphs.
 * @returns {{ fileId, kind, content, report }}
 */
export async function ingestFile(trx, {
  matterId, folderId = null, name, buffer, uploadedBy, sourceId = null, sourceRevision = null,
  replacesFileId = null, expectedSha256 = null,
}) {
  const kind = await validateUpload(buffer, name);
  const hash = sha256(buffer);
  if (expectedSha256 && expectedSha256 !== hash) {
    throw new Error(`Checksum mismatch for ${name}: the file differs from source_manifest.json`);
  }
  const parsed = await parseSource(kind, buffer);
  const stored = await storeEncrypted(buffer);
  const fileId = crypto.randomUUID();
  await trx('files').insert({
    id: fileId,
    matter_id: matterId,
    folder_id: folderId,
    name,
    kind,
    mime: ALLOWED_UPLOAD_MIME[kind],
    size: buffer.length,
    sha256: hash,
    source_id: sourceId,
    source_revision: sourceRevision,
    replaces_file_id: replacesFileId,
    status: 'active',
    import_report: JSON.stringify(parsed.report),
    uploaded_by: uploadedBy,
    ...stored,
  });
  if (replacesFileId) {
    // The old original stays stored and readable; it is only labelled as an older version.
    await trx('files').where({ id: replacesFileId }).update({ status: 'superseded' });
  }
  if (parsed.paragraphs.length) {
    await trx('source_paragraphs').insert(
      parsed.paragraphs.map((p) => ({
        file_id: fileId, matter_id: matterId, idx: p.idx, kind: p.kind, text: p.text,
      })),
    );
    // Review-table values found by code, pinned to THIS file version + paragraph + sentence.
    await saveSourceFindings(trx, { matterId, fileId, paragraphs: parsed.paragraphs });
  }
  return { fileId, kind, content: parsed.content, report: parsed.report, sha256: hash };
}
