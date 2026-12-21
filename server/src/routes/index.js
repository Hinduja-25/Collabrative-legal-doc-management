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

export function registerRoutes(app) {
  app.use('/api/auth', authRouter);
  app.use('/api/matters', mattersRouter);
  app.use('/api/search', searchRouter);
  app.use('/api', filesRouter);
  app.use('/api', membersRouter);
  app.use('/api', documentsRouter);
  app.use('/api', commentsRouter);
  app.use('/api', findingsRouter);
  app.use('/api', historyRouter);
  app.use('/api', reviewsRouter);
}
