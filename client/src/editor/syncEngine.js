// Browser-side sync engine for one (document, branch) in one tab.
//
// - Edits are collected into a batch with a random opId and sent one batch at a
//   time. The batch is written to IndexedDB (outbox) BEFORE sending, together
//   with the editor's text, so typing done offline survives a reload.
// - A failed send (offline / server down) is retried later with the SAME opId,
//   so the server applies it at most once even if the first "Saved" reply was lost.
// - "Saved" is shown only after the server confirms the batch.
// - If the server refuses (access removed), the unsent text stays visible and
//   the tab says clearly that it was NOT saved.
import { computeOps, reconcile } from './syncCore.js';
import { readOutbox, writeOutbox, clearOutbox } from './outbox.js';

// Other people see a change after each save: wait for a real pause, not a gap between words.
const DEBOUNCE_MS = 1500;
// Typing without a pause is still sent at least this often.
const MAX_WAIT_MS = 5000;
const RETRY_MS = 2000;
// Autosaves update the branch's working copy, so the version number alone does
// not tell which text is newer; `saves` counts the saves within one number.
const compareHeads = (a, b) => a.seq - b.seq || (a.saves || 0) - (b.saves || 0);
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

export class SyncEngine {
  /**
   * @param {object} o
   * @param {string} o.branchId
   * @param {(batch) => Promise<result>} o.send  transport (socket or HTTP)
   * @param {() => blocks} o.getEditorBlocks
   * @param {(blocks) => void} o.setEditorBlocks
   * @param {(state) => void} o.onState  { status, pendingCount, lastSavedSeq, savedKey, working, error }
   * @param {object} [o.meta]  { documentId, title } stored with unsent work
   */
  constructor(o) {
    Object.assign(this, o);
    this.server = [];
    this.base = {};
    this.inflight = null;
    // The editor text the in-flight batch produces. When the server confirms the
    // batch, this (not the older server text) is what later typing builds on.
    this.inflightSnapshot = null;
    // Versions that arrive while a batch is in flight wait until its reply.
    this.heldHead = null;
    this.timer = null;
    this.waitingSince = null; // when the oldest change not yet in a batch was typed
    this.online = true;
    this.denied = false;
    this.head = null; // the server version this tab is up to date with, without its text
    this.lastError = null;
    this.destroyed = false;
  }

  /** Called once with the branch head from the server. Restores any unsent work. */
  async start(head) {
    this.server = head.content.blocks;
    this.setHead(head);
    const saved = await readOutbox(this.branchId);
    if (this.destroyed) return; // the page was closed (or opened again) meanwhile
    if (saved && saved.editor) {
      // Unsent work from before a reload/crash: rebuild it on top of the current head.
      const { blocks, base } = reconcile({ editor: saved.editor, oldServer: saved.server, newServer: this.server, base: saved.base || {} });
      this.base = base;
      this.inflight = saved.inflight || null;
      this.inflightSnapshot = saved.inflight ? saved.inflightSnapshot || null : null;
      this.setEditorBlocks(blocks);
      this.restored = true;
    } else {
      this.setEditorBlocks(this.server);
    }
    this.started = true;
    // A newer version may have arrived (live update) while we were starting.
    if (this.pendingHead) this.applyServer(this.pendingHead);
    this.pendingHead = null;
    this.emit();
    if (this.inflight || this.hasChanges()) this.flushSoon(50);
  }

  setHead({ id, seq, saves = 0, working = false }) {
    this.head = { id, seq, saves, working };
  }

  hasChanges() {
    return computeOps(this.getEditorBlocks(), this.server, this.base).length > 0;
  }

  pendingCount() {
    return computeOps(this.getEditorBlocks(), this.server, this.base).length + (this.inflight ? this.inflight.ops.length : 0);
  }

  status() {
    if (this.denied) return 'denied';
    if (!this.online) return 'offline';
    if (this.inflight || this.hasChanges()) return 'saving';
    return 'saved';
  }

  emit() {
    if (this.destroyed) return;
    this.onState?.({
      status: this.status(),
      pendingCount: this.pendingCount(),
      lastSavedSeq: this.head?.seq ?? null,
      savedKey: this.head ? `${this.head.seq}.${this.head.saves}` : null, // changes with every save
      working: !!this.head?.working,
      error: this.lastError,
    });
  }

  /** Editor content changed (typing). */
  localChange() {
    // Not typing: the editor also reports a change while the page opens. Acting on
    // it would clear the outbox before start() has restored the unsent text.
    if (!this.started) return;
    if (this.denied) {
      this.emit();
      return;
    }
    this.persist();
    this.emit();
    const now = Date.now();
    this.waitingSince ??= now;
    this.flushSoon(Math.max(0, Math.min(DEBOUNCE_MS, this.waitingSince + MAX_WAIT_MS - now)));
  }

  flushSoon(ms) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), ms);
  }

  async persist() {
    const editor = this.getEditorBlocks();
    const dirty = this.inflight || computeOps(editor, this.server, this.base).length;
    if (!dirty) {
      await clearOutbox(this.branchId);
      return;
    }
    await writeOutbox(this.branchId, {
      editor, server: this.server, base: this.base, inflight: this.inflight, inflightSnapshot: this.inflightSnapshot,
      savedAt: Date.now(), meta: this.meta || null,
    });
  }

  async flush() {
    if (!this.started || this.destroyed || this.denied || this.sending) return;
    this.waitingSince = null;
    if (!this.inflight) {
      const ops = computeOps(this.getEditorBlocks(), this.server, this.base);
      if (!ops.length) {
        await this.persist();
        this.emit();
        return;
      }
      this.inflight = { opId: uuid(), ops };
      this.inflightSnapshot = this.getEditorBlocks();
    }
    await this.persist(); // write the outbox BEFORE sending
    this.sending = true;
    this.emit();
    try {
      const result = await this.send(this.inflight);
      this.online = true;
      this.lastError = null;
      const sent = this.inflightSnapshot;
      this.inflight = null;
      this.inflightSnapshot = null;
      // Use the newest version: one that arrived meanwhile and is newer than our
      // reply already contains our batch (versions of a branch are in order).
      let head = result.head;
      if (this.heldHead && (!head || compareHeads(this.heldHead, head) > 0)) head = this.heldHead;
      this.heldHead = null;
      this.applyServer(head, new Set((result.conflicts || []).map((c) => c.blockId)), sent);
      if (result.conflicts?.length) this.onConflicts?.(result.conflicts);
    } catch (e) {
      if (e.status === 404 || e.status === 401 || e.code === 'denied') {
        this.denied = true;
        this.lastError = 'Your access to this case was removed. Your unsent changes were NOT saved.';
      } else if (e.status === 400 || e.status === 409) {
        // The server rejected this batch as invalid: drop it, keep the text, recompute.
        this.inflight = null;
        this.inflightSnapshot = null;
        this.lastError = e.message;
        this.releaseHeld();
      } else if (e.code === 'not_sent') {
        // Offline: the batch never reached the server. Drop it; the next send is
        // built from the latest text, so everything typed offline goes as ONE
        // change per paragraph (and a conflict keeps the final wording).
        this.online = false;
        this.inflight = null;
        this.inflightSnapshot = null;
        this.releaseHeld();
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.flush(), RETRY_MS);
      } else {
        this.online = false; // no reply (timeout / server down): it may be saved, so retry the same opId later
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.flush(), RETRY_MS);
      }
    } finally {
      this.sending = false;
      await this.persist();
      this.emit();
    }
    if (!this.denied && this.online && this.hasChanges()) this.flushSoon(DEBOUNCE_MS);
  }

  /** The batch was dropped: versions held back during it can be shown now. */
  releaseHeld() {
    const h = this.heldHead;
    this.heldHead = null;
    if (h) this.applyServer(h);
  }

  /**
   * A newer server version arrived (our own ack, or someone else's edit).
   * @param sent  for our own ack: the editor text the confirmed batch produced.
   */
  applyServer(head, conflictIds = new Set(), sent = null) {
    if (!head || this.destroyed) return;
    if (!this.started) {
      if (!this.pendingHead || compareHeads(head, this.pendingHead) > 0) this.pendingHead = head;
      return;
    }
    // While a batch is in flight we can't tell whether a version already contains
    // it, so it waits for the reply (keeping only the newest).
    if (this.inflight && !sent) {
      if (!this.heldHead || compareHeads(head, this.heldHead) > 0) this.heldHead = head;
      return;
    }
    if (sent) {
      // Our batch is now in the server text: what was typed since builds on the
      // text we sent, not on the older version (else our own save looks like
      // someone else's change and becomes a conflict).
      const sentBase = Object.fromEntries(sent.map((b) => [b.blockId, b]));
      const { blocks, base } = reconcile({
        editor: this.getEditorBlocks(), oldServer: sent, newServer: head.content.blocks, base: { ...this.base, ...sentBase }, conflictIds,
      });
      this.server = head.content.blocks;
      this.setHead(head);
      this.base = base;
      this.setEditorBlocks(blocks);
      this.persist();
      this.emit();
      return;
    }
    if (compareHeads(head, this.head) === 0 && !conflictIds.size) return;
    // Messages can arrive out of order: never go back to an older version.
    // (Conflicts reported with an older ack are still applied on the current version,
    // so the conflicting text is not sent again.)
    if (compareHeads(head, this.head) < 0) {
      if (!conflictIds.size) return;
      head = { ...this.head, content: { blocks: this.server } };
    }
    const { blocks, base } = reconcile({
      editor: this.getEditorBlocks(), oldServer: this.server, newServer: head.content.blocks, base: this.base, conflictIds,
    });
    this.server = head.content.blocks;
    this.setHead(head); // also for someone else's edit, a merge or "Save version"
    this.base = base;
    this.setEditorBlocks(blocks);
    this.persist();
    this.emit();
  }

  setOnline(online) {
    this.online = online;
    this.emit();
    if (online) this.flushSoon(10);
  }

  markDenied(message) {
    this.denied = true;
    this.lastError = message || 'Your access to this case was removed. Your unsent changes were NOT saved.';
    clearTimeout(this.timer);
    this.emit();
  }

  /** Throw away unsent local work (after the user has seen it). */
  async discardLocal() {
    this.inflight = null;
    this.inflightSnapshot = null;
    this.releaseHeld();
    this.base = {};
    await clearOutbox(this.branchId);
    this.setEditorBlocks(this.server);
    this.emit();
  }

  destroy() {
    this.destroyed = true;
    clearTimeout(this.timer);
  }
}
