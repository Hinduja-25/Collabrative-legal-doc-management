# Demo steps — checking every behaviour in the browser

Clear UI steps for each "Check this behaviour" item and for the connected check (page 12).
The same behaviours are covered by automated tests; the test file is named for each part.

**Before each scenario:** stop the app (`Ctrl+C`), run `npm run seed`, then `npm run dev`, and
open http://localhost:5173 and choose **Sign in** on the front page.

**Several users at once:** use one browser window per person (for example Chrome normal
window = Arjun, Chrome private window = Nisha, Edge = Maya). The log-in page has a **Log in**
button for each test user under **Test accounts**. To log out, click your name at the top right.

---

## Task 1 — Private firms and cases  (`access.test.js`, `files.test.js`, `members.test.js`)

**Allowed reads first**
1. Log in as **Maya** → *Restricted review* → **Files** → click `08_aravali_restricted_dispute.pdf` → the PDF preview opens. **Download** works.
2. Log out, log in as **Leena** → *Separate supplier matter* → **Files** → open `09_malabar_supplier_agreement.docx` → it opens.

**Blocked reads (by list, id, preview link and search)**
3. As **Leena**: *My cases* shows only her firm's case. Search `Sahyadri` or `liability` in the top bar → no Mehta & Rao results.
4. While logged in as Maya, copy the address of the 08 preview/download (or a Sahyadri document page). Log in as **Leena** (or **Nisha** for 08) and paste it → **"Case not found"** or **"Document not found"**, exactly as for an id that doesn't exist.
5. As **Nisha**, *My cases* has no *Restricted review*. Searching `Aravali` returns nothing.

**Files**
6. As **Arjun** → *Sahyadri* → **Files**: **Create folder** (also inside an open folder), **Upload file** (a PDF or DOCX), **Open** a folder, then a file to read it. **More ▾** on a file or folder → **Rename** / **Move to another folder**. Try uploading a `.txt` renamed to `.pdf` → refused: *"Only PDF and Word (.docx) files are accepted"*.
7. Search inside the case with *Search names and text* on the **Files** tab. The search box in the top bar looks through all your cases: case names, clients, documents, files and the text of the files.

**Members and live permission changes**
8. As **Maya** → *Sahyadri* → **Team**: under **Invite someone** type an email address (for example `tara@specialist.example`) → **Invite** → a code like `7KQ4-M2XP-9H3D` appears once (**Copy code**). Log out → **Use an invitation code** → enter the code → the case, role and expiry are shown → enter a name and password → **Accept invitation** → the case opens. Entering the same code again shows *This code was already used*. **Cancel invitation** next to a waiting invitation stops an unused code.
9. Keep **Nisha** open on the Sahyadri draft in another window. As Maya, in Nisha's row choose **Change role** → *Invited reviewer* → **Save** → Nisha's tab shows *"Your role in a case was changed…"* and turns read-only at once. Change it back to *Editor*.
10. As Maya, in Nisha's row choose **Remove access** → **Yes, remove** → Nisha's tab immediately shows *"Your access to a case was removed by a partner…"*, and nothing in the case opens for her any more.

## Task 2 — Editor tied to its sources  (`documents.test.js`, `comments.test.js`, `findings.test.js`)

1. As **Arjun** → *Sahyadri* → **Documents** → *Sahyadri acquisition agreement*. Open the **⋯** menu for the **import report** (what Word features were not imported).
2. Use the toolbar: style list (Title, Heading, Sub-heading, Normal text), bullet list, numbered list, **bold**, *italic*. The status shows **… Saving** and then **✔ Saved** (autosave).
3. **⋯** → **Download as Word** → open in Word: headings, lists, numbering, bold, italic are kept.
4. Hindi: open *Client instructions (English / Hindi)* → the Devanagari line is intact. Edit something, export, and reopen the .docx → the Hindi line is still exact.
5. The draft fills the page. **Sources** in the toolbar opens the case files on the left (pick any case document and its version; **Download** gives the unchanged file; **Add as document** makes a new, separate document from a Word file). The panel on the right has **Comments / Review table / References / AI / History**; the last toolbar button hides or shows it.
6. **Comments** (as **Kabir**, the invited reviewer):
   - Click in a paragraph → **Comment** → comment on the whole paragraph.
   - Select a few words → **Comment** → comment on just that passage.
   - **Mark as resolved** on a comment, then open **1 resolved** and choose **Open again**. The quoted words lead to the place in the draft; hold the mouse over the time to see the date and version.
7. **Review table** (on the document page, right-hand tab **Review table**): open **Source files**; 01 and 02 are ticked at the start:
   - Effective date: *15 June 2027* (01) vs *1 July 2027* (02, proposed) → **Different values — needs review**.
   - Liability cap: *INR 3,000,000* vs *INR 5,000,000* (proposed) → different values.
   - Notice period → **Unknown — not 0 days** (02 says *"No notice period has been agreed."*).
   - Click a citation → the exact sentence is highlighted in that exact file version. It opens in the **Sources** column beside the draft (*Cited sentence · v1*).
   - **Enter lawyer correction** → cap `INR 4,000,000` with a note → shown as **lawyer correction** (not an approval); the document values and their sources stay visible.
8. **References after moves, deletes and a new source version** (as Arjun, in the agreement):
   - Right-hand **Review table** → open **Drafts** → **Read values from current version** for the agreement draft. Kabir comments on the confidentiality paragraph.
   - Move the effective-date clause: click in it and press **↓** in the toolbar (twice, below the liability cap). **References** lists its value under *still match*, marked *The clause was moved*; **History → Compare two versions** shows the paragraph as *Moved*, not deleted and re-added.
   - Delete the commented confidentiality paragraph → the comment is kept under **Needs your attention**, marked *The paragraph was deleted*. It is not attached to other text.
   - Case **Files** → on `01_acquisition_agreement_v1.docx` (in the folder *Agreement drafts*) click **More ▾** → **Upload a newer version** and choose `sample_data/sources/07_acquisition_agreement_v2.docx`. **References** now lists the values from 01 under *to check*, marked *The file has a newer version* (**Older version** in the Review table), and **Open** still opens file 01. They are *not* redirected to 07.

## Task 3 — Real-time editing and recovery  (`realtime.test.js`, `offline.test.js`, `restart.test.js`)

1. **Arjun** and **Nisha** (two windows) open the same agreement on branch **main**. Each sees the other in the presence list, with the paragraph they are in.
2. Arjun types → Nisha sees it within a moment, and the status shows **✔ Saved** only after the server confirmed.
3. **Same sentence offline, both orders:**
   - Both open **⋯** and tick **Work offline**. It then also shows in the header, where it can be unticked.
   - Arjun changes the cap to `INR 4,000,000` and Nisha to `INR 5,000,000`, in the same sentence. Maya (third window, online) edits a different clause.
   - Untick **Work offline** for Arjun first, then Nisha. The first saved wording stays; Nisha sees **1 edit conflict on this draft** above the text. Nothing is lost.
   - **Decide** opens both wordings with the changed words marked. Pick **In the draft**, the other wording, or **Write new wording**, add a reason if you like, and confirm with the button.
   - Also try: Nisha deletes a paragraph offline while Arjun changes it. His change stays, and Nisha is asked whether to keep it or delete the paragraph.
   - Repeat after `npm run seed`, reconnecting Nisha first.
4. **Different words of the same sentence** offline (e.g. Arjun changes the date, Nisha the amount in another part) → combined automatically.
5. **Unsent work survives a reload:** **⋯** → tick **Work offline**, type, reload the tab → the text is still there and is sent when you untick.
6. **Restart:** after **✔ Saved**, stop the server (`Ctrl+C`) and run `npm run dev` again → the edit is there. The "lost reply + retry" case is covered by `restart.test.js` and `documents.test.js`: the same batch id is saved once.
7. **Access removed while offline:** Nisha ticks **⋯** → **Work offline** and types. Maya removes Nisha (Team tab). Nisha unticks **Work offline** → *"Not saved. Your access to this case was removed."*, her text stays visible, and nothing is saved.
8. **Latency:** `npm run measure:latency` (with `npm run dev` running) prints median and p95 edit-to-display time.

## Task 4 — Revisions, review and merge  (`history.test.js`, `workingCopy.test.js`, `merge.test.js`, `restart.test.js`)

1. **Versions:**
   - As Arjun, change a word → **Save version** (or **Ctrl+S**) → *Version saved* appears at the bottom. The note is optional: **Add a note** ("draft 1"). Change the cap, save again and add the note "draft 2". Without a note the version is called *Saved version*, and **More → Add a note** in **History** adds one later.
   - Press **Ctrl+S** again without changing anything → *Nothing new to save*; no extra version is made.
   - **Working copy:** type a few small changes with pauses, also as Nisha. The top bar shows **✔ Saved** (on wide screens also *Not saved as a version yet*), and **History** says *The latest changes are safe, but not in this list yet*; **Show automatic versions and other drafts too** shows one row naming both editors. **Save version** (or **Ctrl+S**) turns that row into v4; the next edit starts v5.
   - It also becomes a version by itself after 5 minutes without edits, after 30 minutes of editing, or when someone comments, exports, branches, asks the AI or prepares a merge. **Show automatic versions and other drafts too** in **History** lists these.
   - Right-hand **History** → **More** → **Bring back this version** on draft 1 → **Yes, bring it back** → draft 3 has draft 1's text. Drafts 1 and 2 are unchanged.
2. **Compare:** in **History** choose **Compare two versions**, tick any two → **Compare** (for versions of two drafts, first choose **Show automatic versions and other drafts too**) → changed words, moved, added and removed paragraphs.
3. **Branches:**
   - In **History** on the saved version → **More** → **New branch from here** (`arjun-cap`). As Nisha, also branch from the same version (`nisha-cap`).
   - Shortcut: **+ New branch** at the top branches from the text on screen, including working copy edits, and opens the new branch.
   - Pick each branch under **Draft** at the top. Arjun sets the cap to 4,000,000, Nisha to 5,000,000. **Main draft** is unchanged.
4. **Review:**
   - On Nisha's branch → **Request review** → **Main draft**, say what you changed → **Request review** → the review page opens.
   - Kabir adds a review comment, or **Ask for changes** (then an editor chooses **Send for review again**).
   - The box at the top always says what happens next and who has to do it.
5. **Compare the drafts:**
   - **Compare the drafts** → **What changes** lists each changed clause. **Approvals and versions** shows the **shared starting version** used.
   - Non-conflicting changes are combined. The cap shows both wordings with **Decision needed**, and Kabir's open comments.
   - Pick one of the wordings, or **Write new wording**, add a reason if you like, then **Use this wording**. The heading counts them (*1 of 1 decided*), and **Whole document** shows the text as it will be after the merge.
   - Changes that are already in the main draft are folded under **Already in the main draft**.
6. **Approval:** as **Maya** → **Approve the changes** (only partners see it; editors can't).
7. **Change after approval:** as Nisha, edit her branch again → the review page says **The drafts have changed** and that the approval no longer counts. The merge button is gone, and the old approval stays under **Approvals and versions** with the reason.
8. **Fresh approval:** **Compare again** → decide the conflict again → Maya approves → **Merge into the main draft** → **Yes, merge**. The merged version records both drafts (in History, **More** says *made from version … and version …*).
9. **Export:** on the review page, **Download as Word** exports exactly that version.
10. **Later merge:** branch again from the new main, change something, review, compare → the *shared starting version used* is the newer one, so old changes are not offered again.
11. **Crash in the middle of a merge:** covered by `npm run test:connected` (step 5) and `restart.test.js`. The server is started with `FAIL_MERGE_AT=after_head` and dies inside the merge transaction. After restart the review is still *Approved*, main is unchanged, and merging again works once.

## Task 5 — AI rewrite with prepared replies  (`ai.test.js`)

Demo mode needs no model and no API key. The replies are prepared, but every check before a
reply may change a draft is real and does not depend on the reply. Each request card has a
**Demo tools** link: it delivers a reply for any attempt, at any time, any
number of times, so you can make replies late, duplicate or out of order.

**How to ask:** as **Arjun**, open the Sahyadri agreement and wait for **✔ Saved**. Select words
inside one paragraph and press **Rewrite with AI**. The right-hand **AI** tab opens with:
- the selected words and the instruction;
- **Case instructions**, folded, with a tick box for each;
- **AI service and demo tools**, folded: the service (`external-api` is shown as not allowed) and
  **How the demo replies**, one entry per case in `ai_cases.json`.

Then press **Ask for a suggestion** (called *Send* below).

1. **NORMAL:** select *"Each party shall protect confidential transaction information"* → Send.
   - The card says **The AI is working** with a progress bar, then **Needs your decision**.
   - The card shows the wording **Now** and **Suggested** (*must protect*). **Details** lists the sources: the draft paragraph, the version, and the case instructions with their file and paragraph. Clicking a source opens it in the Sources column.
   - **Accept** → **Accepted**, saved as a new version. The draft changes for everyone, and **History** shows *AI suggestion accepted*.
   - **Undo** → a new version puts the old words back.
   - **Reject** on another suggestion changes nothing. **Details → Was this helpful?** records feedback.
   - The ai_cases example sentence (*"The Seller's aggregate liability … shall not exceed INR 3,000,000."*) gets its prepared reply.
2. **DELAYED_RESULT:** select *"This agreement takes effect on 15 June 2027."*, choose **DELAYED_RESULT** → Send.
   - The card stops at **Waiting for the AI service to reply**, with **Demo tools** open.
   - Now change *15 June* to *1 July* in the draft yourself and wait for **✔ Saved**.
   - Press **Send the reply for try 1**. The suggestion is marked **Out of date** (*the paragraph changed after this request*). **Demo tools → Try to accept anyway** is refused by the server, and your newer text stays.
   - **Ask again** makes a fresh proposal from the new version.
3. **DUPLICATE_RESULT:** the same reply arrives twice. There is still one proposal, and **Details** says *"arrived again — ignored"*. Deliver it again by hand, or press Accept in two windows: one version is created.
4. **CANCELLED:** choose **CANCELLED** → Send → **Cancel** → **Demo tools → Send the reply for try 1** → *"The reply came after the request was cancelled and was ignored."*
5. **RETRY_OLD_REPLY:** choose **RETRY_OLD_REPLY** → Send → **Cancel** → **Try again** (try 2 starts).
   - Send the reply for **try 1** → *"A late reply from an earlier try was ignored"*.
   - Send the reply for **try 2** → its suggestion is used.
6. **ACCESS_REMOVED:** as **Nisha**, choose **ACCESS_REMOVED** → Send.
   - As **Maya**, remove Nisha (Team tab).
   - Maya opens the same draft's **AI** tab and delivers the reply → *"The reply was thrown away: the person who asked no longer has access to this case"*. Nothing is stored and the draft is unchanged.
   - A proposal Nisha had ready before she was removed can't be accepted by her (her tab is locked out). The server re-checks access on accept.
7. **CONTEXT_REMOVED:** tick the case instruction *"Requested amendment: liability cap"*, choose **CONTEXT_REMOVED** → Send.
   - While it waits, **Correct** or **Delete** that instruction under **Case instructions for the AI**.
   - Deliver → the proposal is **Out of date** (*the case instruction … was corrected / deleted after this request*). In **Details** the source shows *Corrected since* or *Deleted since*, and accept is refused.
8. **FAILED:** choose **FAILED** → Send → the card shows **Did not work** with a clear message, and the draft is unchanged. **Try again** → try 2 works.
9. **Services:** choose service **external-api** → Send → refused: *"The service … is not allowed to receive case information"*. Only services in `AI_ALLOWED_SERVICES` may receive case data, and only the selected words, the instruction and the ticked case instructions are sent.
10. **Case instructions** are kept per case. Leena (Malabar) sees only her case's instruction. **Correct** raises the version; **Delete** removes it from new requests.
11. **Roles:** Kabir (invited reviewer) can read the AI tab but has no **Rewrite with AI**, Accept or Undo. Leena gets "Not found" for everything in the Sahyadri case.
12. **Restart:** an automatic request that was running when the server stopped is shown as **Did not work** (*interrupted by a server restart*), and **Try again** works. Held replies can still be delivered after a restart.

## Connected check (page 12) — one sequence

Automated: **`npm run test:connected`** (`server/tests/connected.test.js`). By hand, after `npm run seed`:

| Step | Do this |
|---|---|
| 1. Repository and editing | Task 3 steps 1–2 on the Sahyadri agreement (Arjun + Nisha, presence, Saved). Then Task 1 steps 3–4 for Leena. |
| 2. Separate drafts | Task 4 steps 1 and 3 (save version, two branches, cap 4,000,000 vs 5,000,000). Kabir comments on Nisha's cap (Task 2 step 6). References panel still valid. |
| 3. Review and merge | Task 4 steps 4–8 (conflict decided, Maya approves, Nisha changes her branch, old approval rejected, fresh preview, fresh approval, merge). |
| 4. Late work and access | Task 5 step 2 (AI reply arrives after its sentence was edited and saved: not applied). Then Task 3 step 7 (Nisha offline with an unsent edit, removed, reconnects: not saved). |
| 5. Recovery | Stop and restart the server: History, Comments and the review's approvals reopen. Interrupted merge: `npm run test:connected`. |
