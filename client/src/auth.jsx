import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, setUnauthorizedHandler, tokenStore } from './api.js';

const AuthContext = createContext(null);
const signedOut = { status: 'signed-out', user: null, permissions: [] };

export function AuthProvider({ children }) {
  const [state, setState] = useState(() =>
    tokenStore.get() ? { ...signedOut, status: 'loading' } : signedOut,
  );

  const logout = useCallback(() => {
    tokenStore.clear();
    setState(signedOut);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(logout);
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
  }, [logout]);

  const login = useCallback(async (email, password) => {
    const { token, user, permissions } = await api('/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    tokenStore.set(token);
    setState({ status: 'signed-in', user, permissions });
  }, []);

  const can = useCallback((permission) => state.permissions.includes(permission), [state.permissions]);

  const value = useMemo(() => ({ ...state, login, logout, can }), [state, login, logout, can]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
