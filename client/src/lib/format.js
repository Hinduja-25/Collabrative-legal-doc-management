export const fmtDate = (d) => (d ? new Date(d).toLocaleString() : '');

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

export const fmtSize = (n) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export const ROLE_LABEL = {
  partner: 'Partner',
  editor: 'Editor',
  invited_reviewer: 'Invited reviewer',
};

export const can = (permissions, action) => Array.isArray(permissions) && permissions.includes(action);

export const blockText = (b) => (b?.runs || []).map((r) => r.text).join('');
