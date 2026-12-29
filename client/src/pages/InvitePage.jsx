import { useEffect, useRef, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { fmtUntil, roleOf } from '../lib/format.js';
import AuthLayout, { PasswordField } from '../components/AuthLayout.jsx';

// The code is kept for this browser tab only, so an existing user can log in
// and come back to the same invitation without typing it again.
const CODE_KEY = 'lw.inviteCode';

// What went wrong with a code, and what to do about it.
const UNAVAILABLE = {
  used: ['This code was already used', 'Each code works once. If you were the one who used it, log in with your email address and password.'],
  expired: ['This invitation has expired', 'Ask the partner who invited you for a new code.'],
  revoked: ['This invitation was cancelled', 'The partner cancelled it. If you still need access to the case, ask them for a new code.'],
  invalid: ['We do not know this code', 'Compare it with the message you were sent, or ask the partner who invited you for a new code.'],
};

// Codes look like ABCD-EFGH-JKLM: the dashes are put in while typing.
const dashed = (text) => (text.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12).match(/.{1,4}/g) || []).join('-');

export default function InvitePage() {
  const { user, logout, sessionStarted } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [code, setCode] = useState(() => sessionStorage.getItem(CODE_KEY) || '');
  const [inv, setInv] = useState(null);
  const [unavailable, setUnavailable] = useState(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [field, setField] = useState(''); // the field the error is about
  const [busy, setBusy] = useState(false);
  // Back from the log-in page: the invitation is reopened, so the code is not asked again.
  const [reopening, setReopening] = useState(() => !!sessionStorage.getItem(CODE_KEY));
  const codeRef = useRef(null);
  const nameRef = useRef(null);
  const passwordRef = useRef(null);

  function fail(message, where = '', ref = null) {
    setError(message);
    setField(where);
    ref?.current?.focus();
  }
  const clear = () => fail('');
  const flags = (id) => ({ 'aria-invalid': field === id, 'aria-describedby': field === id ? 'invite-error' : undefined });

  async function lookup(e, value = code) {
    e?.preventDefault();
    clear();
    if (!value.trim()) return fail('Enter the invitation code you were given.', 'code', codeRef);
    setBusy(true);
    try {
      const info = await api.post('/invitations/lookup', { code: value });
      sessionStorage.setItem(CODE_KEY, value);
      setInv(info);
      setName(info.name || '');
    } catch (err) {
      if (err.status === 410) {
        sessionStorage.removeItem(CODE_KEY);
        setUnavailable(err.body?.state || 'invalid');
      } else setError(err.message);
    } finally {
      setBusy(false);
      setReopening(false);
    }
  }

  useEffect(() => {
    const saved = sessionStorage.getItem(CODE_KEY);
    if (saved) lookup(null, saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function accept(e) {
    e.preventDefault();
    clear();
    if (!inv.hasAccount && !name.trim()) return fail('Enter your name.', 'name', nameRef);
    if (!inv.hasAccount && password.length < 8) return fail('Choose a password with at least 8 characters.', 'password', passwordRef);
    setBusy(true);
    try {
      const res = await api.post('/invitations/accept', inv.hasAccount ? { code } : { code, name, password });
      sessionStorage.removeItem(CODE_KEY);
      sessionStarted();
      await qc.invalidateQueries();
      navigate(`/cases/${res.matterId}`);
    } catch (err) {
      if (err.status === 410) {
        sessionStorage.removeItem(CODE_KEY);
        setUnavailable(err.body?.state || 'invalid');
      } else setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function startOver() {
    sessionStorage.removeItem(CODE_KEY);
    setCode('');
    setInv(null);
    setUnavailable(null);
    setPassword('');
    clear();
  }

  // Log in as the invited person, then come back here.
  async function logInAsInvitee() {
    if (user) await logout();
    navigate('/login', { state: { from: '/invite', email: inv.email } });
  }

  const back = <Link className="auth-link" to={user ? '/cases' : '/login'}>{user ? 'Back to My cases' : 'Back to log in'}</Link>;
  const problem = error && <div className="banner bad" role="alert" id="invite-error">{error}</div>;

  if (unavailable) {
    const [title, advice] = UNAVAILABLE[unavailable] || UNAVAILABLE.invalid;
    return (
      <AuthLayout label="Invitation" title={title}>
        <p className="auth-sub" role="alert">{advice}</p>
        <button type="button" className="btn primary auth-submit" onClick={startOver}>Enter another code</button>
        {back}
      </AuthLayout>
    );
  }

  if (reopening) {
    return <AuthLayout label="Invitation" title="Join a case"><p className="auth-sub" role="status">Opening your invitation…</p></AuthLayout>;
  }

  if (!inv) {
    return (
      <AuthLayout label="Invitation" title="Join a case" subtitle="Enter the code the partner sent you.">
        <form onSubmit={lookup} noValidate>
          <label className="auth-field">Invitation code
            <input
              ref={codeRef}
              className="code-input"
              value={code}
              // Dashes are only added while typing at the end, so a correction in the middle keeps the cursor.
              onChange={(e) => { const { value, selectionStart } = e.target; setCode(selectionStart === value.length && value.length > code.length ? dashed(value) : value.toUpperCase()); clear(); }}
              placeholder="XXXX-XXXX-XXXX"
              autoComplete="off"
              spellCheck={false}
              autoFocus
              {...flags('code')}
            />
          </label>
          {problem}
          <button className="btn primary auth-submit" disabled={busy}>{busy ? 'Checking…' : 'Continue'}</button>
        </form>
        {back}
      </AuthLayout>
    );
  }

  const signedInAsInvitee = user?.email?.toLowerCase() === inv.email.toLowerCase();
  const role = roleOf(inv.role);
  return (
    <AuthLayout label="Invitation" title={inv.matterName} subtitle={`${inv.firmName} invited you to join this case.`}>
      <dl className="invite-details">
        <dt>Your role</dt><dd><strong>{role.label}</strong><span>{role.help}</span></dd>
        <dt>Invited</dt><dd>{inv.email}</dd>
        <dt>Valid until</dt><dd>{fmtUntil(inv.expiresAt)}</dd>
      </dl>
      {inv.hasAccount && !signedInAsInvitee ? (
        <>
          <p className="invite-next">
            {user ? `You are logged in as ${user.email}, but this invitation is for ${inv.email}.` : 'You already have an account. Log in, and you will come back here to accept.'}
          </p>
          <button type="button" className="btn primary auth-submit" onClick={logInAsInvitee}>{user ? 'Log out and switch account' : 'Log in to accept'}</button>
        </>
      ) : (
        <form onSubmit={accept} noValidate>
          {inv.hasAccount ? (
            <p className="invite-next">You are logged in as {user.email}.</p>
          ) : (
            <>
              <label className="auth-field">Your name
                <input ref={nameRef} value={name} onChange={(e) => { setName(e.target.value); clear(); }} autoComplete="name" {...flags('name')} />
              </label>
              <PasswordField label="Choose a password (at least 8 characters)" inputRef={passwordRef} value={password} onChange={(e) => { setPassword(e.target.value); clear(); }} autoComplete="new-password" {...flags('password')} />
            </>
          )}
          {problem}
          <button className="btn primary auth-submit" disabled={busy}>{busy ? 'Accepting…' : 'Accept invitation'}</button>
        </form>
      )}
      <button type="button" className="link auth-link" onClick={startOver}>Use a different code</button>
    </AuthLayout>
  );
}
