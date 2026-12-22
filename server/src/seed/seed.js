// Seed / reset: restores the starting firms, clients, cases, users, permissions
// and documents from sample_data/ before each test scenario.
//
//   - seed_data.json   -> firms, clients, matters (cases), users, case memberships
//   - source_manifest  -> which file goes into which case, its source id/revision
//                         and SHA-256 (verified before import)
//   - 07 (later Sahyadri agreement) is NOT imported: it is kept for the
//     source-replacement check (upload it from sample_data/sources in the app).
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { config } from '../config.js';
import { ingestFile } from '../files/ingest.js';
import { createDocument } from '../docs/revisions.js';
import { logActivity } from '../lib/activity.js';

// Local test accounts (documented in README). Not real credentials.
export const TEST_PASSWORDS = {
  'A-PARTNER': 'Maya@2026',
  'A-EDITOR-1': 'Arjun@2026',
  'A-EDITOR-2': 'Nisha@2026',
  'A-REVIEWER': 'Kabir@2026',
  'B-MEMBER': 'Leena@2026',
};

const USER_TITLES = {
  partner: 'Senior lawyer (partner)',
  editor: 'Lawyer (editor)',
  invited_reviewer: 'Invited lawyer (reviewer)',
};

const HELD_BACK = new Set(['sources/07_acquisition_agreement_v2.docx']);

// Folder layout inside each case (folders inside folders).
const FOLDER_PLAN = {
  'sources/01_acquisition_agreement_v1.docx': ['Agreement drafts'],
  'sources/02_commercial_terms.pdf': ['Supporting documents', 'Commercial'],
  'sources/03_bilingual_client_note.docx': ['Supporting documents', 'Client instructions'],
  'sources/04_due_diligence_note.pdf': ['Supporting documents', 'Due diligence'],
  'sources/05_requested_amendments.docx': ['Supporting documents', 'Client instructions'],
  'sources/06_closing_checklist.pdf': ['Supporting documents', 'Closing'],
  'sources/08_aravali_restricted_dispute.pdf': ['Case brief'],
  'sources/09_malabar_supplier_agreement.docx': ['Agreements'],
};

// Editable drafts created from imported Word sources.
const EDITABLE = {
  'sources/01_acquisition_agreement_v1.docx': 'Sahyadri acquisition agreement',
  'sources/03_bilingual_client_note.docx': 'Client instructions (English / Hindi)',
  'sources/09_malabar_supplier_agreement.docx': 'Malabar supplier agreement',
};

// Starting case instructions for the AI (each kept inside its own case).
const AI_CONTEXT = [
  {
    key: 'confidentiality', matter: 'A-ACQ-001', file: '03_bilingual_client_note.docx', find: 'Preserve the confidentiality clause',
    title: 'Client instruction: keep the confidentiality clause',
    text: 'Preserve the confidentiality clause. The partner must approve the final document.',
  },
  {
    key: 'cap', matter: 'A-ACQ-001', file: '05_requested_amendments.docx', find: 'changing the liability cap',
    title: 'Requested amendment: liability cap',
    text: 'Prepare a draft changing the liability cap to INR 4,000,000. Keep the confidentiality wording.',
  },
  {
    key: 'malabar', matter: 'B-MATTER-001', file: '09_malabar_supplier_agreement.docx', find: 'Keep client notes',
    title: 'Keep client notes inside this case',
    text: 'Keep client notes within Iyer & Menon’s Malabar case.',
  },
];

async function wipe(knex) {
  const [rows] = await knex.raw(
    `SELECT table_name AS name FROM information_schema.tables
     WHERE table_schema = DATABASE() AND table_name NOT LIKE 'knex_migrations%'`,
  );
  await knex.raw('SET FOREIGN_KEY_CHECKS = 0');
  try {
    for (const { name } of rows) await knex.raw('TRUNCATE TABLE ??', [name]);
  } finally {
    await knex.raw('SET FOREIGN_KEY_CHECKS = 1');
  }
  await fs.rm(config.storageDir, { recursive: true, force: true });
  await fs.mkdir(config.storageDir, { recursive: true });
}

async function readJson(name) {
  return JSON.parse(await fs.readFile(path.join(config.sampleDataDir, name), 'utf8'));
}

async function ensureFolderPath(trx, matterId, parts, cache, createdBy) {
  let parentId = null;
  for (let i = 0; i < parts.length; i++) {
    const key = `${matterId}/${parts.slice(0, i + 1).join('/')}`;
    if (!cache.has(key)) {
      const id = crypto.randomUUID();
      await trx('folders').insert({ id, matter_id: matterId, parent_id: parentId, name: parts[i], created_by: createdBy });
      cache.set(key, id);
    }
    parentId = cache.get(key);
  }
  return parentId;
}

/**
 * Wipes all data and loads the starting state. Returns a map of seed labels
 * (e.g. "A-PARTNER", "A-ACQ-001", "SRC-AGREEMENT") to generated ids.
 */
export async function resetAndSeed(knex, { log = () => {} } = {}) {
  await knex.migrate.latest();
  await wipe(knex);
  const seed = await readJson('seed_data.json');
  const manifest = await readJson('source_manifest.json');
  const ids = { firms: {}, clients: {}, matters: {}, users: {}, files: {}, documents: {}, branches: {} };

  await knex.transaction(async (trx) => {
    for (const f of seed.firms) {
      ids.firms[f.id] = crypto.randomUUID();
      await trx('firms').insert({ id: ids.firms[f.id], ext_ref: f.id, name: f.name });
    }
    for (const c of seed.clients) {
      ids.clients[c.id] = crypto.randomUUID();
      await trx('clients').insert({ id: ids.clients[c.id], ext_ref: c.id, firm_id: ids.firms[c.firm_id], name: c.name });
    }
    for (const m of seed.matters) {
      ids.matters[m.id] = crypto.randomUUID();
      await trx('matters').insert({
        id: ids.matters[m.id], ext_ref: m.id, name: m.name,
        firm_id: ids.firms[m.firm_id], client_id: ids.clients[m.client_id],
      });
    }
    for (const u of seed.users) {
      ids.users[u.id] = crypto.randomUUID();
      const password = TEST_PASSWORDS[u.id] || `${u.name.split(' ')[0]}@2026`;
      await trx('users').insert({
        id: ids.users[u.id], ext_ref: u.id, name: u.name, email: u.email.toLowerCase(),
        password_hash: await bcrypt.hash(password, 10), title: USER_TITLES[u.role] || u.role,
      });
      // Firm membership. The invited reviewer is a guest of the firm, not an employee.
      await trx('firm_members').insert({
        firm_id: ids.firms[u.firm_id], user_id: ids.users[u.id],
        kind: u.role === 'invited_reviewer' ? 'guest' : 'member',
      });
    }
    const partnerOf = {};
    for (const mm of seed.matter_memberships) {
      await trx('matter_members').insert({
        matter_id: ids.matters[mm.matter_id], user_id: ids.users[mm.user_id], role: mm.role,
      });
      if (mm.role === 'partner') partnerOf[mm.matter_id] = ids.users[mm.user_id];
    }
    // Kabir "has already accepted an invitation" in the starting state.
    for (const u of seed.users.filter((x) => x.role === 'invited_reviewer')) {
      for (const mm of seed.matter_memberships.filter((x) => x.user_id === u.id)) {
        await trx('invitations').insert({
          id: crypto.randomUUID(),
          token_hash: crypto.createHash('sha256').update(crypto.randomBytes(32)).digest('hex'),
          matter_id: ids.matters[mm.matter_id], email: u.email.toLowerCase(), name: u.name, role: mm.role,
          created_by: partnerOf[mm.matter_id], expires_at: new Date(Date.now() + 7 * 864e5),
          used_at: new Date(), used_by: ids.users[u.id],
        });
      }
    }

    // ---- documents ----
    const folderCache = new Map();
    for (const src of manifest.logical_source_revisions) {
      for (const file of src.files) {
        if (HELD_BACK.has(file.path)) continue;
        const matterId = ids.matters[src.matter_id];
        const owner = partnerOf[src.matter_id];
        const folderId = await ensureFolderPath(trx, matterId, FOLDER_PLAN[file.path] || ['Documents'], folderCache, owner);
        const buffer = await fs.readFile(path.join(config.sampleDataDir, file.path));
        const name = path.basename(file.path);
        const res = await ingestFile(trx, {
          matterId, folderId, name, buffer, uploadedBy: owner,
          sourceId: src.source_id, sourceRevision: src.source_revision, expectedSha256: file.sha256,
        });
        ids.files[name] = res.fileId;
        ids.files[`${src.source_id}@${src.source_revision}`] = res.fileId;
        await logActivity(trx, {
          matterId, actorId: owner, action: 'file.imported', targetType: 'file', targetId: res.fileId,
          meta: { sourceId: src.source_id, sourceRevision: src.source_revision, sha256Verified: true },
        });
        log(`imported ${name} -> ${src.matter_id}`);
        if (EDITABLE[file.path] && res.content) {
          const d = await createDocument(trx, {
            matterId, title: EDITABLE[file.path], originFileId: res.fileId, content: res.content,
            authorId: owner, note: `Imported from ${name}`,
          });
          ids.documents[name] = d.documentId;
          ids.branches[name] = d.branchId;
          await logActivity(trx, {
            matterId, actorId: owner, action: 'document.created', targetType: 'document',
            targetId: d.documentId, documentId: d.documentId, branchId: d.branchId, revisionId: d.revisionId,
          });
        }
      }
    }

    // ---- case instructions for the AI rewrite, linked to their source paragraph ----
    ids.aiContext = {};
    for (const c of AI_CONTEXT) {
      const fileId = ids.files[c.file];
      if (!fileId) continue;
      const para = await trx('source_paragraphs').where({ file_id: fileId }).andWhere('text', 'like', `%${c.find}%`).orderBy('idx').first('idx');
      const id = crypto.randomUUID();
      await trx('ai_context_items').insert({
        id, matter_id: ids.matters[c.matter], title: c.title, text: c.text, source_file_id: fileId,
        source_paragraph_idx: para ? para.idx : null, version: 1, created_by: partnerOf[c.matter], updated_by: partnerOf[c.matter],
      });
      ids.aiContext[c.key] = id;
    }
  });

  return ids;
}
