# Legal Workspace — collaborative legal document management

A local prototype for the Exploration Lab / IIT Kanpur *Workspace Developer Assignment*.
Law firms keep private cases, edit agreements next to their sources, work on the same draft
together (also offline), use Git-style branches with review, partner approval and merge, and ask
an AI (demo mode, prepared replies) to rewrite selected text under the same rules as a human edit.

**Stack:** React 18 (Vite, JavaScript) · Express 4 (Node.js, JavaScript) · MySQL 8 (InnoDB) via Knex · Socket.IO

## Status

| Task | Status |
|---|---|
| 1. Private firms and cases | Done |
| 2. Editor tied to its sources | Done |
| 3. Real-time editing and recovery | Done |
| 4. Git-style revisions, review and merge | Done |
| 5. AI rewrite with prepared replies | Done (demo mode; no model or API key) |
| Workspace Assistant (extra) | Done. Built-in rules by default; Google Gemini optional and not tested against the real service |
| Connected check (page 12) | Steps 1–5 in full |

---

## 1. Requirements

| Software | Version used | Notes |
|---|---|---|
| Windows 11 | 10.0.26300 | The only OS this was tested on. Nothing is Windows-specific, so macOS/Linux should work, but they were not tested. |
| Node.js | 24.21.0 | Node 20 or newer is required (`engines` in package.json). |
| npm | 11.12.1 | Comes with Node. |
| MySQL Community Server | 8.0.43 | Any MySQL 8.0+. InnoDB is required (the default). |
| A browser | Chrome / Edge | Two browser profiles (or a normal + a private window) to see two users at once. |

No paid service, API key, personal account or model download is needed.

## 2. Install and set up

All commands run from the project folder.

```bash
npm install                 # installs server, client and shared packages (npm workspaces)
```

### 2.1 Database

The app needs a MySQL login that can create two databases: `legal_ws` (the app) and
`legal_ws_test` (used only by the tests, which wipe it). Either use your MySQL `root` login,
or create a dedicated user once in the MySQL command line (`mysql -u root -p`):

```sql
CREATE USER 'legal_ws'@'localhost' IDENTIFIED BY 'choose-a-password';
GRANT ALL PRIVILEGES ON legal_ws.*      TO 'legal_ws'@'localhost';
GRANT ALL PRIVILEGES ON legal_ws_test.* TO 'legal_ws'@'localhost';
FLUSH PRIVILEGES;
```

### 2.2 Settings (`.env`)

```bash
cp .env.example .env        # Windows PowerShell: Copy-Item .env.example .env
```

Edit `.env`:

| Setting | What to put |
|---|---|
| `DB_USER`, `DB_PASSWORD` | The MySQL login from 2.1 (`root` or `legal_ws`). |
| `FILE_MASTER_KEY` | A new random key. Generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
| `ASSISTANT_AI`, `GEMINI_API_KEY` | Optional, for the Workspace Assistant: `gemini` and a key from Google AI Studio. Left as they are, nothing is sent outside. See 7.9. |
| Everything else | Can stay as it is. |

MySQL 8's default login method needs `allowPublicKeyRetrieval` on a local non-TLS connection.
The app turns it on automatically when `DB_HOST` is `127.0.0.1` or `localhost`
(`DB_ALLOW_PUBLIC_KEY_RETRIEVAL` in `.env.example` overrides this).

### 2.3 Create the databases, tables and starting data

```bash
npm run setup               # = npm run db:create && npm run db:migrate && npm run seed
```

`npm run seed` prints the test logins at the end.

## 3. Run

```bash
npm run dev
```

Open **http://localhost:5173** and choose **Sign in** on the front page (**Demo** plays the demo video, which needs an internet connection). The API runs on http://localhost:4000. In development the
Vite server forwards API calls and the live connection to it, so the browser sees one address.

Stop with `Ctrl+C`. To run the built app instead: `npm run build`, then `npm start` (same URL).

## 4. Starting data and test logins

`npm run seed` **resets** the database and restores this starting state. Run it before each
test scenario. It loads `sample_data/seed_data.json`, then imports each source file after
checking its SHA-256, source id and revision against `sample_data/source_manifest.json`.
Files are stored encrypted and text-indexed.

| Firm | Client | Case | Files | Editable drafts |
|---|---|---|---|---|
| Mehta & Rao Legal | Sahyadri Components Private Limited | **Sahyadri acquisition** (A-ACQ-001) | 01–06 | Sahyadri acquisition agreement (from 01), Client instructions in English/Hindi (from 03) |
| Mehta & Rao Legal | Aravali Research | **Restricted review** (A-RESTRICTED-002) | 08 | — |
| Iyer & Menon Associates | Malabar Trading | **Separate supplier matter** (B-MATTER-001) | 09 | Malabar supplier agreement (from 09) |

Case instructions for the AI are also loaded, each linked to its source paragraph: two for
Sahyadri (from files 03 and 05) and one for Malabar (from file 09).

`07_acquisition_agreement_v2.docx` is **held back on purpose**. Upload it as the newer version
of file 01 to check that old references show "Older version".

Local test logins (fictional users, local passwords only):

| Person | Email | Password | Access |
|---|---|---|---|
| Maya Sen | maya@mehtarao.example | `Maya@2026` | Partner in Sahyadri and Restricted review |
| Arjun Rao | arjun@mehtarao.example | `Arjun@2026` | Editor in Sahyadri and Restricted review |
| Nisha Verma | nisha@mehtarao.example | `Nisha@2026` | Editor in Sahyadri only |
| Kabir Das | kabir@reviewer.example | `Kabir@2026` | Invited reviewer in Sahyadri (invitation already accepted) |
| Leena Shah | leena@iyermenon.example | `Leena@2026` | Partner in the Malabar case only (other firm) |

The log-in page also has a button for each of these accounts, under **Test accounts**.

## 5. Tests and checks

| Command | What it does |
|---|---|
| `npm test` | All automated tests (19 files, 267 checks). They use the separate `legal_ws_test` database and `server/storage-test`, so your demo data is untouched. Each file resets that database first. About 4 minutes. |
| `npm run test:connected` | Only the connected check from page 12, as one story (see below). About 45 s. |
| `npm test -w server -- merge` | Any single test file by name (`access`, `files`, `members`, `documents`, `comments`, `findings`, `realtime`, `offline`, `restart`, `history`, `merge`, `ai`, `assistant`, …). |
| `npm run measure:latency` | Edit-to-display time between two users (needs `npm run dev` running). See [Latency](#latency). |
| `npm run seed` | Reset to the starting state. |
| `npm run package` | Builds the submission ZIP from the last commit (see [Packaging](#packaging)). |

Several tests start the real backend as a separate process and kill it hard
(`server/tests/serverProcess.js`) so that restart checks are real restarts. The merge-crash
check uses `FAIL_MERGE_AT=<step>`, which makes the server exit in the middle of the merge
transaction.

**Connected check** (`server/tests/connected.test.js`, run with `npm run test:connected`):

1. **Repository and editing:** Arjun and Nisha join the same draft over the live connection. Each sees the other online; each edit is confirmed only after it is committed and reaches the other user. Leena gets the same "Not found" for the case, the draft, the file, its preview and download, search, and the live room.
2. **Separate drafts:** Arjun saves a version, and Arjun and Nisha branch from it and set the liability cap to INR 4,000,000 and INR 5,000,000. Main stays at 3,000,000. Kabir comments on Nisha's wording and the comment stays on those words after other edits. Main's citations and the file-01 sentence links stay valid.
3. **Review and merge:** Arjun's draft merges first. Nisha's merge preview shows the shared starting version and the cap conflict, which can't be approved while open. Arjun resolves it with wording and a reason, and Kabir's open comment is recorded. Maya approves. Nisha then changes her branch, so the old approval is rejected and kept as "superseded". A new preview is resolved, freshly approved and merged.
4. **Late work and access:** Arjun asks the AI to rewrite a sentence and the reply is held back. Nisha edits that sentence and it is saved. When the late reply arrives, accepting it is refused ("the paragraph changed after this request") and Nisha's text stays. Then Nisha disconnects with an unsent edit. Maya removes her, and on reconnect her old login can't join, send the edit (live or HTTP) or read. Nothing is saved.
5. **Recovery:** after a hard restart, the merged version, history, comments and approvals reopen. A merge killed between moving the branch and COMMIT leaves the earlier state intact with no merge record. Merging again completes, and sending it twice applies it once.

Step-by-step UI instructions for the same sequence, and for every "Check this behaviour"
item, are in [docs/DEMO_STEPS.md](docs/DEMO_STEPS.md).

---

## 6. Roles and permissions

Defined once in `shared/constants.js` (`ROLE_PERMISSIONS`). The client uses it to hide buttons;
**the server enforces it** in `requireCaseAccess()` (`server/src/auth/access.js`) on every request.

| Action | Partner | Editor | Invited reviewer |
|---|:-:|:-:|:-:|
| Read, preview, download, search, join live editing | ✓ | ✓ | ✓ |
| Comment, resolve and reopen comments | ✓ | ✓ | ✓ |
| Review comments, request changes | ✓ | ✓ | ✓ |
| Upload, folders, move, rename, archive files | ✓ | ✓ | – |
| Edit drafts, save and restore versions, resolve edit conflicts | ✓ | ✓ | – |
| Create branches | ✓ | ✓ | – |
| Request review, prepare merge previews, decide merge conflicts | ✓ | ✓ | – |
| Enter lawyer corrections in the review table | ✓ | ✓ | – |
| **Approve** a merge | ✓ | – | – |
| **Merge** | ✓ | – | – |
| Invite, change roles, remove members | ✓ | – | – |
| See AI requests and proposals | ✓ | ✓ | ✓ |
| Ask the AI for a rewrite; accept, reject, undo; cancel, retry, feedback | ✓ | ✓ | – |
| Add, correct, delete case instructions for the AI | ✓ | ✓ | – |

A user also has to belong to the case's **firm** (`firm_members`). An invited reviewer from
outside the firm (Kabir) is a firm guest limited to the cases he was invited to.

## 7. How it works (design notes)

### 7.1 Overview

```
 React (Vite)  ── HTTP (fetch, cookie) ──▶  Express routes ──▶ requireCaseAccess() ──▶ MySQL 8 (InnoDB)
      │                                         │                                       ▲
      └──── Socket.IO (same cookie) ──▶ guardSocket() ─▶ applyLiveOp() ─────────────────┘
                                                 │
                                  encrypted files on disk (server/storage, AES-256-GCM)
```

Code layout: `server/src/{auth,files,docs,evidence,ai,routes}`, `client/src/{pages,components,editor,lib,styles}`,
`shared/constants.js` (roles, actions, states), `server/db/migrations` (schema), `server/tests`.

### 7.2 Why MySQL 8 (InnoDB)

The hard parts of this assignment are "save it all or nothing", "apply a repeated request once"
and "two people at the same moment". InnoDB provides all three directly:

- **Transactions:** a merge writes its revision, moves the branch, updates the review, marks the approval used, records the merge, copies comments and logs activity in one transaction.
- **Row locks** (`SELECT … FOR UPDATE`): the branch row is locked while an edit or merge is applied, so two writers queue instead of interleaving.
- **Unique keys** make retries safe:
  - `edit_ops.op_id` (primary key)
  - `revisions.idempotency_key`
  - `approvals.idempotency_key`
  - `merges.approval_id` (one merge per approval)
  - `ai_attempts.attempt_token`, `ai_proposals.attempt_id` (one proposal per attempt) and `ai_proposals.applied_revision_id` (a proposal applies once)

Rows written before a crash and not committed are rolled back by InnoDB on restart, so no
partial merge can survive. The only database setup needed is the default InnoDB engine
(`npm run db:migrate` creates every table as InnoDB, utf8mb4). Lookups that decide "was this
already done?" use locking reads after the branch lock: under REPEATABLE READ a plain read can
be stale after waiting on a lock.

### 7.3 Private cases (Task 1)

- **One check for everything.** `requireCaseAccess(userId, matterId, action)` reads the current firm and case membership from the database on every call. There is no cache, so a role change or removal applies to the very next request of an existing session. HTTP routes and every Socket.IO message (`guardSocket()`) go through it.
- **No leaks.** A denied id, preview link, download or search hit returns exactly the same `404 {"error":"Not found"}` as an id that doesn't exist. Search only queries the user's permitted cases. Private responses are sent with `Cache-Control: no-store`.
- **Sessions:** a random token in an httpOnly cookie. Only its SHA-256 is stored (`sessions`), so sessions can be revoked at once (logout, member removal). Passwords are hashed with bcrypt.
- **Invitations:** a random single-use code such as `7KQ4-M2XP-9H3D` (12 characters, about 60 bits, with no easily confused letters). The partner gives it to the invitee, who enters it after choosing **Use an invitation code** on the log-in page. Only its hash is stored. It expires, works once and only for the invited email address. The code is sent in the request body, never in a URL, so it stays out of logs and browser history.
- **Files:** uploads are checked by content (magic bytes, PDF/DOCX only) and size (10 MB). Each file is encrypted with its own random AES-256-GCM key, which is wrapped by `FILE_MASTER_KEY` (Node's built-in `crypto`). Originals are never modified; a replacement is a new file that points to the one it replaces.
- **Live permission changes:** when Maya changes a role or removes someone, that user's open tabs are told at once. The UI switches to read-only or locks the case, and their live connection leaves the case's rooms.

### 7.4 Documents, sources and comments (Task 2)

- **Block model:** a document is an ordered list of blocks `{blockId, type: title|heading|paragraph|bullet|number, level, runs:[{text, bold, italic}]}`. The same model is used for editing, versions, comments, merging and Word import/export. Block ids are stable, so a comment or citation follows its paragraph when it moves.
- **Word:**
  - Import reads the .docx XML directly (`server/src/files/importDocx.js`): title, headings, bullets, numbering, bold, italic and all Unicode, including Hindi. Anything else (tables, images, fonts, page layout) is listed in an **import report** shown above the editor.
  - Export uses the `docx` library with real Word numbering.
- **Review table** (`server/src/evidence/extract.js`, `findings.js`):
  - Effective date, liability cap and notice period are found by code in each sentence.
  - Each value cites the **exact file version, paragraph and sentence** (or the exact draft version and paragraph).
  - Labels: document value, lawyer correction (never an approval), "Different values — needs review", and "Unknown — not 0 days" when a document says nothing was agreed.
  - When file 07 replaces 01, citations of 01 stay on 01 and show "Older version". A file that can no longer be decrypted shows "Source unavailable".
- **Comments** point to a document, branch, version and block, plus an optional quoted passage and offsets.
  - On every save, `relocateComments()` re-anchors comments by block id and marks them `ok`, `moved`, `changed` (the quoted words were edited) or `unresolved` (the paragraph was deleted).
  - Comments are never re-attached by matching similar text, and they are never deleted.

### 7.5 Live editing and offline work (Task 3)

**Method:** paragraph-level operations plus a word-level three-way merge, with explicit conflicts.
The editor sends batches `{opId, ops}` (update, insert, delete or move a block).

- **Every update carries its base.** Each update includes the paragraph as the sender last saw it.
- **One transaction per batch.** `applyLiveOp()` checks access and locks the branch. It looks up `opId` (a retry returns the first result) and, for each paragraph, runs diff3 of *base / current / incoming* at word level, keeping bold and italic.
- **Non-overlapping edits merge.** Different words of the same sentence are combined automatically.
- **Overlapping edits keep both texts.** The first saved wording stays, and the other one is stored in `edit_conflicts` and shown to both users. Someone chooses keep, use the other or custom wording, with a reason. Nothing is silently discarded.
- **"Saved" means committed.** The editor shows "Saved" only after the server's reply, which is sent after COMMIT. Then the change is broadcast to the branch's room.
- **Branches are separate.** Each branch is its own room and its own chain of versions.
- **Offline:** unsent work is written to IndexedDB **before** sending (`client/src/editor/outbox.js`), so it survives a tab reload. While the tab is offline nothing leaves it, so on reconnect the batch is built from the latest text: everything typed offline goes as one change per paragraph, and if it overlaps someone else's change the conflict keeps the final wording. A batch whose reply was lost (it may already be saved) is resent with the same `opId` and is not applied twice.
- **Own saves are never conflicts:** when a batch is confirmed, text typed since then builds on what that batch sent, not on the older version. Versions from others that arrive while a batch is on its way wait for its reply and are then merged (`syncEngine.test.js`).
- **Access removed while offline:** if access was removed, the server refuses the batch. The tab then shows *"Not saved — your access to this case was removed"* and keeps the text visible so it can be copied.

**Why not a CRDT (Yjs)?** A CRDT always merges, so two lawyers' different wordings of the same
clause would be silently interleaved. Legal text needs one person to choose instead. Checking
permissions on each change is also simpler when every change is one server transaction.

### 7.6 Versions, branches, review and merge (Task 4)

```
 revisions (fixed snapshots)                review_requests ── review_events (comments, state changes)
  id, document_id, branch_id, seq                │
  parent1_id ──▶ previous version                ├── merge_previews (base, left, right revision ids,
  parent2_id ──▶ other side of a merge           │     clause-by-clause items, decisions, combined text + hash)
  author_id, kind, note, content_json            │
  content_hash, idempotency_key                  ├── approvals (left, right, base revision ids,
                                                 │     combined_hash, approver, status valid|superseded|used)
 branches                                        │
  head_revision_id ──▶ current version           └── merges (result revision, approval_id UNIQUE, base used)
```

- **Full snapshots, not stored changes.** Every version stores the complete document (`content_json`) and a hash. Versions never change and open without replaying anything. Comparing and merging any two versions is direct, and restoring is just "copy this snapshot as a new version". The documents are small, so the space cost is negligible. Storing only the changes would save space but make every compare, restore and merge depend on replaying history correctly.
- **Working copy, then versions:** autosave (after a 1.5 s pause, at least every 5 s while typing) updates **one working copy per branch**, a `revisions` row with `working = true`. It does not add a version. The working copy is fixed, and never changes again, when:
  - someone clicks **Save version** or presses **Ctrl+S** (it becomes that version at once);
  - nobody has edited for 5 minutes, or it has been edited for 30 minutes (checked at the next save, so no timer can be missed in a restart);
  - something needs text that can't change: a comment, a citation, an AI request, an export, a branch, a review, a merge preview or a restore.

  The next autosave starts a new working copy. Because a merge preview fixes both drafts, an edit after approval always creates a new head, and the approval is superseded. The trade-off: intermediate autosaves can't be restored, only versions. Each version lists everyone whose edits it contains.
- **History:** "Save version" saves at once; the note is optional and can be added once, right after saving or later in the History. Saving again without changes adds nothing. Restoring creates a **new** version whose content equals the old one (draft 1 → draft 2 → draft 3 = draft 1). The working copy is listed first. Automatic versions are hidden unless asked. A branch starts at the version it was made from.
- **Shared starting version:** `findMergeBase()` walks both parent links back to the nearest common ancestor. If there are several equally near candidates (criss-cross history), the merge stops and explains why. Because a merge version has two parents, the *next* merge of the same branches finds the newer shared version, so old changes are not applied again. A review can't be requested when the target already has everything from the branch; the page shows "Already in the main draft" instead.
- **Clause-by-clause merge:** `computeMerge()` compares base, target and source per block, grouped under clause headings.
  - It combines changes that don't clash, follows moved clauses and keeps added ones.
  - It flags real conflicts: different edits, edited on one side but deleted on the other, or deleting a clause that has open comments.
  - Each decision records the chosen wording, the reason, who decided, and the open comments at that moment.
- **Approval is bound to exact content.**
  - An approval stores the target, source and base revision ids and the hash of the combined text.
  - Any head move on either branch marks valid approvals `superseded`, with the reason (`onBranchHeadMoved()`), and the preview becomes stale. So does changing a decision after approval.
  - `mergeWithApproval()` re-checks everything under lock. Old approvals stay in history.
- **All-or-nothing merge:** `mergeWithApproval()` locks both branches, then the review, then the approval (always in that order, to avoid deadlocks). In one transaction it:
  - writes the merged version with both parents;
  - moves the target branch;
  - marks the approval used;
  - sets the review to Merged;
  - records the merge, including the base used;
  - copies open comments over;
  - logs the activity.

  A repeated merge returns the first result.
- **Review states:** Draft → In review → Changes requested / Approved → Merged. Only partners with current case access can approve or merge. The exact approved text, or the merged version, can be exported as Word.

### 7.7 AI rewrite of selected text (Task 5)

Code: `server/src/ai/aiService.js` (states and checks), `demoProvider.js` (the demo service),
`context.js` (case instructions), `routes/ai.js`, `client/src/components/AiPanel.jsx`.

```
 ai_context_items (per case: title, text, source file + paragraph, version, deleted_at)
 ai_requests  case, branch, input revision, paragraph id + its text, selection + offsets,
              instruction, [instruction id + version used], service, state, current attempt
   └─ ai_attempts   attempt_no, attempt_token (UNIQUE), state, progress, replies received
        └─ ai_proposals  one per attempt (attempt_id UNIQUE), old/proposed text, status,
                         applied_revision_id (UNIQUE), undo_revision_id
 ai_feedback, ai_outbound_log (service, allowed?, counts only)
```

**States.** `queued → running (progress) → waiting for review → completed` (accepted, rejected
or not applied). Any time before the reply: `cancelled`. If the service errors: `failed`.
**Retry** adds a new attempt with a new token to the *same* request (same input version,
selection and instructions). The card shows every attempt and an event history.

**What happens between asking and deciding:**
1. **Asking** checks the current permission and that the selected words are in the *saved* version. It records the input version, the paragraph text and the versions of the chosen case instructions.
2. **Sending** goes through one gate. Only services in `AI_ALLOWED_SERVICES` may receive case data; anything else is refused with 403 and logged. Only the selected words, the instruction and the ticked instructions of *this* case are sent, never the rest of the draft.
3. **A reply** carries its attempt token and is used only if all of these hold:
   - it belongs to the request's current attempt (a late reply from attempt 1 after a retry is ignored);
   - the request is still running (a reply after cancel is ignored);
   - it is the first reply for that attempt (duplicates are ignored);
   - the person who asked still has access, checked fresh (otherwise the reply is discarded and not stored).
   An error reply marks the attempt failed with the message.
4. **Accepting** happens in one transaction with the branch locked, and re-checks:
   - the user's current edit permission on that branch;
   - that the paragraph still has exactly the text the request was made for;
   - that every case instruction used is unchanged and not deleted;
   - that the request wasn't cancelled.

   If all pass, it writes **one normal revision** on the request's branch (`kind 'ai'`, idempotency key per proposal). That goes through the same `insertRevision()` as a human edit, so comments follow, and approvals of the old head are superseded and need a fresh review. Accepting twice returns the same version. If a check fails, nothing is written, the proposal is marked *not applied* with the reason, and **Ask again on the current text** starts a fresh request.
5. **Undo** writes a new revision that puts the old words back, but only if nobody changed the paragraph since. Otherwise it explains and points to History. **Reject** writes nothing.

**Late replies (the delayed case): reject, not rebase.** I considered re-applying the old
suggestion onto the new text automatically, with a three-way merge as for live edits. I chose
not to, because the suggestion was written for words that no longer exist: merging it could
bring back wording the team had just rejected. The paragraph must still have its exact
original text. Edits elsewhere in the document do not make a proposal stale, because the
draft is edited all the time. A new version of the case instructions does.

**Demo mode** (`AI_MODE=demo`, service `demo-local`). The reply text is the prepared reply from
`sample_data/ai_cases.json` when the selection is its example sentence. Otherwise it is a few
generic plain-English rewrites ("shall not exceed" → "is limited to", "shall" → "must", …), and
numbers are never changed. How the reply is delivered is chosen per request, named after the
ai_cases ids:

| Demo behaviour | What the demo service does | What the app must (and does) do |
|---|---|---|
| NORMAL | progress 10/40/70%, then replies | proposal → accept makes one revision |
| DELAYED_RESULT | holds the reply until **Deliver** is pressed | sentence edited meanwhile → not applied, ask again |
| DUPLICATE_RESULT | replies twice | one proposal; accept twice → one revision |
| CANCELLED | holds the reply | cancel, then deliver → ignored |
| RETRY_OLD_REPLY | holds every attempt | cancel, retry, deliver attempt 1 → ignored; attempt 2 used |
| ACCESS_REMOVED | holds the reply | requester removed → reply discarded; accept → 404 |
| CONTEXT_REMOVED | holds the reply | instruction corrected/deleted → proposal out of date, not applied |
| FAILED | attempt 1 returns an error | clear failure, draft unchanged; retry works |

The behaviours only control *when and how often* a reply arrives. Every outcome in the right
column comes from the generic checks above. A demo **Deliver reply** button can send any
attempt's reply at any time, to reproduce late and out-of-order replies by hand. After a restart,
automatic attempts that were running are marked failed ("interrupted — press Retry"); held
replies can still be delivered. Connecting a real model is optional and not done: `external-api`
is listed only to show the allow-list blocking it.

### 7.8 Attribution and logs

`activity_log` records who did what, in which case, on which document, branch and version, for
uploads, downloads, previews, edits, versions, comments, corrections, member changes, reviews,
approvals, merges, AI requests, replies, decisions and case-instruction changes. It stores ids and counts, **never document or comment text**. The server
log (pino) prints only method, path without query string, status and error names; request
bodies, cookies and secrets are redacted.

### 7.9 Workspace Assistant

The round button at the bottom right opens a chat that finds documents, cases and clients,
opens pages, answers questions such as "who has access to this case?" and explains features.
It only reads. It is separate from the AI rewriting.

- **One message:** log-in check, limits, then the choice of ONE tool: a button names it, plain
  requests are read by fixed rules (`assistant/rules.js`), anything else goes to Gemini if it is
  on. The tool's arguments are checked (Zod), access is checked against the current rows, and
  the server writes the answer from the database.
- **The AI service never writes an answer.** It must return a tool call. Unknown tools, wrong
  arguments, errors or 8 seconds without a reply: the fixed rules answer instead.
- **Sent to Google when it is on:** the words typed now and earlier in this chat, the kind of page,
  and the shape of earlier answers ("document list, 8 rows"). Not sent: names from results, ids,
  emails, document or comment text. What people type can itself hold a name, and on Google's free
  plan typed text may be used to improve its products. The window says that Gemini is on.
- **Memory:** only in the open tab, cleared by New conversation, log-out, a change of person, or
  when access to a case is removed. The log holds the tool name, time and success, never words.
- **Limits:** 20 messages a minute per person, one at a time, 1,000 characters each.
- **It cannot:** search inside text (it offers the Search page), create cases, or say who a review
  is assigned to, because the app does not store that. "Waiting for you" means your role can do
  the next step.

To turn Gemini on, set `ASSISTANT_AI=gemini` and `GEMINI_API_KEY=...` in `.env` and restart.
`ASSISTANT_MODEL` changes the model (default `gemini-3.1-flash-lite`, which Google plans to retire on 7 May 2027; use `gemini-3.5-flash-lite` then).

## 8. Latency

**Method** (`server/scripts/measure-latency.js`):
- Arjun and Nisha log in and open live connections to the running app, both on the Sahyadri agreement's main branch.
- Arjun sends 20 edits, one after another.
- For each one, the time runs from just before sending until Nisha's connection receives the saved change.
- That covers the network, the access check, the MySQL transaction (the server broadcasts only after COMMIT) and the broadcast.
- Browser rendering adds a few milliseconds on top. The editor also shows the last measured time ("Last update from …").

**Result** (Windows 11 laptop, everything local, 20 samples):

| Path | Median | 95th percentile |
|---|---|---|
| Through the dev server (http://localhost:5173) | 27.0 ms | 31.8 ms |
| Direct to the API (http://localhost:4000) | 22.3 ms | 26.3 ms |

Run it with `npm run dev` in one terminal and `npm run measure:latency` in another (add
`BASE_URL=http://localhost:5173` to go through the dev server). It leaves the text unchanged,
but the edits stay in the history; run `npm run seed` afterwards.

### Delay and order cases that cannot happen in this design

- **Two batches from one tab arriving out of order.** The editor sends one batch at a time and waits for its reply before sending the next, so the server can never see them swapped. The tests delay and reorder batches **between users**, in both orders, instead (`offline.test.js`, `syncCore.test.js`).
- **Two batches for the same branch applied at the same time.** They queue on the branch row lock, so "both read the old text, both write" can't happen.
- **An older broadcast overwriting a newer one in another tab.** Each update carries its version number and a save counter within that version (`save_count`), and tabs ignore anything older than what they already have.
- **A merge partly visible to others.** Broadcasts are sent only after COMMIT, and a crash before COMMIT is rolled back.

## 9. Requirements checklist

| Requirement | Where | Test |
|---|---|---|
| Login, firms, clients, cases, invitations (single use, expiry) | `auth/sessions.js`, `routes/members.js` | `members.test.js` |
| Roles incl. who may branch, request review, approve, merge | `shared/constants.js` | `roles.test.js`, `merge.test.js` |
| Firm + case check on every read, change, search, preview, download, live subscription | `auth/access.js`, `socket.js` | `access.test.js`, `realtime.test.js` |
| Case view: documents, members, branches, reviews, activity | `routes/matters.js`, `pages/CasePage.jsx` | `access.test.js` |
| Upload, nested folders, move, rename, case search, preview, download, type/size checks | `routes/files.js` | `files.test.js` |
| Encrypted storage with protected keys | `files/crypto.js` | `files.test.js` |
| Role change / removal reaches open tabs and reconnecting users | `socket.js` `notifyAccessChanged()` | `members.test.js`, `realtime.test.js`, `offline.test.js` |
| No leaks via errors, search, caches | `auth/access.js`, `app.js` | `access.test.js` |
| Allowed reads before blocked reads (by id, preview, search) | — | `access.test.js` |
| Toolbar, autosave, Word import/export with Hindi, import report | `editor/`, `files/importDocx.js`, `exportDocx.js` | `documents.test.js`, `syncCore.test.js` |
| PDF preview, source beside the draft (sources | draft | comments, review table, history) | `SourcesPane.jsx`, `FilePreview.jsx`, `DocumentPage.jsx` | manual (DEMO_STEPS) |
| Comments on paragraph or passage, resolve/reopen, location through move/delete | `evidence/comments.js` | `comments.test.js` |
| Review table: values, corrections, conflicts, unknown; exact sentence; "Older version" / "Source unavailable" | `evidence/` | `findings.test.js` |
| Live edits, presence, Saved/Saving/Offline, branches separate | `realtime.js`, `editor/syncEngine.js` | `realtime.test.js` |
| Offline outbox, safe merge or both versions, access re-checked | `editor/outbox.js`, `editor/syncEngine.js`, `docs/liveEdit.js` | `offline.test.js`, `syncEngine.test.js` |
| Saved only after commit; restart; resend applied once | `docs/liveEdit.js` | `documents.test.js`, `restart.test.js` |
| Immutable versions, compare any two, restore as new, branch from version | `docs/history.js` | `history.test.js` |
| Autosaves share one working copy; when it becomes a version | `docs/revisions.js` | `workingCopy.test.js` |
| 3-way clause merge, moves, deletes with comments, decisions with reason and comments, stop when unclear | `docs/merge.js` | `merge.test.js` |
| Review states, partner-only approval, approval bound to both versions and text, stale rejection, history | `docs/review.js` | `merge.test.js` |
| Atomic merge, idempotent approve/merge, crash recovery, newer base on later merge, export | `docs/review.js` | `merge.test.js`, `restart.test.js` |
| Connected check steps 1–5 | — | `connected.test.js` |
| Attribution, no text in logs | `lib/activity.js`, `lib/logger.js` | `files.test.js`, `comments.test.js` |
| One selected-text rewrite, demo mode with prepared replies; records case, branch, input version, selection, context | `ai/aiService.js`, `ai/demoProvider.js` | `ai.test.js` |
| Old vs proposed text; accept (normal revision, same rules as a human edit), reject, undo | `ai/aiService.js`, `AiPanel.jsx` | `ai.test.js` |
| Queued / running / failed / waiting for review / completed / cancelled, progress, sources; cancel, retry, feedback | `ai/aiService.js`, `AiPanel.jsx` | `ai.test.js` |
| Case instructions with sources, correct / delete, kept per case | `ai/context.js` | `ai.test.js` |
| Only allowed services receive case data | `ai/aiService.js` (`checkOutbound`) | `ai.test.js` |
| Re-check permission, input version, selection, context, cancellation; late/duplicate replies; all 8 ai_cases | `ai/aiService.js` | `ai.test.js`, `connected.test.js` |
| Workspace Assistant: read-only tools, permissions, follow-ups, AI service faked | `assistant/`, `routes/assistant.js` | `assistant.test.js`, `assistantRules.test.js` |

## 10. Limitations

- **Downloaded files can't be taken back.** Removing someone blocks every new read and write at once, but a file they already downloaded or a page they already printed stays with them. The app can't erase it; only firm policy can.
- **Offline work lives in that browser only.** Unsent edits are kept in that browser's storage until they are sent. If the browser data is cleared first, they are gone. After access is removed they stay visible but can never be saved.
- **Conflicts are decided per paragraph.** Two edits to *different words* of one paragraph merge; anything overlapping becomes a conflict for a person to decide, even when a smarter merge might have been possible.
- **Word import/export keeps** headings, lists, numbering, bold, italic and the text, including Hindi. Tables, images, comments, tracked changes, fonts, margins and page breaks are not kept, and the import report lists them.
- **The review table only reads three fields** (effective date, liability cap, notice period), using fixed sentence patterns written for the supplied documents.
- **Local prototype only.** No HTTPS, no email sending (invitation codes are shown to the partner to pass on), no rate limiting except for the assistant (so also no limit on code guesses), a single server process, no file virus scanning.
- **The AI is a demo.** The replies are prepared or come from a few fixed rewrite rules, and no real model is connected. A late proposal is refused if its paragraph changed at all, even outside the selected words. Ask again makes a fresh one.
- **The assistant's built-in rules know common English questions only.** Unusual wording needs Gemini. Its limits per person are kept in the memory of one server.
- **Tested only on Windows 11** with Chrome and Edge.

## Assumptions

- **Invitations use a single-use code instead of a link.** The brief says "invitation links"; a code follows the same rules (it expires, works once, and only for the invited email). The invitee types it on the log-in page under **Use an invitation code**. A code keeps the secret out of URLs, browser history and request logs.
- **Kabir's invitation is already accepted in the starting data**, matching `seed_data.json`, which lists him as a member of the Sahyadri case. To show the invitation page, invite a new email.
- **The seed opens three editable drafts from the supplied Word files**: the Sahyadri agreement (file 01) and client instructions (file 03), and the Malabar supplier agreement (file 09) in its own case. The other supplied files are sources that are previewed and cited, not edited.

## Unfinished work

- File 07 is imported as a newer **source** version. It isn't merged automatically into an existing draft; a draft can be created from it.

## Libraries reused

| Area | Libraries |
|---|---|
| Server | express, helmet, cookie-parser, cors, zod (input validation), knex + mysql2, bcryptjs, socket.io, multer (uploads), file-type (content check), jszip (reading .docx), docx (writing .docx), pdfjs-dist (PDF text), node-diff3 (three-way merge), diff-match-patch (word differences), pino + pino-http (logs), dotenv |
| Client | react, react-dom, react-router-dom, @tanstack/react-query, TipTap (@tiptap/react, starter-kit, pm, extension-placeholder), socket.io-client, idb-keyval (IndexedDB), node-diff3, diff-match-patch |
| Tests and tools | vitest, supertest, socket.io-client, vite, @vitejs/plugin-react, concurrently |

Node's built-in `crypto` does the encryption and hashing.

## AI help

I used an AI coding assistant (Claude Code) while building this project: to plan the phases, write
and refactor code and tests, debug failures, and draft this README. I chose the stack and the
design, decided each feature's behaviour, and reviewed and tested the results myself. The app's
own AI feature does not call any AI service: it uses the prepared demo replies described in section 7.7.

## Packaging

```bash
npm run package
```

This writes `dist-zip/legal-workspace-source.zip` from the **last commit** (`git archive`). It
contains source, README, `.env.example`, `package.json` and `package-lock.json`, migrations,
seed data and tests. It excludes `node_modules`, `.env`, encrypted storage and builds, and the
script refuses to finish if any of those slipped in. To run it from the ZIP, unzip and follow
sections 2–3 above.
