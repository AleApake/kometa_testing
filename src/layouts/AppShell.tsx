import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useApp } from '../contexts/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { tr } from '../utils/i18n';
import { DocViewerModal } from '../components/DocViewerModal';
import { BrandCrest, Icon, type IconName } from '../components/Icon';
import { QrInspectorModal } from '../components/QrInspectorModal';

interface NavEntry {
  to: string;
  labelKey: string;
  icon: IconName;
  roles: ('admin' | 'pejabat' | 'kbom')[];
  badge?: number;
  kbomSekretarisOnly?: boolean;
}

interface AppShellProps {
  title: string;
  crumbs?: { label: string; to?: string }[];
  actions?: React.ReactNode;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({ title, crumbs, actions, children }) => {
  const { user, logout } = useAuth();
  const {
    theme,
    toggleTheme,
    lang,
    toggleLang,
    unreadCount,
    orgs,
    officials,
    toasts,
    dismissToast,
  } = useApp();
  const location = useLocation();
  const navigate = useNavigate();

  const [sbOpenMobile, setSbOpenMobile] = useState(false);
  const [sbCollapsedDesktop, setSbCollapsedDesktop] = useState(false);
  const [userPopOpen, setUserPopOpen] = useState(false);

  useEffect(() => {
    document.body.classList.toggle('sb-open', sbOpenMobile);
  }, [sbOpenMobile]);

  useEffect(() => {
    document.body.classList.toggle('sb-collapsed', sbCollapsedDesktop);
  }, [sbCollapsedDesktop]);

  useEffect(() => {
    setSbOpenMobile(false);
    setUserPopOpen(false);
  }, [location.pathname]);

  if (!user) return null;

  const isSekretaris = user.role === 'kbom' && (user.kbom_role === 'sekretaris' || !user.kbom_role);

  const navGroups: { titleKey: string; items: NavEntry[] }[] = [
    {
      titleKey: 'nav.overview',
      items: [{ to: '/dashboard', labelKey: 'nav.dashboard', icon: 'dashboard', roles: ['admin', 'pejabat', 'kbom'] }],
    },
    {
      titleKey: 'nav.letters',
      items: [
        { to: '/antrian', labelKey: 'nav.antrian', icon: 'inbox', roles: ['admin', 'pejabat', 'kbom'] },
        {
          to: '/buat',
          labelKey: 'nav.buat',
          icon: 'plus',
          roles: ['kbom'],
          kbomSekretarisOnly: true,
        },
        {
          to: '/draft',
          labelKey: 'nav.draft',
          icon: 'edit',
          roles: ['kbom'],
          kbomSekretarisOnly: true,
        },
        { to: '/riwayat', labelKey: 'nav.riwayat', icon: 'history', roles: ['admin', 'pejabat', 'kbom'] },
        { to: '/arsip', labelKey: 'nav.arsip', icon: 'archive', roles: ['admin', 'pejabat', 'kbom'] },
      ],
    },
    {
      titleKey: 'nav.tools',
      items: [
        { to: '/kalender', labelKey: 'nav.kalender', icon: 'calendar', roles: ['admin', 'pejabat', 'kbom'] },
        {
          to: '/notifikasi',
          labelKey: 'nav.notifikasi',
          icon: 'bell',
          roles: ['admin', 'pejabat', 'kbom'],
          badge: unreadCount > 0 ? unreadCount : undefined,
        },
        { to: '/pengaturan', labelKey: 'nav.pengaturan', icon: 'settings', roles: ['admin', 'pejabat', 'kbom'] },
      ],
    },
    {
      titleKey: 'nav.admin',
      items: [
        { to: '/workflow', labelKey: 'nav.workflow', icon: 'workflow', roles: ['admin'] },
        { to: '/pengguna', labelKey: 'nav.pengguna', icon: 'users', roles: ['admin'] },
        { to: '/unit', labelKey: 'nav.unit', icon: 'building', roles: ['admin', 'pejabat', 'kbom'] },
        { to: '/kbom', labelKey: 'nav.kbom', icon: 'clipboard', roles: ['admin', 'pejabat', 'kbom'] },
        { to: '/template', labelKey: 'nav.template', icon: 'template', roles: ['admin'] },
        { to: '/audit-log', labelKey: 'nav.audit', icon: 'shield', roles: ['admin'] },
      ],
    },
  ];

  const userOrg = orgs.find((o) => o.slug === user.org_id);
  const userOff = officials.find((o) => o.slug === user.official_id);
  const roleSubtitle =
    user.role === 'admin'
      ? 'Administrator Sistem'
      : user.role === 'pejabat'
      ? userOff?.title || 'Pejabat Kampus'
      : `${userOrg?.short || 'KBOM'} · ${
          user.kbom_role === 'ketua'
            ? 'Ketua Umum'
            : user.kbom_role === 'ketupel'
            ? 'Ketua Pelaksana'
            : 'Sekretaris'
        }`;

  const initials = (user.full_name || 'K')
    .split(' ')
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();

  const toggleSidebar = () => {
    if (window.innerWidth < 1024) {
      setSbOpenMobile((v) => !v);
    } else {
      setSbCollapsedDesktop((v) => !v);
    }
  };

  return (
    <div className="app">
      <a href="#main-content" className="skip-link">
        Lompat ke konten utama
      </a>

      <div
        className="sb-backdrop"
        onClick={() => setSbOpenMobile(false)}
        aria-hidden="true"
      />

      <aside className="sidebar" aria-label="Navigasi Utama">
        <div className="brand">
          <div className="brand-mark">
            <BrandCrest size={22} />
          </div>
          <div>
            <div className="brand-name">{tr(lang, 'app.name')}</div>
            <div className="brand-sub">Korespondensi KBOM UBL</div>
          </div>
        </div>

        <nav className="nav-scroll">
          {navGroups.map((group) => {
            const visible = group.items.filter(
              (item) =>
                item.roles.includes(user.role) &&
                (!item.kbomSekretarisOnly || isSekretaris)
            );
            if (!visible.length) return null;
            return (
              <div key={group.titleKey}>
                <div className="nav-group">{tr(lang, group.titleKey)}</div>
                {visible.map((item) => {
                  const isActive =
                    location.pathname === item.to ||
                    (item.to !== '/dashboard' && location.pathname.startsWith(`${item.to}/`));
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      className={`nav-item${isActive ? ' active' : ''}`}
                      style={{ textDecoration: 'none' }}
                    >
                      <Icon name={item.icon} size={17} />
                      <span>{tr(lang, item.labelKey)}</span>
                      {item.badge !== undefined && <span className="nbadge">{item.badge}</span>}
                    </Link>
                  );
                })}
              </div>
            );
          })}
        </nav>

        <div className="sb-user">
          <div className="nm">{user.full_name}</div>
          <div className="rl">{roleSubtitle}</div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <button
            type="button"
            className="icon-btn hamburger"
            onClick={toggleSidebar}
            aria-label="Toggle navigasi"
          >
            <Icon name="menu" size={18} />
          </button>

          <div className="tb-title">
            <h1>{title}</h1>
            {crumbs && crumbs.length > 0 && (
              <div className="crumbs" aria-label="Breadcrumb">
                {crumbs.map((c, idx) => (
                  <React.Fragment key={idx}>
                    {idx > 0 && <span className="sep">/</span>}
                    {c.to ? (
                      <button type="button" onClick={() => navigate(c.to!)}>
                        {c.label}
                      </button>
                    ) : (
                      <span>{c.label}</span>
                    )}
                  </React.Fragment>
                ))}
              </div>
            )}
          </div>

          <div className="tb-spacer" />

          <button
            type="button"
            className="icon-btn"
            onClick={toggleTheme}
            title={theme === 'dark' ? 'Mode Terang' : 'Mode Gelap'}
            aria-label="Ubah tema"
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={17} />
          </button>

          <button
            type="button"
            className="icon-btn"
            style={{ width: 'auto', padding: '0 10px', fontSize: 12, fontWeight: 800 }}
            onClick={toggleLang}
            title="Bahasa ID / EN"
            aria-label="Ganti bahasa"
          >
            {lang.toUpperCase()}
          </button>

          <Link
            to="/notifikasi"
            className="icon-btn"
            aria-label="Notifikasi"
            style={{ textDecoration: 'none' }}
          >
            <Icon name="bell" size={17} />
            {unreadCount > 0 && (
              <span
                style={{
                  position: 'absolute',
                  top: 5,
                  right: 5,
                  minWidth: 16,
                  height: 16,
                  borderRadius: 99,
                  background: 'var(--err)',
                  color: '#fff',
                  fontSize: 10,
                  fontWeight: 800,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '0 4px',
                }}
              >
                {unreadCount}
              </span>
            )}
          </Link>

          <div className="has-pop">
            <button
              type="button"
              className="tb-userchip"
              onClick={() => setUserPopOpen((o) => !o)}
              aria-expanded={userPopOpen}
              aria-haspopup="menu"
            >
              <span className="avatar">{initials}</span>
              <span className="who">
                <b>{user.full_name}</b>
                <span>{user.role.toUpperCase()}</span>
              </span>
            </button>

            {userPopOpen && (
              <div className="pop" role="menu">
                <div className="ph">{user.email}</div>
                <button
                  type="button"
                  className="mi"
                  role="menuitem"
                  onClick={() => navigate('/pengaturan')}
                >
                  <Icon name="settings" size={15} /> {tr(lang, 'nav.pengaturan')}
                </button>
                <Link
                  to="/verifikasi"
                  className="mi"
                  role="menuitem"
                  style={{ textDecoration: 'none' }}
                >
                  <Icon name="qr" size={15} /> {tr(lang, 'auth.verify')}
                </Link>
                <div className="sep" />
                <button
                  type="button"
                  className="mi danger"
                  role="menuitem"
                  onClick={async () => {
                    await logout();
                    navigate('/login');
                  }}
                >
                  <Icon name="logout" size={15} /> {tr(lang, 'auth.logout')}
                </button>
              </div>
            )}
          </div>
        </header>

        <main id="main-content" className="content">
          {(actions || crumbs) && actions && (
            <div className="page-head" style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 14 }}>
              <div className="page-head-actions">{actions}</div>
            </div>
          )}
          {children}
        </main>
      </div>

      {/* Global Toast Container */}
      <div id="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            <Icon
              name={t.kind === 'ok' ? 'ok' : t.kind === 'err' ? 'err' : t.kind === 'warn' ? 'warn' : 'info'}
              size={18}
            />
            <div style={{ flex: 1 }}>
              <b>{t.title}</b>
              {t.body && <p>{t.body}</p>}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="btn-ghost"
              style={{ border: 0, cursor: 'pointer', padding: 2 }}
              aria-label="Tutup notifikasi"
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        ))}
      </div>

      <QrInspectorModal />
      <DocViewerModal />
    </div>
  );
};
