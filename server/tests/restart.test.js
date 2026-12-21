// Task 3: "Saved" means saved. The real backend process is killed hard (no
// graceful shutdown) and started again: the saved edit is still there, and
// resending the same batch (its reply was "lost") does not apply it twice.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import { resetDb, db } from './helpers.js';
import { startServer, httpLogin } from './serverProcess.js';
import { TEST_PASSWORDS } from '../src/seed/seed.js';

let ids;
let srv;
const text = (b) => (b?.runs || []).map((r) => r.text).join('');

beforeAll(async () => {
  ids = await resetDb();
});
afterAll(async () => {
  await srv?.kill();
});

describe('backend restart', () => {
  it('a saved edit survives a hard restart, and the resent batch is applied once', async () => {
    const branchId = ids.branches['01_acquisition_agreement_v1.docx'];
    srv = await startServer();
    let arjun = await httpLogin(srv.base, 'arjun@mehtarao.example', TEST_PASSWORDS['A-EDITOR-1']);
    const head = (await arjun.get(`/api/branches/${branchId}`)).body.head;
    const b = head.content.blocks.find((x) => /takes effect/.test(text(x)));
    const batch = { opId: crypto.randomUUID(), ops: [{ type: 'update', blockId: b.blockId, base: b, next: { ...b, runs: [{ text: `${text(b)} (restart check)` }] } }] };
    const saved = await arjun.post(`/api/branches/${branchId}/ops`, batch);
    expect(saved.body.status).toBe('applied');
    // Pretend the browser never got that reply. The backend is now killed.
    await srv.kill();

    srv = await startServer();
    arjun = await httpLogin(srv.base, 'arjun@mehtarao.example', TEST_PASSWORDS['A-EDITOR-1']);
    const afterRestart = (await arjun.get(`/api/branches/${branchId}`)).body.head;
    expect(afterRestart.id).toBe(saved.body.revisionId);
    expect(text(afterRestart.content.blocks.find((x) => x.blockId === b.blockId))).toMatch(/\(restart check\)$/);

    const resent = await arjun.post(`/api/branches/${branchId}/ops`, batch);
    expect(resent.body.duplicate).toBe(true);
    expect(resent.body.revisionId).toBe(saved.body.revisionId);
    const revs = await db('revisions').where({ branch_id: branchId }).count({ n: '*' }).first();
    expect(revs.n).toBe(2); // import + this one edit
    const finalHead = (await arjun.get(`/api/branches/${branchId}`)).body.head;
    expect(text(finalHead.content.blocks.find((x) => x.blockId === b.blockId)).match(/\(restart check\)/g)).toHaveLength(1);
  });
});
