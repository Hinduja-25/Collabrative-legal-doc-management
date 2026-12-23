import { useState } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { useAuth, safeFrom } from '../lib/auth.jsx';
import AuthLayout from '../components/AuthLayout.jsx';

const DEMO = [
  ['maya@mehtarao.example', 'Maya@2026', 'Maya Sen — partner, Mehta & Rao'],
  ['arjun@mehtarao.example', 'Arjun@2026', 'Arjun Rao — editor, Mehta & Rao'],
  ['nisha@mehtarao.example', 'Nisha@2026', 'Nisha Verma — editor, Mehta & Rao'],
  ['kabir@reviewer.example', 'Kabir@2026', 'Kabir Das — invited reviewer'],
  ['leena@iyermenon.example', 'Leena@2026', 'Leena Shah — partner, Iyer & Menon'],
];

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e, em = email, pw = password) {
    e?.preventDefault();
    setBusy(true);
    setError('');
    try {
      const u = await login(em, pw);
      const st = location.state || {};
      // A different person logging in after an expired session starts on My cases.
      const sameUser = !st.expiredUserId || st.expiredUserId === u.id;
      navigate(sameUser ? safeFrom(st.from) : '/', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const testAccounts = (
    <details className="demo-accounts">
      <summary>Local test accounts</summary>
      <p className="muted small">Fictional users from seed_data.json. Use a different browser profile per user to see live collaboration.</p>
      <ul className="plain">
        {DEMO.map(([em, pw, label]) => (
          <li key={em}>
            <button type="button" className="btn small" onClick={(e) => submit(e, em, pw)} disabled={busy}>Log in</button>
            <span>{label}<br /><code>{em}</code> / <code>{pw}</code></span>
          </li>
        ))}
      </ul>
    </details>
  );

  return (
    <AuthLayout title="Log in" subtitle="Open your cases, files and team workspace." below={testAccounts}>
      <form onSubmit={submit}>
        {location.state?.expiredUserId && !error && (
          <div className="banner warn" role="status">Your session ended. Log in again to continue where you were.</div>
        )}
        <label className="auth-field">Email address
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" placeholder="you@firm.com" />
        </label>
        <label className="auth-field">Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </label>
        {error && <div className="banner bad" role="alert">{error}</div>}
        <button className="btn primary auth-submit" disabled={busy}>
          <span>{busy ? 'Logging in…' : 'Log in'}</span><span aria-hidden="true">→</span>
        </button>
      </form>
      <Link className="auth-link" to="/invite">Use an invitation code</Link>
    </AuthLayout>
  );
}
