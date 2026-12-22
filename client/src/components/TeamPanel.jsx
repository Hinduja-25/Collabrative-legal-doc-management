import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { ROLE_LABEL, can, fmtDate } from '../lib/format.js';
import { Avatar } from './AppChrome.jsx';

const ROLES = ['partner', 'editor', 'invited_reviewer'];

export default function TeamPanel({ ctx }) {
  const qc = useQueryClient();
  const manage = can(ctx.permissions, 'manage_members');
  const members = useQuery({ queryKey: ['members', ctx.matterId], queryFn: () => api.get(`/matters/${ctx.matterId}/members`) });
  const invites = useQuery({
    queryKey: ['invites', ctx.matterId],
    queryFn: () => api.get(`/matters/${ctx.matterId}/invitations`),
    enabled: manage,
  });
  const [error, setError] = useState('');
  const [form, setForm] = useState({ email: '', name: '', role: 'invited_reviewer', expiresInHours: 72 });
  const [created, setCreated] = useState(null); // { code, email, expiresAt }, shown once
  const [copied, setCopied] = useState(false);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['members', ctx.matterId] });
    qc.invalidateQueries({ queryKey: ['invites', ctx.matterId] });
    qc.invalidateQueries({ queryKey: ['overview', ctx.matterId] });
  };
  async function act(fn) {
    setError('');
    try {
      await fn();
      refresh();
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <div className="two-col">
      <section className="card">
        <div className="card-head"><h2>Team members</h2><span className="count">{members.data?.members.length ?? ''}</span></div>
        <table className="table team-table">
          <thead><tr><th>Name</th><th>Role</th>{manage && <th />}</tr></thead>
          <tbody>
            {members.data?.members.map((m) => (
              <tr key={m.id}>
                <td>
                  <div className="member-cell">
                    <Avatar name={m.name} small={false} />
                    <div>{m.name}<br /><small className="muted">{m.email}{m.firm_kind === 'guest' ? ' · guest of the firm' : ''}</small></div>
                  </div>
                </td>
                <td>
                  {manage ? (
                    <select value={m.role} onChange={(e) => act(() => api.patch(`/matters/${ctx.matterId}/members/${m.id}`, { role: e.target.value }))}>
                      {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                    </select>
                  ) : ROLE_LABEL[m.role]}
                </td>
                {manage && (
                  <td>
                    <button
                      className="btn small danger"
                      onClick={() => window.confirm(`Remove ${m.name} from this case? Their open tabs lose access immediately.`) &&
                        act(() => api.del(`/matters/${ctx.matterId}/members/${m.id}`))}
                    >Remove</button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {error && <p className="error">{error}</p>}
        <details>
          <summary>What can each role do?</summary>
          <ul>
            <li><strong>Partner</strong>: everything, including approving and merging reviewed drafts, managing the team and invitations.</li>
            <li><strong>Editor</strong>: edit drafts, upload and organise files, create branches, request review, prepare merge previews, use AI suggestions. Cannot approve or merge.</li>
            <li><strong>Invited reviewer</strong>: read, comment (and resolve/reopen comments), review and request changes. Cannot edit, upload or branch.</li>
          </ul>
        </details>
      </section>
      {manage && (
        <section className="card">
          <div className="card-head"><h2>Invite someone</h2></div>
          <p className="muted small">Creates a single-use invitation code for one email address.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              act(async () => {
                const res = await api.post(`/matters/${ctx.matterId}/invitations`, { ...form, expiresInHours: Number(form.expiresInHours) });
                setCreated({ code: res.code, email: form.email.trim().toLowerCase(), expiresAt: res.expiresAt });
                setCopied(false);
              });
            }}
          >
            <label>Email<input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></label>
            <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label>Role
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
              </select>
            </label>
            <label>Expires after (hours)<input type="number" min="1" max="720" value={form.expiresInHours} onChange={(e) => setForm({ ...form, expiresInHours: e.target.value })} /></label>
            <button className="btn primary">Create invitation code</button>
          </form>
          {created && (
            <div className="invite-code-box" role="status">
              <div className="muted small">Invitation code for {created.email}</div>
              <div className="row">
                <code className="invite-code">{created.code}</code>
                <button
                  type="button"
                  className="btn small"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(created.code);
                      setCopied(true);
                    } catch {
                      setCopied(false);
                    }
                  }}
                >{copied ? 'Copied ✓' : 'Copy'}</button>
              </div>
              <p className="small">
                Give this code to the invitee. They open the log-in page and choose <strong>Use an invitation code</strong>.
                It is shown only once, works once, and expires {fmtDate(created.expiresAt)}.
              </p>
            </div>
          )}
          <h3 className="section-label">Invitations</h3>
          <ul className="plain">
            {invites.data?.invitations.map((i) => {
              const state = i.revoked_at ? 'revoked' : i.used_at ? 'used' : new Date(i.expires_at) < new Date() ? 'expired' : 'open';
              return (
                <li key={i.id}>
                  {i.email} — {ROLE_LABEL[i.role]} · <span className={`badge ${state === 'open' ? 'ok' : ''}`}>{state}</span>{' '}
                  <small className="muted">expires {fmtDate(i.expires_at)}</small>{' '}
                  {state === 'open' && <button className="btn small" onClick={() => act(() => api.post(`/invitations/${i.id}/revoke`))}>Revoke</button>}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
