// Task 3 checks with the REAL browser sync engine (client/src/editor/syncEngine.js)
// talking to the REAL server logic (applyLiveOp), several users at once:
//  1. Arjun and Nisha edit the same sentence offline (Maya edits another clause
//     online); they reconnect in either order: nothing is lost — one wording is
//     saved, the other is kept as a conflict; everyone ends on the same text.
//  2. The "Saved" reply is lost: the browser resends the same batch (also after
//     a tab reload): the edit and its revision exist once.
//  3. Nisha types offline, Maya removes her, Nisha reconnects: the edit is
//     refused, the tab says "not saved" and still shows her text.
//  4. Conflicts are resolved with a recorded choice and reason.
import { describe, it, expect, beforeEach } from 'vitest';
import { SyncEngine } from '../../client/src/editor/syncEngine.js';
import { applyLiveOp, listConflicts } from '../src/docs/liveEdit.js';
import { currentHead } from '../src/routes/documents.js';
import { resetDb, loginAll, db } from './helpers.js';

let ids;
let u;
const text = (b) => (b?.runs || []).map((r) => r.text).join('');
const branch = () => ids.branches['01_acquisition_agreement_v1.docx'];

/** A browser tab: an editor (plain array of blocks) + the real SyncEngine. */
async function openTab(who, tag = who) {
  const tab = { blocks: [], offline: false, loseNextAck: false, sent: 0 };
  tab.engine = new SyncEngine({
    branchId: `${branch()}#${tag}`, // outbox key per simulated browser
    getEditorBlocks: () => tab.blocks,
    setEditorBlocks: (b) => { tab.blocks = b; },
    onState: (s) => { tab.state = s; },
    send: async (batch) => {
      if (tab.offline) throw new Error('offline');
      tab.sent++;
      const result = await applyLiveOp(u[who].userId, branch(), batch);
      if (tab.loseNextAck) {
        tab.loseNextAck = false;
        throw new Error('connection lost before the reply arrived');
      }
      return { ...result, head: await currentHead(branch()) };
    },
  });
  await tab.engine.start(await currentHead(branch()));
  clearTimeout(tab.engine.timer);
  return tab;
}

const edit = (tab, match, fn) => {
  tab.blocks = tab.blocks.map((b) => (match.test(text(b)) ? { ...b, runs: [{ text: fn(text(b)) }] } : b));
};
const sync = async (...tabs) => {
  for (const t of tabs) {
    t.engine.online = !t.offline;
    await t.engine.flush();
    clearTimeout(t.engine.timer);
  }
  const head = await currentHead(branch());
  for (const t of tabs) t.engine.applyServer(head); // live broadcast
  return head;
};
const capText = (blocks) => text(blocks.find((b) => /aggregate liability/.test(text(b))));

beforeEach(async () => {
  ids = await resetDb();
  u = await loginAll();
});

describe('two people edit the same sentence offline', () => {
  for (const order of [['arjun', 'nisha'], ['nisha', 'arjun']]) {
    it(`both versions are kept when ${order[0]} reconnects first; Maya's other clause merges`, async () => {
      const tabs = { arjun: await openTab('arjun'), nisha: await openTab('nisha'), maya: await openTab('maya') };
      tabs.arjun.offline = true;
      tabs.nisha.offline = true;
      edit(tabs.arjun, /aggregate liability/, (t) => t.replace('INR 3,000,000', 'INR 4,000,000'));
      edit(tabs.nisha, /aggregate liability/, (t) => t.replace('INR 3,000,000', 'INR 5,000,000'));
      await sync(tabs.arjun, tabs.nisha); // offline: nothing is sent
      expect(tabs.arjun.state.status).toBe('offline');
      expect(tabs.arjun.sent + tabs.nisha.sent).toBe(0);

      edit(tabs.maya, /confidential transaction information/, (t) => t.replace('three years', 'five years'));
      await sync(tabs.maya);

      const [first, second] = order;
      tabs[first].offline = false;
      await sync(tabs[first], tabs.maya, tabs.arjun, tabs.nisha);
      tabs[second].offline = false;
      const head = await sync(tabs[second], tabs.maya, tabs.arjun, tabs.nisha);

      const firstValue = first === 'arjun' ? 'INR 4,000,000' : 'INR 5,000,000';
      const secondValue = first === 'arjun' ? 'INR 5,000,000' : 'INR 4,000,000';
      expect(capText(head.content.blocks)).toContain(firstValue);
      expect(text(head.content.blocks.find((b) => /confidential/.test(text(b))))).toContain('five years');
      const conflicts = await listConflicts(branch());
      expect(conflicts).toHaveLength(1);
      expect(text(conflicts[0].incoming)).toContain(secondValue); // not lost
      expect(text(conflicts[0].current)).toContain(firstValue);
      // Everyone converges on the saved version; nothing left to send.
      for (const t of Object.values(tabs)) {
        expect(t.blocks.map(text)).toEqual(head.content.blocks.map(text));
        expect(t.state.status).toBe('saved');
      }
    });
  }

  it('edits to different words of the same sentence are combined', async () => {
    const a = await openTab('arjun');
    const n = await openTab('nisha');
    a.offline = true;
    n.offline = true;
    edit(a, /takes effect/, (t) => t.replace('15 June 2027', '1 July 2027'));
    edit(n, /takes effect/, (t) => t.replace('This agreement', 'This Agreement'));
    a.offline = false;
    n.offline = false;
    const head = await sync(n, a, n);
    expect(text(head.content.blocks.find((b) => /takes effect/.test(text(b))))).toMatch(/^This Agreement takes effect on 1 July 2027\./);
    expect(await listConflicts(branch())).toHaveLength(0);
  });
});

describe('lost "Saved" reply, retry and restart', () => {
  it('the same batch is resent and saved once (also after the tab is reloaded)', async () => {
    const a = await openTab('arjun');
    const before = (await db('revisions').where({ branch_id: branch() }).count({ n: '*' }).first()).n;
    edit(a, /takes effect/, (t) => `${t} (signed copy)`);
    a.loseNextAck = true;
    await a.engine.flush();
    clearTimeout(a.engine.timer);
    expect(a.state.status).toBe('offline'); // no "Saved" without a reply
    expect(a.engine.inflight).toBeTruthy();
    const opId = a.engine.inflight.opId;

    // Tab reload: a new engine restores the unsent batch from the outbox and resends it.
    const reloaded = await openTab('arjun', 'arjun'); // same browser storage
    expect(reloaded.engine.inflight?.opId).toBe(opId);
    await reloaded.engine.flush();
    clearTimeout(reloaded.engine.timer);
    expect(reloaded.state.status).toBe('saved');

    const after = (await db('revisions').where({ branch_id: branch() }).count({ n: '*' }).first()).n;
    expect(after - before).toBe(1);
    expect(await db('edit_ops').where({ op_id: opId }).count({ n: '*' }).first()).toEqual({ n: 1 });
    const head = await currentHead(branch());
    expect(text(head.content.blocks.find((b) => /takes effect/.test(text(b)))).match(/\(signed copy\)/g)).toHaveLength(1);
  });
});

describe('access removed while offline', () => {
  it('Nisha’s pending edit is refused after removal, and her tab says it was not saved', async () => {
    const n = await openTab('nisha');
    n.offline = true;
    edit(n, /aggregate liability/, (t) => t.replace('INR 3,000,000', 'INR 3,500,000'));
    await sync(n);
    const res = await u.maya.delete(`/api/matters/${ids.matters['A-ACQ-001']}/members/${u.nisha.userId}`);
    expect(res.status).toBe(200);
    n.offline = false;
    n.engine.online = true;
    await n.engine.flush();
    clearTimeout(n.engine.timer);
    expect(n.state.status).toBe('denied');
    expect(n.state.error).toMatch(/NOT saved/);
    expect(capText(n.blocks)).toContain('INR 3,500,000'); // still visible in her tab
    const head = await currentHead(branch());
    expect(capText(head.content.blocks)).toContain('INR 3,000,000'); // not saved on the server
    // No more reads either.
    expect((await u.nisha.get(`/api/branches/${branch()}`)).status).toBe(404);
  });
});

describe('resolving a conflict', () => {
  async function makeConflict() {
    const a = await openTab('arjun');
    const n = await openTab('nisha');
    a.offline = true;
    n.offline = true;
    edit(a, /aggregate liability/, (t) => t.replace('INR 3,000,000', 'INR 4,000,000'));
    edit(n, /aggregate liability/, (t) => t.replace('INR 3,000,000', 'INR 5,000,000'));
    a.offline = false;
    n.offline = false;
    await sync(a, n);
    const [c] = await listConflicts(branch());
    return c;
  }

  it('use the other wording: a new version is saved, the choice and reason are recorded', async () => {
    const c = await makeConflict();
    const r = await u.maya.post(`/api/conflicts/${c.id}/resolve`).send({ choice: 'use_incoming', reason: 'Client confirmed 5,000,000' });
    expect(r.status).toBe(200);
    expect(capText(r.body.head.content.blocks)).toContain('INR 5,000,000');
    const all = (await u.maya.get(`/api/branches/${branch()}/conflicts?all=1`)).body.conflicts;
    expect(all[0]).toMatchObject({ status: 'resolved', resolution: { choice: 'use_incoming', reason: 'Client confirmed 5,000,000' }, resolvedByName: expect.stringMatching(/Maya/) });
    expect(text(all[0].current)).toContain('INR 4,000,000'); // both originals kept in history
    expect((await u.maya.post(`/api/conflicts/${c.id}/resolve`).send({ choice: 'keep_saved' })).status).toBe(409);
    expect((await u.maya.get(`/api/branches/${branch()}/conflicts`)).body.conflicts).toHaveLength(0);
  });

  it('custom wording, keep saved, and permission checks', async () => {
    const c = await makeConflict();
    expect((await u.kabir.post(`/api/conflicts/${c.id}/resolve`).send({ choice: 'keep_saved' })).status).toBe(404);
    expect((await u.leena.post(`/api/conflicts/${c.id}/resolve`).send({ choice: 'keep_saved' })).status).toBe(404);
    expect((await u.arjun.post(`/api/conflicts/${c.id}/resolve`).send({ choice: 'custom' })).status).toBe(400);
    const r = await u.arjun.post(`/api/conflicts/${c.id}/resolve`).send({ choice: 'custom', text: 'The Seller’s aggregate liability shall not exceed INR 4,500,000.', reason: 'Split the difference' });
    expect(r.status).toBe(200);
    expect(capText(r.body.head.content.blocks)).toBe('The Seller’s aggregate liability shall not exceed INR 4,500,000.');
  });

  it('an edit to a paragraph someone deleted can be put back where it was', async () => {
    const a = await openTab('arjun');
    const n = await openTab('nisha');
    a.offline = true;
    n.offline = true;
    const idx = a.blocks.findIndex((b) => /aggregate liability/.test(text(b)));
    const prevId = a.blocks[idx - 1].blockId;
    a.blocks = a.blocks.filter((_, i) => i !== idx); // Arjun deletes the clause
    edit(n, /aggregate liability/, (t) => `${t} Agreed.`); // Nisha edits it
    a.offline = false;
    n.offline = false;
    await sync(a, n);
    const [c] = await listConflicts(branch());
    expect(c.current).toBeNull();
    const r = await u.maya.post(`/api/conflicts/${c.id}/resolve`).send({ choice: 'use_incoming', reason: 'Clause still needed' });
    const blocks = r.body.head.content.blocks;
    const j = blocks.findIndex((b) => b.blockId === c.blockId);
    expect(text(blocks[j])).toMatch(/Agreed\.$/);
    expect(blocks[j - 1].blockId).toBe(prevId);
  });
});
