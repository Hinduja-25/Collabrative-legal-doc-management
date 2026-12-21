// Test helpers: reset the TEST database to the seed state and log in users.
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/db.js';
import { resetAndSeed, TEST_PASSWORDS } from '../src/seed/seed.js';

export const app = createApp();

export const EMAIL = {
  maya: 'maya@mehtarao.example',
  arjun: 'arjun@mehtarao.example',
  nisha: 'nisha@mehtarao.example',
  kabir: 'kabir@reviewer.example',
  leena: 'leena@iyermenon.example',
};
const REF = { maya: 'A-PARTNER', arjun: 'A-EDITOR-1', nisha: 'A-EDITOR-2', kabir: 'A-REVIEWER', leena: 'B-MEMBER' };

export async function resetDb() {
  if (!db.client.config.connection.database.endsWith('_test')) {
    throw new Error('Refusing to reset a non-test database');
  }
  return resetAndSeed(db);
}

/** Returns a supertest agent that keeps the session cookie of `who`. */
export async function loginAs(who) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email: EMAIL[who], password: TEST_PASSWORDS[REF[who]] });
  if (res.status !== 200) throw new Error(`login failed for ${who}: ${res.status}`);
  agent.userId = res.body.user.id;
  agent.cookie = res.headers['set-cookie']?.[0]?.split(';')[0];
  return agent;
}

export async function loginAll() {
  const out = {};
  for (const who of Object.keys(EMAIL)) out[who] = await loginAs(who);
  return out;
}

export { db, request };
