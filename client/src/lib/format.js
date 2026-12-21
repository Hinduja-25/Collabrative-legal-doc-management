export const fmtDate = (d) => (d ? new Date(d).toLocaleString() : '');
export const fmtSize = (n) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export const ROLE_LABEL = {
  partner: 'Partner',
  editor: 'Editor',
  invited_reviewer: 'Invited reviewer',
};

export const can = (permissions, action) => Array.isArray(permissions) && permissions.includes(action);

export const blockText = (b) => (b?.runs || []).map((r) => r.text).join('');
