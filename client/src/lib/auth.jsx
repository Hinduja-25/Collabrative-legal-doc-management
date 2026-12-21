import { createContext, useContext } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return (await api.get('/api/auth/me')).user;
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
      const { user } = await api.post('/api/auth/login', { email, password });
      qc.clear();
      qc.setQueryData(['me'], user);
      return user;
    },
    async logout() {
      await api.post('/api/auth/logout');
      qc.clear();
      qc.setQueryData(['me'], null);
    },
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
