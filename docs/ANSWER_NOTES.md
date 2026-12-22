# Notes for the ten handwritten answers

Facts and code names to build each answer on. The answers must be **your own words**, 2–4 lines
each, naming a function, record or test. File paths are under `server/` unless noted.

---

**1. Backend stops during a merge save: what is saved together, and how is a partial result avoided?**
- **One transaction does it all:** `mergeWithApproval()` (`src/docs/review.js`). It writes:
  - the merged `revisions` row, with `parent1_id` = target and `parent2_id` = source;
  - the target `branches.head_revision_id`;
  - `approvals.status = 'used'`;
  - `review_requests.state = 'merged'`;
  - a `merges` row (base, left, right, result, approval);
  - copied comments;
  - `activity_log`.
- **Locks:** branches (sorted), then review, then approval, always in that order.
- **Rollback:** a crash before COMMIT is rolled back by InnoDB, so nothing partial remains. `merges.approval_id` is UNIQUE, so a retry merges once.
- **Test:** `FAIL_MERGE_AT=after_head` kills the process mid-transaction (`restart.test.js`, `connected.test.js` step 5). After restart the review is still Approved and main is unchanged; merging again works.

**2. Nisha typed offline, then lost access. Why can't her old login save the edit on reconnect?**
- Her session cookie is still valid, but every edit runs `applyLiveOp()` (`src/docs/liveEdit.js`). Inside the transaction it calls `accessBranch(…, EDIT)` → `requireCaseAccess()` (`src/auth/access.js`).
- That check reads `matter_members` and `firm_members` fresh from the database, with no cache. Her row was deleted, so it returns 404.
- Live messages go through the same check via `guardSocket()`. Removal also pushes `access:changed` and drops her from the rooms (`notifyAccessChanged()`).
- A resend with the same `opId` is checked again before the duplicate lookup.
- **Test:** `offline.test.js` "Nisha's pending edit is refused after removal…" (the tab shows *Not saved*), and `connected.test.js` step 4.

**3. A commented paragraph is moved, then deleted. What is kept, and how is the comment kept off unrelated text?**
- A comment stores `block_id`, `revision_id`, optional `quote` + offsets, and `anchor_state` (`comments` table).
- `relocateComments()` (`src/evidence/comments.js`) runs on every save:
  - **moved:** same `block_id` at a new position → `moved`. Order changes are found with an LCS, `stableIds()`.
  - **deleted:** `block_id` gone → `unresolved`. The comment, its replies and its history are kept.
- It never searches for similar text in other paragraphs; a deleted paragraph's comments stay unattached.
- **Test:** `comments.test.js` "a new paragraph with similar text does NOT pick up the comment" and "deleting the commented paragraph keeps the comments, marked unresolved".

**4. File 07 and a lawyer's correction both show INR 4,000,000: who supplied each, and was it approved?**
- Each value is a `findings` row with a `kind`:
  - `document`: read by code from file 07, citing `file_id`, source revision 2, paragraph and sentence;
  - `lawyer_correction`: `created_by` Arjun, with his note.
- The review table shows them separately, each with its source and person (`buildReviewTable()`, `src/evidence/findings.js`).
- A correction is **not** an approval. Approvals exist only in the `approvals` table, from a partner approving a merge preview.
- **Test:** `findings.test.js` "Arjun enters INR 4,000,000: shown as a lawyer correction, originals and sources stay visible, no approval created".

**5. Arjun and Nisha edit the same sentence offline. What happens on reconnect, and when must someone decide?**
- Each update carries the paragraph as the user last saw it (its *base*). The server runs a word-level three-way merge of base / current / incoming (`mergeBlock()`, `src/docs/merge3.js`, inside `applyLiveOp()`).
- **Different words:** combined automatically.
- **Overlapping words:** the first saved wording stays, and the second is stored in `edit_conflicts` with both texts. Someone must choose keep, use the other or custom, with a reason (`resolveConflict()`).
- Either arrival order gives the same kind of result.
- **Test:** `offline.test.js` "both versions are kept when … reconnects first" (both orders) and "edits to different words … are combined".

**6. The edit is saved but the reply is lost. After retry and restart, what proves it was saved once?**
- Every batch has a client-made `opId`, stored in `edit_ops.op_id` (primary key) in the same transaction as the new revision, together with the result.
- A retry, even after a server restart or a tab reload (the outbox is in IndexedDB), finds that row after taking the branch lock and returns the stored result. No new revision is created.
- **Test:** `restart.test.js` "a saved edit survives a hard restart, and the resent batch is applied once" (the revision count goes up by exactly one) and `documents.test.js` "…a retry with the same opId changes nothing".

**7. The same two branches are merged again after more edits. How is the shared starting version found without reapplying old changes?**
- `findMergeBase()` (`src/docs/merge.js`) walks back from both branch heads through `parent1_id` and `parent2_id` and takes the nearest common version.
- The first merge's result has the source head as `parent2`, so that merge result is now an ancestor of both. The next merge starts from there, and changes already merged look unchanged.
- If more than one equally near candidate exists, the merge stops and explains why. The base used is shown on the preview and stored in `merges.base_revision_id`.
- **Test:** `merge.test.js` "a later merge finds a NEWER shared starting version…" and "criss-cross history: more than one possible starting version".

**8. Maya approved a combined draft; its wording then changed, but neither branch did. How is the old approval blocked?**
- `approvals` stores `left_revision_id`, `right_revision_id`, `base_revision_id` and `combined_hash` (a hash of the exact combined text).
- Changing a conflict decision (`resolvePreviewItem()`) changes the combined text, so the valid approval is marked `superseded` ("The combined wording changed after approval").
- `mergeWithApproval()` also recomputes the hash under lock and refuses a mismatch. The old approval stays in history.
- **Test:** `merge.test.js` "changing the combined wording after approval also invalidates it".

**9. An old AI reply arrives after cancel and retry, with the selected text unchanged. How is it kept from being used as the new reply?**
- **Not built yet (Task 5)**, so answer honestly with the planned design.
- The schema already has `ai_attempts.attempt_token` (UNIQUE) and `(request_id, attempt_no)` UNIQUE. A reply must carry its attempt's token, and only the request's `current_attempt_no` may produce a proposal.
- `ai_proposals.attempt_id` is UNIQUE (a duplicate reply gives the same proposal), and `applied_revision_id` is UNIQUE (applies once).
- An unchanged selection doesn't matter, because the check is on attempt identity, not on the text.

**10. A useful extra feature: its risk for permissions or saved work, and how you would test it.**
Pick one, or your own idea:
- **Client portal (read-only link for the client to view the approved version).**
  - Risk: a link that bypasses `requireCaseAccess()`, or shows a later unapproved version.
  - Test: the link opens only that approved revision id; it stops working when revoked or expired; it can't reach other files (same 404); search never returns it.
- **Email / in-app notifications (review requested, approval superseded).**
  - Risk: the message leaks clause text or case names to someone who has since lost access.
  - Test: re-check access when the notification is sent and when it is opened; send ids and titles only, never document text.
- **Clause library (reuse approved clauses across cases).**
  - Risk: text from one client's case reaches another case or firm.
  - Test: a clause is visible only inside its firm; inserting one is recorded in `activity_log` with its source; Leena can never list Mehta & Rao clauses.
