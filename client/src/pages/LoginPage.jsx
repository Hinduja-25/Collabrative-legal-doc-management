import { useState } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { useAuth } from '../lib/auth.jsx';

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
      await login(em, pw);
      navigate(location.state?.from || '/', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page narrow">
      <h1>⚖ Legal Workspace</h1>
      <form onSubmit={submit} className="card">
        <h2>Log in</h2>
        <label>Email<input value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" /></label>
        <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>
        {error && <p className="error">{error}</p>}
        <button className="btn primary" disabled={busy}>Log in</button>
        <p><Link to="/invite">Use an invitation code</Link></p>
      </form>
      <div className="card">
        <h3>Local test accounts</h3>
        <p className="muted">Fictional users from seed_data.json. Use a different browser profile per user to see live collaboration.</p>
        <ul className="plain">
          {DEMO.map(([em, pw, label]) => (
            <li key={em}>
              <button className="btn small" onClick={(e) => submit(e, em, pw)} disabled={busy}>Log in</button>{' '}
              {label} <code>{em}</code> / <code>{pw}</code>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
