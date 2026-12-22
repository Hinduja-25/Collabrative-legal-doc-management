import { useEffect, useState } from 'react';
import { Routes, Route, Navigate, Link, useNavigate, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './lib/auth.jsx';
import { getSocket, closeSocket } from './lib/socket.js';
import { BrandIcon } from './components/AuthLayout.jsx';
import LoginPage from './pages/LoginPage.jsx';
import CaseListPage from './pages/CaseListPage.jsx';
import CasePage from './pages/CasePage.jsx';
import InvitePage from './pages/InvitePage.jsx';
import SearchPage from './pages/SearchPage.jsx';
import DocumentPage from './pages/DocumentPage.jsx';
import ReviewPage from './pages/ReviewPage.jsx';

export default function App() {
  return (
    <AuthProvider>
      <Shell />
    </AuthProvider>
  );
}

function Shell() {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <div className="page">Loading…</div>;
  const isPublic = location.pathname === '/invite' || location.pathname === '/login';
  if (!user && !isPublic) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return (
    <>
      {user && <Header />}
      {user && <AccessWatcher />}
      <Routes>
        {/* A logged-in user on /login goes where they were heading (same target as LoginPage uses). */}
        <Route path="/login" element={user ? <Navigate to={location.state?.from || "/"} replace /> : <LoginPage />} />
        <Route path="/invite" element={<InvitePage />} />
        <Route path="/" element={<CaseListPage />} />
        <Route path="/search" element={<SearchPage />} />
        <Route path="/cases/:matterId/*" element={<CasePage />} />
        <Route path="/documents/:documentId" element={<DocumentPage />} />
        <Route path="/reviews/:reviewId" element={<ReviewPage />} />
        <Route path="*" element={<div className="page"><h2>Not found</h2></div>} />
      </Routes>
    </>
  );
}

function Header() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  return (
    <header className="topbar">
      <Link to="/" className="brand"><BrandIcon size={22} /> Legal Workspace</Link>
      <form
        className="topsearch"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim().length >= 2) navigate(`/search?q=${encodeURIComponent(q.trim())}`);
        }}
      >
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search my cases…" aria-label="Search my cases" />
      </form>
      <span className="who">
        <span className="avatar" aria-hidden="true">{initials(user.name)}</span>
        <span className="who-text">{user.name}<small>{user.email}</small></span>
      </span>
      <button
        className="btn small topbar-btn"
        onClick={async () => {
          closeSocket();
          await logout();
          navigate('/login');
        }}
      >Log out</button>
    </header>
  );
}

const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

// Live permission changes: when a partner changes this user's role or removes
// them, every open tab is told immediately. Cached case data is dropped.
function AccessWatcher() {
  const qc = useQueryClient();
  const [notice, setNotice] = useState(null);
  useEffect(() => {
    const s = getSocket();
    const onChange = (msg) => {
      qc.invalidateQueries();
      if (msg.type === 'removed') {
        qc.removeQueries({ predicate: (q) => JSON.stringify(q.queryKey).includes(msg.matterId) });
        setNotice({ kind: 'bad', text: 'Your access to a case was removed by a partner. Its documents are no longer available to you.' });
      } else {
        setNotice({ kind: 'warn', text: 'Your role in a case was changed. Available actions have been updated.' });
      }
    };
    s.on('access:changed', onChange);
    return () => s.off('access:changed', onChange);
  }, [qc]);
  if (!notice) return null;
  return (
    <div className={`banner ${notice.kind}`} role="alert">
      {notice.text} <button className="btn small" onClick={() => setNotice(null)}>Dismiss</button>
    </div>
  );
}
