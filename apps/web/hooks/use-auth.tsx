'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { API_ROUTES, type AuthResponse, type PublicUser } from '@krikbuzz/shared';
import { apiRequest, ApiError } from '@/services/api-client';

interface AuthContextValue {
  user: PublicUser | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<PublicUser>;
  signup: (name: string, email: string, password: string) => Promise<PublicUser>;
  logout: () => Promise<void>;
  /** Re-fetches `/api/auth/me` (e.g. after the profile display name changes). */
  refresh: () => Promise<void>;
}

const AuthContext = React.createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();

  const meQuery = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: async () => {
      try {
        const data = await apiRequest<{ user: PublicUser }>(API_ROUTES.me);
        return data.user;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null;
        throw err;
      }
    },
    staleTime: 60_000,
    retry: false,
  });

  const login = React.useCallback(
    async (email: string, password: string) => {
      const data = await apiRequest<AuthResponse>(API_ROUTES.login, {
        method: 'POST',
        body: { email, password },
      });
      queryClient.setQueryData(['auth', 'me'], data.user);
      return data.user;
    },
    [queryClient],
  );

  const signup = React.useCallback(
    async (name: string, email: string, password: string) => {
      const data = await apiRequest<AuthResponse>(API_ROUTES.signup, {
        method: 'POST',
        body: { name, email, password },
      });
      queryClient.setQueryData(['auth', 'me'], data.user);
      return data.user;
    },
    [queryClient],
  );

  const logout = React.useCallback(async () => {
    try {
      await apiRequest(API_ROUTES.logout, { method: 'POST' });
    } catch {
      // Ignore network errors on logout; clear local state regardless.
    }
    queryClient.setQueryData(['auth', 'me'], null);
    queryClient.invalidateQueries({ queryKey: ['auth'] });
  }, [queryClient]);

  const refresh = React.useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
  }, [queryClient]);

  const value = React.useMemo<AuthContextValue>(
    () => ({
      user: meQuery.data ?? null,
      isLoading: meQuery.isLoading,
      login,
      signup,
      logout,
      refresh,
    }),
    [meQuery.data, meQuery.isLoading, login, signup, logout, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = React.useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
