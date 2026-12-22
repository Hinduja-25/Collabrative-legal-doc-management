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
    const res = await u.arjun.post(`/matters/${acq()}/invitations`).send({ email: 'x@specialist.example', role: 'invited_reviewer' });
    expect(res.status).toBe(404);
  });

  it('a fresh invitation code works once and only for the invited person', async () => {
    const inv = await u.maya.post(`/matters/${acq()}/invitations`)
      .send({ email: 'tax@specialist.example', name: 'Tara Iyer', role: 'invited_reviewer', expiresInHours: 1 });
    expect(inv.status).toBe(201);
    // A short code is shown once to the partner; no link or long token.
    expect(inv.body.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(inv.body).not.toHaveProperty('link');
    expect(inv.body).not.toHaveProperty('token');
    const code = inv.body.code;
    const info = await request(app).post('/invitations/lookup').send({ code });
    expect(info.status).toBe(200);
    expect(info.body).toMatchObject({ hasAccount: false, email: 'tax@specialist.example', role: 'invited_reviewer' });

    const guest = request.agent(app);
    const ok = await guest.post('/invitations/accept').send({ code, name: 'Tara Iyer', password: 'Tara@2026!' });
    expect(ok.status).toBe(200);
    // New member sees exactly this case (read-only reviewer).
    const cases = await guest.get('/matters');
    expect(cases.body.matters.map((m) => m.ext_ref)).toEqual(['A-ACQ-001']);

    // Second use is refused.
    const again = await request(app).post('/invitations/accept').send({ code, name: 'Someone', password: 'Another@2026' });
    expect(again.status).toBe(410);
    expect((await request(app).post('/invitations/lookup').send({ code })).body.state).toBe('used');
  });

  it('a code typed in lower case, with spaces or without dashes still works', async () => {
    const inv = await u.maya.post(`/matters/${acq()}/invitations`).send({ email: 'typed@specialist.example', role: 'invited_reviewer' });
    const raw = inv.body.code.replace(/-/g, '');
    for (const typed of [inv.body.code.toLowerCase(), raw, ` ${raw.slice(0, 6)} ${raw.slice(6)} `]) {
      const res = await request(app).post('/invitations/lookup').send({ code: typed });
      expect(res.status).toBe(200);
      expect(res.body.email).toBe('typed@specialist.example');
    }
    await db('invitations').where({ id: inv.body.invitationId }).update({ revoked_at: new Date() });
    expect((await request(app).post('/invitations/lookup').send({ code: raw })).body.state).toBe('revoked');
  });

  it('an expired invitation cannot be used', async () => {
    const inv = await u.maya.post(`/matters/${acq()}/invitations`).send({ email: 'late@specialist.example', role: 'invited_reviewer' });
    await db('invitations').where({ id: inv.body.invitationId }).update({ expires_at: new Date(Date.now() - 1000) });
    const res = await request(app).post('/invitations/accept').send({ code: inv.body.code, name: 'Late', password: 'Late@20266' });
    expect(res.status).toBe(410);
    expect(res.body.state).toBe('expired');
  });

  it('an invitation for an existing user requires logging in as that user', async () => {
    const inv = await u.maya.post(`/matters/${ids.matters['A-RESTRICTED-002']}/invitations`).send({ email: 'kabir@reviewer.example', role: 'invited_reviewer' });
    expect((await request(app).post('/invitations/lookup').send({ code: inv.body.code })).body.hasAccount).toBe(true);
    // Nisha cannot use Kabir's code.
    const wrong = await u.nisha.post('/invitations/accept').send({ code: inv.body.code });
    expect(wrong.status).toBe(401);
    await db('invitations').where({ id: inv.body.invitationId }).update({ revoked_at: new Date() });
  });

  it('a wrong code reveals nothing', async () => {
    const res = await request(app).post('/invitations/lookup').send({ code: 'ABCD-EFGH-JKMN' });
    expect(res.status).toBe(410);
    expect(Object.keys(res.body).sort()).toEqual(['error', 'state']);
    expect((await request(app).post('/invitations/lookup').send({})).status).toBe(400);
  });
});

describe('role changes and removal apply to existing sessions immediately', () => {
  it('Maya demotes Nisha to reviewer: her next upload is refused, reading still works', async () => {
    const pdf = await fs.readFile(path.join(config.sampleDataDir, 'sources/02_commercial_terms.pdf'));
    const before = await u.nisha.post(`/matters/${acq()}/files`).attach('file', pdf, 'a.pdf');
    expect(before.status).toBe(201);
    expect((await u.maya.patch(`/matters/${acq()}/members/${u.nisha.userId}`).send({ role: 'invited_reviewer' })).status).toBe(200);
    const after = await u.nisha.post(`/matters/${acq()}/files`).attach('file', pdf, 'b.pdf');
    expect(after.status).toBe(404);
    expect((await u.nisha.get(`/matters/${acq()}`)).body.role).toBe('invited_reviewer');
    await u.maya.patch(`/matters/${acq()}/members/${u.nisha.userId}`).send({ role: 'editor' });
  });

  it('Maya removes Nisha: her old session can no longer read anything in the case', async () => {
    const fileId = ids.files['01_acquisition_agreement_v1.docx'];
    expect((await u.nisha.get(`/files/${fileId}`)).status).toBe(200);
    expect((await u.maya.delete(`/matters/${acq()}/members/${u.nisha.userId}`)).status).toBe(200);
    expect((await u.nisha.get(`/files/${fileId}`)).status).toBe(404);
    expect((await u.nisha.get(`/matters/${acq()}/tree`)).status).toBe(404);
    expect((await u.nisha.get('/search').query({ q: 'Sahyadri' })).body.results).toEqual([]);
    expect((await u.nisha.get('/matters')).body.matters).toEqual([]);
    const log = await db('activity_log').where({ action: 'member.removed', target_id: u.nisha.userId }).first();
    expect(log.actor_id).toBe(u.maya.userId);
  });

  it('a case keeps at least one partner; non-partners cannot manage members', async () => {
    expect((await u.maya.delete(`/matters/${acq()}/members/${u.maya.userId}`)).status).toBe(400);
    expect((await u.arjun.delete(`/matters/${acq()}/members/${u.kabir.userId}`)).status).toBe(404);
  });
});
