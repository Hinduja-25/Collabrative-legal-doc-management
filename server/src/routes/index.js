// All HTTP routes. Each router checks the session (requireAuth) and then the
// case permission (requireCaseAccess) for every read, change, search,
// preview and download.
import { authRouter } from './auth.js';
import { mattersRouter, searchRouter } from './matters.js';
import { filesRouter } from './files.js';
import { membersRouter } from './members.js';
import { documentsRouter } from './documents.js';
import { commentsRouter } from './comments.js';
import { findingsRouter } from './findings.js';
import { historyRouter } from './history.js';
import { reviewsRouter } from './reviews.js';
import { aiRouter } from './ai.js';
import { assistantRouter } from './assistant.js';

export function registerRoutes(app) {
  app.use('/auth', authRouter);
  app.use('/assistant', assistantRouter);
  app.use(aiRouter); // before /matters: it also serves /matters/:id/ai-context
  app.use('/matters', mattersRouter);
  app.use('/search', searchRouter);
  app.use(filesRouter);
  app.use(membersRouter);
  app.use(documentsRouter);
  app.use(commentsRouter);
  app.use(findingsRouter);
  app.use(historyRouter);
  app.use(reviewsRouter);
}
