// Unsent edits are written to IndexedDB (idb-keyval) before they are sent, so
// typing done offline survives a tab reload. Falls back to memory where
// IndexedDB does not exist (e.g. unit tests in Node).
import { get, set, del, keys } from 'idb-keyval';

const memory = new Map();
const hasIdb = () => typeof indexedDB !== 'undefined';
const PREFIX = 'lw-outbox:';

export const outboxKey = (branchId) => `${PREFIX}${branchId}`;

export async function readOutbox(branchId) {
  try {
    return hasIdb() ? await get(outboxKey(branchId)) : memory.get(outboxKey(branchId));
  } catch {
    return memory.get(outboxKey(branchId));
  }
}

export async function writeOutbox(branchId, value) {
  try {
    if (hasIdb()) await set(outboxKey(branchId), value);
    else memory.set(outboxKey(branchId), value);
  } catch {
    memory.set(outboxKey(branchId), value);
  }
}

export async function clearOutbox(branchId) {
  memory.delete(outboxKey(branchId));
  try {
    if (hasIdb()) await del(outboxKey(branchId));
  } catch {
    /* ignore */
  }
}

/** All unsent work in this browser for a document (shown if access was removed). */
export async function outboxForDocument(documentId) {
  const out = [];
  try {
    const all = hasIdb() ? await keys() : [...memory.keys()];
    for (const k of all) {
      if (typeof k !== 'string' || !k.startsWith(PREFIX)) continue;
      const v = hasIdb() ? await get(k) : memory.get(k);
      if (v?.meta?.documentId === documentId) out.push({ branchId: k.slice(PREFIX.length), ...v });
    }
  } catch {
    /* ignore */
  }
  return out;
}
