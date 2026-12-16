import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, setAuthExpiredHandler, setMemoryTokens } from '../services/api';
import type { BootstrapStatus, User } from '../types/kometa';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  bootstrapStatus: BootstrapStatus | null;
  refreshBootstrapStatus: () => Promise<BootstrapStatus | null>;
  bootstrapAdmin: (payload: { full_name: string; email: string; password: string }) => Promise<User>;
  login: (email: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
  refreshMe: () => Promise<User | null>;
  updatePreferences: (patch: Partial<Pick<User, 'full_name' | 'theme' | 'lang' | 'notif_prefs'>>) => Promise<User>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(false);
  const [bootstrapStatus, setBootstrapStatus] = useState<BootstrapStatus | null>(null);

  const refreshBootstrapStatus = useCallback(async () => {
    try {
      const status = await api.bootstrapStatus();
      setBootstrapStatus(status);
      return status;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    setAuthExpiredHandler(() => {
      setUser(null);
    });
    refreshBootstrapStatus();
    return () => setAuthExpiredHandler(null);
  }, [refreshBootstrapStatus]);

  const bootstrapAdmin = useCallback(async (payload: { full_name: string; email: string; password: string }) => {
    setLoading(true);
    try {
      const res = await api.bootstrapAdmin(payload);
      setMemoryTokens(res.access, res.refresh);
      setUser(res.user);
      setBootstrapStatus({ needsAdminSetup: false, adminCount: 1, userCount: 1 });
      return res.user;
    } finally {
      setLoading(false);
    }
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    setLoading(true);
    try {
      const res = await api.login(email, password);
      setMemoryTokens(res.access, res.refresh);
      setUser(res.user);
      return res.user;
    } finally {
      setLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // Ignore network errors during logout
    }
    setMemoryTokens(null, null);
    setUser(null);
    await refreshBootstrapStatus();
  }, [refreshBootstrapStatus]);

  const refreshMe = useCallback(async () => {
    try {
      const me = await api.me();
      setUser(me);
      return me;
    } catch {
      return null;
    }
  }, []);

  const updatePreferences = useCallback(
    async (patch: Partial<Pick<User, 'full_name' | 'theme' | 'lang' | 'notif_prefs'>>) => {
      const updated = await api.updateMePrefs(patch);
      setUser(updated);
      return updated;
    },
    []
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        bootstrapStatus,
        refreshBootstrapStatus,
        bootstrapAdmin,
        login,
        logout,
        refreshMe,
        updatePreferences,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
