// Case team management (partners only) and single-use, expiring invitations.
import { Router } from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { ACTIONS, ROLES } from '@legal-ws/shared';
import { db } from '../db.js';
import { ah, badRequest, notFound, HttpError } from '../lib/errors.js';
import { requireAuth, userFromToken, SESSION_COOKIE, login, cookieOptions } from '../auth/sessions.js';
import { requireCaseAccess } from '../auth/access.js';
import { newInviteCode, inviteCodeHash } from '../files/crypto.js';
import { logActivity } from '../lib/activity.js';
import { notifyAccessChanged } from '../socket.js';
import { membersOf } from './matters.js';

export const membersRouter = Router();

const RoleEnum = z.enum([ROLES.PARTNER, ROLES.EDITOR, ROLES.INVITED_REVIEWER]);

async function partnersLeft(trx, matterId, exceptUserId) {
  const r = await trx('matter_members').where({ matter_id: matterId, role: ROLES.PARTNER })
    .whereNot({ user_id: exceptUserId }).count({ n: '*' }).first();
  return Number(r.n);
}

// Change a member's role.
membersRouter.patch('/matters/:matterId/members/:userId', requireAuth, ah(async (req, res) => {
  const { role } = z.object({ role: RoleEnum }).parse(req.body);
  await db.transaction(async (trx) => {
    const { matter } = await requireCaseAccess(req.user.id, req.params.matterId, ACTIONS.MANAGE_MEMBERS, trx);
    const m = await trx('matter_members').where({ matter_id: matter.id, user_id: req.params.userId }).forUpdate().first();
    if (!m) throw notFound();
    if (m.role === ROLES.PARTNER && role !== ROLES.PARTNER && (await partnersLeft(trx, matter.id, m.user_id)) === 0) {
      throw badRequest('A case must keep at least one partner');
    }
    await trx('matter_members').where({ matter_id: matter.id, user_id: m.user_id }).update({ role, updated_at: new Date() });
    await logActivity(trx, {
      matterId: matter.id, actorId: req.user.id, action: 'member.role_changed', targetType: 'user', targetId: m.user_id,
      meta: { from: m.role, to: role },
    });
  });
  notifyAccessChanged(req.params.userId, req.params.matterId, { type: 'role_changed' });
  res.json({ members: await membersOf(req.params.matterId) });
}));

// Remove a member. Their open tabs are told immediately and removed from live
// rooms; every later request/message fails requireCaseAccess.
membersRouter.delete('/matters/:matterId/members/:userId', requireAuth, ah(async (req, res) => {
  await db.transaction(async (trx) => {
    const { matter } = await requireCaseAccess(req.user.id, req.params.matterId, ACTIONS.MANAGE_MEMBERS, trx);
    const m = await trx('matter_members').where({ matter_id: matter.id, user_id: req.params.userId }).forUpdate().first();
    if (!m) throw notFound();
    if (m.role === ROLES.PARTNER && (await partnersLeft(trx, matter.id, m.user_id)) === 0) {
      throw badRequest('A case must keep at least one partner');
    }
    await trx('matter_members').where({ matter_id: matter.id, user_id: m.user_id }).del();
    await logActivity(trx, {
      matterId: matter.id, actorId: req.user.id, action: 'member.removed', targetType: 'user', targetId: m.user_id,
      meta: { role: m.role },
    });
  });
  notifyAccessChanged(req.params.userId, req.params.matterId, { type: 'removed' });
  res.json({ members: await membersOf(req.params.matterId) });
}));

// ---------- invitations ----------
const InviteBody = z.object({
  email: z.string().trim().toLowerCase().email().max(255),
  name: z.string().trim().max(200).optional(),
  role: RoleEnum.default(ROLES.INVITED_REVIEWER),
  expiresInHours: z.number().positive().max(24 * 30).default(72),
});

membersRouter.post('/matters/:matterId/invitations', requireAuth, ah(async (req, res) => {
  const body = InviteBody.parse(req.body);
  const { code, hash } = newInviteCode();
  const id = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + body.expiresInHours * 3600_000);
  await db.transaction(async (trx) => {
    const { matter } = await requireCaseAccess(req.user.id, req.params.matterId, ACTIONS.MANAGE_MEMBERS, trx);
    await trx('invitations').insert({
      id, token_hash: hash, matter_id: matter.id, email: body.email, name: body.name || null,
      role: body.role, created_by: req.user.id, expires_at: expiresAt,
    });
    await logActivity(trx, { matterId: matter.id, actorId: req.user.id, action: 'invitation.created', targetType: 'invitation', targetId: id, meta: { role: body.role, expiresAt } });
  });
  // The code is shown once to the partner, who passes it on; only its hash is stored.
  res.status(201).json({ invitationId: id, code, expiresAt });
}));

membersRouter.get('/matters/:matterId/invitations', requireAuth, ah(async (req, res) => {
  const { matter } = await requireCaseAccess(req.user.id, req.params.matterId, ACTIONS.MANAGE_MEMBERS);
  const rows = await db('invitations').where({ matter_id: matter.id }).orderBy('created_at', 'desc')
    .select('id', 'email', 'name', 'role', 'created_at', 'expires_at', 'used_at', 'revoked_at');
  res.json({ invitations: rows });
}));

membersRouter.post('/invitations/:invitationId/revoke', requireAuth, ah(async (req, res) => {
  const inv = await db('invitations').where({ id: req.params.invitationId }).first();
  if (!inv) throw notFound();
  await requireCaseAccess(req.user.id, inv.matter_id, ACTIONS.MANAGE_MEMBERS);
  await db('invitations').where({ id: inv.id }).whereNull('used_at').update({ revoked_at: new Date() });
  res.json({ ok: true });
}));

function invitationState(inv) {
  if (!inv) return 'invalid';
  if (inv.revoked_at) return 'revoked';
  if (inv.used_at) return 'used';
  if (new Date(inv.expires_at) <= new Date()) return 'expired';
  return 'valid';
}

// The code travels in the request body, never in a URL, so it stays out of
// server and proxy logs and browser history.
const CodeBody = z.object({ code: z.string().trim().min(1).max(40) });

// Public: what does this code offer? (Only the code holder can ask.)
membersRouter.post('/invitations/lookup', ah(async (req, res) => {
  const { code } = CodeBody.parse(req.body || {});
  const inv = await db('invitations as i').join('matters as m', 'm.id', 'i.matter_id').join('firms as f', 'f.id', 'm.firm_id')
    .where('i.token_hash', inviteCodeHash(code))
    .first('i.*', 'm.name as matter_name', 'f.name as firm_name');
  const state = invitationState(inv);
  if (state !== 'valid') return res.status(410).json({ error: 'This invitation code is not valid', state });
  const existing = await db('users').where({ email: inv.email }).first('id');
  res.json({ state, email: inv.email, role: inv.role, matterName: inv.matter_name, firmName: inv.firm_name, expiresAt: inv.expires_at, hasAccount: !!existing });
}));

// Accept: works exactly once, only before expiry, only for the invited email.
const AcceptBody = CodeBody.extend({
  name: z.string().trim().min(1).max(200).optional(),
  password: z.string().min(8).max(200).optional(),
});

membersRouter.post('/invitations/accept', ah(async (req, res) => {
  const body = AcceptBody.parse(req.body || {});
  const sessionUser = await userFromToken(req.cookies?.[SESSION_COOKIE]);
  let createdPassword = null;
  const result = await db.transaction(async (trx) => {
    const inv = await trx('invitations').where({ token_hash: inviteCodeHash(body.code) }).forUpdate().first();
    const state = invitationState(inv);
    if (state !== 'valid') throw new HttpError(410, 'This invitation code is not valid', { state });
    let user = await trx('users').where({ email: inv.email }).first();
    if (user) {
      if (!sessionUser || sessionUser.id !== user.id) {
        throw new HttpError(401, 'Log in as the invited user to accept this invitation', { needsLogin: true });
      }
    } else {
      if (!body.name || !body.password) throw badRequest('Choose a name and a password (8+ characters) to create your account');
      user = { id: crypto.randomUUID(), email: inv.email, name: body.name };
      await trx('users').insert({ ...user, password_hash: await bcrypt.hash(body.password, 10), title: 'Invited lawyer' });
      createdPassword = body.password;
    }
    // Single use: the conditional UPDATE only succeeds for the first acceptance.
    const used = await trx('invitations').where({ id: inv.id }).whereNull('used_at').whereNull('revoked_at')
      .where('expires_at', '>', new Date()).update({ used_at: new Date(), used_by: user.id });
    if (used !== 1) throw new HttpError(410, 'This invitation code is not valid', { state: 'used' });
    const matter = await trx('matters').where({ id: inv.matter_id }).first();
    const fm = await trx('firm_members').where({ firm_id: matter.firm_id, user_id: user.id }).first();
    if (!fm) await trx('firm_members').insert({ firm_id: matter.firm_id, user_id: user.id, kind: 'guest' });
    else if (!fm.active) await trx('firm_members').where({ firm_id: matter.firm_id, user_id: user.id }).update({ active: true });
    const mm = await trx('matter_members').where({ matter_id: matter.id, user_id: user.id }).first();
    if (mm) await trx('matter_members').where({ matter_id: matter.id, user_id: user.id }).update({ role: inv.role, updated_at: new Date() });
    else await trx('matter_members').insert({ matter_id: matter.id, user_id: user.id, role: inv.role, added_by: inv.created_by });
    await logActivity(trx, { matterId: matter.id, actorId: user.id, action: 'invitation.accepted', targetType: 'invitation', targetId: inv.id, meta: { role: inv.role } });
    return { matterId: matter.id, user };
  });
  if (createdPassword) {
    const s = await login(result.user.email, createdPassword);
    if (s) res.cookie(SESSION_COOKIE, s.token, cookieOptions());
  }
  res.json({ ok: true, matterId: result.matterId });
}));
