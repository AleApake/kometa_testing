import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '../services/api';
import { useAuth } from './AuthContext';
import type {
  CampusOfficial,
  CampusUnit,
  FacilityItem,
  Letter,
  LetterTemplate,
  NotificationItem,
  Organization,
  OrgWorkflowConfig,
  QrInspectorPayload,
} from '../types/kometa';

export interface ToastItem {
  id: number;
  kind: 'info' | 'ok' | 'err' | 'warn';
  title: string;
  body?: string;
}

interface AppContextValue {
  theme: 'light' | 'dark';
  lang: 'id' | 'en';
  setTheme: (t: 'light' | 'dark') => void;
  setLang: (l: 'id' | 'en') => void;
  toggleTheme: () => void;
  toggleLang: () => void;
  toasts: ToastItem[];
  toast: (title: string, kind?: ToastItem['kind'], body?: string) => void;
  dismissToast: (id: number) => void;

  units: CampusUnit[];
  officials: CampusOfficial[];
  orgs: Organization[];
  templates: LetterTemplate[];
  workflows: OrgWorkflowConfig[];
  facilities: FacilityItem[];
  notifications: NotificationItem[];
  unreadCount: number;
  masterReady: boolean;

  refreshMaster: () => Promise<void>;
  refreshNotifications: () => Promise<void>;

  qrInspector: QrInspectorPayload | null;
  openQrInspector: (payload: QrInspectorPayload | null) => void;

  docViewerLetter: Letter | null;
  openDocViewer: (letter: Letter | null) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, updatePreferences } = useAuth();
  const [theme, setThemeState] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('kometa_ui_theme');
      return saved === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  const [lang, setLangState] = useState<'id' | 'en'>(() => {
    try {
      const saved = localStorage.getItem('kometa_ui_lang');
      return saved === 'en' ? 'en' : 'id';
    } catch {
      return 'id';
    }
  });

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [units, setUnits] = useState<CampusUnit[]>([]);
  const [officials, setOfficials] = useState<CampusOfficial[]>([]);
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [templates, setTemplates] = useState<LetterTemplate[]>([]);
  const [workflows, setWorkflows] = useState<OrgWorkflowConfig[]>([]);
  const [facilities, setFacilities] = useState<FacilityItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [masterReady, setMasterReady] = useState(false);

  const [qrInspector, openQrInspector] = useState<QrInspectorPayload | null>(null);
  const [docViewerLetter, openDocViewer] = useState<Letter | null>(null);

  // Sync HTML attributes for dark/light theme and i18n language
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('kometa_ui_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.setAttribute('lang', lang);
    try {
      localStorage.setItem('kometa_ui_lang', lang);
    } catch {
      // ignore
    }
  }, [lang]);

  useEffect(() => {
    if (user) {
      if (user.theme === 'dark' || user.theme === 'light') setThemeState(user.theme);
      if (user.lang === 'en' || user.lang === 'id') setLangState(user.lang);
    }
  }, [user?.slug]);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback((title: string, kind: ToastItem['kind'] = 'info', body?: string) => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, kind, title, body }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const setTheme = useCallback(
    (next: 'light' | 'dark') => {
      setThemeState(next);
      if (user) {
        updatePreferences({ theme: next }).catch(() => {});
      }
    },
    [user, updatePreferences]
  );

  const setLang = useCallback(
    (next: 'id' | 'en') => {
      setLangState(next);
      if (user) {
        updatePreferences({ lang: next }).catch(() => {});
      }
    },
    [user, updatePreferences]
  );

  const toggleTheme = useCallback(() => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  }, [theme, setTheme]);

  const toggleLang = useCallback(() => {
    setLang(lang === 'id' ? 'en' : 'id');
  }, [lang, setLang]);

  const refreshNotifications = useCallback(async () => {
    if (!user) {
      setNotifications([]);
      return;
    }
    try {
      const list = await api.listNotifications();
      setNotifications(list);
    } catch {
      // ignore
    }
  }, [user]);

  const refreshMaster = useCallback(async () => {
    if (!user) {
      setUnits([]);
      setOfficials([]);
      setOrgs([]);
      setTemplates([]);
      setWorkflows([]);
      setFacilities([]);
      setNotifications([]);
      setMasterReady(false);
      return;
    }
    try {
      const [u, o, og, t, wf, fac, ntf] = await Promise.all([
        api.listUnits(),
        api.listOfficials(),
        api.listOrganizations(),
        api.listTemplates(),
        api.listWorkflows(),
        api.listFacilities(),
        api.listNotifications(),
      ]);
      setUnits(u);
      setOfficials(o);
      setOrgs(og);
      setTemplates(t);
      setWorkflows(wf);
      setFacilities(fac);
      setNotifications(ntf);
      setMasterReady(true);
    } catch (err) {
      console.error('Failed to load master reference data', err);
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      refreshMaster();
    } else {
      setMasterReady(false);
    }
  }, [user, refreshMaster]);

  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <AppContext.Provider
      value={{
        theme,
        lang,
        setTheme,
        setLang,
        toggleTheme,
        toggleLang,
        toasts,
        toast,
        dismissToast,
        units,
        officials,
        orgs,
        templates,
        workflows,
        facilities,
        notifications,
        unreadCount,
        masterReady,
        refreshMaster,
        refreshNotifications,
        qrInspector,
        openQrInspector,
        docViewerLetter,
        openDocViewer,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
