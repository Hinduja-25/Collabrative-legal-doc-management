// Encryption at rest for private files (Node's built-in crypto, AES-256-GCM).
// Envelope encryption: each file gets its own random 256-bit data key; that key
// is itself encrypted ("wrapped") with FILE_MASTER_KEY from .env and stored in
// the files table. The master key never touches the database or the disk store.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';

const ALG = 'aes-256-gcm';

function wrapKey(dataKey) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALG, config.fileMasterKey, iv);
  const enc = Buffer.concat([cipher.update(dataKey), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, enc].map((b) => b.toString('base64')).join('.');
}

function unwrapKey(wrapped) {
  const [iv, tag, enc] = wrapped.split('.').map((s) => Buffer.from(s, 'base64'));
  const decipher = crypto.createDecipheriv(ALG, config.fileMasterKey, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]);
}

export function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/** Encrypts and stores bytes. Returns the columns to save in `files`. */
export async function storeEncrypted(plain) {
  const dataKey = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALG, dataKey, iv);
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const storageKey = `${crypto.randomUUID()}.bin`;
  await fs.mkdir(config.storageDir, { recursive: true });
  await fs.writeFile(path.join(config.storageDir, storageKey), enc, { flag: 'wx' });
  return {
    storage_key: storageKey,
    wrapped_key: wrapKey(dataKey),
    iv: iv.toString('base64'),
    auth_tag: authTag.toString('base64'),
  };
}

/** Reads and decrypts a stored file. Throws if missing or tampered with. */
export async function readDecrypted(fileRow) {
  const enc = await fs.readFile(path.join(config.storageDir, fileRow.storage_key));
  const dataKey = unwrapKey(fileRow.wrapped_key);
  const decipher = crypto.createDecipheriv(ALG, dataKey, Buffer.from(fileRow.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(fileRow.auth_tag, 'base64'));
  return Buffer.concat([decipher.update(enc), decipher.final()]);
}

/** Random token for cookies / invitation links, plus the hash we store. */
export function newToken() {
  const token = crypto.randomBytes(32).toString('base64url');
  return { token, hash: sha256(token) };
}

// Invitation codes: 12 characters from Crockford's base32 alphabet (no I, L, O
// or U, so nothing is easy to misread), about 60 random bits, shown as
// XXXX-XXXX-XXXX. Only the hash of the normalized code is stored.
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function normalizeInviteCode(s) {
  return String(s || '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}

export function newInviteCode() {
  let raw = '';
  for (let i = 0; i < 12; i++) raw += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return { code: raw.match(/.{4}/g).join('-'), hash: sha256(raw) };
}

export const inviteCodeHash = (code) => sha256(normalizeInviteCode(code));
