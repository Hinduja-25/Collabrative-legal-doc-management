// Pieces of the top bar, and small icons used by the dashboard.
import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth.jsx';
import { useDismiss } from '../lib/useDismiss.js';

export const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

function CourtIcon({ size = 26 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 11 16 4l12 7" />
      <path d="M5 11h22" />
      <path d="M8 14v10M13 14v10M19 14v10M24 14v10" />
      <path d="M5 27h22" />
    </svg>
  );
}

export function Brand({ to, goesTo }) {
  return (
    <Link to={to} className="brand" aria-label={`Legal Workspace, ${goesTo}`}>
      <CourtIcon /><span className="brand-name">Legal Workspace</span>
    </Link>
  );
}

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
      <SearchIcon />
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search my cases…" aria-label="Search my cases" />
    </form>
  );
}

// Who is logged in, and the way out.
export function AccountMenu() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  useDismiss(ref, open, () => {
    setOpen(false);
    if (ref.current?.contains(document.activeElement)) ref.current.querySelector('.account-btn').focus();
  });
  return (
    <div className="account" ref={ref}>
      <button type="button" className="account-btn" aria-label={`Account of ${user.name}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="avatar" aria-hidden="true">{initials(user.name)}</span>
        <span className="account-name">{user.name}</span>
        <ChevronIcon size={16} />
      </button>
      {open && (
        <div className="account-menu">
          <div className="account-who"><strong>{user.name}</strong><span>{user.email}</span></div>
          <button
            type="button"
            className="account-out"
            onClick={async () => {
              await logout();
              navigate('/login', { replace: true });
            }}
          >Log out</button>
        </div>
      )}
    </div>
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
export const BranchIcon = icon(<><circle cx="7" cy="5.5" r="2" /><circle cx="7" cy="18.5" r="2" /><circle cx="17" cy="8.5" r="2" /><path d="M7 7.5v9M17 10.500c0 3.500-10 2-10 6" /></>);
export const SearchIcon = icon(<><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>);
export const FolderIcon = icon(<path d="M3.5 7A1.5 1.5 0 0 1 5 5.5h4.2l2 2.2H19A1.5 1.5 0 0 1 20.5 9.2V17A1.5 1.5 0 0 1 19 18.5H5A1.5 1.5 0 0 1 3.5 17V7Z" />);
export const CommentIcon = icon(<path d="M20 11.5a7 7 0 0 1-7 7H9l-4.5 2.5 1-4A7 7 0 0 1 11 4.5h2a7 7 0 0 1 7 7Z" />);
export const SparkIcon = icon(<><path d="m11 4 1.8 5.2L18 11l-5.2 1.8L11 18l-1.8-5.2L4 11l5.2-1.8L11 4Z" /><path d="M18.5 16v4M16.5 18h4" /></>);
export const BookIcon = icon(<><path d="M12 6.5C10 5 7 4.8 4 5.5v13c3-.7 6-.5 8 1 2-1.5 5-1.7 8-1v-13c-3-.7-6-.5-8 1Z" /><path d="M12 6.5v13" /></>);
export const PanelIcon = icon(<><rect x="3.5" y="5" width="17" height="14" rx="2" /><path d="M14.5 5v14" /></>);
export const BulletsIcon = icon(<><path d="M9.5 6.5H20M9.5 12H20M9.5 17.5H20" /><path d="M5 6.5h.01M5 12h.01M5 17.5h.01" strokeWidth="3" /></>);
export const NumbersIcon = icon(<><path d="M10 6.5h10M10 12h10M10 17.5h10" /><path d="M4.5 5 6 4v5M4.3 15.4c.4-1.200 2.700-1 2.500.5-.1.900-1.500 1.700-2.500 3.100h2.700" strokeWidth="1.500" /></>);
export const UndoIcon = icon(<><path d="M8.5 5 4 9.500l4.500 4.500" /><path d="M4 9.500h10a5 5 0 0 1 0 10h-3" /></>);
export const RedoIcon = icon(<><path d="M15.500 5 20 9.500 15.500 14" /><path d="M20 9.500H10a5 5 0 0 0 0 10h3" /></>);
export const CheckIcon = icon(<><path d="M20 11.2V12a8 8 0 1 1-4.7-7.300" /><path d="m8.500 11.500 3 3L20 6" /></>);
export const PeopleIcon = icon(<><circle cx="9" cy="8" r="3.2" /><path d="M3 19.500c0-3.300 2.700-5.500 6-5.500s6 2.200 6 5.500" /><path d="M16 5.200a3.200 3.200 0 0 1 0 5.600M17.500 14.500c2.100.700 3.500 2.500 3.500 5" /></>);
export const MailIcon = icon(<><rect x="3.5" y="5.5" width="17" height="13" rx="2" /><path d="m4 7.500 8 6 8-6" /></>);
export const AssistantIcon = icon(<><path d="M20 11.5a7 7 0 0 1-7 7H9l-4.5 2.5 1-4A7 7 0 0 1 11 4.5h2a7 7 0 0 1 7 7Z" /><path d="M8.5 11.500h.01M12 11.500h.01M15.500 11.500h.01" strokeWidth="2.400" /></>);
export const PlusIcon = icon(<path d="M12 5v14M5 12h14" />);
export const MinusIcon = icon(<path d="M5 12h14" />);
export const CloseIcon = icon(<path d="m6 6 12 12M18 6 6 18" />);
export const ChevronIcon = icon(<path d="m6 9.5 6 6 6-6" />);
export const UpIcon = icon(<path d="M12 19V5M6 11l6-6 6 6" />);
export const DownIcon = icon(<path d="M12 5v14M6 13l6 6 6-6" />);


// A small person badge with initials.
export function Avatar({ name }) {
  return <span className="avatar-sm" aria-hidden="true">{initials(name || '?')}</span>;
}
