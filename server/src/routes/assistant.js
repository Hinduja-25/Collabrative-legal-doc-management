// The Workspace Assistant: answers questions about the workspace and never changes it.
import { Router } from 'express';
import { ah } from '../lib/errors.js';
import { requireAuth } from '../auth/sessions.js';
import { limited } from '../assistant/rateLimit.js';
import { ChatBody, answer } from '../assistant/assistantService.js';
import { aiReady } from '../assistant/gemini.js';

export const assistantRouter = Router();
assistantRouter.use(requireAuth);

assistantRouter.get('/info', (req, res) => res.json({ ai: aiReady() ? 'Google Gemini' : null }));

assistantRouter.post('/chat', ah(async (req, res) => {
  const body = ChatBody.parse(req.body);
  res.json(await limited(req.user.id, () => answer(req.user, body)));
}));
