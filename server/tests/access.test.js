// Task 1 checks: allowed and blocked reads, tested by document id, preview link,
// download link, extracted text and search — against IMPORTED documents.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import { resetDb, loginAll, db, app, request } from './helpers.js';

let ids;
let u;

beforeAll(async () => {
  ids = await resetDb();
  u = await loginAll();
});
afterAll(async () => {
  // keep the pool open for other files; vitest exits the worker at the end
});

const ARAVALI = () => ids.files['08_aravali_restricted_dispute.pdf'];
const MALABAR = () => ids.files['09_malabar_supplier_agreement.docx'];
const MALABAR_DOC = () => ids.documents['09_malabar_supplier_agreement.docx'];

async function expectReadable(agent, fileId) {
  expect((await agent.get(`/api/files/${fileId}`)).status).toBe(200);
  const preview = await agent.get(`/api/files/${fileId}/preview`);
  expect(preview.status).toBe(200);
  expect((await agent.get(`/api/files/${fileId}/download`)).status).toBe(200);
  expect((await agent.get(`/api/files/${fileId}/paragraphs`)).status).toBe(200);
}

async function expectHidden(agent, fileId) {
  for (const path of ['', '/preview', '/download', '/paragraphs']) {
    const res = await agent.get(`/api/files/${fileId}${path}`);
    expect(res.status, `GET /api/files/:id${path}`).toBe(404);
    expect(res.body).toEqual({ error: 'Not found' }); // no name, no case, no hint
  }
}

describe('allowed reads (shown before the denials)', () => {
  it('Maya opens the Aravali restricted dispute brief (id, preview, download, search)', async () => {
    await expectReadable(u.maya, ARAVALI());
    const s = await u.maya.get('/api/search').query({ q: 'ARAVALI-PRIVATE-7421' });
    expect(s.body.results.some((r) => r.fileId === ARAVALI())).toBe(true);
  });

  it('Leena opens the Malabar supplier agreement (id, preview, download, search)', async () => {
    await expectReadable(u.leena, MALABAR());
    const overview = await u.leena.get(`/api/matters/${ids.matters['B-MATTER-001']}/overview`);
    expect(overview.body.documents.map((d) => d.id)).toContain(MALABAR_DOC());
    const s = await u.leena.get('/api/search').query({ q: 'MALABAR-PRIVATE-3902' });
    expect(s.body.results.some((r) => r.fileId === MALABAR())).toBe(true);
  });
});

describe('blocked reads', () => {
  it('Nisha cannot open the Aravali brief by id, preview link, download or search', async () => {
    await expectHidden(u.nisha, ARAVALI());
    for (const q of ['ARAVALI-PRIVATE-7421', 'Vindhya', '08_aravali']) {
      const s = await u.nisha.get('/api/search').query({ q });
      expect(s.status).toBe(200);
      expect(s.body.results).toEqual([]);
    }
    const caseRes = await u.nisha.get(`/api/matters/${ids.matters['A-RESTRICTED-002']}`);
    expect(caseRes.status).toBe(404);
    const caseSearch = await u.nisha.get(`/api/matters/${ids.matters['A-RESTRICTED-002']}/search`).query({ q: 'invoice' });
    expect(caseSearch.status).toBe(404);
  });

  it('Maya, Arjun, Nisha and Kabir cannot open the Malabar agreement', async () => {
    for (const who of ['maya', 'arjun', 'nisha', 'kabir']) {
      await expectHidden(u[who], MALABAR());
      const s = await u[who].get('/api/search').query({ q: 'MALABAR-PRIVATE-3902' });
      expect(s.body.results, who).toEqual([]);
      const s2 = await u[who].get('/api/search').query({ q: 'Konkan' });
      expect(s2.body.results, who).toEqual([]);
      expect((await u[who].get(`/api/matters/${ids.matters['B-MATTER-001']}/tree`)).status).toBe(404);
    }
  });

  it('Leena cannot open any Sahyadri case document', async () => {
    const sahyadriFiles = await db('files').where({ matter_id: ids.matters['A-ACQ-001'] }).pluck('id');
    expect(sahyadriFiles.length).toBe(6);
    for (const id of sahyadriFiles) await expectHidden(u.leena, id);
    for (const q of ['Sahyadri', 'Kaveri', 'liability', 'acquisition']) {
      const s = await u.leena.get('/api/search').query({ q });
      expect(s.body.results.filter((r) => r.matterId === ids.matters['A-ACQ-001'])).toEqual([]);
    }
    expect((await u.leena.get(`/api/matters/${ids.matters['A-ACQ-001']}/overview`)).status).toBe(404);
  });

  it('a denied id looks exactly like an id that does not exist', async () => {
    const fake = crypto.randomUUID();
    const denied = await u.nisha.get(`/api/files/${ARAVALI()}/preview`);
    const missing = await u.nisha.get(`/api/files/${fake}/preview`);
    expect(denied.status).toBe(missing.status);
    expect(denied.body).toEqual(missing.body);
  });

  it('case lists only show permitted firms/cases', async () => {
    const names = async (who) => (await u[who].get('/api/matters')).body.matters.map((m) => m.ext_ref).sort();
    expect(await names('maya')).toEqual(['A-ACQ-001', 'A-RESTRICTED-002']);
    expect(await names('arjun')).toEqual(['A-ACQ-001', 'A-RESTRICTED-002']);
    expect(await names('nisha')).toEqual(['A-ACQ-001']);
    expect(await names('kabir')).toEqual(['A-ACQ-001']);
    expect(await names('leena')).toEqual(['B-MATTER-001']);
  });

  it('private responses are not cacheable and anonymous users are refused', async () => {
    const res = await u.maya.get(`/api/files/${ARAVALI()}`);
    expect(res.headers['cache-control']).toContain('no-store');
    expect((await request(app).get(`/api/files/${ARAVALI()}`)).status).toBe(401);
  });

  it('firm membership is required in addition to case membership', async () => {
    // Deactivate Arjun's firm membership: his case rows still exist, but access must stop.
    await db('firm_members').where({ user_id: u.arjun.userId }).update({ active: false });
    try {
      expect((await u.arjun.get(`/api/files/${ARAVALI()}`)).status).toBe(404);
      expect((await u.arjun.get('/api/matters')).body.matters).toEqual([]);
    } finally {
      await db('firm_members').where({ user_id: u.arjun.userId }).update({ active: true });
    }
  });
});
