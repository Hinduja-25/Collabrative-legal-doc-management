// Pure collaboration logic used by the browser sync engine (and unit tests).
//
// Terms:
//   editor  = blocks currently in this tab (may contain unsaved changes)
//   server  = the last server version this tab has seen (branch head)
//   base    = per paragraph, the server version this tab's local edit started
//             from. It is sent with each update so the server can run a 3-way
//             merge (base, server-now, mine) and detect overlapping edits.
import { diff3Merge } from 'node-diff3';
import { sameBlock, normBlock, normRuns } from './convert.js';

const TOKEN = /\s+|[\p{L}\p{N}\p{M}]+|[^\s\p{L}\p{N}\p{M}]/gu;
const tokenize = (s) => s.match(TOKEN) || [];
const B_ON = '\uE001'; const B_OFF = '\uE002'; const I_ON = '\uE003'; const I_OFF = '\uE004';

function runsToMarkup(runs) {
  return normRuns(runs).map((r) => {
    let t = r.text;
    if (r.italic) t = I_ON + t + I_OFF;
    if (r.bold) t = B_ON + t + B_OFF;
    return t;
  }).join('');
}

function markupToRuns(m) {
  const runs = []; let bold = false; let italic = false; let buf = '';
  const flush = () => { if (buf) runs.push({ text: buf, ...(bold ? { bold: true } : {}), ...(italic ? { italic: true } : {}) }); buf = ''; };
  for (const ch of Array.from(m)) {
    if ([B_ON, B_OFF, I_ON, I_OFF].includes(ch)) {
      const on = ch === B_ON || ch === I_ON; const isB = ch === B_ON || ch === B_OFF;
      if (isB ? bold === on : italic === on) return null;
      flush();
      if (isB) bold = on; else italic = on;
    } else buf += ch;
  }
  if (bold || italic) return null;
  flush();
  return normRuns(runs);
}

function mergeText(base, ours, theirs) {
  if (ours === theirs) return ours;
  if (base === ours) return theirs;
  if (base === theirs) return ours;
  let out = '';
  for (const c of diff3Merge(tokenize(ours), tokenize(base), tokenize(theirs))) {
    if (c.conflict) return null;
    out += c.ok.join('');
  }
  return out;
}

/** 3-way merge of one paragraph. Returns the merged block or null on conflict. */
export function mergeBlock(base, mine, theirs) {
  const b = normBlock(base); const m = normBlock(mine); const t = normBlock(theirs);
  const attrsEq = (x, y) => x.type === y.type && (x.level || null) === (y.level || null);
  let attrs;
  if (attrsEq(m, t)) attrs = m; else if (attrsEq(b, m)) attrs = t; else if (attrsEq(b, t)) attrs = m; else return null;
  const text = mergeText(runsToMarkup(b.runs), runsToMarkup(m.runs), runsToMarkup(t.runs));
  if (text === null) return null;
  const runs = markupToRuns(text);
  if (!runs) return null;
  return { blockId: m.blockId, type: attrs.type, ...(attrs.type === 'heading' ? { level: attrs.level } : {}), runs };
}

// Longest common subsequence of two id lists (for detecting moved paragraphs).
function lcs(a, b) {
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
    dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  }
  const out = new Set();
  let i = 0; let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { out.add(a[i]); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++;
  }
  return out;
}

/** Operations that turn `server` into `editor`. Deletes first, then a walk in editor order. */
export function computeOps(editor, server, base = {}) {
  const sMap = new Map(server.map((b) => [b.blockId, b]));
  const eIds = new Set(editor.map((b) => b.blockId));
  const ops = [];
  for (const s of server) {
    if (!eIds.has(s.blockId)) ops.push({ type: 'delete', blockId: s.blockId, base: normBlock(base[s.blockId] || s) });
  }
  const common = editor.filter((b) => sMap.has(b.blockId)).map((b) => b.blockId);
  const serverOrder = server.filter((b) => eIds.has(b.blockId)).map((b) => b.blockId);
  const stay = lcs(serverOrder, common);
  let prev = null;
  for (const e of editor) {
    const s = sMap.get(e.blockId);
    if (!s) ops.push({ type: 'insert', afterBlockId: prev, block: normBlock(e) });
    else {
      if (!stay.has(e.blockId)) ops.push({ type: 'move', blockId: e.blockId, afterBlockId: prev });
      if (!sameBlock(e, s)) ops.push({ type: 'update', blockId: e.blockId, base: normBlock(base[e.blockId] || s), next: normBlock(e) });
    }
    prev = e.blockId;
  }
  return ops;
}

/**
 * Brings a newer server version into the editor without losing local work.
 * @param conflictIds paragraphs the server reported as conflicts for THIS tab's
 *        edits: the server version is shown; this tab's text is kept in the
 *        conflict record (conflict panel) instead.
 * @returns {{ blocks, base }}
 */
export function reconcile({ editor, oldServer, newServer, base = {}, conflictIds = new Set() }) {
  const E = new Map(editor.map((b) => [b.blockId, b]));
  const S = new Map(oldServer.map((b) => [b.blockId, b]));
  const N = new Map(newServer.map((b) => [b.blockId, b]));
  const nextBase = {};
  const out = [];
  for (const n of newServer) {
    const id = n.blockId;
    const e = E.get(id);
    const s = S.get(id);
    if (!e) {
      // Deleted here, not sent yet. Remember the text that was deleted, so a newer edit by someone else becomes a conflict.
      if (s && !conflictIds.has(id)) { nextBase[id] = base[id] || s; continue; }
      out.push(n); nextBase[id] = n; continue; // new from someone else (or restored after conflict)
    }
    if (conflictIds.has(id) || sameBlock(e, n)) { out.push(n); nextBase[id] = n; continue; }
    if (!s) { out.push(e); nextBase[id] = n; continue; } // our insert, edited again since
    if (sameBlock(e, s)) { out.push(n); nextBase[id] = n; continue; } // no local change
    if (sameBlock(n, s)) { out.push(e); nextBase[id] = base[id] || s; continue; } // only local change
    const merged = mergeBlock(base[id] || s, e, n);
    if (merged) { out.push(merged); nextBase[id] = n; } else { out.push(e); nextBase[id] = base[id] || s; }
  }
  // Paragraphs that exist here but not on the server (local inserts, or local
  // edits to paragraphs someone else deleted). Put them after their predecessor.
  for (let i = 0; i < editor.length; i++) {
    const e = editor[i];
    if (N.has(e.blockId)) continue;
    const s = S.get(e.blockId);
    if (conflictIds.has(e.blockId)) continue; // kept in the conflict panel
    if (s && sameBlock(e, s)) continue; // deleted by someone else, unchanged here
    let pos = 0;
    for (let j = i - 1; j >= 0; j--) {
      const k = out.findIndex((b) => b.blockId === editor[j].blockId);
      if (k !== -1) { pos = k + 1; break; }
    }
    out.splice(pos, 0, e);
    if (s) nextBase[e.blockId] = base[e.blockId] || s;
  }
  return { blocks: out, base: nextBase };
}
