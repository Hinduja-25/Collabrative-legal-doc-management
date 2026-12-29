import { useEffect, useState } from 'react';
import { Link, Routes, Route, Navigate, NavLink, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AuthProvider, useAuth, afterLogin } from './lib/auth.jsx';
import { getSocket } from './lib/socket.js';
import { AccountMenu, Brand, SearchBox } from './components/AppChrome.jsx';
import LandingPage, { LandingNav } from './pages/LandingPage.jsx';
import LoginPage from './pages/LoginPage.jsx';
import CaseListPage from './pages/CaseListPage.jsx';
import CasePage from './pages/CasePage.jsx';
import InvitePage from './pages/InvitePage.jsx';
import SearchPage from './pages/SearchPage.jsx';
import DocumentPage from './pages/DocumentPage.jsx';
import ReviewPage from './pages/ReviewPage.jsx';
import AssistantWidget from './assistant/AssistantWidget.jsx';

export default function App() {
  return (
    <AuthProvider>
      <Shell />
    </AuthProvider>
  );
}

function Shell() {
  const { user, loading, ended } = useAuth();
  const location = useLocation();
  if (loading) return <div className="page muted" role="status">Loading…</div>;
  const isPublic = ['/', '/invite', '/login'].includes(location.pathname);
  if (!user && !isPublic) {
    // The page is remembered only when the session ended while someone was working
    // here (see afterLogin). After "Log out" or a reload the next person starts on
    // My cases, not on the page the previous user had open.
    const state = ended?.userId ? { from: location.pathname + location.search, expiredUserId: ended.userId } : null;
    return <Navigate to="/login" replace state={state} />;
  }
  return (
    <>
      <Header />
      {user && <AccessWatcher />}
      <main id="main" tabIndex={-1}>
      <Routes>
        {/* A logged-in user on /login goes on (same target as LoginPage uses). */}
        <Route path="/login" element={user ? <Navigate to={afterLogin(location.state, user)} replace /> : <LoginPage />} />
        <Route path="/invite" element={<InvitePage />} />
        {/* The front page is for visitors; a logged-in user goes on to My cases. */}
        <Route path="/" element={user ? <Navigate to="/cases" replace /> : <LandingPage />} />
        <Route path="/cases" element={<CaseListPage />} />
        <Route path="/search" element={<SearchPage />} />
        <Route path="/cases/:matterId/*" element={<CasePage />} />
        <Route path="/documents/:documentId" element={<DocumentPage />} />
        <Route path="/reviews/:reviewId" element={<ReviewPage />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      </main>
      {user && <AssistantWidget key={user.id} hidden={isPublic} />}
    </>
  );
}

function NotFound() {
  return (
    <div className="page">
      <div className="case-missing">
        <h1>Page not found</h1>
        <p>There is no page at this address.</p>
        <Link className="btn primary" to="/cases">Go to My cases</Link>
      </div>
    </div>
  );
}

function Header() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  return (
    <>
      <a className="skip-link" href="#main">Skip to main content</a>
      <header className="topbar">
        <Brand to={user ? '/cases' : '/'} goesTo={user ? 'My cases' : 'home'} />
        {user && (
          <>
            <nav className="topnav" aria-label="Main"><NavLink to="/cases" end>My cases</NavLink></nav>
            <SearchBox />
            <AccountMenu />
          </>
        )}
        {!user && pathname === '/' && <LandingNav />}
      </header>
    </>
  );
}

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
    return () => s. off('access:changed', onChange);
  }, [qc]);
  if (!notice) return null;
  return (
    <div className={`banner ${notice.kind}`} role="alert">
      {notice.text} <button type="button" className="btn small" onClick={() => setNotice(null)}>Dismiss</button>
    </div>
  );
}
