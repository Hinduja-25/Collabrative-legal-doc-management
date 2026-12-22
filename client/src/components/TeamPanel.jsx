import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { ROLE_LABEL, can, fmtDate } from '../lib/format.js';
import { Avatar } from './AppChrome.jsx';
import { useAuth } from '../lib/auth.jsx';

const ROLES = ['partner', 'editor', 'invited_reviewer'];

export default function TeamPanel({ ctx }) {
  const qc = useQueryClient();
  const manage = can(ctx.permissions, 'manage_members');
  const { user } = useAuth();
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

  const list = members.data?.members || [];
  const roleCounts = ROLES.map((r) => [r, list.filter((m) => m.role === r).length]).filter(([, n]) => n);
  const invitations = (invites.data?.invitations || []).map((i) => ({
    ...i,
    state: i.revoked_at ? 'revoked' : i.used_at ? 'used' : new Date(i.expires_at) < new Date() ? 'expired' : 'open',
  }));

  return (
    <div className="team-layout">
      <div className="team-main">
        <section className="card">
          <div className="card-head">
            <h2>Team members</h2>
            <span className="count">{list.length}</span>
            <span className="role-summary">
              {roleCounts.map(([r, n]) => <span key={r} className={`badge role-${r}`}>{n} {ROLE_LABEL[r]}{n === 1 ? '' : 's'}</span>)}
            </span>
          </div>
          <p className="muted small team-sub">Only the people listed here can open this case. Changes apply to open tabs immediately.</p>
          {error && <div className="banner bad" role="alert">{error}</div>}
          <ul className="plain member-rows">
            {list.map((m) => (
              <li key={m.id} className="member-row">
                <Avatar name={m.name} small={false} />
                <div className="member-info">
                  <div className="member-name-line">
                    <strong>{m.name}</strong>
                    {m.id === user?.id && <span className="you-tag">You</span>}
                    {m.firm_kind === 'guest' && <span className="guest-tag" title="Not a member of the firm; invited to this case only">Guest</span>}
                  </div>
                  <div className="muted small">{m.title ? `${m.title} · ` : ''}{m.email}</div>
                </div>
                <div className="member-controls">
                  {manage ? (
                    <select
                      className={`role-select role-${m.role}`}
                      value={m.role}
                      aria-label={`Role of ${m.name}`}
                      onChange={(e) => act(() => api.patch(`/matters/${ctx.matterId}/members/${m.id}`, { role: e.target.value }))}
                    >
                      {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                    </select>
                  ) : <span className={`badge role-${m.role}`}>{ROLE_LABEL[m.role]}</span>}
                  {manage && (
                    <button
                      className="btn small danger"
                      onClick={() => window.confirm(`Remove ${m.name} from this case? Their open tabs lose access immediately.`) &&
                        act(() => api.del(`/matters/${ctx.matterId}/members/${m.id}`))}
                    >Remove</button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {members.isLoading && <p className="muted">Loading…</p>}
        </section>

        <section className="card">
          <div className="card-head"><h2>What each role can do</h2></div>
          <div className="role-grid">
            <div className="role-tile">
              <span className="badge role-partner">Partner</span>
              <p>Everything, including approving and merging reviewed drafts, and managing the team and invitations.</p>
            </div>
            <div className="role-tile">
              <span className="badge role-editor">Editor</span>
              <p>Edit drafts, upload and organise files, create branches, request review, prepare merge previews, use AI suggestions.</p>
              <p className="role-cannot">Cannot approve or merge.</p>
            </div>
            <div className="role-tile">
              <span className="badge role-invited_reviewer">Invited reviewer</span>
              <p>Read, comment (and resolve or reopen comments), review and request changes.</p>
              <p className="role-cannot">Cannot edit, upload or branch.</p>
            </div>
          </div>
        </section>
      </div>

      {manage && (
        <aside className="team-side">
          <section className="card">
            <div className="card-head"><h2>Invite someone</h2></div>
            <p className="muted small team-sub">Creates a single-use invitation code for one email address.</p>
            <form
              className="invite-form"
              onSubmit={(e) => {
                e.preventDefault();
                act(async () => {
                  const res = await api.post(`/matters/${ctx.matterId}/invitations`, { ...form, expiresInHours: Number(form.expiresInHours) });
                  setCreated({ code: res.code, email: form.email.trim().toLowerCase(), expiresAt: res.expiresAt });
                  setCopied(false);
                });
              }}
            >
              <label className="span-2">Email<input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@firm.com" required /></label>
              <label className="span-2">Name <span className="optional">(optional)</span><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
              <label>Role
                <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                  {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                </select>
              </label>
              <label>Expires after (hours)<input type="number" min="1" max="720" value={form.expiresInHours} onChange={(e) => setForm({ ...form, expiresInHours: e.target.value })} /></label>
              <button className="btn primary span-2">Create invitation code</button>
            </form>
            {created && (
              <div className="invite-code-box" role="status">
                <div className="muted small">Invitation code for <strong>{created.email}</strong></div>
                <div className="invite-code-line">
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
          </section>
          <section className="card">
            <div className="card-head"><h2>Invitations</h2><span className="count">{invitations.length}</span></div>
            {!invitations.length && <p className="muted small">No invitations yet.</p>}
            <ul className="plain invite-rows">
              {invitations.map((i) => (
                <li key={i.id} className={`invite-row ${i.state}`}>
                  <div className="invite-info">
                    <div className="invite-email">{i.email}</div>
                    <div className="muted small">{ROLE_LABEL[i.role]} · {i.state === 'expired' ? 'expired' : 'expires'} {fmtDate(i.expires_at)}</div>
                  </div>
                  <span className={`badge invite-${i.state}`}>{i.state}</span>
                  {i.state === 'open' && <button className="btn small" onClick={() => act(() => api.post(`/invitations/${i.id}/revoke`))}>Revoke</button>}
                </li>
              ))}
            </ul>
          </section>
        </aside>
      )}
    </div>
  );
}
