// Express application (HTTP API). Socket.IO is attached in index.js.
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import { ZodError } from 'zod';
import { config } from './config.js';
import { logger } from './lib/logger.js';
import { HttpError } from './lib/errors.js';
import { registerRoutes } from './routes/index.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(cors({ origin: config.clientOrigin, credentials: true }));
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  app.use(
    pinoHttp({
      logger,
      // Log only method, path (no query string, which can hold search terms) and status.
      serializers: {
        req: (req) => ({ method: req.method, url: (req.url || '').split('?')[0] }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
    }),
  );

  // Private case data must never be cached by the browser or a proxy.
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('Pragma', 'no-cache');
    next();
  });

  app.get('/api/health', (req, res) => res.json({ ok: true }));

  registerRoutes(app);

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof ZodError) {
      return res.status(400).json({ error: 'Invalid request', issues: err.issues.map((i) => i.path.join('.')) });
    }
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: err.message, ...err.extra });
    }
    if (err?.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: `File too large (max ${config.maxUploadBytes / 1024 / 1024} MB)` });
    }
    req.log?.error({ errName: err?.name, errCode: err?.code, ...(config.isTest ? { stack: err?.stack } : {}) }, 'unhandled error');
    return res.status(500).json({ error: 'Something went wrong' });
  });

  return app;
}
