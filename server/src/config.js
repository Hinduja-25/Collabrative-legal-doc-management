// Central configuration. Reads the repository-root .env file.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = path.resolve(here, '..');
export const REPO_ROOT = path.resolve(SERVER_ROOT, '..');

dotenv.config({ path: path.join(REPO_ROOT, '.env') });

const isTest = process.env.NODE_ENV === 'test' || process.env.VITEST === 'true';

function required(name, fallback) {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === '') throw new Error(`Missing required setting ${name} in .env`);
  return v;
}

export const config = {
  isTest,
  port: Number(process.env.PORT || 4000),
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS || 12),
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: isTest
      ? process.env.DB_NAME_TEST || 'legal_ws_test'
      : process.env.DB_NAME || 'legal_ws',
    // MySQL 8's default login (caching_sha2_password) over a non-TLS connection
    // needs the server's public key. Allowed by default only for a local server.
    allowPublicKeyRetrieval:
      (process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL ??
        String(['127.0.0.1', 'localhost', '::1'].includes(process.env.DB_HOST || '127.0.0.1'))) === 'true',
  },
  storageDir: path.resolve(
    SERVER_ROOT,
    isTest ? './storage-test' : process.env.STORAGE_DIR || './storage',
  ),
  maxUploadBytes: Number(process.env.MAX_UPLOAD_MB || 10) * 1024 * 1024,
  get fileMasterKey() {
    const b64 = required('FILE_MASTER_KEY');
    const key = Buffer.from(b64, 'base64');
    if (key.length !== 32) {
      throw new Error('FILE_MASTER_KEY must be 32 bytes encoded as base64 (see .env.example)');
    }
    return key;
  },
  aiMode: process.env.AI_MODE || 'demo',
  aiAllowedServices: (process.env.AI_ALLOWED_SERVICES || 'demo-local')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  // Demo AI service: time per progress step (ms). Tests use a few ms.
  aiDemoStepMs: Number(process.env.AI_DEMO_STEP_MS || (isTest ? 5 : 700)),
  // Workspace Assistant. Without ASSISTANT_AI=gemini AND a key it uses built-in rules
  // only and sends nothing outside this server. Tests never use the real service.
  assistant: {
    ai: isTest ? 'off' : process.env.ASSISTANT_AI || 'off',
    apiKey: isTest ? '' : process.env.GEMINI_API_KEY || '',
    model: process.env.ASSISTANT_MODEL || 'gemini-3.1-flash-lite',
    timeoutMs: 8000,
    perMinute: isTest ? 100000 : 20,
  },
  logLevel: isTest ? process.env.LOG_LEVEL_TEST || 'silent' : process.env.LOG_LEVEL || 'info',
  sampleDataDir: path.join(REPO_ROOT, 'sample_data'),
};
