import { useEffect, useRef, useState } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { useAuth, afterLogin } from '../lib/auth.jsx';
import { MailIcon } from '../components/AppChrome.jsx';
import AuthLayout, { PasswordField } from '../components/AuthLayout.jsx';

const DEMO = [
  ['maya@mehtarao.example', 'Maya@2026', 'Maya Sen', 'Partner, Mehta & Rao'],
  ['arjun@mehtarao.example', 'Arjun@2026', 'Arjun Rao', 'Editor, Mehta & Rao'],
  ['nisha@mehtarao.example', 'Nisha@2026', 'Nisha Verma', 'Editor, Mehta & Rao'],
  ['kabir@reviewer.example', 'Kabir@2026', 'Kabir Das', 'Invited reviewer'],
  ['leena@iyermenon.example', 'Leena@2026', 'Leena Shah', 'Partner, Iyer & Menon'],
];

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [demo] = useState(() => new URLSearchParams(location.search).has('demo')); // “Demo” on the front page
  const [email, setEmail] = useState(location.state?.email || ''); // known when an invitation sent them here
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [missing, setMissing] = useState([]); // fields left empty
  const [busy, setBusy] = useState(false);
  const emailRef = useRef(null);
  const passwordRef = useRef(null);
  const testsRef = useRef(null);
  useEffect(() => { if (demo) testsRef.current.scrollIntoView({ block: 'nearest' }); }, [demo]);

  async function submit(e, em = email, pw = password) {
    e?.preventDefault();
    const empty = [!em.trim() && 'email', !pw && 'password'].filter(Boolean);
    setMissing(empty);
    if (empty.length) {
      (empty[0] === 'email' ? emailRef : passwordRef).current.focus();
      return setError(empty.length === 2 ? 'Enter your email address and your password.' : empty[0] === 'email' ? 'Enter your email address.' : 'Enter your password.');
    }
    setBusy(true);
    setError('');
    try {
      const u = await login(em, pw);
      navigate(afterLogin(location.state, u), { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const clear = () => { setError(''); setMissing([]); };
  return (
    <AuthLayout title="Log in" subtitle="Access your cases and drafts.">
      <form onSubmit={submit} noValidate>
        {location.state?.expiredUserId && !error && (
          <div className="banner warn" role="status">Your session ended. Log in again to continue where you were.</div>
        )}
        {location.state?.from === '/invite' && !error && (
          <div className="banner info" role="status">Log in to accept your invitation.</div>
        )}
        <label className="auth-field">Email address
          <input ref={emailRef} type="email" value={email} onChange={(e) => { setEmail(e.target.value); clear(); }} aria-invalid={missing.includes('email')} aria-describedby={error ? 'login-error' : undefined} autoComplete="username" placeholder="you@firm.com" />
        </label>
        <PasswordField label="Password" inputRef={passwordRef} value={password} onChange={(e) => { setPassword(e.target.value); clear(); }} aria-invalid={missing.includes('password')} aria-describedby={error ? 'login-error' : undefined} autoComplete="current-password" />
        {error && <div className="banner bad" role="alert" id="login-error">{error}</div>}
        <button className="btn primary auth-submit" disabled={busy}>
          {busy ? 'Logging in…' : 'Log in'}
        </button>
      </form>
      <div className="auth-or">Invited to a case?</div>
      <Link className="auth-link auth-invite" to="/invite"><MailIcon size={20} /><span>Use an invitation code</span></Link>
      <details className="auth-tests" ref={testsRef} open={demo}>
        <summary>Test accounts</summary>
        <ul>
          {DEMO.map(([em, pw, name, role]) => (
            <li key={em}>
              <span><strong>{name}</strong> {role}<small>{em} / {pw}</small></span>
              <button type="button" className="btn" aria-label={`Log in as ${name}`} onClick={(e) => submit(e, em, pw)} disabled={busy}>Log in</button>
            </li>
          ))}
        </ul>
        <p className="muted">These people are not real. To see two people work together, log in as each one in a separate browser profile.</p>
      </details>
    </AuthLayout>
  );
}
