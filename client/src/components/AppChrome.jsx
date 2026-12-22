// Pieces shared by the top bar and the dashboard sidebar.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth.jsx';
import { closeSocket } from '../lib/socket.js';

export const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

export function SearchBox({ className = 'topsearch' }) {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  return (
    <form
      className={className}
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        if (q.trim().length >= 2) navigate(`/search?q=${encodeURIComponent(q.trim())}`);
      }}
    >
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search my cases…" aria-label="Search my cases" />
    </form>
  );
}

export function LogoutButton({ className = 'btn small topbar-btn', children = 'Log out' }) {
  const { logout } = useAuth();
  const navigate = useNavigate();
  return (
    <button
      type="button"
      className={className}
      onClick={async () => {
        closeSocket();
        await logout();
        navigate('/login');
      }}
    >{children}</button>
  );
}

// Small line icons (stroke = current text colour).
const icon = (paths) => function Icon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths}
    </svg>
  );
};
export const GridIcon = icon(<><rect x="4" y="4" width="6.5" height="6.5" rx="1" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1" /></>);
export const BriefcaseIcon = icon(<><rect x="3.5" y="7.5" width="17" height="12" rx="2" /><path d="M9 7.5V6a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 6v1.5" /><path d="M3.5 12.5h17" /><path d="M12 11.5v2" /></>);
export const ArchiveIcon = icon(<><rect x="3.5" y="4.5" width="17" height="4" rx="1" /><path d="M5 8.5v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-10" /><path d="M10 12.5h4" /></>);
export const ArrowIcon = icon(<><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></>);
