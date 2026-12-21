import { Router } from 'express';
import { z } from 'zod';
import { ah, HttpError } from '../lib/errors.js';
import { login, logout, requireAuth, SESSION_COOKIE, cookieOptions } from '../auth/sessions.js';
import { logActivity } from '../lib/activity.js';

export const authRouter = Router();

const LoginBody = z.object({ email: z.string().min(3).max(255), password: z.string().min(1).max(200) });

authRouter.post('/login', ah(async (req, res) => {
  const { email, password } = LoginBody.parse(req.body);
  const result = await login(email, password);
  if (!result) throw new HttpError(401, 'Incorrect email or password');
  res.cookie(SESSION_COOKIE, result.token, cookieOptions());
  await logActivity(null, { actorId: result.user.id, action: 'auth.login' });
  res.json({ user: result.user });
}));

authRouter.post('/logout', ah(async (req, res) => {
  await logout(req.cookies?.[SESSION_COOKIE]);
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.json({ ok: true });
}));

authRouter.get('/me', requireAuth, (req, res) => res.json({ user: req.user }));
