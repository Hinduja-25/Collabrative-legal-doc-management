# Video plan (3–4 minutes)

Talking points, not a script to read: explain in your own words.

**Set up before recording**
- `npm run seed`, then `npm run dev`.
- Window A, Chrome: Arjun. Window B, Chrome private window: Nisha. Window C, Edge: Maya.
- Prepare a short `.txt` renamed to `.pdf` if you want to show the upload check.
- In Arjun's window, open *Sahyadri acquisition agreement*. In Nisha's, open the same document.

| Time | Show | Say (key points) |
|---|---|---|
| 0:00–0:15 | Login page | React + Express + MySQL. Five test users from the seed data. Everything runs locally; `npm run seed` resets it. |
| 0:15–0:45 | **Private cases.** Maya: *Restricted review* → open the 08 PDF. Leena: her one case; search "Sahyadri" → nothing. Paste a Sahyadri document link as Leena → "Not found". | Every request goes through one check, `requireCaseAccess()`, which reads current membership from the database each time. A denied file looks exactly like a missing one, so nothing leaks. Files are encrypted on disk. |
| 0:45–1:25 | **Editing + sources + comments.** Arjun: toolbar (heading, list, bold), **✔ Saved**. Side panel **Source**. **Review table**: 15 June vs 1 July, notice "Unknown — not 0 days"; click a citation → sentence highlighted. Kabir (or Arjun): comment on selected words. | Documents are blocks with stable ids, so comments and citations follow paragraphs. Values cite the exact file version and sentence. A lawyer correction is labelled as a correction, never as an approval. |
| 1:25–2:05 | **Two users live.** Arjun and Nisha side by side: presence, typing appears in the other window. Then both tick **Work offline** and edit the same cap sentence; reconnect → conflict panel with both texts → choose one with a reason. | "Saved" only after the database commit. Edits are paragraph operations with a word-level three-way merge: different words combine, overlapping words become a conflict, so no lawyer's wording is silently lost. Unsent edits are kept in the browser (IndexedDB) and resent once. |
| 2:05–3:05 | **Branches, review, approval, merge.** History: version + two branches (cap 4M vs 5M). Request review → **Prepare merge preview** → "Shared starting version used", cap conflict → decide with reason. Maya approves. Nisha edits her branch → approval **superseded**. Fresh preview → approve → **Merge** → History shows two parents. | Versions are immutable full snapshots. The shared starting version is the nearest common ancestor. An approval is tied to both branch versions and a hash of the combined text; any change makes it invalid. The merge is one MySQL transaction: everything or nothing. |
| 3:05–3:30 | **One problem handled safely.** Either Nisha offline with an unsent edit while Maya removes her → reconnect → "Not saved — your access … was removed", text still visible. Or the merge crash test: `npm run test:connected`. | The old login can't save anything: the backend re-checks access on every edit, including resends. The tab keeps her text so it can be copied, but it is never saved. |
| 3:30–3:50 | Terminal: `npm test` result (14 files, 130 checks) | Each "check this behaviour" item is an automated test, several against a real restarted server. |
| 3:50–4:00 | — | **Unfinished:** Task 5 (AI rewrite with prepared replies) is not built yet. Tables and permissions are in place. Mention anything else you chose not to finish. |

The assignment also asks the video to show *"An AI suggestion and how a user accepts or rejects
it"*. That can't be shown until Task 5 is built, so say so explicitly.
