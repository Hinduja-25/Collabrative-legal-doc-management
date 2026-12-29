// The case's Team tab: one row per person, then one line to invite someone.
// Changing a role or removing a person opens a small window to confirm it.
import { useId, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { can, fmtUntil, roleOf, ROLES } from '../lib/format.js';
import { initials, MailIcon } from './AppChrome.jsx';
import { Form, Window } from './Window.jsx';
import { useAuth } from '../lib/auth.jsx';

const CODE_HOURS = 24; // an invitation code works for 1 day

export default function TeamPanel({ ctx }) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const manage = can(ctx.permissions, 'manage_members');
  const members = useQuery({ queryKey: ['members', ctx.matterId], queryFn: () => api.get(`/matters/${ctx.matterId}/members`) });
  const invites = useQuery({ queryKey: ['invites', ctx.matterId], queryFn: () => api.get(`/matters/${ctx.matterId}/invitations`), enabled: manage });
  const [person, setPerson] = useState(null); // the member whose role is being changed
  const [removing, setRemoving] = useState(null); // the member being removed
  const [cancelling, setCancelling] = useState(null); // the invitation being cancelled
  const [done, setDone] = useState('');
  const refresh = () => ['members', 'invites', 'overview'].forEach((k) => qc.invalidateQueries({ queryKey: [k, ctx.matterId] }));
  const finished = (text) => { setDone(text); refresh(); };

  // A dropped connection keeps the list; a refusal (access removed) hides it.
  const list = (!members.error?.status && members.data?.members) || [];
  const partners = list.filter((m) => m.role === 'partner').length;
  const waiting = (invites.data?.invitations || []).filter((i) => !i.revoked_at && !i.used_at && new Date(i.expires_at) > new Date());

  return (
    <div className="people">
      <h2 className="people-title">Team{list.length > 0 && <span> {list.length} {list.length === 1 ? 'person' : 'people'} can open this case</span>}</h2>
      <details className="people-roles">
        <summary>What each role can do</summary>
        <dl>{ROLES.map((r) => <div key={r.id}><dt>{r.label}</dt><dd>{r.help}</dd></div>)}</dl>
      </details>
      {done && <p className="people-done" role="status">✓ {done}</p>}
      {members.isLoading && <div className="skeleton people-skeleton" role="status" aria-label="Loading the team" />}
      {members.error && (
        <div className="banner bad" role="alert">
          The team could not be loaded. {members.error.message} <button type="button" className="btn small" onClick={() => members.refetch()}>Try again</button>
        </div>
      )}
      {list.length > 0 && (
        <ul className="people-list">
          {list.map((m) => (
            <li key={m.id}>
              <span className="person-face" aria-hidden="true">{initials(m.name)}</span>
              <span className="person-name"><strong>{m.name}{m.id === user?.id && ' (you)'}</strong><small>{m.email}</small></span>
              <span className="person-role">{roleOf(m.role).label}</span>
              {/* A case must keep a partner, so the only one cannot be changed or removed. */}
              {manage && m.role === 'partner' && partners === 1 && <span className="person-actions person-note">The only partner. Make someone else a partner to change this.</span>}
              {manage && !(m.role === 'partner' && partners === 1) && (
                <span className="person-actions">
                  <button type="button" className="btn" aria-label={`Change role of ${m.name}`} onClick={() => { setDone(''); setPerson(m); }}>Change role</button>
                  <button type="button" className="btn danger" aria-label={`Remove access of ${m.name}`} onClick={() => { setDone(''); setRemoving(m); }}>Remove access</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {manage && <InviteLine ctx={ctx} members={list} refresh={refresh} onStart={() => setDone('')} />}
      {invites.error && <div className="banner bad" role="alert">The invitations could not be loaded. {invites.error.message}</div>}
      {waiting.length > 0 && (
        <section aria-labelledby="waiting-title">
          <h2 id="waiting-title" className="people-title">Invited<span> not joined yet</span></h2>
          <ul className="people-list">
            {waiting.map((i) => (
              <li key={i.id}>
                <span className="person-face waiting" aria-hidden="true"><MailIcon size={18} /></span>
                <span className="person-name"><strong>{i.email}</strong><small>The code works until {fmtUntil(i.expires_at)}</small></span>
                <span className="person-role">{roleOf(i.role).label}</span>
                <span className="person-actions">
                  <button type="button" className="btn danger" aria-label={`Cancel invitation for ${i.email}`} onClick={() => { setDone(''); setCancelling(i); }}>Cancel invitation</button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {person && <RoleWindow ctx={ctx} person={person} me={person.id === user?.id} finished={finished} onClose={() => setPerson(null)} />}
      {removing && <RemoveWindow ctx={ctx} person={removing} me={removing.id === user?.id} finished={finished} onClose={() => setRemoving(null)} />}
      {cancelling && (
        <Window title="Cancel this invitation?" onClose={() => setCancelling(null)}>
          <Form
            focusBack
            danger
            submit="Yes, cancel it"
            back="Keep it"
            onBack={() => setCancelling(null)}
            onSubmit={async () => {
              await api.post(`/invitations/${cancelling.id}/revoke`);
              finished(`The invitation for ${cancelling.email} is cancelled.`);
              setCancelling(null);
            }}
          >
            <p>The code you gave to <strong>{cancelling.email}</strong> will stop working.</p>
          </Form>
        </Window>
      )}
    </div>
  );
}

function InviteLine({ ctx, members, refresh, onStart }) {
  const emailRef = useRef(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState(ROLES[0].id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState(null); // { email, code, expiresAt }: the code is shown only once
  return (
    <section className="people-invite" aria-labelledby="invite-title">
      <h2 id="invite-title" className="people-title">Invite someone</h2>
      <form
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          onStart();
          const already = members.find((m) => m.email.toLowerCase() === email.trim().toLowerCase());
          const wrong = (!email.trim() && 'Enter the email address of the person to invite.')
            || (!emailRef.current.checkValidity() && 'This does not look like an email address. Check it and try again.')
            || (already && `${already.name} is already in this team. Use “Change role” in the list above.`);
          if (wrong) {
            setError(wrong);
            emailRef.current.focus();
            return;
          }
          setBusy(true);
          setError('');
          try {
            const res = await api.post(`/matters/${ctx.matterId}/invitations`, { email, role, expiresInHours: CODE_HOURS });
            setCreated({ email: email.trim(), code: res.code, expiresAt: res.expiresAt });
            setEmail('');
            refresh();
          } catch (err) {
            setError(err.message);
          }
          setBusy(false);
        }}
      >
        <div className="invite-line">
          <label className="pop-field grow">Email address<input ref={emailRef} type="email" value={email} onChange={(e) => { setEmail(e.target.value); setError(''); }} placeholder="name@example.com" autoComplete="off" aria-invalid={!!error} aria-describedby={error ? 'invite-line-error' : undefined} /></label>
          <label className="pop-field">Role<select value={role} aria-describedby="invite-role-help" onChange={(e) => setRole(e.target.value)}>{ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select></label>
          <button className="btn primary" disabled={busy}>{busy ? 'Please wait…' : 'Invite'}</button>
        </div>
        <p id="invite-role-help" className="invite-help">{roleOf(role).label}: {roleOf(role).help}</p>
        {error && <div className="banner bad" role="alert" id="invite-line-error">{error}</div>}
      </form>
      {created && <CodeWindow {...created} onClose={() => setCreated(null)} />}
    </section>
  );
}

function CodeWindow({ email, code, expiresAt, onClose }) {
  const [copied, setCopied] = useState(''); // '', 'yes' or 'no'
  return (
    <Window title="The invitation is ready" onClose={onClose} keepOpen>
      <p>Send this code to <strong>{email}</strong>, for example by email or phone.</p>
      <div className="people-code">
        <code>{code}</code>
        <button
          type="button"
          className="btn"
          autoFocus
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(code);
              setCopied('yes');
            } catch {
              setCopied('no');
            }
          }}
        >{copied === 'yes' ? 'Copied ✓' : 'Copy code'}</button>
      </div>
      {copied === 'no' && <p role="alert">Copying did not work. Please select the code and copy it yourself.</p>}
      <p>They open the log-in page, choose <strong>Use an invitation code</strong> and type it in.</p>
      <p className="muted">Copy it now: you cannot see this code again. It works once, until {fmtUntil(expiresAt)}.</p>
      <div className="pop-actions"><button type="button" className="btn primary" onClick={onClose}>I have the code, close</button></div>
    </Window>
  );
}

function RoleWindow({ ctx, person, me, finished, onClose }) {
  const [role, setRole] = useState(person.role);
  return (
    <Window title={me ? 'Change your own role' : `Change role of ${person.name}`} onClose={onClose}>
      <Form
        submit="Save"
        ready={role !== person.role}
        onBack={onClose}
        onSubmit={async () => {
          await api.patch(`/matters/${ctx.matterId}/members/${person.id}`, { role });
          finished(`${person.name} is now ${roleOf(role).label}.`);
          onClose();
        }}
      >
        <RoleChoice value={role} onChange={setRole} />
        {me && role !== person.role && <p className="people-warning">You will no longer be able to manage this team. Only another partner can change this back.</p>}
      </Form>
    </Window>
  );
}

function RemoveWindow({ ctx, person, me, finished, onClose }) {
  return (
    <Window title={me ? 'Remove your own access?' : `Remove ${person.name}?`} onClose={onClose}>
      <Form
        focusBack
        danger
        submit="Yes, remove"
        onBack={onClose}
        onSubmit={async () => {
          await api.del(`/matters/${ctx.matterId}/members/${person.id}`);
          finished(`${person.name} was removed from this case.`);
          onClose();
        }}
      >
        <p>{me ? 'You' : person.name} will not be able to open this case any more. {me ? 'Another partner can invite you again.' : 'You can invite them again later.'}</p>
      </Form>
    </Window>
  );
}

function RoleChoice({ value, onChange }) {
  const name = useId();
  return (
    <fieldset className="role-choice">
      <legend className="sr-only">Role</legend>
      {ROLES.map((r) => (
        <label key={r.id}>
          <input type="radio" name={name} value={r.id} checked={value === r.id} onChange={() => onChange(r.id)} />
          <span><strong>{r.label}</strong>{r.help}</span>
        </label>
      ))}
    </fieldset>
  );
}
