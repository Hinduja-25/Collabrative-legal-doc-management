// Pieces of the top bar, and small icons used by the dashboard.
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
        if (q.trim().length >= 2) {
          navigate(`/search?q=${encodeURIComponent(q.trim())}`);
          setQ(''); // the Search page shows and edits the words from here on
        }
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
export const BriefcaseIcon = icon(<><rect x="3.5" y="7.5" width="17" height="12" rx="2" /><path d="M9 7.5V6a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 6v1.5" /><path d="M3.5 12.5h17" /><path d="M12 11.5v2" /></>);
export const ArrowIcon = icon(<><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></>);
export const FileIcon = icon(<><path d="M14 3.5H7a1.5 1.5 0 0 0-1.5 1.5v14A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5V8L14 3.5Z" /><path d="M14 3.5V8h4.5" /></>);
export const DocIcon = icon(<><path d="M14 3.5H7a1.5 1.5 0 0 0-1.5 1.5v14A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5V8L14 3.5Z" /><path d="M14 3.5V8h4.5" /><path d="M8.5 12.5h7M8.5 16h5" /></>);
export const SearchIcon = icon(<><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>);
export const FolderIcon = icon(<path d="M3.5 7A1.5 1.5 0 0 1 5 5.5h4.2l2 2.2H19A1.5 1.5 0 0 1 20.5 9.2V17A1.5 1.5 0 0 1 19 18.5H5A1.5 1.5 0 0 1 3.5 17V7Z" />);

// A small person badge with initials.
export function Avatar({ name, small = true }) {
  return <span className={small ? 'avatar-sm' : 'avatar-md'} aria-hidden="true">{initials(name || '?')}</span>;
}
