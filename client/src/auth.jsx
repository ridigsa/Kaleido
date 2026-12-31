import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, setSessionHandlers, tokenStore } from './api.js';

const AuthContext = createContext(null);
const signedOut = { status: 'signed-out', user: null, permissions: [] };

export function AuthProvider({ children }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState(() => (tokenStore.get() ? { ...signedOut, status: 'loading' } : signedOut));

  // Cached pages belong to the account that loaded them.
  const logout = useCallback(() => {
    tokenStore.clear();
    queryClient.clear();
    setState(signedOut);
  }, [queryClient]);

  const requirePasswordChange = useCallback(() => {
    setState((current) =>
      current.user ? { ...current, user: { ...current.user, mustChangePassword: true } } : current,
    );
  }, []);

  useEffect(() => {
    setSessionHandlers({ unauthorized: logout, passwordChangeRequired: requirePasswordChange });
    if (!tokenStore.get()) return undefined;

    let cancelled = false;
    api('/auth/me')
      .then(({ user, permissions }) => {
        if (!cancelled) setState({ status: 'signed-in', user, permissions });
      })
      .catch(() => {
        if (!cancelled) logout();
      });
    return () => {
      cancelled = true;
    };
  }, [logout, requirePasswordChange]);

  const signIn = useCallback((session) => {
    tokenStore.set(session.token);
    setState({ status: 'signed-in', user: session.user, permissions: session.permissions });
  }, []);

  const login = useCallback(
    async (email, password) => signIn(await api('/auth/login', { method: 'POST', body: { email, password } })),
    [signIn],
  );

  // The server signs out every other session and returns a fresh token.
  const changePassword = useCallback(
    async (currentPassword, newPassword) =>
      signIn(await api('/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } })),
    [signIn],
  );

  // After the account changes on the server (a stall renamed, say), without signing in again.
  const updateUser = useCallback((changes) => {
    setState((current) => (current.user ? { ...current, user: { ...current.user, ...changes } } : current));
  }, []);

  const can = useCallback((permission) => state.permissions.includes(permission), [state.permissions]);

  const value = useMemo(
    () => ({ ...state, login, logout, changePassword, can, updateUser }),
    [state, login, logout, changePassword, can, updateUser],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
