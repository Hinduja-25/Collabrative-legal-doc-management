// The browser sync engine (client/src/editor/syncEngine.js) against an in-memory
// server that uses the real server merge (applyOpsToBlocks). Checks that a
// person's own earlier save is never reported as a conflict with their next edit.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SyncEngine } from '../../client/src/editor/syncEngine.js';
import { applyOpsToBlocks } from '../src/docs/liveEdit.js';

const p = (id, text) => ({ blockId: id, type: 'paragraph', runs: [{ text }] });
const text = (blocks, id) => blocks.find((b) => b.blockId === id)?.runs.map((r) => r.text).join('');

// A tiny branch: a list of versions; every batch is applied to the latest one.
function fakeServer(blocks) {
  const s = { seq: 1, blocks, conflicts: [], applied: new Map() };
  s.head = () => ({ id: `r${s.seq}`, seq: s.seq, content: { blocks: s.blocks } });
  s.apply = (batch) => {
    if (s.applied.has(batch.opId)) return { ...s.applied.get(batch.opId), head: s.head() };
    const r = applyOpsToBlocks(s.blocks, batch.ops);
    s.conflicts.push(...r.conflicts);
    s.blocks = r.blocks;
    s.seq += 1;
    const result = { seq: s.seq, conflicts: r.conflicts.map((c) => ({ blockId: c.blockId, kind: c.kind })) };
    s.applied.set(batch.opId, result);
    return { ...result, head: s.head() };
  };
  return s;
}

function client(server, branchId) {
  const c = { editor: null, online: true, hold: null, loseReply: false };
  c.engine = new SyncEngine({
    branchId,
    getEditorBlocks: () => c.editor,
    setEditorBlocks: (b) => { c.editor = b; },
    send: async (batch) => {
      // Like the real transport: offline means the batch never left the tab.
      if (!c.online) throw Object.assign(new Error('offline'), { code: 'not_sent' });
      if (c.hold) await c.hold; // a slow network: the reply arrives later
      const result = server.apply(batch);
      if (c.loseReply) { c.loseReply = false; throw new Error('timeout'); } // saved, but no reply
      return result;
    },
  });
  c.type = (id, t) => {
    c.editor = c.editor.map((b) => (b.blockId === id ? p(id, t) : b));
    c.engine.localChange();
  };
  return c;
}

const CAP = 'The cap is INR 3,000,000.';
let n = 0;
beforeEach(() => { vi.useFakeTimers(); n += 1; });
afterEach(() => { vi.useRealTimers(); });

describe('sync engine: when typing is saved', () => {
  const setup = async (name) => {
    const server = fakeServer([p('a', 'Intro.')]);
    const arjun = client(server, `b-${name}-${n}`);
    await arjun.engine.start(server.head());
    let i = 0;
    const type = async (times, gapMs) => {
      for (let k = 0; k < times; k += 1) {
        i += 1;
        arjun.type('a', `text ${i}`);
        await vi.advanceTimersByTimeAsync(gapMs);
      }
    };
    return { server, arjun, type };
  };

  it('small changes less than 1.5 s apart share one version', async () => {
    const { server, arjun, type } = await setup('small');
    await type(4, 1000);
    expect(server.seq).toBe(1); // nothing saved yet
    await vi.advanceTimersByTimeAsync(600);
    expect(server.seq).toBe(2);
    await vi.advanceTimersByTimeAsync(10000);
    expect(server.seq).toBe(2); // one version for all four
    expect(text(server.blocks, 'a')).toBe('text 4');
    arjun.engine.destroy();
  });

  it('typing without a pause is still saved about every 5 s', async () => {
    const { server, arjun, type } = await setup('long');
    await type(24, 200); // 4.8 s
    expect(server.seq).toBe(1);
    await type(36, 200); // 12 s in total
    expect(server.seq).toBe(3);
    await vi.advanceTimersByTimeAsync(2000);
    expect(server.seq).toBe(4); // the rest
    expect(text(server.blocks, 'a')).toBe('text 60');
    expect(server.conflicts).toEqual([]);
    arjun.engine.destroy();
  });
});

describe('sync engine: own saves are not conflicts', () => {
  it('offline: delete a digit, save waits, type a new one, go online -> no conflict', async () => {
    const server = fakeServer([p('a', 'Intro.'), p('cap', CAP)]);
    const nisha = client(server, `b-off-${n}`);
    await nisha.engine.start(server.head());
    nisha.online = false;
    nisha.engine.setOnline(false);
    nisha.type('cap', 'The cap is INR ,000,000.'); // deletes the 3
    await nisha.engine.flush(); // the batch is made now and waits (offline)
    nisha.type('cap', 'The cap is INR 4,000,000.'); // then types the 4
    await nisha.engine.flush();
    nisha.online = true;
    await nisha.engine.flush(); // sends the first batch
    await nisha.engine.flush(); // sends the rest
    expect(server.conflicts).toEqual([]);
    expect(text(server.blocks, 'cap')).toBe('The cap is INR 4,000,000.');
    expect(text(nisha.editor, 'cap')).toBe('The cap is INR 4,000,000.');
    nisha.engine.destroy();
  });

  it('online: keep typing in the same word while the save is on its way -> no conflict', async () => {
    const server = fakeServer([p('cap', CAP)]);
    const arjun = client(server, `b-fast-${n}`);
    await arjun.engine.start(server.head());
    let release;
    arjun.hold = new Promise((r) => { release = r; });
    arjun.type('cap', 'The cap is INR 34,000,000.');
    const sending = arjun.engine.flush();
    arjun.type('cap', 'The cap is INR 345,000,000.'); // same word, before the reply
    arjun.hold = null;
    release();
    await sending;
    await arjun.engine.flush();
    expect(server.conflicts).toEqual([]);
    expect(text(server.blocks, 'cap')).toBe('The cap is INR 345,000,000.');
    arjun.engine.destroy();
  });

  it('someone else\'s version arrives while my save is on its way -> both changes kept', async () => {
    const server = fakeServer([p('a', 'Intro.'), p('cap', CAP)]);
    const nisha = client(server, `b-mix-${n}`);
    await nisha.engine.start(server.head());
    let release;
    nisha.hold = new Promise((r) => { release = r; });
    nisha.type('cap', 'The cap is INR 4,000,000.');
    const sending = nisha.engine.flush();
    await Promise.resolve();
    // Nisha's batch reaches the server first, then Arjun edits another paragraph;
    // Arjun's version (which already contains Nisha's change) reaches Nisha before her reply.
    const nishaBatch = nisha.engine.inflight;
    server.apply(nishaBatch);
    server.blocks = server.blocks.map((b) => (b.blockId === 'a' ? p('a', 'Intro, revised.') : b));
    server.seq += 1;
    nisha.engine.applyServer(server.head());
    nisha.type('cap', 'The cap is INR 4,500,000.'); // keeps typing in the same word
    nisha.hold = null;
    release();
    await sending;
    await nisha.engine.flush();
    expect(server.conflicts).toEqual([]);
    expect(text(server.blocks, 'a')).toBe('Intro, revised.');
    expect(text(server.blocks, 'cap')).toBe('The cap is INR 4,500,000.');
    expect(text(nisha.editor, 'a')).toBe('Intro, revised.');
    nisha.engine.destroy();
  });

  it('a real conflict is still reported: two people change the same amount', async () => {
    const server = fakeServer([p('cap', CAP)]);
    const arjun = client(server, `b-ra-${n}`);
    const nisha = client(server, `b-rn-${n}`);
    await arjun.engine.start(server.head());
    await nisha.engine.start(server.head());
    nisha.online = false;
    nisha.engine.setOnline(false);
    nisha.type('cap', 'The cap is INR 4,000,000.');
    await nisha.engine.flush();
    arjun.type('cap', 'The cap is INR 5,000,000.');
    await arjun.engine.flush();
    nisha.online = true;
    await nisha.engine.flush();
    expect(server.conflicts).toHaveLength(1);
    expect(text(server.blocks, 'cap')).toBe('The cap is INR 5,000,000.'); // saved text stays
    expect(text([server.conflicts[0].incoming], 'cap')).toBe('The cap is INR 4,000,000.');
    arjun.engine.destroy();
    nisha.engine.destroy();
  });

  it('a real conflict keeps the FINAL offline wording (not a half-typed batch)', async () => {
    const server = fakeServer([p('cap', CAP)]);
    const arjun = client(server, `b-fa-${n}`);
    const nisha = client(server, `b-fn-${n}`);
    await arjun.engine.start(server.head());
    await nisha.engine.start(server.head());
    nisha.online = false;
    nisha.engine.setOnline(false);
    nisha.type('cap', 'The cap is INR ,000,000.');
    await nisha.engine.flush(); // not sent: offline
    nisha.type('cap', 'The cap is INR 6,000,000.');
    await nisha.engine.flush();
    arjun.type('cap', 'The cap is INR 5,000,000.');
    await arjun.engine.flush();
    nisha.online = true;
    await nisha.engine.flush();
    expect(server.conflicts).toHaveLength(1);
    expect(text([server.conflicts[0].incoming], 'cap')).toBe('The cap is INR 6,000,000.');
    expect(text(nisha.editor, 'cap')).toBe('The cap is INR 5,000,000.'); // saved text shown; hers is in the conflict
    arjun.engine.destroy();
    nisha.engine.destroy();
  });

  it('reply lost after the server saved: resend is applied once, later typing is not a conflict', async () => {
    const server = fakeServer([p('cap', CAP)]);
    const nisha = client(server, `b-lost-${n}`);
    await nisha.engine.start(server.head());
    nisha.type('cap', 'The cap is INR ,000,000.');
    nisha.loseReply = true;
    await nisha.engine.flush(); // saved on the server, reply lost: same opId kept
    expect(nisha.engine.inflight).not.toBeNull();
    nisha.type('cap', 'The cap is INR 4,000,000.');
    await nisha.engine.flush(); // resend: server answers with the stored result
    await nisha.engine.flush(); // the rest
    expect(server.conflicts).toEqual([]);
    expect(server.seq).toBe(3); // two versions, not three
    expect(text(server.blocks, 'cap')).toBe('The cap is INR 4,000,000.');
    nisha.engine.destroy();
  });
});

describe('sync engine: the version number shown', () => {
  it("follows other people's edits and \"Save version\", and never goes back", async () => {
    const server = fakeServer([p('a', 'One.'), p('b', 'Two.')]);
    const arjun = client(server, `b-seq-a-${n}`);
    const nisha = client(server, `b-seq-n-${n}`);
    await arjun.engine.start(server.head());
    await nisha.engine.start(server.head());
    let shown = null;
    nisha.engine.onState = (s) => { shown = s.lastSavedSeq; };
    const old = server.head();

    arjun.type('a', 'One, edited.');
    await arjun.engine.flush();
    nisha.engine.applyServer(server.head()); // live message about Arjun's edit
    expect(shown).toBe(2);

    server.seq += 1; // "Save version": a new version with the same text
    nisha.engine.applyServer(server.head());
    expect(shown).toBe(3);

    nisha.engine.applyServer(old); // a late, older message
    expect(shown).toBe(3);

    nisha.type('b', 'Two, edited.');
    await nisha.engine.flush();
    expect(shown).toBe(4);
    arjun.engine.destroy();
    nisha.engine.destroy();
  });
});

describe('sync engine: unsent typing survives a refresh', () => {
  // The editor reports a "change" and the connection comes up while the page is
  // still opening, and React may open it twice (development mode).
  it('is not thrown away by signals that arrive before it is restored', async () => {
    const server = fakeServer([p('a', 'One.')]);
    const branch = `b-refresh-${n}`;
    const before = client(server, branch);
    await before.engine.start(server.head());
    before.type('a', 'One, unsent.');
    await vi.advanceTimersByTimeAsync(100);
    before.engine.destroy(); // refresh before the pause ends
    expect(server.seq).toBe(1);

    const tab = client(server, branch);
    tab.editor = server.blocks;
    const first = tab.engine.start(server.head());
    tab.engine.localChange();
    tab.engine.setOnline(true);
    await vi.advanceTimersByTimeAsync(0);
    tab.engine.destroy();
    await first;

    const again = client(server, branch);
    again.editor = server.blocks;
    const second = again.engine.start(server.head());
    again.engine.localChange();
    again.engine.setOnline(true);
    await second;
    await vi.advanceTimersByTimeAsync(3000);
    expect(text(again.editor, 'a')).toBe('One, unsent.');
    expect(text(server.blocks, 'a')).toBe('One, unsent.');
    expect(server.seq).toBe(2); // one version, not one to add it and one to remove it
    again.engine.destroy();
  });

  it('a page that was closed while opening does not touch the editor', async () => {
    const server = fakeServer([p('a', 'One.')]);
    const tab = client(server, `b-closed-${n}`);
    tab.editor = [p('a', 'Text of the page opened next.')];
    const opening = tab.engine.start(server.head());
    tab.engine.destroy();
    await opening;
    expect(text(tab.editor, 'a')).toBe('Text of the page opened next.');
  });
});

describe('sync engine: autosaves that share one version number (working copy)', () => {
  const head = (saves, t, over = {}) => ({ id: 'w', seq: 2, saves, working: true, content: { blocks: [p('a', t)] }, ...over });
  const open = async (name) => {
    const c = client(fakeServer([p('a', 'v0')]), `b-wc-${name}-${n}`);
    c.engine.onState = (s) => { c.state = s; };
    await c.engine.start(head(1, 'one'));
    return c;
  };

  it('shows another person’s newer save, and ignores an older one that arrives late', async () => {
    const c = await open('order');
    c.engine.applyServer(head(3, 'three'));
    expect(text(c.editor, 'a')).toBe('three');
    const key = c.state.savedKey;
    c.engine.applyServer(head(2, 'two'));
    expect(text(c.editor, 'a')).toBe('three');
    expect(c.state.savedKey).toBe(key);
    c.engine.applyServer(head(4, 'three', { working: false })); // "Save version": same text
    expect(c.state).toMatchObject({ lastSavedSeq: 2, working: false, status: 'saved' });
  });

  it('a newer save that arrives before our own reply is kept', async () => {
    const c = await open('held');
    let reply;
    c.engine.send = () => new Promise((r) => { reply = r; });
    c.editor = [p('a', 'one'), p('b', 'mine')];
    c.engine.localChange();
    await vi.advanceTimersByTimeAsync(1500);
    c.engine.applyServer({ ...head(3, 'theirs'), content: { blocks: [p('a', 'theirs'), p('b', 'mine')] } });
    reply({ seq: 2, conflicts: [], head: { ...head(2, 'one'), content: { blocks: [p('a', 'one'), p('b', 'mine')] } } });
    await vi.advanceTimersByTimeAsync(10);
    expect(text(c.editor, 'a')).toBe('theirs');
    expect(text(c.editor, 'b')).toBe('mine');
    expect(c.state.status).toBe('saved');
    c.engine.destroy();
  });
});

describe('sync engine: deleting a paragraph while offline', () => {
  const setup = async (name) => {
    const server = fakeServer([p('a', 'Intro.'), p('cap', CAP), p('z', 'End.')]);
    const nisha = client(server, `b-del-${name}-${n}`);
    await nisha.engine.start(server.head());
    nisha.online = false;
    nisha.engine.setOnline(false);
    nisha.editor = nisha.editor.filter((b) => b.blockId !== 'cap');
    nisha.engine.localChange();
    await nisha.engine.flush(); // stays here: offline
    const arjun = (t) => server.apply({ opId: `arjun-${t}`, ops: [{ type: 'update', blockId: 'cap', base: server.blocks.find((b) => b.blockId === 'cap'), next: p('cap', t) }] });
    const back = async () => {
      nisha.online = true;
      nisha.engine.applyServer(server.head()); // the newest version arrives before the waiting change is sent
      await nisha.engine.flush();
      nisha.engine.destroy();
    };
    return { server, nisha, arjun, back };
  };

  it('keeps what someone else wrote in it meanwhile, as a conflict', async () => {
    const { server, nisha, arjun, back } = await setup('edited');
    arjun('The cap is INR 4,000,000.');
    nisha.engine.applyServer(server.head()); // seen by this tab, then changed once more
    arjun('The cap is INR 4,500,000.');
    await back();
    expect(server.conflicts).toHaveLength(1);
    expect(server.conflicts[0].kind).toBe('delete_vs_edit');
    expect(text([server.conflicts[0].base], 'cap')).toBe(CAP);
    expect(text(server.blocks, 'cap')).toBe('The cap is INR 4,500,000.');
    expect(text(nisha.editor, 'cap')).toBe('The cap is INR 4,500,000.');
  });

  it('is still deleted when nobody changed it', async () => {
    const { server, nisha, back } = await setup('same');
    server.apply({ opId: 'other', ops: [{ type: 'update', blockId: 'z', base: p('z', 'End.'), next: p('z', 'The end.') }] });
    await back();
    expect(server.conflicts).toEqual([]);
    expect(text(server.blocks, 'cap')).toBeUndefined();
    expect(text(nisha.editor, 'z')).toBe('The end.');
  });
});
