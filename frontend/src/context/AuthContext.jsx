import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, getAccessToken, setAccessToken, setAuthFailureHandler } from '../services/api.js';

const AuthContext = createContext(null);
let pendingRefreshPromise = null;

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const queryClient = useQueryClient();

  const clearSession = useCallback(() => {
    setAccessToken(null);
    setUser(null);
    queryClient.clear();
  }, [queryClient]);

  useEffect(() => {
    setAuthFailureHandler(clearSession);
  }, [clearSession]);

  useEffect(() => {
    let mounted = true;
    async function hydrate() {
      const existingToken = getAccessToken();
      if (!existingToken) {
        // Attempt silent cookie-based refresh on reload (deduplicated across StrictMode double-mount)
        try {
          if (!pendingRefreshPromise) {
            pendingRefreshPromise = api.post('/auth/refresh', {}).finally(() => {
              pendingRefreshPromise = null;
            });
          }
          const res = await pendingRefreshPromise;
          const data = res.data?.data;
          if (mounted && data?.accessToken) {
            setAccessToken(data.accessToken);
            setUser(data.user);
          }
        } catch {
          if (mounted) setUser(null);
        } finally {
          if (mounted) setLoading(false);
        }
        return;
      }

      try {
        const res = await api.get('/auth/me');
        if (mounted) setUser(res.data?.data?.user || null);
      } catch {
        if (mounted) clearSession();
      } finally {
        if (mounted) setLoading(false);
      }
    }
    hydrate();
    return () => {
      mounted = false;
    };
  }, [clearSession]);

  const login = useCallback(async (email, password) => {
    const res = await api.post('/auth/login', { email, password });
    const data = res.data?.data;
    setAccessToken(data.accessToken);
    setUser(data.user);
    return data.user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout', {});
    } catch {
      // ignore network error on logout
    } finally {
      clearSession();
    }
  }, [clearSession]);

  const refreshMe = useCallback(async () => {
    const res = await api.get('/auth/me');
    setUser(res.data?.data?.user || null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, isAuthenticated: Boolean(user), login, logout, refreshMe }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
