// For example “29 December 2026 at 17:25”.
export const fmtDate = (d) => (d ? new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

// "5 min ago" for recent times, the date otherwise.
export function ago(d) {
  if (!d) return '';
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return new Date(d).toLocaleDateString();
}

// For example “29 December 2026”.
export const fmtDay = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '');

// The heading of a day in a list.
export function dayLabel(d) {
  const day = new Date(d);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (day.toDateString() === today.toDateString()) return 'Today';
  if (day.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return day.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

// The document's own draft is stored as “main”.
export const draftName = (name) => (name === 'main' ? 'Main draft' : name);

// Does a case contain every word that was typed?
export function caseMatches(m, typed) {
  const text = `${m.name} ${m.ext_ref} ${m.client_name} ${m.firm_name}`.toLowerCase();
  return typed.toLowerCase().split(/\s+/).every((w) => text.includes(w));
}

export const fmtSize = (n) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// Least access first: the safest choice is the first one offered.
export const ROLES = [
  { id: 'invited_reviewer', label: 'Invited reviewer', help: 'Can read everything, comment and ask for changes. Cannot edit documents.' },
  { id: 'editor', label: 'Editor', help: 'Can read, comment, edit documents, upload files and ask for a review. Cannot approve.' },
  { id: 'partner', label: 'Partner', help: 'Can do everything, including approving documents and choosing who is on the team.' },
];
export const roleOf = (id) => ROLES.find((r) => r.id === id) || { label: id };
export const ROLE_LABEL = Object.fromEntries(ROLES.map((r) => [r.id, r.label]));

// For example “31 December, 12:24”.
export const fmtUntil = (d) => new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

export const can = (permissions, action) => Array.isArray(permissions) && permissions.includes(action);

export const blockText = (b) => (b?.runs || []).map((r) => r.text).join('');
