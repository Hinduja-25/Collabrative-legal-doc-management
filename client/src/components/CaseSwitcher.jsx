import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { caseMatches } from '../lib/format.js';
import { useDismiss } from '../lib/useDismiss.js';
import { PanelIcon, SearchIcon } from './AppChrome.jsx';

const KEY = 'lw.case.list'; // '0' when the user hid the list
const NARROW = '(max-width: 1100px)';

function useNarrow() {
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches);
  useEffect(() => {
    const m = window.matchMedia(NARROW);
    const on = () => setNarrow(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return narrow;
}

// The list of the user's cases beside the open case. On a wide screen it can be hidden,
// and stays hidden. On a narrow one it opens over the page and closes after a choice.
// Someone with a single case has nothing to switch to, so there is no list.
export function useCaseSwitcher() {
  const q = useQuery({ queryKey: ['matters'], queryFn: () => api.get('/matters') });
  const cases = q.data?.matters || [];
  const narrow = useNarrow();
  const [kept, setKept] = useState(() => localStorage.getItem(KEY) !== '0');
  const [over, setOver] = useState(false);
  const available = cases.length > 1;
  return {
    cases,
    narrow,
    available,
    open: available && (narrow ? over : kept),
    set(open) {
      if (narrow) return setOver(open);
      localStorage.setItem(KEY, open ? '1' : '0');
      return setKept(open);
    },
  };
}

export function CaseListButton({ list }) {
  if (!list.available || (list.open && !list.narrow)) return null;
  return (
    <button type="button" id="case-list-button" className="btn case-list-open" aria-expanded={list.open} onClick={() => list.set(true)}>
      <PanelIcon size={16} />Case list
    </button>
  );
}

export default function CaseSwitcher({ list, matterId }) {
  const [find, setFind] = useState('');
  const ref = useRef(null);
  const findRef = useRef(null);
  const { open, narrow } = list;
  function close() {
    list.set(false);
    setFind('');
    // The button only exists again after this list is gone.
    requestAnimationFrame(() => document.getElementById('case-list-button')?.focus());
  }
  useDismiss(ref, open && narrow, close);
  useEffect(() => { if (open && narrow) findRef.current?.focus(); }, [open, narrow]);
  if (!open) return null;

  const shown = list.cases.filter((m) => caseMatches(m, find));
  return (
    <>
      {narrow && <div className="case-scrim" />}
      <aside
        className={narrow ? 'case-list over' : 'case-list'}
        ref={ref}
        aria-label="My cases"
        // Tabbing past the end of the opened list closes it, so the keyboard never works behind it.
        onBlur={(e) => { if (narrow && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) list.set(false); }}
      >
        <div className="case-list-head">
          <span className="eyebrow">My cases</span>
          <button type="button" className="link" onClick={close}>{narrow ? 'Close' : 'Hide'}</button>
        </div>
        <div className="case-find">
          <SearchIcon size={16} />
          <input ref={findRef} type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a case" aria-label="Find a case" />
        </div>
        <ul>
          {shown.map((m) => (
            <li key={m.id}>
              <Link to={`/cases/${m.id}/team`} aria-current={m.id === matterId ? 'true' : undefined} onClick={() => narrow && list.set(false)}>
                <strong>{m.name}</strong>
                <span>{m.ext_ref}</span>
              </Link>
            </li>
          ))}
        </ul>
        {!shown.length && <p className="muted" role="status">No case matches.</p>}
      </aside>
    </>
  );
}
