import { useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { ROLE_LABEL, fmtDate } from '../lib/format.js';

// The code is kept for this browser tab only, so an existing user can log in
// and come back to the same invitation without typing it again.
const CODE_KEY = 'lw.inviteCode';

const UNAVAILABLE = {
  used: 'This invitation has already been used.',
  expired: 'This invitation has expired.',
  revoked: 'This invitation was cancelled by the partner.',
};

export default function InvitePage() {
  const { user } = useAuth();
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
    setBusy(true);
    try {
      const res = await api.post('/invitations/accept', inv.hasAccount ? { code } : { code, name, password });
      sessionStorage.removeItem(CODE_KEY);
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

  if (unavailable) {
    return (
      <div className="page narrow card">
        <h2>Invitation not available</h2>
        <p>{UNAVAILABLE[unavailable] || 'This invitation code is not valid.'} Check the code, or ask the partner for a new invitation.</p>
        <button type="button" className="btn" onClick={startOver}>Enter another code</button>{' '}
        <Link to={user ? '/' : '/login'}>{user ? 'My cases' : 'Back to log in'}</Link>
      </div>
    );
  }

  if (!inv) {
    return (
      <div className="page narrow">
        <form className="card" onSubmit={lookup}>
          <h2>Use an invitation code</h2>
          <p className="muted">Enter the code the partner gave you.</p>
          <label>Invitation code
            <input className="code-input" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="XXXX-XXXX-XXXX" autoComplete="off" spellCheck={false} autoFocus />
          </label>
          {error && <p className="error">{error}</p>}
          <button className="btn primary" disabled={busy}>Continue</button>
        </form>
        <Link to={user ? '/' : '/login'}>{user ? 'My cases' : 'Back to log in'}</Link>
      </div>
    );
  }

  const signedInAsInvitee = user?.email?.toLowerCase() === inv.email.toLowerCase();
  return (
    <div className="page narrow">
      <form className="card" onSubmit={accept}>
        <h2>Invitation to {inv.firmName}</h2>
        <p>Case: <strong>{inv.matterName}</strong><br />Role: {ROLE_LABEL[inv.role]}<br />For: {inv.email}<br />Expires: {fmtDate(inv.expiresAt)}</p>
        <p className="muted">This code works once and only before it expires.</p>
        {inv.hasAccount ? (
          signedInAsInvitee ? <p>You are logged in as {user.email}.</p> : <p className="warn">Log in as {inv.email} first, then come back to accept. <Link to="/login" state={{ from: '/invite' }}>Log in</Link></p>
        ) : (
          <>
            <label>Your name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label>Choose a password (8+ characters)<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          </>
        )}
        {error && <p className="error">{error}</p>}
        <button className="btn primary" disabled={busy || (inv.hasAccount && !signedInAsInvitee)}>Accept invitation</button>{' '}
        <button type="button" className="btn" onClick={startOver}>Use a different code</button>
      </form>
    </div>
  );
}
