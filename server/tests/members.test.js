// Task 1: invitations (single use, expiry), role changes and removal take
// effect immediately for existing sessions.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../src/config.js';
import { resetDb, loginAll, db, app, request } from './helpers.js';

let ids;
let u;
beforeAll(async () => {
  ids = await resetDb();
  u = await loginAll();
});
const acq = () => ids.matters['A-ACQ-001'];

describe('invitations', () => {
  it('only partners can invite', async () => {
    const res = await u.arjun.post(`/api/matters/${acq()}/invitations`).send({ email: 'x@specialist.example', role: 'invited_reviewer' });
    expect(res.status).toBe(404);
  });

  it('a fresh invitation works once and only for the invited person', async () => {
    const inv = await u.maya.post(`/api/matters/${acq()}/invitations`)
      .send({ email: 'tax@specialist.example', name: 'Tara Iyer', role: 'invited_reviewer', expiresInHours: 1 });
    expect(inv.status).toBe(201);
    const token = inv.body.token;
    const info = await request(app).get(`/api/invitations/by-token/${token}`);
    expect(info.status).toBe(200);
    expect(info.body.hasAccount).toBe(false);

    const guest = request.agent(app);
    const ok = await guest.post(`/api/invitations/by-token/${token}/accept`).send({ name: 'Tara Iyer', password: 'Tara@2026!' });
    expect(ok.status).toBe(200);
    // New member sees exactly this case (read-only reviewer).
    const cases = await guest.get('/api/matters');
    expect(cases.body.matters.map((m) => m.ext_ref)).toEqual(['A-ACQ-001']);

    // Second use is refused.
    const again = await request(app).post(`/api/invitations/by-token/${token}/accept`).send({ name: 'Someone', password: 'Another@2026' });
    expect(again.status).toBe(410);
    expect((await request(app).get(`/api/invitations/by-token/${token}`)).body.state).toBe('used');
  });

  it('an expired invitation cannot be used', async () => {
    const inv = await u.maya.post(`/api/matters/${acq()}/invitations`).send({ email: 'late@specialist.example', role: 'invited_reviewer' });
    await db('invitations').where({ id: inv.body.invitationId }).update({ expires_at: new Date(Date.now() - 1000) });
    const res = await request(app).post(`/api/invitations/by-token/${inv.body.token}/accept`).send({ name: 'Late', password: 'Late@20266' });
    expect(res.status).toBe(410);
    expect(res.body.state).toBe('expired');
  });

  it('an invitation for an existing user requires logging in as that user', async () => {
    const inv = await u.maya.post(`/api/matters/${ids.matters['A-RESTRICTED-002']}/invitations`).send({ email: 'kabir@reviewer.example', role: 'invited_reviewer' });
    // Nisha cannot use Kabir's link.
    const wrong = await u.nisha.post(`/api/invitations/by-token/${inv.body.token}/accept`).send({});
    expect(wrong.status).toBe(401);
    await db('invitations').where({ id: inv.body.invitationId }).update({ revoked_at: new Date() });
  });

  it('a garbage token reveals nothing', async () => {
    const res = await request(app).get('/api/invitations/by-token/not-a-real-token');
    expect(res.status).toBe(410);
    expect(Object.keys(res.body).sort()).toEqual(['error', 'state']);
  });
});

describe('role changes and removal apply to existing sessions immediately', () => {
  it('Maya demotes Nisha to reviewer: her next upload is refused, reading still works', async () => {
    const pdf = await fs.readFile(path.join(config.sampleDataDir, 'sources/02_commercial_terms.pdf'));
    const before = await u.nisha.post(`/api/matters/${acq()}/files`).attach('file', pdf, 'a.pdf');
    expect(before.status).toBe(201);
    expect((await u.maya.patch(`/api/matters/${acq()}/members/${u.nisha.userId}`).send({ role: 'invited_reviewer' })).status).toBe(200);
    const after = await u.nisha.post(`/api/matters/${acq()}/files`).attach('file', pdf, 'b.pdf');
    expect(after.status).toBe(404);
    expect((await u.nisha.get(`/api/matters/${acq()}`)).body.role).toBe('invited_reviewer');
    await u.maya.patch(`/api/matters/${acq()}/members/${u.nisha.userId}`).send({ role: 'editor' });
  });

  it('Maya removes Nisha: her old session can no longer read anything in the case', async () => {
    const fileId = ids.files['01_acquisition_agreement_v1.docx'];
    expect((await u.nisha.get(`/api/files/${fileId}`)).status).toBe(200);
    expect((await u.maya.delete(`/api/matters/${acq()}/members/${u.nisha.userId}`)).status).toBe(200);
    expect((await u.nisha.get(`/api/files/${fileId}`)).status).toBe(404);
    expect((await u.nisha.get(`/api/matters/${acq()}/tree`)).status).toBe(404);
    expect((await u.nisha.get('/api/search').query({ q: 'Sahyadri' })).body.results).toEqual([]);
    expect((await u.nisha.get('/api/matters')).body.matters).toEqual([]);
    const log = await db('activity_log').where({ action: 'member.removed', target_id: u.nisha.userId }).first();
    expect(log.actor_id).toBe(u.maya.userId);
  });

  it('a case keeps at least one partner; non-partners cannot manage members', async () => {
    expect((await u.maya.delete(`/api/matters/${acq()}/members/${u.maya.userId}`)).status).toBe(400);
    expect((await u.arjun.delete(`/api/matters/${acq()}/members/${u.kabir.userId}`)).status).toBe(404);
  });
});
