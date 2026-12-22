import { createContext, useContext } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api.js';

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

export function AuthProvider({ children }) {
  const qc = useQueryClient();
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
    async login(email, password) {
      const { user } = await api.post('/auth/login', { email, password });
      switchUser(qc, user);
      return user;
    },
    async logout() {
      await api.post('/auth/logout');
      switchUser(qc, null);
    },
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
