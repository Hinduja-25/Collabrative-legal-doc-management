// Task 1: upload validation, encryption at rest, folders inside folders, move,
// rename, archive, replacement keeps the original, role checks on changes.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../src/config.js';
import { sha256 } from '../src/files/crypto.js';
import { resetDb, loginAll, db } from './helpers.js';

let ids;
let u;
const SRC = path.join(config.sampleDataDir, 'sources');

beforeAll(async () => {
  ids = await resetDb();
  u = await loginAll();
});

const acq = () => ids.matters['A-ACQ-001'];

describe('upload validation', () => {
  it('rejects a non-PDF/DOCX file even if it is named .pdf', async () => {
    const res = await u.arjun.post(`/api/matters/${acq()}/files`).attach('file', Buffer.from('hello world, not a pdf'), 'fake.pdf');
    expect(res.status).toBe(400);
  });

  it('rejects a file whose name does not match its content', async () => {
    const pdf = await fs.readFile(path.join(SRC, '02_commercial_terms.pdf'));
    const res = await u.arjun.post(`/api/matters/${acq()}/files`).attach('file', pdf, 'terms.docx');
    expect(res.status).toBe(400);
  });

  it('rejects files over the size limit', async () => {
    const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(config.maxUploadBytes + 10, 32)]);
    const res = await u.arjun.post(`/api/matters/${acq()}/files`).attach('file', big, 'big.pdf');
    expect(res.status).toBe(413);
  });

  it('accepts a PDF, stores it encrypted, and returns the original bytes on download', async () => {
    const pdf = await fs.readFile(path.join(SRC, '06_closing_checklist.pdf'));
    const res = await u.arjun.post(`/api/matters/${acq()}/files`).attach('file', pdf, 'checklist-copy.pdf');
    expect(res.status).toBe(201);
    const row = await db('files').where({ id: res.body.fileId }).first();
    const onDisk = await fs.readFile(path.join(config.storageDir, row.storage_key));
    expect(onDisk.equals(pdf)).toBe(false); // encrypted at rest
    expect(onDisk.includes(Buffer.from('Closing checklist'))).toBe(false);
    expect(row.sha256).toBe(sha256(pdf));
    const dl = await u.arjun.get(`/api/files/${row.id}/download`).buffer(true).parse((r, cb) => {
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(Buffer.compare(dl.body, pdf)).toBe(0);
  });

  it('a reviewer (Kabir) cannot upload; Leena cannot upload into another firm’s case', async () => {
    const pdf = await fs.readFile(path.join(SRC, '02_commercial_terms.pdf'));
    expect((await u.kabir.post(`/api/matters/${acq()}/files`).attach('file', pdf, 'x.pdf')).status).toBe(404);
    expect((await u.leena.post(`/api/matters/${acq()}/files`).attach('file', pdf, 'x.pdf')).status).toBe(404);
  });
});

describe('folders, move, rename, archive', () => {
  it('creates nested folders, moves and renames a file, and blocks folder cycles', async () => {
    const parent = await u.arjun.post(`/api/matters/${acq()}/folders`).send({ name: 'Negotiation' });
    expect(parent.status).toBe(201);
    const child = await u.arjun.post(`/api/matters/${acq()}/folders`).send({ name: 'Round 2', parentId: parent.body.folderId });
    expect(child.status).toBe(201);
    const fileId = ids.files['05_requested_amendments.docx'];
    expect((await u.arjun.patch(`/api/files/${fileId}`).send({ folderId: child.body.folderId, name: 'Amendments (client)' })).status).toBe(200);
    const row = await db('files').where({ id: fileId }).first();
    expect(row.folder_id).toBe(child.body.folderId);
    expect(row.name).toBe('Amendments (client).docx');
    const cycle = await u.arjun.patch(`/api/folders/${parent.body.folderId}`).send({ parentId: child.body.folderId });
    expect(cycle.status).toBe(400);
  });

  it('cannot move a file into a folder of another case', async () => {
    const aravaliFolder = await db('folders').where({ matter_id: ids.matters['A-RESTRICTED-002'] }).first();
    const res = await u.arjun.patch(`/api/files/${ids.files['02_commercial_terms.pdf']}`).send({ folderId: aravaliFolder.id });
    expect(res.status).toBe(404);
  });

  it('archiving keeps the original readable and labelled', async () => {
    const id = ids.files['06_closing_checklist.pdf'];
    expect((await u.maya.post(`/api/files/${id}/archive`)).status).toBe(200);
    const meta = await u.maya.get(`/api/files/${id}`);
    expect(meta.body.file.status).toBe('archived');
    expect((await u.maya.get(`/api/files/${id}/preview`)).status).toBe(200);
  });

  it('a stored file that cannot be decrypted is reported as "Source unavailable"', async () => {
    const id = ids.files['04_due_diligence_note.pdf'];
    const row = await db('files').where({ id }).first();
    const p = path.join(config.storageDir, row.storage_key);
    const original = await fs.readFile(p);
    await fs.writeFile(p, Buffer.from('tampered'));
    try {
      const res = await u.maya.get(`/api/files/${id}/preview`);
      expect(res.status).toBe(410);
      expect(res.body.error).toBe('Source unavailable');
    } finally {
      await fs.writeFile(p, original);
    }
  });
});

describe('activity is attributable', () => {
  it('records actor, case and target for uploads and downloads — never document text', async () => {
    const rows = await db('activity_log').where({ matter_id: acq() }).whereIn('action', ['file.uploaded', 'file.downloaded']);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.actor_id).toBeTruthy();
      expect(JSON.stringify(r.meta || {})).not.toMatch(/Closing checklist|liability/i);
    }
  });
});
