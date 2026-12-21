import { useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { ROLE_LABEL, fmtDate } from '../lib/format.js';

export default function InvitePage() {
  const { token } = useParams();
  const { user } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const info = useQuery({ queryKey: ['invite', token], queryFn: () => api.get(`/api/invitations/by-token/${token}`), retry: false });

  if (info.isLoading) return <div className="page">Checking invitation…</div>;
  if (info.error) {
    const state = info.error.body?.state;
    return (
      <div className="page narrow card">
        <h2>Invitation not available</h2>
        <p>{state === 'used' ? 'This link has already been used.' : state === 'expired' ? 'This link has expired.' : 'This link is not valid.'} Ask the partner for a new invitation.</p>
        <Link to="/">Home</Link>
      </div>
    );
  }
  const inv = info.data;
  async function accept(e) {
    e.preventDefault();
    setError('');
    try {
      const res = await api.post(`/api/invitations/by-token/${token}/accept`, inv.hasAccount ? {} : { name, password });
      await qc.invalidateQueries();
      navigate(`/cases/${res.matterId}`);
    } catch (err) {
      setError(err.message);
    }
  }
  return (
    <div className="page narrow">
      <form className="card" onSubmit={accept}>
        <h2>Invitation to {inv.firmName}</h2>
        <p>Case: <strong>{inv.matterName}</strong><br />Role: {ROLE_LABEL[inv.role]}<br />For: {inv.email}<br />Expires: {fmtDate(inv.expiresAt)}</p>
        <p className="muted">This link works once and only before it expires.</p>
        {inv.hasAccount ? (
          user?.email === inv.email ? <p>You are logged in as {user.email}.</p> : <p className="warn">Log in as {inv.email} first, then open this link again. <Link to="/login" state={{ from: `/invite/${token}` }}>Log in</Link></p>
        ) : (
          <>
            <label>Your name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label>Choose a password (8+ characters)<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          </>
        )}
        {error && <p className="error">{error}</p>}
        <button className="btn primary">Accept invitation</button>
      </form>
    </div>
  );
}
