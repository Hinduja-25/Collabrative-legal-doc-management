import { createContext, useContext, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, SESSION_ENDED } from './api.js';
import { closeSocket } from './socket.js';

const AuthContext = createContext(null);

// Switch the signed-in user. Drop every cached query that belonged to the
// previous user, but keep the ['me'] query itself: the app is subscribed to it,
// and clearing the whole cache would detach that subscription, so the new user
// (or the logout) only showed up after a page reload.
function switchUser(qc, user) {
  const notMe = { predicate: (q) => q.queryKey[0] !== 'me' };
  qc.cancelQueries(notMe);
  qc.removeQueries(notMe);
  qc.setQueryData(['me'], user);
}

const LOGGED_OUT = 'lw.loggedOut';

// Where to go after logging in: My cases, with two exceptions.
// - An invitation being accepted continues.
// - If the session ended while someone was working, the same person returns to
//   that page. Anyone else, or a reloaded tab, starts on My cases.
export function afterLogin(state, user) {
  const { from, expiredUserId } = state || {};
  if (from === '/invite') return from;
  // Only paths inside this app ("/..."), never "//host".
  const inside = typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') && !from.startsWith('/login');
  return inside && expiredUserId && expiredUserId === user.id ? from : '/cases';
}

export function AuthProvider({ children }) {
  const qc = useQueryClient();
  // Why there is no user: null (nobody was logged in when this tab loaded), 'logout'
  // (chose to log out: don't bring the next person back to this page), or { userId } (the
  // session expired: bring the same person back to where they were).
  // 'logout' is kept in sessionStorage too, so pressing Back after logging out
  // (which can reload an earlier page) doesn't remember that page either.
  const [ended, setEnded] = useState(() => (sessionStorage.getItem(LOGGED_OUT) ? 'logout' : null));
  useEffect(() => {
    const onEnded = () => {
      const prev = qc.getQueryData(['me']);
      if (!prev) return;
      closeSocket();
      setEnded({ userId: prev.id });
      switchUser(qc, null);
    };
    window.addEventListener(SESSION_ENDED, onEnded);
    return () => window.removeEventListener(SESSION_ENDED, onEnded);
  }, [qc]);
  const me = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return (await api.get('/auth/me')).user;
      } catch (e) {
        if (e.status === 401) return null;
        throw e;
      }
    },
  });
  const value = {
    user: me.data ?? null,
    loading: me.isLoading,
    // Read the flag on every render: a page restored by Back from the browser's
    // cache still has its old state from before the logout.
    ended: sessionStorage.getItem(LOGGED_OUT) ? 'logout' : ended,
    async login(email, password) {
      const { user } = await api.post('/auth/login', { email, password });
      sessionStorage.removeItem(LOGGED_OUT);
      setEnded(null);
      switchUser(qc, user);
      return user;
    },
    // A session started outside the log-in form (accepting an invitation as a new person).
    sessionStarted() {
      sessionStorage.removeItem(LOGGED_OUT);
      setEnded(null);
    },
    async logout() {
      closeSocket();
      await api.post('/auth/logout').catch(() => {}); // logged out either way
      sessionStorage.setItem(LOGGED_OUT, '1');
      setEnded('logout');
      switchUser(qc, null);
    },
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
