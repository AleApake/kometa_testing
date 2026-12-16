import { api } from '../../../services/api.js';
import { getPathSegmentAfter, getQueryParam } from '../core/config.js';
import { tr } from '../core/i18n.js';
import { iconSvg } from '../core/icons.js';
import { initAuthenticatedPage } from '../core/shell.js';
import { escapeHtml, formatDateTime } from '../core/workflow.js';

function resolveUserSlug() {
  const q = getQueryParam('id');
  if (q) return q;
  const seg = getPathSegmentAfter('pengguna');
  if (!seg || seg === 'pengguna.html') return null;
  return seg;
}

initAuthenticatedPage({
  activeKey: 'pengguna',
  titleKey: 'nav.pengguna',
  adminOnly: true,
  onReady: async ({ state, mount, toast, openConfirmModal, setBreadcrumbs }) => {
    const { user: me, orgs, officials, lang } = state;
    const detailSlug = resolveUserSlug();

    if (detailSlug) {
      setBreadcrumbs([{ label: 'Pengguna', href: '/admin/pengguna.html' }, { label: 'Detail' }], 'Detail Pengguna');
      mount.innerHTML = `<div class="card card-p">Memuat detail pengguna...</div>`;
      try {
        const [u, activity] = await Promise.all([
          api.getUser(detailSlug),
          api.getUserActivity(detailSlug).catch(() => []),
        ]);
        const org = orgs.find((o) => o.slug === u.org_id);
        const off = officials.find((o) => o.slug === u.official_id);
        setBreadcrumbs([{ label: 'Pengguna', href: '/admin/pengguna.html' }, { label: u.full_name }], u.full_name);

        mount.innerHTML = `
          <div class="section-t">
            <div>
              <h2>${escapeHtml(u.full_name)}</h2>
              <p class="sub mono">${escapeHtml(u.email)}</p>
            </div>
            <a href="/admin/pengguna.html" class="btn btn-sec btn-sm" style="text-decoration:none">${iconSvg('back', 14)} Kembali ke Daftar</a>
          </div>
          <div class="grid g2">
            <div class="card card-p">
              <h3 style="font-size:15px;font-weight:800;margin-bottom:12px">Profil Akun</h3>
              <div class="kv-row"><div class="kv-lbl">Nama Lengkap</div><div class="kv-val"><b>${escapeHtml(u.full_name)}</b></div></div>
              <div class="kv-row"><div class="kv-lbl">Email</div><div class="kv-val mono">${escapeHtml(u.email)}</div></div>
              <div class="kv-row"><div class="kv-lbl">Peran</div><div class="kv-val">${escapeHtml(u.role.toUpperCase())} ${u.kbom_role ? `(${escapeHtml(u.kbom_role)})` : ''}</div></div>
              <div class="kv-row"><div class="kv-lbl">Afiliasi Utama</div><div class="kv-val">${escapeHtml(org?.name || off?.title || 'Administrator Pusat')}</div></div>
              <div class="kv-row"><div class="kv-lbl">Status Akun</div><div class="kv-val">${u.is_active ? 'Aktif' : 'Nonaktif'}</div></div>
              ${
                u.memberships && u.memberships.length > 0
                  ? `<div style="margin-top:12px">
                       <b style="font-size:13px">Keanggotaan Organisasi (${u.memberships.length}):</b>
                       <ul style="margin:6px 0 0 18px;font-size:13px">
                         ${u.memberships
                           .map(
                             (m) =>
                               `<li>${escapeHtml(m.orgName || m.orgId)} — ${escapeHtml(m.kbom_role)}${m.position_title ? ` (${escapeHtml(m.position_title)})` : ''} ${m.is_primary ? '<b>[Utama]</b>' : ''}</li>`
                           )
                           .join('')}
                       </ul>
                     </div>`
                  : ''
              }
            </div>
            <div class="card card-p">
              <h3 style="font-size:15px;font-weight:800;margin-bottom:12px">Histori Aktivitas Pengguna (${activity.length})</h3>
              ${
                activity.length === 0
                  ? `<p style="color:var(--muted);font-size:13px">Belum ada catatan aktivitas untuk akun ini.</p>`
                  : `<div style="max-height:380px;overflow-y:auto">
                       ${activity
                         .map(
                           (a) => `
                           <div class="kv-row">
                             <div class="kv-lbl" style="width:130px;font-size:11.5px">${escapeHtml(formatDateTime(a.createdAt, lang))}</div>
                             <div class="kv-val" style="font-size:12.5px">
                               <span class="mono"><b>${escapeHtml(a.action)}</b></span> · ${escapeHtml(a.entityType)}
                               ${a.letterSubject ? `<div>Surat: <a href="/surat/detail.html?id=${encodeURIComponent(a.letterSlug)}">${escapeHtml(a.letterSubject)}</a></div>` : ''}
                               ${a.note ? `<div style="color:var(--muted)">${escapeHtml(a.note)}</div>` : ''}
                             </div>
                           </div>`
                         )
                         .join('')}
                     </div>`
              }
            </div>
          </div>`;
      } catch (err) {
        mount.innerHTML = `<div class="card card-p empty">Pengguna tidak ditemukan: ${escapeHtml(err instanceof Error ? err.message : '')}</div>`;
      }
      return;
    }

    setBreadcrumbs([{ label: 'Administrasi' }, { label: tr(lang, 'nav.pengguna') }]);

    const view = {
      users: [],
      search: '',
      roleFilter: 'all',
      modalOpen: false,
      editingUser: null,
      newName: '',
      newEmail: '',
      newPassword: '',
      newRole: 'kbom',
      newOffId: officials[0]?.slug || '',
      memberships: [],
      resetTarget: null,
      resetPw: '',
    };

    async function loadUsers() {
      try {
        view.users = await api.listUsers();
      } catch (err) {
        toast('Gagal memuat daftar pengguna', 'err', err instanceof Error ? err.message : '');
      }
      render();
    }

    function openCreateModal() {
      view.editingUser = null;
      view.newName = '';
      view.newEmail = '';
      view.newPassword = '';
      view.newRole = 'kbom';
      view.newOffId = officials[0]?.slug || '';
      view.memberships = orgs[0]
        ? [{ orgId: orgs[0].slug, kbom_role: 'sekretaris', position_title: 'Sekretaris Umum', is_primary: true }]
        : [];
      view.modalOpen = true;
      render();
    }

    function openEditModal(u) {
      view.editingUser = u;
      view.newName = u.full_name;
      view.newEmail = u.email;
      view.newPassword = '';
      view.newRole = u.role;
      view.newOffId = u.official_id || officials[0]?.slug || '';
      if (u.memberships && u.memberships.length > 0) {
        view.memberships = u.memberships.map((m) => ({ ...m }));
      } else if (u.org_id) {
        view.memberships = [{ orgId: u.org_id, kbom_role: u.kbom_role || 'sekretaris', position_title: '', is_primary: true }];
      } else {
        view.memberships = [];
      }
      view.modalOpen = true;
      render();
    }

    function renderTable() {
      const wrap = document.getElementById('users-table-wrap');
      if (!wrap) return;
      const filtered = view.users.filter((u) => {
        if (view.roleFilter !== 'all' && u.role !== view.roleFilter) return false;
        if (view.search.trim()) {
          const q = view.search.toLowerCase();
          if (!`${u.full_name} ${u.email}`.toLowerCase().includes(q)) return false;
        }
        return true;
      });

      if (filtered.length === 0) {
        wrap.innerHTML = `<div class="card card-p empty">Tidak ada pengguna ditemukan.</div>`;
        return;
      }

      wrap.innerHTML = `
        <div class="table-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>Nama &amp; Email</th>
                <th>Peran</th>
                <th>Unit / Organisasi</th>
                <th>Status</th>
                <th style="text-align:right">Aksi</th>
              </tr>
            </thead>
            <tbody>
              ${filtered
                .map((u) => {
                  const org = orgs.find((o) => o.slug === u.org_id);
                  const off = officials.find((o) => o.slug === u.official_id);
                  const memSummary =
                    u.memberships && u.memberships.length > 0
                      ? u.memberships.map((m) => `${m.orgShort || m.orgId} (${m.kbom_role || 'pengurus'})`).join(', ')
                      : org?.name;
                  const detailHref = `/admin/pengguna.html?id=${encodeURIComponent(u.slug)}`;
                  return `
                    <tr class="rowlink" data-href="${detailHref}">
                      <td>
                        <b>${escapeHtml(u.full_name)}</b>
                        <div class="t-sub mono">${escapeHtml(u.email)}</div>
                      </td>
                      <td>
                        <span class="badge b-info">${escapeHtml(u.role.toUpperCase())}</span>
                        ${u.kbom_role ? `<div class="t-sub">${escapeHtml(u.kbom_role)}</div>` : ''}
                      </td>
                      <td>${escapeHtml(memSummary || off?.title || 'Sistem Pusat')}</td>
                      <td><span class="badge ${u.is_active ? 'b-ok' : 'b-err'}">${u.is_active ? 'Aktif' : 'Nonaktif'}</span></td>
                      <td style="text-align:right" data-stop="1">
                        <div style="display:inline-flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">
                          <button type="button" class="btn btn-sec btn-sm" data-u-edit="${escapeHtml(u.slug)}">Edit</button>
                          <button type="button" class="btn btn-sec btn-sm" data-u-reset="${escapeHtml(u.slug)}">Reset Sandi</button>
                          ${
                            u.slug !== me.slug
                              ? `<button type="button" class="btn btn-sec btn-sm" data-u-toggle="${escapeHtml(u.slug)}">${u.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>
                                 <button type="button" class="btn btn-dan btn-sm" data-u-del="${escapeHtml(u.slug)}">Hapus</button>`
                              : ''
                          }
                          <a href="${detailHref}" class="btn btn-pri btn-sm" style="text-decoration:none">Detail</a>
                        </div>
                      </td>
                    </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>`;

      wrap.querySelectorAll('tr[data-href]').forEach((row) => {
        row.addEventListener('click', (e) => {
          if (e.target.closest('[data-stop]')) return;
          window.location.href = row.getAttribute('data-href');
        });
      });

      wrap.querySelectorAll('[data-u-edit]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const u = view.users.find((x) => x.slug === btn.getAttribute('data-u-edit'));
          if (u) openEditModal(u);
        });
      });
      wrap.querySelectorAll('[data-u-reset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const u = view.users.find((x) => x.slug === btn.getAttribute('data-u-reset'));
          if (u) {
            view.resetTarget = u;
            view.resetPw = '';
            render();
          }
        });
      });
      wrap.querySelectorAll('[data-u-toggle]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const u = view.users.find((x) => x.slug === btn.getAttribute('data-u-toggle'));
          if (!u) return;
          try {
            const updated = await api.updateUser(u.slug, { is_active: !u.is_active });
            view.users = view.users.map((x) => (x.slug === updated.slug ? updated : x));
            toast(updated.is_active ? 'Akun diaktifkan' : 'Akun dinonaktifkan', 'ok');
            renderTable();
          } catch (err) {
            toast('Gagal mengubah status akun', 'err', err instanceof Error ? err.message : '');
          }
        });
      });
      wrap.querySelectorAll('[data-u-del]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const u = view.users.find((x) => x.slug === btn.getAttribute('data-u-del'));
          if (!u) return;
          openConfirmModal({
            title: 'Hapus Pengguna',
            message: `Yakin ingin menghapus akun "${u.full_name}" (${u.email})?`,
            confirmText: 'Hapus Permanen',
            danger: true,
            onConfirm: async () => {
              await api.deleteUser(u.slug);
              view.users = view.users.filter((x) => x.slug !== u.slug);
              toast('Pengguna dihapus permanen', 'ok');
              renderTable();
            },
          });
        });
      });
    }

    function render() {
      mount.innerHTML = `
        <div class="section-t">
          <div>
            <h2>${escapeHtml(tr(lang, 'nav.pengguna'))}</h2>
            <p class="sub">Kelola akun Administrator, Pejabat Kampus, serta penugasan multi-organisasi pengurus KBOM.</p>
          </div>
          <div class="page-head-actions">
            <button type="button" id="btn-add-user" class="btn btn-pri btn-sm">${iconSvg('add', 15)} Tambah Pengguna</button>
          </div>
        </div>

        <div class="toolbar">
          <div class="searchbox">
            ${iconSvg('search', 16)}
            <input id="u-search" type="search" class="input" placeholder="Cari nama atau email..." value="${escapeHtml(view.search)}" />
          </div>
          <select id="u-role-filter" class="select">
            <option value="all" ${view.roleFilter === 'all' ? 'selected' : ''}>Semua Peran</option>
            <option value="kbom" ${view.roleFilter === 'kbom' ? 'selected' : ''}>KBOM</option>
            <option value="pejabat" ${view.roleFilter === 'pejabat' ? 'selected' : ''}>Pejabat Kampus</option>
            <option value="admin" ${view.roleFilter === 'admin' ? 'selected' : ''}>Administrator</option>
          </select>
        </div>

        <div id="users-table-wrap"></div>

        ${
          view.modalOpen
            ? `<div class="mback" role="dialog" aria-modal="true" aria-label="${view.editingUser ? 'Edit Pengguna' : 'Tambah Pengguna Baru'}">
                 <div class="modal wide">
                   <div class="m-head">
                     <h3>${view.editingUser ? `Edit Pengguna — ${escapeHtml(view.editingUser.full_name)}` : 'Tambah Pengguna Baru'}</h3>
                     <button type="button" id="um-close" class="icon-btn" style="width:32px;height:32px">${iconSvg('close', 16)}</button>
                   </div>
                   <form id="user-modal-form">
                     <div class="m-body">
                       <div class="f-row c2">
                         <div class="field">
                           <label for="nu-name">Nama Lengkap <span class="req">*</span></label>
                           <input id="nu-name" class="input" required value="${escapeHtml(view.newName)}" />
                         </div>
                         <div class="field">
                           <label for="nu-email">Email Universitas <span class="req">*</span></label>
                           <input id="nu-email" type="email" class="input" required value="${escapeHtml(view.newEmail)}" />
                         </div>
                       </div>
                       <div class="f-row c2">
                         <div class="field">
                           <label for="nu-pw">${view.editingUser ? 'Kata Sandi Baru (Opsional)' : 'Kata Sandi (Min. 8 karakter)'} ${!view.editingUser ? '<span class="req">*</span>' : ''}</label>
                           <input id="nu-pw" type="password" autocomplete="new-password" class="input" ${!view.editingUser ? 'required' : ''} placeholder="${view.editingUser ? 'Kosongkan jika tidak ingin mengubah' : 'Minimal 8 karakter'}" value="${escapeHtml(view.newPassword)}" />
                         </div>
                         <div class="field">
                           <label for="nu-role">Peran Utama</label>
                           <select id="nu-role" class="select">
                             <option value="kbom" ${view.newRole === 'kbom' ? 'selected' : ''}>Pengurus KBOM</option>
                             <option value="pejabat" ${view.newRole === 'pejabat' ? 'selected' : ''}>Pejabat Kampus</option>
                             <option value="admin" ${view.newRole === 'admin' ? 'selected' : ''}>Administrator</option>
                           </select>
                         </div>
                       </div>

                       ${
                         view.newRole === 'kbom'
                           ? `<div style="border-top:1px solid var(--line2);padding-top:14px;margin-top:6px">
                                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
                                  <b style="font-size:13.5px">Keanggotaan &amp; Jabatan Organisasi KBOM</b>
                                  ${orgs.length > 0 ? `<button type="button" id="btn-add-mem" class="btn btn-sec btn-sm">${iconSvg('add', 14)} Tambah Organisasi</button>` : ''}
                                </div>
                                ${
                                  orgs.length === 0
                                    ? `<div class="f-err">Belum ada organisasi KBOM. Daftarkan organisasi di menu Organisasi / KBOM terlebih dahulu.</div>`
                                    : view.memberships
                                        .map(
                                          (m, idx) => `
                                          <div style="border:1px solid var(--line);border-radius:10px;padding:12px;margin-bottom:8px;background:var(--surface2)">
                                            <div class="f-row c3">
                                              <div class="field" style="margin-bottom:0">
                                                <label>Organisasi</label>
                                                <select class="select" data-m-org="${idx}">
                                                  ${orgs.map((o) => `<option value="${escapeHtml(o.slug)}" ${m.orgId === o.slug ? 'selected' : ''}>${escapeHtml(o.short)} — ${escapeHtml(o.name)}</option>`).join('')}
                                                </select>
                                              </div>
                                              <div class="field" style="margin-bottom:0">
                                                <label>Peran KBOM</label>
                                                <select class="select" data-m-role="${idx}">
                                                  <option value="sekretaris" ${m.kbom_role === 'sekretaris' ? 'selected' : ''}>Sekretaris</option>
                                                  <option value="ketua" ${m.kbom_role === 'ketua' ? 'selected' : ''}>Ketua Umum</option>
                                                  <option value="ketupel" ${m.kbom_role === 'ketupel' ? 'selected' : ''}>Ketua Pelaksana</option>
                                                </select>
                                              </div>
                                              <div class="field" style="margin-bottom:0">
                                                <label>Jabatan Spesifik</label>
                                                <input class="input" placeholder="Misal: Sekretaris Umum" data-m-pos="${idx}" value="${escapeHtml(m.position_title || '')}" />
                                              </div>
                                            </div>
                                            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px">
                                              <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;cursor:pointer">
                                                <input type="radio" name="primary-org" data-m-primary="${idx}" ${m.is_primary ? 'checked' : ''} />
                                                <span>Organisasi Utama</span>
                                              </label>
                                              ${
                                                view.memberships.length > 1
                                                  ? `<button type="button" class="btn btn-ghost btn-sm" style="color:var(--err)" data-m-del="${idx}">Hapus baris</button>`
                                                  : ''
                                              }
                                            </div>
                                          </div>`
                                        )
                                        .join('')
                                }
                              </div>`
                           : ''
                       }

                       ${
                         view.newRole === 'pejabat'
                           ? `<div class="field">
                                <label for="nu-off">Jabatan Pejabat Kampus</label>
                                ${
                                  officials.length === 0
                                    ? `<div class="f-err">Belum ada pejabat terdaftar. Tambahkan pejabat terlebih dahulu di menu Unit Kampus.</div>`
                                    : `<select id="nu-off" class="select">
                                         <option value="">-- Pilih Pejabat --</option>
                                         ${officials.map((o) => `<option value="${escapeHtml(o.slug)}" ${view.newOffId === o.slug ? 'selected' : ''}>${escapeHtml(o.title)} — ${escapeHtml(o.name)}</option>`).join('')}
                                       </select>`
                                }
                              </div>`
                           : ''
                       }
                     </div>
                     <div class="m-foot">
                       <button type="button" id="um-cancel" class="btn btn-sec">Batal</button>
                       <button type="submit" class="btn btn-pri">Simpan</button>
                     </div>
                   </form>
                 </div>
               </div>`
            : ''
        }

        ${
          view.resetTarget
            ? `<div class="mback" role="dialog" aria-modal="true" aria-label="Reset Kata Sandi">
                 <div class="modal">
                   <div class="m-head">
                     <h3>Reset Kata Sandi Pengguna</h3>
                     <button type="button" id="rm-close" class="icon-btn" style="width:32px;height:32px">${iconSvg('close', 16)}</button>
                   </div>
                   <form id="reset-pw-form">
                     <div class="m-body">
                       <p style="font-size:13px;color:var(--muted);margin-bottom:12px">Atur kata sandi baru untuk <b>${escapeHtml(view.resetTarget.full_name)}</b> (<span class="mono">${escapeHtml(view.resetTarget.email)}</span>).</p>
                       <div class="field" style="margin-bottom:0">
                         <label for="rst-pw">Kata Sandi Baru (Minimal 8 karakter) <span class="req">*</span></label>
                         <input id="rst-pw" type="password" autocomplete="new-password" class="input" required value="${escapeHtml(view.resetPw)}" />
                       </div>
                     </div>
                     <div class="m-foot">
                       <button type="button" id="rm-cancel" class="btn btn-sec">Batal</button>
                       <button type="submit" class="btn btn-pri">Reset Kata Sandi</button>
                     </div>
                   </form>
                 </div>
               </div>`
            : ''
        }
      `;

      document.getElementById('btn-add-user')?.addEventListener('click', openCreateModal);
      document.getElementById('u-search')?.addEventListener('input', (e) => { view.search = e.target.value; renderTable(); });
      document.getElementById('u-role-filter')?.addEventListener('change', (e) => { view.roleFilter = e.target.value; renderTable(); });

      // Modal events
      document.getElementById('um-close')?.addEventListener('click', () => { view.modalOpen = false; render(); });
      document.getElementById('um-cancel')?.addEventListener('click', () => { view.modalOpen = false; render(); });
      document.getElementById('nu-name')?.addEventListener('input', (e) => { view.newName = e.target.value; });
      document.getElementById('nu-email')?.addEventListener('input', (e) => { view.newEmail = e.target.value; });
      document.getElementById('nu-pw')?.addEventListener('input', (e) => { view.newPassword = e.target.value; });
      document.getElementById('nu-role')?.addEventListener('change', (e) => { view.newRole = e.target.value; render(); });
      document.getElementById('nu-off')?.addEventListener('change', (e) => { view.newOffId = e.target.value; });
      document.getElementById('btn-add-mem')?.addEventListener('click', () => {
        const unused = orgs.find((o) => !view.memberships.some((m) => m.orgId === o.slug)) || orgs[0];
        if (!unused) return;
        view.memberships.push({ orgId: unused.slug, kbom_role: 'sekretaris', position_title: '', is_primary: view.memberships.length === 0 });
        render();
      });

      mount.querySelectorAll('[data-m-org]').forEach((el) => {
        el.addEventListener('change', (e) => {
          view.memberships[Number(el.getAttribute('data-m-org'))].orgId = e.target.value;
        });
      });
      mount.querySelectorAll('[data-m-role]').forEach((el) => {
        el.addEventListener('change', (e) => {
          view.memberships[Number(el.getAttribute('data-m-role'))].kbom_role = e.target.value;
        });
      });
      mount.querySelectorAll('[data-m-pos]').forEach((el) => {
        el.addEventListener('input', (e) => {
          view.memberships[Number(el.getAttribute('data-m-pos'))].position_title = e.target.value;
        });
      });
      mount.querySelectorAll('[data-m-primary]').forEach((el) => {
        el.addEventListener('change', () => {
          const targetIdx = Number(el.getAttribute('data-m-primary'));
          view.memberships = view.memberships.map((m, i) => ({ ...m, is_primary: i === targetIdx }));
        });
      });
      mount.querySelectorAll('[data-m-del]').forEach((el) => {
        el.addEventListener('click', () => {
          const idx = Number(el.getAttribute('data-m-del'));
          view.memberships = view.memberships.filter((_, i) => i !== idx);
          if (view.memberships.length > 0 && !view.memberships.some((m) => m.is_primary)) {
            view.memberships[0].is_primary = true;
          }
          render();
        });
      });

      document.getElementById('user-modal-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!view.editingUser && view.newPassword.length < 8) {
          toast('Kata sandi awal wajib diisi minimal 8 karakter', 'warn');
          return;
        }
        if (view.editingUser && view.newPassword && view.newPassword.length < 8) {
          toast('Kata sandi baru minimal 8 karakter', 'warn');
          return;
        }
        const primaryMem = view.memberships.find((m) => m.is_primary) || view.memberships[0];
        if (view.newRole === 'kbom' && !primaryMem) {
          toast('Pilih minimal 1 organisasi untuk akun KBOM', 'warn');
          return;
        }
        try {
          const payload = {
            full_name: view.newName.trim(),
            email: view.newEmail.trim().toLowerCase(),
            password: view.newPassword,
            role: view.newRole,
            role_code: view.newRole,
            kbom_role: view.newRole === 'kbom' ? (primaryMem?.kbom_role || 'sekretaris') : '',
            org_id: view.newRole === 'kbom' ? (primaryMem?.orgId || null) : null,
            org_slug: view.newRole === 'kbom' ? (primaryMem?.orgId || null) : null,
            official_id: view.newRole === 'pejabat' ? (view.newOffId || null) : null,
            official_slug: view.newRole === 'pejabat' ? (view.newOffId || null) : null,
            memberships_input: view.newRole === 'kbom' ? view.memberships : [],
          };
          if (view.editingUser) {
            const patch = { ...payload };
            if (!view.newPassword) delete patch.password;
            await api.updateUser(view.editingUser.slug, patch);
            toast('Data pengguna diperbarui', 'ok');
          } else {
            await api.createUser({ ...payload, slug: `u-${Date.now().toString(36)}` });
            toast('Pengguna baru ditambahkan', 'ok');
          }
          view.modalOpen = false;
          await loadUsers();
        } catch (err) {
          toast('Gagal menyimpan pengguna', 'err', err instanceof Error ? err.message : '');
        }
      });

      document.getElementById('rm-close')?.addEventListener('click', () => { view.resetTarget = null; render(); });
      document.getElementById('rm-cancel')?.addEventListener('click', () => { view.resetTarget = null; render(); });
      document.getElementById('rst-pw')?.addEventListener('input', (e) => { view.resetPw = e.target.value; });
      document.getElementById('reset-pw-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!view.resetTarget) return;
        if (view.resetPw.length < 8) {
          toast('Kata sandi baru minimal 8 karakter', 'warn');
          return;
        }
        try {
          const res = await api.resetUserPassword(view.resetTarget.slug, view.resetPw);
          view.resetTarget = null;
          view.resetPw = '';
          toast('Kata sandi direset', 'ok', res.detail);
          render();
        } catch (err) {
          toast('Gagal mereset kata sandi', 'err', err instanceof Error ? err.message : '');
        }
      });

      renderTable();
    }

    await loadUsers();
  },
});
