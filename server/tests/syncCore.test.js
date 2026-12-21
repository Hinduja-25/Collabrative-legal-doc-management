// Unit tests for the browser-side merge logic (client/src/editor/syncCore.js)
// together with the server's applyOpsToBlocks: both copies must converge.
import { describe, it, expect } from 'vitest';
import { computeOps, reconcile } from '../../client/src/editor/syncCore.js';
import { applyOpsToBlocks } from '../src/docs/liveEdit.js';
import { blocksToDoc, docToBlocks } from '../../client/src/editor/convert.js';
import { importDocx } from '../src/files/importDocx.js';
import { config } from '../src/config.js';
import fs from 'node:fs/promises';
import path from 'node:path';

const p = (id, text, extra = {}) => ({ blockId: id, type: 'paragraph', runs: [{ text }], ...extra });
const texts = (blocks) => blocks.map((b) => `${b.blockId}:${b.runs.map((r) => r.text).join('')}`);

const START = [p('a', 'This agreement takes effect on 15 June 2027.'), p('b', 'The cap is INR 3,000,000.'), p('c', 'Confidentiality for three years.')];

describe('computeOps + server apply', () => {
  it('turns the server copy into the editor copy (update, insert, delete, move)', () => {
    const editor = [p('c', 'Confidentiality for five years.'), p('a', 'This agreement takes effect on 1 July 2027.'), p('n', 'Notice: 30 days.')];
    const ops = computeOps(editor, START, {});
    const { blocks, conflicts } = applyOpsToBlocks(START, ops);
    expect(conflicts).toEqual([]);
    expect(texts(blocks)).toEqual(texts(editor));
  });

  it('merges two edits to different parts of one sentence', () => {
    const arjun = [p('a', 'This agreement takes effect on 1 July 2027.'), START[1], START[2]];
    const server1 = applyOpsToBlocks(START, computeOps(arjun, START)).blocks;
    const nisha = [p('a', 'This Agreement takes effect on 15 June 2027.'), START[1], START[2]];
    const r = applyOpsToBlocks(server1, computeOps(nisha, START));
    expect(r.conflicts).toEqual([]);
    expect(r.blocks[0].runs[0].text).toBe('This Agreement takes effect on 1 July 2027.');
  });

  it('records a conflict (keeping both texts) when two edits overlap, in either arrival order', () => {
    const arjun = [START[0], p('b', 'The cap is INR 4,000,000.'), START[2]];
    const nisha = [START[0], p('b', 'The cap is INR 5,000,000.'), START[2]];
    for (const [first, second] of [[arjun, nisha], [nisha, arjun]]) {
      const s1 = applyOpsToBlocks(START, computeOps(first, START)).blocks;
      const r = applyOpsToBlocks(s1, computeOps(second, START));
      expect(r.conflicts).toHaveLength(1);
      expect(r.conflicts[0].current.runs[0].text).toBe(first[1].runs[0].text); // saved text stays
      expect(r.conflicts[0].incoming.runs[0].text).toBe(second[1].runs[0].text); // other text kept
    }
  });

  it('keeps an edit to a paragraph someone else deleted as a conflict', () => {
    const s1 = applyOpsToBlocks(START, computeOps([START[0], START[2]], START)).blocks;
    const r = applyOpsToBlocks(s1, computeOps([START[0], p('b', 'The cap is INR 4,500,000.'), START[2]], START));
    expect(r.conflicts[0].kind).toBe('edit_vs_delete');
    expect(r.conflicts[0].incoming.runs[0].text).toContain('4,500,000');
  });
});

describe('reconcile (bring a newer server copy into an editor with unsaved work)', () => {
  it('takes remote changes for untouched paragraphs and keeps local unsaved changes', () => {
    const editor = [START[0], p('b', 'The cap is INR 4,000,000.'), START[2]];
    const newServer = [START[0], START[1], p('c', 'Confidentiality for five years.')];
    const { blocks } = reconcile({ editor, oldServer: START, newServer });
    expect(texts(blocks)).toEqual(['a:' + START[0].runs[0].text, 'b:The cap is INR 4,000,000.', 'c:Confidentiality for five years.']);
  });

  it('merges a remote edit into a locally edited paragraph when they do not overlap', () => {
    const editor = [p('a', 'This Agreement takes effect on 15 June 2027.'), START[1], START[2]];
    const newServer = [p('a', 'This agreement takes effect on 1 July 2027.'), START[1], START[2]];
    const { blocks, base } = reconcile({ editor, oldServer: START, newServer });
    expect(blocks[0].runs[0].text).toBe('This Agreement takes effect on 1 July 2027.');
    expect(base.a.runs[0].text).toBe('This agreement takes effect on 1 July 2027.');
  });

  it('keeps local text and the original base when the remote edit overlaps (server will record the conflict)', () => {
    const editor = [START[0], p('b', 'The cap is INR 5,000,000.'), START[2]];
    const newServer = [START[0], p('b', 'The cap is INR 4,000,000.'), START[2]];
    const { blocks, base } = reconcile({ editor, oldServer: START, newServer });
    expect(blocks[1].runs[0].text).toBe('The cap is INR 5,000,000.');
    expect(base.b.runs[0].text).toBe('The cap is INR 3,000,000.');
    const ops = computeOps(blocks, newServer, base);
    const r = applyOpsToBlocks(newServer, ops);
    expect(r.conflicts).toHaveLength(1);
  });

  it('shows the server version for paragraphs the server reported as conflicts', () => {
    const editor = [START[0], p('b', 'The cap is INR 5,000,000.'), START[2]];
    const newServer = [START[0], p('b', 'The cap is INR 4,000,000.'), START[2]];
    const { blocks } = reconcile({ editor, oldServer: START, newServer, conflictIds: new Set(['b']) });
    expect(blocks[1].runs[0].text).toBe('The cap is INR 4,000,000.');
    expect(computeOps(blocks, newServer, {})).toEqual([]); // no endless resend
  });

  it('keeps a local new paragraph in place', () => {
    const editor = [START[0], p('n', 'New notice clause.'), START[1], START[2]];
    const newServer = [START[0], START[1], p('c', 'Changed.')];
    const { blocks } = reconcile({ editor, oldServer: START, newServer });
    expect(blocks.map((b) => b.blockId)).toEqual(['a', 'n', 'b', 'c']);
  });
});

describe('editor conversion (blocks <-> TipTap JSON)', () => {
  it('round-trips file 03 exactly: ids, title, headings, lists, bold, italic, Hindi', async () => {
    const buf = await fs.readFile(path.join(config.sampleDataDir, 'sources', '03_bilingual_client_note.docx'));
    const { blocks } = (await importDocx(buf)).content;
    const back = docToBlocks(blocksToDoc(blocks));
    expect(back).toEqual(blocks.map((b) => ({ blockId: b.blockId, type: b.type, ...(b.type === 'heading' ? { level: b.level } : {}), runs: b.runs })));
  });
});
