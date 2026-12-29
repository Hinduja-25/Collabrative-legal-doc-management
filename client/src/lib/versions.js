// What to call a version of a draft. A saved version is called by its note.
const WHAT = {
  import: 'Imported from Word',
  source_import: 'Imported from a file',
  restore: 'Brought back an earlier version',
  merge: 'Merged a draft',
  ai: 'AI suggestion accepted',
  ai_undo: 'AI suggestion undone',
  edit: 'Automatic version',
};
export const versionName = (v) => (v.working ? 'Changes not saved as a version yet' : WHAT[v.kind] || v.note || 'Saved version');

// A note that is not already the name: the imported file, or why it was brought back.
export const versionNote = (v) => (WHAT[v.kind] && !/^Restored the text of version \d+$/.test(v.note || '') ? v.note?.replace(/^Imported from /, '') : null) || null;
