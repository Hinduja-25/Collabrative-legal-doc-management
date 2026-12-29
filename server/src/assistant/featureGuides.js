// What the assistant can explain. Only features that exist, with the button names
// people see. When a screen changes, change its guide here too.
//   words   what people call it (used by the built-in rules)
//   action  the permission the feature needs (shared/constants.js), if any
//   go      the page that opens; pages inside a case use the current or last case
import { ACTIONS as A } from '@legal-ws/shared';

export const GUIDES = {
  find_document: {
    title: 'Find a document', words: /\b(find|search|look for)\b/,
    about: 'Search looks at case names, file names, document names and the text inside files.',
    steps: ['Type in the search box at the top of any page and press Enter.', 'Or ask me, for example “PDFs uploaded yesterday”. I look at names only, not at the text inside.'],
    go: 'search',
  },
  create_case: {
    title: 'Create a case', words: /\b(case|matter|client|workspace|firm)s?\b/, verbs: /\b(create|new|add|open a|start|make|delete|rename)\b/,
    about: 'Cases and clients cannot be created, renamed or deleted in the app. They are set up for your firm by the person who runs the system. You join a case when a partner invites you.',
    steps: [], go: 'my_cases',
  },
  invite_member: {
    title: 'Invite someone to a case', words: /\b(invit\w*|add (a |an |another |new )?(lawyer|member|person|colleague|reviewer|partner|editor|someone)|member|colleague)\b/, action: A.MANAGE_MEMBERS,
    about: 'A partner of the case can invite people.',
    steps: ['Open the case and choose Team.', 'Under “Invite someone”, enter the email address and choose the role.', 'Choose Invite. A code is shown once.', 'Give the code to that person. They choose “Use an invitation code” on the log-in page to join.'],
    go: 'case_team',
  },
  change_role: {
    title: 'Change a role or remove access', words: /\b(change|remove|revoke)\b.*\b(role|access|member|permission|someone|person)|\bpermissions?\b/, action: A.MANAGE_MEMBERS,
    about: 'A partner of the case can do this. It takes effect at once.',
    steps: ['Open the case and choose Team.', 'Beside the person, choose “Change role” or “Remove access”.', 'Confirm. A case always keeps at least one partner.'],
    go: 'case_team',
  },
  roles: {
    title: 'What each role can do', words: /\broles?\b/,
    about: 'Your role can be different in each case. Partner: everything, including approving, merging and managing the team. Editor: edit, upload, comment, create branches and ask for a review, but not approve. Invited reviewer: read, comment and ask for changes.',
    steps: [], go: 'case_team',
  },
  upload_file: {
    title: 'Upload a file', words: /\b(upload|import|add)\b/, action: A.UPLOAD,
    about: 'PDF and Word files can be added to a case. The original is never changed.',
    steps: ['Open the case and choose Files.', 'Choose “Upload file”, or drop a file on the list.', 'Choose the folder and choose Upload.', 'For a newer version of a file, use “Upload a newer version” in its More menu.'],
    go: 'case_files',
  },
  organise_files: {
    title: 'Folders, renaming and archiving', words: /\b(folder|rename|move|archive|organi[sz]e|delete a file|delete file)s?\b/, action: A.MANAGE_FILES,
    about: 'Files are archived, not deleted.',
    steps: ['Open the case and choose Files.', 'Choose “Create folder” for a new folder.', 'Use the More menu beside a file to rename, move or archive it.'],
    go: 'case_files',
  },
  add_document: {
    title: 'Start a document you can edit', words: /\b(create|new|add|start|make|write)\b.*\b(document|draft|doc)\b/, action: A.EDIT,
    about: 'A document always starts from a Word file that is in the case. A blank document is not possible.',
    steps: ['Upload the Word file under Files if it is not there yet.', 'Open the case’s Documents and choose “Add document”.', 'Choose the Word file, check the name and choose “Add document”.'],
    go: 'case_documents',
  },
  save_version: {
    title: 'Save a version', words: /\bsav(e|ing)\b|\bversion\b/, action: A.EDIT,
    about: 'Typing is saved by itself. A version is a point in the History that you can go back to.',
    steps: ['Open the document.', 'Choose “Save version” at the top, or press Ctrl+S.', 'If you like, add a note in the message that appears.'],
    go: 'document',
  },
  create_branch: {
    title: 'Create a branch', words: /\bbranch(es)?\b/, action: A.CREATE_BRANCH,
    about: 'A branch is a separate draft of the same document. Changes there do not touch the other drafts until they are merged.',
    steps: ['Open the document.', 'Choose “+ New branch” beside the name of the draft.', 'Give the branch a name and choose “Create branch”.'],
    go: 'document',
  },
  branch_vs_version: {
    title: 'The difference between a branch and a version', words: /\bbranch\b.*\bversion\b|\bversion\b.*\bbranch\b/,
    about: 'A version is a saved moment of one draft: you look back at it or bring it back. A branch is a separate draft that people keep editing side by side with the main draft. Each branch has its own versions, and its changes reach the main draft through a review and a merge.',
    steps: [], go: 'history',
  },
  request_review: {
    title: 'Ask for a review', words: /\b(request|ask for|start|send|submit|create|get)\b.*\b(review|approval)|\breviews?\b/, action: A.REQUEST_REVIEW,
    about: 'A review asks a partner to check the changes of one draft before they go into another. No single person is assigned: any partner of the case can approve.',
    steps: ['Open the draft with your changes.', 'Choose “Request review”.', 'Say what you changed and choose “Request review”.', 'It then appears under Review requests in the case.'],
    go: 'case_reviews',
  },
  approve_review: {
    title: 'Approve a review or ask for changes', words: /\b(approv\w*|reject\w*|ask for changes)\b/, action: A.APPROVE,
    about: 'Only a partner of the case can approve. There is no “reject”: use “Ask for changes”.',
    steps: ['Open the review under Review requests.', 'Read the changes. If the drafts were not compared yet, an editor or partner chooses “Compare the drafts”.', 'Choose “Approve the changes”, or “Ask for changes” and say what is needed.'],
    go: 'case_reviews',
  },
  merge_branch: {
    title: 'Merge a branch', words: /\bmerg(e|es|ing)\b/, action: A.MERGE,
    about: 'Merging puts the approved changes of one draft into another. It needs an approval first, and a partner does it.',
    steps: ['Ask for a review of the branch.', 'Open the review and choose “Compare the drafts”. If both drafts changed the same words, choose the wording to use.', 'A partner chooses “Approve the changes”.', 'The partner chooses “Merge into …” and confirms.'],
    go: 'case_reviews',
  },
  resolve_conflicts: {
    title: 'Resolve conflicts', words: /\bconflicts?\b/, action: A.EDIT,
    about: 'A conflict means two people changed the same words. Both wordings are kept until an editor or partner decides.',
    steps: ['For edits in one draft: open the document and choose “Decide” in the line above the text.', 'For two drafts in a review: open the review and find “Decision needed”.', 'Keep one wording or write a new one.'],
    go: 'case_reviews',
  },
  restore_version: {
    title: 'Bring back an earlier version', words: /\b(restor\w*|bring back|undo|roll ?back|revert|earlier version|old version|previous version)\b/, action: A.EDIT,
    about: 'The draft goes back to the text of that version. Nothing is lost: the text you have now is kept in the History too.',
    steps: ['Open the document and its History panel.', 'Find the version and choose More.', 'Choose “Bring back this version” and confirm.'],
    go: 'history',
  },
  compare_versions: {
    title: 'Compare versions', words: /\bcompar\w*\b|\bwhat changed\b/,
    about: 'You can see the words that changed between two versions.',
    steps: ['Open the document and its History panel.', 'Choose “Compare two versions”.', 'Tick two versions and choose Compare.'],
    go: 'history',
  },
  comments: {
    title: 'Comment on a document', words: /\bcomment\w*\b/, action: A.COMMENT,
    about: 'Comments stay with their paragraph, also when the text moves.',
    steps: ['Open the document and select some words.', 'Choose Comment in the toolbar.', 'Write the comment and choose “Add comment”. Others can reply or choose “Mark as resolved”.'],
    go: 'comments',
  },
  ai_rewrite: {
    title: 'Rewrite with AI', words: /\b(ai|rewrit\w*)\b/, action: A.AI_REQUEST,
    about: 'AI rewriting suggests other words for a passage. Nothing changes until someone accepts the suggestion. It is separate from me: I cannot write or change text.',
    steps: ['Open the document and select the words.', 'Choose “Rewrite with AI” in the toolbar.', 'Say what to do and choose “Ask for a suggestion”.', 'Read the suggestion, then accept or reject it.'],
    go: 'ai',
  },
  review_table: {
    title: 'The review table', words: /\b(review table|table|liability cap|notice period|effective date)\b/,
    about: 'It shows the effective date, liability cap and notice period found in the case files and drafts, each with the sentence it came from.',
    steps: ['Open a document and choose “Review table” in the side panel.', 'Choose a value to see where it comes from.', 'An editor or partner can choose “Enter lawyer correction”.'],
    go: 'review_table',
  },
  download: {
    title: 'Download', words: /\b(download|export)\w*\b/,
    about: 'Files download as the original. Drafts download as a new Word file.',
    steps: ['For a file: open Files in the case, choose More beside the file, then Download.', 'For a draft: open the document, open the ⋯ menu at the top and choose “Download as Word”.'],
    go: 'case_files',
  },
  offline: {
    title: 'Working without internet', words: /\boffline|internet|connection\b/,
    about: 'If the connection drops while a document is open, you can keep typing. The changes stay in your browser and are sent when you are connected again. If someone changed the same words, both wordings are kept for a decision.',
    steps: [], go: 'document',
  },
};

// The more special names come first, so “branch vs version” is not taken for “version”.
const ORDER = ['branch_vs_version', 'review_table', 'ai_rewrite', 'resolve_conflicts', 'merge_branch', 'restore_version', 'compare_versions', 'approve_review', 'change_role', 'invite_member',
  'request_review', 'organise_files', 'comments', 'create_branch', 'add_document', 'create_case', 'upload_file', 'save_version', 'download', 'offline', 'roles', 'find_document'];

/** The guide a sentence is about, or null. */
export function guideFor(text) {
  return ORDER.find((id) => GUIDES[id].words.test(text) && (!GUIDES[id].verbs || GUIDES[id].verbs.test(text))) || null;
}
