import { useEffect, useRef } from 'react';
import { NavLink, Routes, Route, useParams, useLocation, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { roleOf } from '../lib/format.js';
import Breadcrumbs from '../components/Breadcrumbs.jsx';
import CaseSwitcher, { CaseListButton, useCaseSwitcher } from '../components/CaseSwitcher.jsx';
import FilesPanel from '../components/FilesPanel.jsx';
import TeamPanel from '../components/TeamPanel.jsx';
import ActivityPanel from '../components/ActivityPanel.jsx';
import DocumentsPanel from '../components/DocumentsPanel.jsx';
import ReviewsPanel from '../components/ReviewsPanel.jsx';

// The parts of a case, in order. The address of Documents is the case itself.
const TABS = [['team', 'Team'], ['files', 'Files'], ['', 'Documents'], ['reviews', 'Review requests'], ['activity', 'Activity']];

export default function CasePage() {
  const { matterId } = useParams();
  const list = useCaseSwitcher();
  return (
    <div className="case-shell">
      <CaseSwitcher list={list} matterId={matterId} />
      {/* The key starts every case afresh: nothing open in one case is carried into another. */}
      <CaseMain key={matterId} matterId={matterId} listButton={<CaseListButton list={list} />} />
    </div>
  );
}

function CaseMain({ matterId, listButton }) {
  const { pathname } = useLocation();
  const base = `/cases/${matterId}`;
  const part = pathname.slice(base.length).split('/').filter(Boolean)[0] || '';
  const here = TABS.find(([path]) => path === part)?.[1];
  const info = useQuery({ queryKey: ['matter', matterId], queryFn: () => api.get(`/matters/${matterId}`), retry: false });

  // On a phone the tabs scroll sideways: keep the open one in view.
  const tabsRef = useRef(null);
  useEffect(() => {
    const nav = tabsRef.current;
    const tab = nav?.querySelector('.active');
    if (tab) nav.scrollLeft = tab.offsetLeft - (nav.clientWidth - tab.offsetWidth) / 2;
  }, [part, info.data]);

  if (info.isLoading) {
    return (
      <div className="case-main" role="status" aria-label="Loading the case">
        <div className="skeleton case-sk-title" />
        <div className="skeleton case-sk-tabs" />
        <div className="skeleton case-sk-body" />
      </div>
    );
  }
  if (info.error) {
    const missing = info.error.status === 404;
    return (
      <div className="case-main">
        <div className="case-where">{listButton}<Breadcrumbs trail={[['My cases', '/cases'], [missing ? 'Not found' : 'Not loaded']]} /></div>
        <div className="case-missing" role="alert">
          <h1>{missing ? 'Case not found' : 'The case could not be loaded'}</h1>
          <p>{missing ? 'This case does not exist or you do not have access to it.' : info.error.message}</p>
          {missing
            ? <Link className="btn primary" to="/cases">Go to My cases</Link>
            : <button type="button" className="btn" onClick={() => info.refetch()}>Try again</button>}
        </div>
      </div>
    );
  }
  const { matter, role, permissions } = info.data;
  const ctx = { matterId, role, permissions, matter };
  return (
    <div className="case-main">
      <div className="case-where">
        {listButton}
        <Breadcrumbs trail={[['My cases', '/cases'], [matter.name, `${base}/team`], [here || 'Not found']]} />
      </div>
      <header className="case-head">
        <div>
          <div className="eyebrow">{matter.ext_ref} · {matter.firm_name}</div>
          <h1>{matter.name}</h1>
          <p className="muted">Client: {matter.client_name}</p>
        </div>
        <p className="case-role" title={roleOf(role).help}><span>Your role</span> <strong>{roleOf(role).label}</strong></p>
      </header>
      <nav className="tabs case-tabs" aria-label="Parts of this case" ref={tabsRef}>
        {/* Full paths: inside a splat route (/cases/:matterId/*) React Router 7
            resolves relative links from the current URL, which would append
            "files/files/..." and keep the wrong tab active. */}
        {TABS.map(([path, label]) => <NavLink key={path} end={!path} to={path ? `${base}/${path}` : base}>{label}</NavLink>)}
      </nav>
      <Routes>
        <Route index element={<DocumentsPanel ctx={ctx} />} />
        <Route path="reviews" element={<ReviewsPanel ctx={ctx} />} />
        <Route path="files" element={<FilesPanel ctx={ctx} />} />
        <Route path="team" element={<TeamPanel ctx={ctx} />} />
        <Route path="activity" element={<ActivityPanel ctx={ctx} />} />
        <Route path="*" element={(
          <div className="files-empty">
            <strong>This page does not exist in the case.</strong>
            <p><Link to={base}>Go to the documents of this case</Link></p>
          </div>
        )} />
      </Routes>
    </div>
  );
}
