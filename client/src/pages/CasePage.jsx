import { NavLink, Routes, Route, useParams, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { ROLE_LABEL } from '../lib/format.js';
import FilesPanel from '../components/FilesPanel.jsx';
import TeamPanel from '../components/TeamPanel.jsx';
import ActivityPanel from '../components/ActivityPanel.jsx';
import DocumentsPanel from '../components/DocumentsPanel.jsx';
import ReviewsPanel from '../components/ReviewsPanel.jsx';
import ReviewTablePanel from '../components/ReviewTablePanel.jsx';

export default function CasePage() {
  const { matterId } = useParams();
  const info = useQuery({ queryKey: ['matter', matterId], queryFn: () => api.get(`/matters/${matterId}`), retry: false });
  if (info.isLoading) return <div className="page">Loading…</div>;
  if (info.error) {
    return (
      <div className="page">
        <h2>{info.error.status === 404 ? 'Not found' : 'Error'}</h2>
        <p>This case does not exist or you do not have access to it.</p>
        <Link to="/">← My cases</Link>
      </div>
    );
  }
  const { matter, role, permissions } = info.data;
  const ctx = { matterId, role, permissions, matter };
  return (
    <div className="page wide">
      <header className="case-head">
        <Link className="crumb" to="/">← My cases</Link>
        <div className="eyebrow">{matter.ext_ref} · {matter.firm_name}</div>
        <div className="case-title-row">
          <h1 className="case-title">{matter.name}</h1>
          <span className="role-chip">Your role: <strong>{ROLE_LABEL[role]}</strong></span>
        </div>
        <p className="case-client muted">Client: {matter.client_name}</p>
      </header>
      <nav className="tabs">
        {/* Full paths: inside a splat route (/cases/:matterId/*) React Router 7
            resolves relative links from the current URL, which would append
            "files/files/..." and keep the wrong tab active. */}
        <NavLink end to={`/cases/${matterId}`}>Documents</NavLink>
        <NavLink to={`/cases/${matterId}/reviews`}>Review requests</NavLink>
        <NavLink to={`/cases/${matterId}/files`}>Files</NavLink>
        <NavLink to={`/cases/${matterId}/review-table`}>Review table</NavLink>
        <NavLink to={`/cases/${matterId}/team`}>Team</NavLink>
        <NavLink to={`/cases/${matterId}/activity`}>Activity</NavLink>
      </nav>
      <Routes>
        <Route index element={<DocumentsPanel ctx={ctx} />} />
        <Route path="reviews" element={<ReviewsPanel ctx={ctx} />} />
        <Route path="files" element={<FilesPanel ctx={ctx} />} />
        <Route path="review-table" element={<ReviewTablePanel ctx={ctx} />} />
        <Route path="team" element={<TeamPanel ctx={ctx} />} />
        <Route path="activity" element={<ActivityPanel ctx={ctx} />} />
        <Route path="*" element={(
          <div className="card empty-state">
            <strong>This page does not exist in the case.</strong>
            <p><Link to={`/cases/${matterId}`}>Go to the documents of this case</Link></p>
          </div>
        )} />
      </Routes>
    </div>
  );
}
