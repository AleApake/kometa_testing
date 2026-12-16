import { api } from '../../../services/api.js';
import { tr } from './i18n.js';
import { brandCrestSvg, iconSvg } from './icons.js';
import { escapeHtml, waitingOnUser } from './workflow.js';

function getStoredUi(key, fallback) {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function setStoredUi(key, val) {
  try {
    localStorage.setItem(key, val);
  } catch {
    // ignore storage quota errors
  }
}

export function ensureToastRoot() {
  let root = document.getElementById('toasts');
  if (!root) {
    root = document.createElement('div');
    root.id = 'toasts';
    root.setAttribute('aria-live', 'polite');
    document.body.appendChild(root);
  }
  return root;
}

export function toast(title, kind = 'info', body = '') {
  const root = ensureToastRoot();
  while (root.children.length >= 4) {
    root.firstElementChild.remove();
  }
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  const iconName = kind === 'ok' ? 'ok' : kind === 'err' ? 'err' : kind === 'warn' ? 'warn' : 'info';
  el.innerHTML = `
    <span style="flex:none;margin-top:2px">${iconSvg(iconName, 18)}</span>
    <div style="flex:1;min-width:0">
      <b>${escapeHtml(title)}</b>
      ${body ? `<p>${escapeHtml(body)}</p>` : ''}
    </div>
    <button type="button" class="btn btn-ghost btn-sm" style="padding:0 6px;height:24px" aria-label="Tutup">
      ${iconSvg('close', 14)}
    </button>
  `;
  el.querySelector('button').addEventListener('click', () => el.remove());
  root.appendChild(el);
  setTimeout(() => {
    if (el.isConnected) el.remove();
  }, 4500);
}

export function openConfirmModal({ title, message, confirmText = 'Konfirmasi', danger = false, onConfirm }) {
  const existing = document.getElementById('kometa-confirm-modal');
  if (existing) existing.remove();
  const el = document.createElement('div');
  el.id = 'kometa-confirm-modal';
  el.className = 'mback';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.innerHTML = `
    <div class="modal">
      <div class="m-head">
        <h3>${escapeHtml(title)}</h3>
        <button type="button" class="btn btn-ghost btn-sm" id="cm-x">${iconSvg('close', 16)}</button>
      </div>
      <div class="m-body">
        <p style="font-size:13.5px;color:var(--ink2)">${escapeHtml(message)}</p>
      </div>
      <div class="m-foot">
        <button type="button" class="btn btn-sec" id="cm-cancel">Batal</button>
        <button type="button" class="btn ${danger ? 'btn-dan' : 'btn-pri'}" id="cm-ok">${escapeHtml(confirmText)}</button>
      </div>
    </div>
  `;
  document.body.appendChild(el);
  const close = () => el.remove();
  el.addEventListener('click', (e) => {
    if (e.target === el) close();
  });
  el.querySelector('#cm-x').addEventListener('click', close);
  el.querySelector('#cm-cancel').addEventListener('click', close);
  el.querySelector('#cm-ok').addEventListener('click', async () => {
    const btn = el.querySelector('#cm-ok');
    btn.disabled = true;
    try {
      await onConfirm();
      close();
    } catch (err) {
      btn.disabled = false;
      toast('Gagal memproses', 'err', err.message);
    }
  });
}

export function getKbomRole(user, orgSlug) {
  if (!user) return '';
  if (orgSlug && Array.isArray(user.memberships)) {
    const m = user.memberships.find((x) => x.orgId === orgSlug);
    if (m && m.kbom_role) return m.kbom_role;
  }
  return user.kbom_role || '';
}

export function isSecretaryAnywhere(user) {
  if (!user || user.role !== 'kbom') return false;
  if (user.kbom_role === 'sekretaris') return true;
  return Array.isArray(user.memberships) && user.memberships.some((m) => m.kbom_role === 'sekretaris');
}

export async function initAuthenticatedPage({
  activeKey,
  titleKey,
  titleText,
  adminOnly = false,
  onReady,
}) {
  // Apply initial theme/lang before auth completes
  const initTheme = getStoredUi('kometa_ui_theme', 'light') === 'dark' ? 'dark' : 'light';
  const initLang = getStoredUi('kometa_ui_lang', 'id') === 'en' ? 'en' : 'id';
  document.documentElement.setAttribute('data-theme', initTheme);
  document.documentElement.setAttribute('lang', initLang);

  let user;
  try {
    user = await api.me();
  } catch {
    window.location.href = '/login.html';
    return;
  }

  if (adminOnly && user.role !== 'admin') {
    window.location.href = '/dashboard.html';
    return;
  }

  const state = {
    user,
    theme: user.theme === 'dark' || user.theme === 'light' ? user.theme : initTheme,
    lang: user.lang === 'en' || user.lang === 'id' ? user.lang : initLang,
    units: [],
    officials: [],
    orgs: [],
    templates: [],
    workflows: [],
    facilities: [],
    notifications: [],
    letters: [],
  };
  document.documentElement.setAttribute('data-theme', state.theme);
  document.documentElement.setAttribute('lang', state.lang);
  setStoredUi('kometa_ui_theme', state.theme);
  setStoredUi('kometa_ui_lang', state.lang);

  async function refreshMaster() {
    const [u, o, og, t, wf, fac, ntf, ltr] = await Promise.all([
      api.listUnits().catch(() => []),
      api.listOfficials().catch(() => []),
      api.listOrgs().catch(() => []),
      api.listTemplates().catch(() => []),
      api.listWorkflows().catch(() => []),
      api.listFacilities().catch(() => []),
      api.listNotifications().catch(() => []),
      api.listLetters().catch(() => []),
    ]);
    state.units = u;
    state.officials = o;
    state.orgs = og;
    state.templates = t;
    state.workflows = wf;
    state.facilities = fac;
    state.notifications = ntf;
    state.letters = ltr;
  }

  async function refreshNotifications() {
    state.notifications = await api.listNotifications().catch(() => []);
    updateBadges();
  }

  await refreshMaster();

  const isSec = isSecretaryAnywhere(user);
  const roleLabel =
    user.role === 'admin'
      ? 'Administrator Sistem'
      : user.role === 'pejabat'
      ? 'Pejabat Kampus'
      : user.kbom_role === 'ketua'
      ? 'Ketua Umum KBOM'
      : user.kbom_role === 'ketupel'
      ? 'Ketua Pelaksana'
      : 'Sekretaris KBOM';

  const navGroups = [
    {
      label: tr(state.lang, 'nav.overview'),
      items: [
        { key: 'dashboard', href: '/dashboard.html', icon: 'dashboard', label: tr(state.lang, 'nav.dashboard') },
      ],
    },
    {
      label: tr(state.lang, 'nav.letters'),
      items: [
        { key: 'antrian', href: '/surat/daftar.html?mode=antrian', icon: 'inbox', label: tr(state.lang, 'nav.antrian'), badgeId: 'nav-badge-antrian' },
        ...(user.role === 'pejabat'
          ? [{ key: 'persetujuan', href: '/pejabat/persetujuan.html', icon: 'userCheck', label: state.lang === 'en' ? 'Official Approvals' : 'Persetujuan Pejabat', badgeId: 'nav-badge-pejabat' }]
          : []),
        ...(isSec
          ? [
              { key: 'buat', href: '/surat/buat.html', icon: 'plus', label: tr(state.lang, 'nav.buat') },
              { key: 'draft', href: '/surat/daftar.html?mode=draft', icon: 'edit', label: tr(state.lang, 'nav.draft') },
            ]
          : []),
        { key: 'riwayat', href: '/surat/daftar.html?mode=riwayat', icon: 'history', label: tr(state.lang, 'nav.riwayat') },
        { key: 'arsip', href: '/surat/daftar.html?mode=arsip', icon: 'archive', label: tr(state.lang, 'nav.arsip') },
      ],
    },
    ...(user.role === 'admin'
      ? [
          {
            label: tr(state.lang, 'nav.admin'),
            items: [
              { key: 'workflow', href: '/admin/workflow.html', icon: 'workflow', label: tr(state.lang, 'nav.workflow') },
              { key: 'pengguna', href: '/admin/pengguna.html', icon: 'users', label: tr(state.lang, 'nav.pengguna') },
              { key: 'unit', href: '/admin/organisasi.html?tab=units', icon: 'building', label: tr(state.lang, 'nav.unit') },
              { key: 'kbom', href: '/admin/organisasi.html?tab=kbom', icon: 'users', label: tr(state.lang, 'nav.kbom') },
              { key: 'template', href: '/admin/template.html', icon: 'template', label: tr(state.lang, 'nav.template') },
              { key: 'analytics', href: '/admin/analytics.html', icon: 'sliders', label: state.lang === 'en' ? 'Executive Analytics' : 'Analitik Eksekutif' },
              { key: 'audit-log', href: '/audit-log.html', icon: 'shield', label: tr(state.lang, 'nav.audit') },
            ],
          },
        ]
      : []),
    {
      label: tr(state.lang, 'nav.tools'),
      items: [
        { key: 'kalender', href: '/kalender.html', icon: 'calendar', label: tr(state.lang, 'nav.kalender') },
        { key: 'notifikasi', href: '/notifikasi.html', icon: 'bell', label: tr(state.lang, 'nav.notifikasi'), badgeId: 'nav-badge-notif' },
        { key: 'pengaturan', href: '/pengaturan.html', icon: 'settings', label: tr(state.lang, 'nav.pengaturan') },
      ],
    },
  ];

  const pageTitle = titleText || (titleKey ? tr(state.lang, titleKey) : 'KOMETA');

  const appRoot = document.getElementById('app-root') || document.body;
  appRoot.innerHTML = `
    <a class="skip-link" href="#page-content">Lewati ke konten</a>
    <div class="app">
      <div class="sb-backdrop" id="sb-backdrop"></div>
      <aside class="sidebar" id="kometa-sidebar" aria-label="Navigasi utama">
        <a class="brand" href="/dashboard.html" style="text-decoration:none">
          <div class="brand-mark">${brandCrestSvg(22)}</div>
          <div>
            <div class="brand-name">${tr(state.lang, 'app.name')}</div>
            <div class="brand-sub">Universitas Budi Luhur</div>
          </div>
        </a>
        <nav class="nav-scroll">
          ${navGroups
            .map(
              (grp) => `
              <div class="nav-group">${escapeHtml(grp.label)}</div>
              ${grp.items
                .map(
                  (it) => `
                  <a class="nav-item ${activeKey === it.key ? 'active' : ''}" href="${it.href}">
                    ${iconSvg(it.icon, 17)}
                    <span>${escapeHtml(it.label)}</span>
                    ${it.badgeId ? `<span class="nbadge hidden" id="${it.badgeId}">0</span>` : ''}
                  </a>`
                )
                .join('')}
            `
            )
            .join('')}
        </nav>
        <div class="sb-user">
          <div class="nm">${escapeHtml(user.full_name)}</div>
          <div class="rl">${escapeHtml(roleLabel)}</div>
        </div>
      </aside>

      <div class="main">
        <header class="topbar">
          <button type="button" class="icon-btn hamburger" id="sb-toggle" aria-label="Toggle navigasi">
            ${iconSvg('menu', 18)}
          </button>
          <div class="tb-title">
            <h1 id="topbar-title">${escapeHtml(pageTitle)}</h1>
            <nav class="crumbs" id="topbar-crumbs" aria-label="Breadcrumb"></nav>
          </div>
          <div class="tb-spacer"></div>
          <button type="button" class="icon-btn" id="btn-lang-toggle" title="Ganti Bahasa" style="width:auto;padding:0 10px;font-size:12px;font-weight:800">
            ${state.lang.toUpperCase()}
          </button>
          <button type="button" class="icon-btn" id="btn-theme-toggle" title="Ganti Tema">
            ${iconSvg(state.theme === 'dark' ? 'sun' : 'moon', 17)}
          </button>
          <a class="icon-btn" href="/notifikasi.html" title="Notifikasi" aria-label="Notifikasi">
            ${iconSvg('bell', 17)}
            <span id="tb-notif-dot" class="hidden" style="position:absolute;top:7px;right:7px;width:8px;height:8px;border-radius:50%;background:var(--err)"></span>
          </a>
          <div class="has-pop">
            <button type="button" class="tb-userchip" id="btn-user-pop" aria-haspopup="true" aria-expanded="false">
              <div class="avatar">${escapeHtml((user.full_name || 'U').slice(0, 1).toUpperCase())}</div>
              <div class="who">
                <b>${escapeHtml(user.full_name)}</b>
                <span>${escapeHtml(roleLabel)}</span>
              </div>
            </button>
            <div class="pop hidden" id="user-popover" role="menu">
              <div class="ph">${escapeHtml(user.email)}</div>
              <a class="mi" href="/pengaturan.html" style="text-decoration:none">${iconSvg('settings', 15)} Pengaturan Akun</a>
              <a class="mi" href="/verifikasi/index.html" target="_blank" rel="noopener" style="text-decoration:none">${iconSvg('qr', 15)} ${tr(state.lang, 'auth.verify')}</a>
              <div class="sep"></div>
              <button type="button" class="mi danger" id="btn-logout-action">${iconSvg('logout', 15)} ${tr(state.lang, 'auth.logout')}</button>
            </div>
          </div>
        </header>

        <main class="content" id="page-content" tabindex="-1"></main>
      </div>
    </div>
  `;

  function updateBadges() {
    const queueCount = state.letters.filter((l) => waitingOnUser(l, state.user)).length;
    const unreadCount = state.notifications.filter((n) => !n.read).length;

    ['nav-badge-antrian', 'nav-badge-pejabat'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.textContent = String(queueCount);
        el.classList.toggle('hidden', queueCount <= 0);
      }
    });

    const nBadge = document.getElementById('nav-badge-notif');
    if (nBadge) {
      nBadge.textContent = String(unreadCount);
      nBadge.classList.toggle('hidden', unreadCount <= 0);
    }

    const dot = document.getElementById('tb-notif-dot');
    if (dot) dot.classList.toggle('hidden', unreadCount <= 0);
  }

  updateBadges();

  // Sidebar toggles
  const sbToggle = document.getElementById('sb-toggle');
  const sbBackdrop = document.getElementById('sb-backdrop');
  sbToggle?.addEventListener('click', () => {
    if (window.innerWidth < 1024) {
      document.body.classList.toggle('sb-open');
    } else {
      document.body.classList.toggle('sb-collapsed');
    }
  });
  sbBackdrop?.addEventListener('click', () => document.body.classList.remove('sb-open'));

  // Theme & Lang toggles
  document.getElementById('btn-theme-toggle')?.addEventListener('click', async () => {
    const next = state.theme === 'dark' ? 'light' : 'dark';
    state.theme = next;
    document.documentElement.setAttribute('data-theme', next);
    setStoredUi('kometa_ui_theme', next);
    const btn = document.getElementById('btn-theme-toggle');
    if (btn) btn.innerHTML = iconSvg(next === 'dark' ? 'sun' : 'moon', 17);
    api.updatePreferences({ theme: next }).catch(() => {});
  });

  document.getElementById('btn-lang-toggle')?.addEventListener('click', async () => {
    const next = state.lang === 'id' ? 'en' : 'id';
    state.lang = next;
    document.documentElement.setAttribute('lang', next);
    setStoredUi('kometa_ui_lang', next);
    await api.updatePreferences({ lang: next }).catch(() => {});
    window.location.reload();
  });

  // User Popover & Logout
  const popBtn = document.getElementById('btn-user-pop');
  const popMenu = document.getElementById('user-popover');
  popBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = popMenu.classList.contains('hidden');
    popMenu.classList.toggle('hidden', !isHidden);
    popBtn.setAttribute('aria-expanded', String(isHidden));
  });
  document.addEventListener('click', () => {
    if (popMenu && !popMenu.classList.contains('hidden')) {
      popMenu.classList.add('hidden');
      popBtn?.setAttribute('aria-expanded', 'false');
    }
  });

  document.getElementById('btn-logout-action')?.addEventListener('click', async () => {
    try {
      await api.logout();
    } catch {
      // always proceed to login on logout click
    }
    window.location.href = '/login.html';
  });

  function setBreadcrumbs(items = [], customTitle) {
    if (customTitle) {
      const tEl = document.getElementById('topbar-title');
      if (tEl) tEl.textContent = customTitle;
    }
    const cEl = document.getElementById('topbar-crumbs');
    if (!cEl) return;
    if (!items.length) {
      cEl.innerHTML = '';
      return;
    }
    cEl.innerHTML = items
      .map((item, idx) => {
        const sep = idx > 0 ? '<span class="sep">/</span>' : '';
        if (item.href) {
          return `${sep}<a href="${item.href}">${escapeHtml(item.label)}</a>`;
        }
        return `${sep}<span>${escapeHtml(item.label)}</span>`;
      })
      .join('');
  }

  const mount = document.getElementById('page-content');
  if (onReady && mount) {
    await onReady({
      state,
      mount,
      toast,
      openConfirmModal,
      setBreadcrumbs,
      refreshMaster: async () => {
        await refreshMaster();
        updateBadges();
      },
      refreshNotifications,
      updateBadges,
    });
  }
}
