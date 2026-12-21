// Server-side sessions. The browser holds a random token in an httpOnly cookie;
// the database holds only its SHA-256 hash. A session can be revoked instantly
// (unlike a self-contained JWT), and every request re-reads it.
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { db } from '../db.js';
import { config } from '../config.js';
import { newToken, sha256 } from '../files/crypto.js';
import { unauthenticated } from '../lib/errors.js';

export const SESSION_COOKIE = 'lw_session';

export async function login(email, password) {
  const user = await db('users').whereRaw('LOWER(email) = ?', [String(email).toLowerCase()]).first();
  // Same message and similar timing for unknown email and wrong password.
  const hash = user?.password_hash || '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvali';
  const ok = await bcrypt.compare(String(password), hash);
  if (!user || !ok) return null;
  const { token, hash: tokenHash } = newToken();
  await db('sessions').insert({
    id: crypto.randomUUID(),
    token_hash: tokenHash,
    user_id: user.id,
    expires_at: new Date(Date.now() + config.sessionTtlHours * 3600_000),
  });
  return { token, user: publicUser(user) };
}

export async function logout(token) {
  if (!token) return;
  await db('sessions').where({ token_hash: sha256(token) }).update({ revoked_at: new Date() });
}

/** Returns the user for a session token, or null if missing/expired/revoked. */
export async function userFromToken(token) {
  if (!token) return null;
  const row = await db('sessions as s')
    .join('users as u', 'u.id', 's.user_id')
    .where('s.token_hash', sha256(token))
    .whereNull('s.revoked_at')
    .where('s.expires_at', '>', new Date())
    .first('u.*');
  return row ? publicUser(row) : null;
}

export function publicUser(u) {
  return { id: u.id, name: u.name, email: u.email, title: u.title };
}

export function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: false, // local prototype over http://localhost
    path: '/',
    maxAge: config.sessionTtlHours * 3600_000,
  };
}

/** Express middleware: requires a valid session; sets req.user. */
export async function requireAuth(req, res, next) {
  try {
    const user = await userFromToken(req.cookies?.[SESSION_COOKIE]);
    if (!user) throw unauthenticated();
    req.user = user;
    next();
  } catch (e) {
    next(e);
  }
}
