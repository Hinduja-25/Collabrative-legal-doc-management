// Operational logger. Rule: never log document text, comment text, AI text,
// passwords, session tokens, invitation tokens or keys. Only ids and actions.
import pino from 'pino';
import { config } from '../config.js';

export const logger = pino({
  level: config.logLevel,
  redact: {
    paths: [
      'req.headers.cookie',
      'req.headers.authorization',
      'res.headers["set-cookie"]',
      '*.password',
      '*.token',
      '*.text',
      '*.content',
      '*.runs',
      '*.blocks',
      '*.selection',
      '*.proposedText',
      '*.body',
    ],
    censor: '[redacted]',
  },
});
