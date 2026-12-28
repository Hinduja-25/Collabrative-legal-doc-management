import { useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { ROLE_LABEL, fmtDate } from '../lib/format.js';
import AuthLayout, { PasswordField } from '../components/AuthLayout.jsx';

// The code is kept for this browser tab only, so an existing user can log in
// and come back to the same invitation without typing it again.
const CODE_KEY = 'lw.inviteCode';

const UNAVAILABLE = {
  used: 'This invitation has already been used.',
  expired: 'This invitation has expired.',
  revoked: 'This invitation was cancelled by the partner.',
};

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
  const [busy, setBusy] = useState(false);

  async function lookup(e, value = code) {
    e?.preventDefault();
    setError('');
    if (!value.trim()) return setError('Enter the invitation code you were given.');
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
    }
  }

  // Coming back from the log-in page: reopen the invitation.
  useEffect(() => {
    const saved = sessionStorage.getItem(CODE_KEY);
    if (saved) lookup(null, saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function accept(e) {
    e.preventDefault();
    setError('');
    if (!inv.hasAccount && !name.trim()) return setError('Enter your name.');
    if (!inv.hasAccount && password.length < 8) return setError('Choose a password with at least 8 characters.');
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
    setError('');
  }

  const back = <Link className="auth-link" to={user ? '/' : '/login'}>{user ? '← My cases' : '← Back to log in'}</Link>;

  if (unavailable) {
    return (
      <AuthLayout title="Invitation not available" subtitle="This code cannot be used to join a case.">
        <div className="banner warn" role="alert">{UNAVAILABLE[unavailable] || 'This invitation code is not valid.'}</div>
        <p className="muted">Check the code, or ask the partner who invited you for a new one.</p>
        <button type="button" className="btn primary auth-submit" onClick={startOver}>Enter another code</button>
        {back}
      </AuthLayout>
    );
  }

  if (!inv) {
    return (
      <AuthLayout title="Invitation code" subtitle="Enter the code the partner gave you to join their case.">
        <form onSubmit={lookup}>
          <label className="auth-field">Invitation code
            <input className="code-input" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="XXXX-XXXX-XXXX" autoComplete="off" spellCheck={false} autoFocus />
          </label>
          {error && <div className="banner bad" role="alert">{error}</div>}
          <button className="btn primary auth-submit" disabled={busy}>{busy ? 'Checking…' : 'Continue'}</button>
        </form>
        {back}
      </AuthLayout>
    );
  }

  const signedInAsInvitee = user?.email?.toLowerCase() === inv.email.toLowerCase();
  return (
    <AuthLayout title="You're invited" subtitle={`${inv.firmName} invited you to work on a case.`}>
      <dl className="invite-details">
        <dt>Case</dt><dd><strong>{inv.matterName}</strong></dd>
        <dt>Role</dt><dd>{ROLE_LABEL[inv.role]}</dd>
        <dt>For</dt><dd>{inv.email}</dd>
        <dt>Expires</dt><dd>{fmtDate(inv.expiresAt)}</dd>
      </dl>
      <p className="muted small">This code works once and only before it expires.</p>
      <form onSubmit={accept}>
        {inv.hasAccount ? (
          signedInAsInvitee
            ? <div className="banner info">You are logged in as {user.email}.</div>
            : user
              // Logged in as someone else: /login would just send them back here, so log out first.
              ? (
                <div className="banner warn">
                  You are logged in as {user.email}. This invitation is for {inv.email}.{' '}
                  <button type="button" className="link" onClick={async () => { await logout(); navigate('/login', { state: { from: '/invite' } }); }}>
                    Log out and log in as {inv.email}
                  </button>
                </div>
              )
              : <div className="banner warn">Log in as {inv.email} first, then come back to accept. <Link to="/login" state={{ from: '/invite' }}>Log in</Link></div>
        ) : (
          <>
            <label className="auth-field">Your name<input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>
            <PasswordField label="Choose a password (at least 8 characters)" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
          </>
        )}
        {error && <div className="banner bad" role="alert">{error}</div>}
        <button className="btn primary auth-submit" disabled={busy || (inv.hasAccount && !signedInAsInvitee)}>
          {busy ? 'Accepting…' : 'Accept invitation'}
        </button>
      </form>
      <button type="button" className="link auth-link" onClick={startOver}>Use a different code</button>
    </AuthLayout>
  );
}
