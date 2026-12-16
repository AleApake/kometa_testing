import { api } from '../../../services/api.js';
import { getQueryParam, resolveMediaSrc } from '../core/config.js';
import { tr } from '../core/i18n.js';
import { iconSvg } from '../core/icons.js';
import { initAuthenticatedPage } from '../core/shell.js';
import { escapeHtml, formatDateTime, statusBadgeClass } from '../core/workflow.js';

const AUTHORITY_OPTIONS = [
  'Persetujuan Internal / Fakultas',
  'Persetujuan Kegiatan Mahasiswa',
  'Peminjaman Fasilitas Kampus',
  'Perizinan Dispen / Akademik',
  'Pengesahan BEM Universitas',
  'Pengesahan Akhir Universitas (DKKA)',
];

function resolveRouteState() {
  const path = window.location.pathname.replace(/\/+$/, '');
  const qTab = getQueryParam('tab');
  const qId = getQueryParam('id');
  const qMem = getQueryParam('memberId');

  // Check clean URL patterns like /kbom/:id/anggota/:memberId, /kbom/:id, /unit/:id
  const mMem = path.match(/^\/kbom\/([^/]+)\/anggota\/([^/]+)$/);
  if (mMem) return { tab: 'kbom', detailId: decodeURIComponent(mMem[1]), memberId: decodeURIComponent(mMem[2]) };

  const mKbom = path.match(/^\/kbom\/([^/]+)$/);
  if (mKbom) return { tab: 'kbom', detailId: decodeURIComponent(mKbom[1]), memberId: null };

  const mUnit = path.match(/^\/unit\/([^/]+)$/);
  if (mUnit) return { tab: 'units', detailId: decodeURIComponent(mUnit[1]), memberId: null };

  let defaultTab = 'kbom';
  if (qTab && ['kbom', 'units', 'officials', 'facilities'].includes(qTab)) defaultTab = qTab;
  else if (path.startsWith('/unit')) defaultTab = 'units';

  return { tab: defaultTab, detailId: qId, memberId: qMem };
}

const route = resolveRouteState();

initAuthenticatedPage({
  activeKey: route.tab === 'units' || route.tab === 'officials' || route.tab === 'facilities' ? 'unit' : 'kbom',
  titleText: 'Organisasi, Unit & Pejabat Kampus',
  onReady: async ({ state, mount, toast, openConfirmModal, setBreadcrumbs, refreshMaster }) => {
    const { user, lang } = state;
    const isAdmin = user.role === 'admin';

    // ── DETAIL: UNIT DETAIL ─────────────────────────────────────────────
    if (route.tab === 'units' && route.detailId) {
      const unit = state.units.find((u) => u.slug === route.detailId);
      const unitOfficials = state.officials.filter((o) => o.unitId === route.detailId);
      const unitOrgs = state.orgs.filter((o) => o.facultyUnitId === route.detailId);
      setBreadcrumbs(
        [{ label: 'Unit Kampus', href: '/admin/organisasi.html?tab=units' }, { label: unit?.code || 'Detail' }],
        unit?.name || 'Detail Unit'
      );
      if (!unit) {
        mount.innerHTML = `<div class="card card-p">Unit kampus tidak ditemukan.</div>`;
        return;
      }
      mount.innerHTML = `
        <div class="section-t">
          <div><h2>${escapeHtml(unit.name)}</h2><p class="sub">${escapeHtml(unit.kind)} · Kode <span class="mono">${escapeHtml(unit.code)}</span></p></div>
          <a href="/admin/organisasi.html?tab=units" class="btn btn-sec btn-sm" style="text-decoration:none">${iconSvg('back', 14)} Kembali</a>
        </div>
        <div class="grid g2">
          <div class="card card-p">
            <h3 style="font-size:15px;font-weight:800;margin-bottom:12px">Pejabat pada Unit (${unitOfficials.length})</h3>
            ${
              unitOfficials.length
                ? unitOfficials
                    .map(
                      (o) => `
                      <div class="kv-row">
                        <div class="kv-lbl">${escapeHtml(o.title)}</div>
                        <div class="kv-val"><b>${escapeHtml(o.name)}</b> <span class="mono" style="font-size:12px;color:var(--muted)">(${escapeHtml(o.nip || '—')})</span></div>
                      </div>`
                    )
                    .join('')
                : `<p style="color:var(--muted)">Belum ada pejabat terdaftar pada unit ini.</p>`
            }
          </div>
          <div class="card card-p">
            <h3 style="font-size:15px;font-weight:800;margin-bottom:12px">Organisasi di Bawah Unit (${unitOrgs.length})</h3>
            ${
              unitOrgs.length
                ? unitOrgs
                    .map(
                      (o) => `
                      <div class="kv-row">
                        <div class="kv-lbl">${escapeHtml(o.category)}</div>
                        <div class="kv-val"><a href="/admin/organisasi.html?tab=kbom&id=${encodeURIComponent(o.slug)}"><b>${escapeHtml(o.name)}</b></a></div>
                      </div>`
                    )
                    .join('')
                : `<p style="color:var(--muted)">Tidak ada organisasi fakultas khusus di unit ini.</p>`
            }
          </div>
        </div>`;
      return;
    }

    // ── DETAIL: KBOM MEMBER DETAIL ──────────────────────────────────────
    if (route.tab === 'kbom' && route.detailId && route.memberId) {
      const org = state.orgs.find((o) => o.slug === route.detailId);
      const member = org?.members?.find((m) => String(m.id) === String(route.memberId));
      setBreadcrumbs(
        [
          { label: 'KBOM', href: '/admin/organisasi.html?tab=kbom' },
          { label: org?.short || 'Org', href: `/admin/organisasi.html?tab=kbom&id=${encodeURIComponent(route.detailId)}` },
          { label: member?.name || 'Anggota' },
        ],
        member?.name || 'Detail Anggota'
      );
      if (!member) {
        mount.innerHTML = `<div class="card card-p">Data anggota tidak ditemukan.</div>`;
        return;
      }
      const orgLetters = await api.listLetters(org.slug).catch(() => []);
      const picLetters = orgLetters.filter(
        (l) =>
          (l.data?.['Nama PIC'] || '').toLowerCase() === member.name.toLowerCase() ||
          (l.data?.['NIM PIC'] || '') === member.nim
      );
      mount.innerHTML = `
        <div class="section-t">
          <div><h2>${escapeHtml(member.name)}</h2><p class="sub">${escapeHtml(member.role)} · ${escapeHtml(org?.name || '')}</p></div>
          <a href="/admin/organisasi.html?tab=kbom&id=${encodeURIComponent(org.slug)}" class="btn btn-sec btn-sm" style="text-decoration:none">${iconSvg('back', 14)} Kembali ke ${escapeHtml(org?.short || 'Org')}</a>
        </div>
        <div class="grid g2">
          <div class="card card-p">
            <h3 style="font-size:15px;font-weight:800;margin-bottom:12px">Profil Pengurus / Anggota</h3>
            <div class="kv-row"><div class="kv-lbl">Nama</div><div class="kv-val"><b>${escapeHtml(member.name)}</b></div></div>
            <div class="kv-row"><div class="kv-lbl">Jabatan</div><div class="kv-val">${escapeHtml(member.role)}</div></div>
            <div class="kv-row"><div class="kv-lbl">NIM</div><div class="kv-val mono">${escapeHtml(member.nim)}</div></div>
            <div class="kv-row"><div class="kv-lbl">Email</div><div class="kv-val mono">${escapeHtml(member.email || '—')}</div></div>
            <div class="kv-row"><div class="kv-lbl">Telepon</div><div class="kv-val mono">${escapeHtml(member.phone || '—')}</div></div>
          </div>
          <div class="card card-p">
            <h3 style="font-size:15px;font-weight:800;margin-bottom:12px">Surat Sebagai PIC (${picLetters.length})</h3>
            ${
              picLetters.length
                ? picLetters
                    .map(
                      (l) => `
                      <div class="kv-row">
                        <div class="kv-lbl mono" style="font-size:12px">${escapeHtml(l.nomor || 'Draft')}</div>
                        <div class="kv-val"><a href="/surat/detail.html?id=${encodeURIComponent(l.slug)}">${escapeHtml(l.subject)}</a></div>
                      </div>`
                    )
                    .join('')
                : `<p style="color:var(--muted)">Belum ada surat tercatat dengan anggota ini sebagai PIC.</p>`
            }
          </div>
        </div>`;
      return;
    }

    // ── DETAIL: KBOM ORG DETAIL & MEMBERS CRUD ──────────────────────────
    if (route.tab === 'kbom' && route.detailId) {
      let orgLetters = await api.listLetters(route.detailId).catch(() => []);
      const kView = {
        mModal: false,
        editingMember: null,
        mName: '',
        mRole: 'Anggota',
        mNim: '',
        mPhone: '',
        mEmail: '',
      };

      function renderOrgDetail() {
        const org = state.orgs.find((o) => o.slug === route.detailId);
        setBreadcrumbs(
          [{ label: 'KBOM', href: '/admin/organisasi.html?tab=kbom' }, { label: org?.short || 'Detail' }],
          org?.name || 'Detail Organisasi'
        );
        if (!org) {
          mount.innerHTML = `<div class="card card-p">Organisasi tidak ditemukan.</div>`;
          return;
        }
        const canEdit = isAdmin || (user.role === 'kbom' && user.org_id === org.slug && user.kbom_role === 'ketua');
        const logoSrc = resolveMediaSrc(org.logoUrl);

        mount.innerHTML = `
          <div class="section-t">
            <div><h2>${escapeHtml(org.name)}</h2><p class="sub">${escapeHtml(org.category)} · ${escapeHtml(org.orgScope || 'ORM')}/${escapeHtml(org.code)}</p></div>
            <div class="page-head-actions">
              <a href="/admin/organisasi.html?tab=kbom" class="btn btn-sec btn-sm" style="text-decoration:none">${iconSvg('back', 14)} Daftar KBOM</a>
              ${canEdit ? `<button type="button" id="btn-add-member" class="btn btn-pri btn-sm">${iconSvg('add', 14)} Tambah Anggota</button>` : ''}
            </div>
          </div>

          <div class="card card-p" style="margin-bottom:16px">
            <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap">
              <div class="logo-prev">${logoSrc ? `<img src="${escapeHtml(logoSrc)}" alt="${escapeHtml(org.short)}" />` : escapeHtml(org.short)}</div>
              <div style="flex:1">
                <h3 style="font-size:17px;font-weight:800">${escapeHtml(org.name)}</h3>
                <div style="font-size:13px;color:var(--muted)">
                  Kategori: <b>${escapeHtml(org.category)}</b> · Format Nomor: <span class="mono">${escapeHtml(org.orgScope || 'ORM')}/${escapeHtml(org.code)}</span>
                  ${org.periodeKepengurusan ? ` · Periode ${escapeHtml(org.periodeKepengurusan)}` : ''}
                  ${org.email ? ` · ${escapeHtml(org.email)}` : ''}
                </div>
                ${org.address ? `<div style="font-size:12.5px;color:var(--muted);margin-top:2px">${escapeHtml(org.address)}</div>` : ''}
              </div>
            </div>
          </div>

          <div class="table-wrap" style="margin-bottom:18px">
            <table class="tbl">
              <thead><tr><th>Nama Anggota</th><th>Jabatan</th><th>NIM</th><th>Kontak</th><th style="text-align:right">Aksi</th></tr></thead>
              <tbody>
                ${
                  (org.members || []).length
                    ? org.members
                        .map((m) => {
                          const mHref = `/admin/organisasi.html?tab=kbom&id=${encodeURIComponent(org.slug)}&memberId=${encodeURIComponent(String(m.id))}`;
                          return `
                            <tr class="rowlink" data-href="${mHref}">
                              <td><b>${escapeHtml(m.name)}</b></td>
                              <td>${escapeHtml(m.role)}</td>
                              <td class="mono">${escapeHtml(m.nim)}</td>
                              <td class="mono">${escapeHtml(m.email || m.phone || '—')}</td>
                              <td style="text-align:right" data-stop="1">
                                <div style="display:inline-flex;gap:6px">
                                  ${
                                    canEdit
                                      ? `<button type="button" class="btn btn-sec btn-sm" data-m-edit="${m.id}">Edit</button>
                                         <button type="button" class="btn btn-dan btn-sm" data-m-del="${m.id}">Hapus</button>`
                                      : ''
                                  }
                                  <a href="${mHref}" class="btn btn-pri btn-sm" style="text-decoration:none">Detail</a>
                                </div>
                              </td>
                            </tr>`;
                        })
                        .join('')
                    : `<tr><td colspan="5" style="text-align:center;color:var(--muted);padding:24px">Belum ada pengurus atau anggota terdaftar pada organisasi ini.</td></tr>`
                }
              </tbody>
            </table>
          </div>

          <div class="card card-p">
            <h3 style="font-size:15px;font-weight:800;margin-bottom:12px">Histori Surat Organisasi (${orgLetters.length})</h3>
            ${
              orgLetters.length
                ? orgLetters
                    .map(
                      (l) => `
                      <div class="kv-row">
                        <div class="kv-lbl mono" style="font-size:12px">${escapeHtml(l.nomor || 'Draft')}</div>
                        <div class="kv-val" style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
                          <a href="/surat/detail.html?id=${encodeURIComponent(l.slug)}"><b>${escapeHtml(l.subject)}</b></a>
                          <span class="badge ${statusBadgeClass(l.status)}" style="font-size:11px;padding:2px 8px">${escapeHtml(tr(lang, `st.${l.status}`))} · ${escapeHtml(formatDateTime(l.updated_at, lang))}</span>
                        </div>
                      </div>`
                    )
                    .join('')
                : `<p style="color:var(--muted);font-size:13px">Belum ada pengajuan surat dari organisasi ini.</p>`
            }
          </div>

          ${
            kView.mModal
              ? `<div class="mback" role="dialog" aria-modal="true" aria-label="${kView.editingMember ? 'Edit Anggota' : 'Tambah Anggota KBOM'}">
                   <div class="modal">
                     <div class="m-head">
                       <h3>${kView.editingMember ? 'Edit Anggota' : `Tambah Anggota ${escapeHtml(org.short)}`}</h3>
                       <button type="button" id="mm-close" class="icon-btn" style="width:32px;height:32px">${iconSvg('close', 16)}</button>
                     </div>
                     <form id="member-form">
                       <div class="m-body">
                         <div class="field"><label>Nama Lengkap <span class="req">*</span></label><input id="mm-name" class="input" required value="${escapeHtml(kView.mName)}" /></div>
                         <div class="field"><label>Jabatan <span class="req">*</span></label><input id="mm-role" class="input" required value="${escapeHtml(kView.mRole)}" /></div>
                         <div class="f-row c2">
                           <div class="field"><label>NIM <span class="req">*</span></label><input id="mm-nim" class="input mono" required value="${escapeHtml(kView.mNim)}" /></div>
                           <div class="field"><label>No. HP / WhatsApp</label><input id="mm-phone" class="input mono" value="${escapeHtml(kView.mPhone)}" /></div>
                         </div>
                         <div class="field"><label>Email</label><input id="mm-email" type="email" class="input" value="${escapeHtml(kView.mEmail)}" /></div>
                       </div>
                       <div class="m-foot">
                         <button type="button" id="mm-cancel" class="btn btn-sec">Batal</button>
                         <button type="submit" class="btn btn-pri">Simpan</button>
                       </div>
                     </form>
                   </div>
                 </div>`
              : ''
          }
        `;

        mount.querySelectorAll('tr[data-href]').forEach((row) => {
          row.addEventListener('click', (e) => {
            if (e.target.closest('[data-stop]')) return;
            window.location.href = row.getAttribute('data-href');
          });
        });

        document.getElementById('btn-add-member')?.addEventListener('click', () => {
          kView.editingMember = null;
          kView.mName = '';
          kView.mRole = 'Anggota';
          kView.mNim = '';
          kView.mPhone = '';
          kView.mEmail = '';
          kView.mModal = true;
          renderOrgDetail();
        });
        mount.querySelectorAll('[data-m-edit]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const m = org.members.find((x) => String(x.id) === btn.getAttribute('data-m-edit'));
            if (!m) return;
            kView.editingMember = m;
            kView.mName = m.name;
            kView.mRole = m.role;
            kView.mNim = m.nim;
            kView.mPhone = m.phone || '';
            kView.mEmail = m.email || '';
            kView.mModal = true;
            renderOrgDetail();
          });
        });
        mount.querySelectorAll('[data-m-del]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const mid = Number(btn.getAttribute('data-m-del'));
            openConfirmModal({
              title: 'Hapus Anggota',
              message: 'Yakin ingin menghapus anggota dari daftar organisasi?',
              confirmText: 'Hapus',
              danger: true,
              onConfirm: async () => {
                await api.deleteMember(org.slug, mid);
                await refreshMaster();
                toast('Anggota dihapus', 'ok');
                renderOrgDetail();
              },
            });
          });
        });

        document.getElementById('mm-close')?.addEventListener('click', () => { kView.mModal = false; renderOrgDetail(); });
        document.getElementById('mm-cancel')?.addEventListener('click', () => { kView.mModal = false; renderOrgDetail(); });
        document.getElementById('mm-name')?.addEventListener('input', (e) => { kView.mName = e.target.value; });
        document.getElementById('mm-role')?.addEventListener('input', (e) => { kView.mRole = e.target.value; });
        document.getElementById('mm-nim')?.addEventListener('input', (e) => { kView.mNim = e.target.value; });
        document.getElementById('mm-phone')?.addEventListener('input', (e) => { kView.mPhone = e.target.value; });
        document.getElementById('mm-email')?.addEventListener('input', (e) => { kView.mEmail = e.target.value; });
        document.getElementById('member-form')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          try {
            const payload = {
              name: kView.mName.trim(),
              role: kView.mRole.trim(),
              nim: kView.mNim.trim(),
              phone: kView.mPhone.trim(),
              email: kView.mEmail.trim(),
            };
            if (kView.editingMember) {
              await api.updateMember(org.slug, kView.editingMember.id, payload);
              toast('Data anggota diperbarui', 'ok');
            } else {
              await api.addMember(org.slug, payload);
              toast('Anggota organisasi ditambahkan', 'ok');
            }
            kView.mModal = false;
            await refreshMaster();
            renderOrgDetail();
          } catch (err) {
            toast('Gagal menyimpan anggota', 'err', err instanceof Error ? err.message : '');
          }
        });
      }

      renderOrgDetail();
      return;
    }

    // ── MAIN TABBED MANAGEMENT (KBOM / UNITS / OFFICIALS / FACILITIES) ───
    let allFacilities = await api.listFacilities(isAdmin).catch(() => state.facilities || []);

    const v = {
      tab: route.tab,
      search: '',
      catFilter: 'all',
      // Org modal
      orgModal: false,
      editingOrg: null,
      oName: '', oShort: '', oCode: '001', oCategory: 'HIMA', oScope: 'ORM', oFacultyId: '', oPeriode: '2025/2026', oEmail: '', oAddress: '', oPhone: '',
      // Unit modal
      unitModal: false,
      editingUnit: null,
      uName: '', uCode: '', uKind: 'Fakultas',
      // Official modal
      offModal: false,
      editingOff: null,
      ofName: '', ofTitle: '', ofNip: '', ofEmail: '', ofUnitId: '', ofTahap: 'tahap2', ofAuths: [],
      // Official letters modal
      lettersOff: null,
      offLetters: [],
      loadingOffLetters: false,
      // Facility modal
      facModal: false,
      editingFac: null,
      fName: '', fCode: '',
    };

    function renderMainBody() {
      const wrap = document.getElementById('orgs-tab-body');
      if (!wrap) return;
      const q = v.search.trim().toLowerCase();

      if (v.tab === 'kbom') {
        const filtered = state.orgs.filter((o) => {
          if (v.catFilter !== 'all' && o.category !== v.catFilter) return false;
          if (q && !`${o.name} ${o.short} ${o.code}`.toLowerCase().includes(q)) return false;
          return true;
        });

        if (filtered.length === 0) {
          wrap.innerHTML = `<div class="card card-p empty"><div class="eic">${iconSvg('clipboard', 22)}</div><b>Belum ada Organisasi KBOM terdaftar</b><p>Administrator dapat menambahkan Himpunan Mahasiswa, BEM Fakultas, UKM, maupun Komunitas untuk memulai korespondensi.</p></div>`;
          return;
        }

        wrap.innerHTML = `
          <div class="grid g2">
            ${filtered
              .map((o) => {
                const logoSrc = resolveMediaSrc(o.logoUrl);
                const detailHref = `/admin/organisasi.html?tab=kbom&id=${encodeURIComponent(o.slug)}`;
                return `
                  <div class="type-card" style="flex-direction:column;gap:12px;cursor:default">
                    <div class="org-card-top" data-href="${detailHref}" style="display:flex;gap:14px;align-items:flex-start;width:100%;cursor:pointer">
                      <span class="logo-prev" style="width:48px;height:48px;font-size:12px">
                        ${logoSrc ? `<img src="${escapeHtml(logoSrc)}" alt="${escapeHtml(o.short)}" />` : escapeHtml(o.short)}
                      </span>
                      <div style="flex:1;min-width:0">
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                          <b>${escapeHtml(o.name)}</b>
                          <div style="display:inline-flex;gap:6px">
                            <span class="badge b-info" style="font-size:11px;padding:2px 8px">${escapeHtml(o.category)}</span>
                            <span class="badge ${o.is_active ? 'b-ok' : 'b-err'}" style="font-size:11px;padding:2px 8px">${o.is_active ? 'Aktif' : 'Nonaktif'}</span>
                          </div>
                        </div>
                        <p>
                          ${escapeHtml(o.email || 'Belum ada email')} · Kode <span class="mono">${escapeHtml(o.orgScope || 'ORM')}/${escapeHtml(o.code)}</span>
                          ${o.periodeKepengurusan ? ` · Periode ${escapeHtml(o.periodeKepengurusan)}` : ''}
                        </p>
                        <span class="tcode">${(o.members || []).length} Pengurus &amp; Anggota terdaftar</span>
                      </div>
                    </div>
                    <div style="display:flex;gap:6px;justify-content:flex-end;width:100%;border-top:1px solid var(--line2);padding-top:10px;flex-wrap:wrap">
                      ${
                        isAdmin
                          ? `<button type="button" class="btn btn-sec btn-sm" data-og-edit="${escapeHtml(o.slug)}">Edit</button>
                             <button type="button" class="btn btn-sec btn-sm" data-og-toggle="${escapeHtml(o.slug)}">${o.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>
                             <button type="button" class="btn btn-dan btn-sm" data-og-del="${escapeHtml(o.slug)}">Hapus</button>`
                          : ''
                      }
                      <a href="${detailHref}" class="btn btn-pri btn-sm" style="text-decoration:none">Kelola Anggota &rarr;</a>
                    </div>
                  </div>`;
              })
              .join('')}
          </div>`;

        wrap.querySelectorAll('.org-card-top[data-href]').forEach((el) => {
          el.addEventListener('click', () => { window.location.href = el.getAttribute('data-href'); });
        });
        wrap.querySelectorAll('[data-og-edit]').forEach((b) => {
          b.addEventListener('click', () => {
            const o = state.orgs.find((x) => x.slug === b.getAttribute('data-og-edit'));
            if (!o) return;
            v.editingOrg = o;
            v.oName = o.name; v.oShort = o.short; v.oCode = o.code; v.oCategory = o.category;
            v.oScope = o.orgScope || (o.category === 'UKM' ? 'UKM' : 'ORM');
            v.oFacultyId = o.facultyUnitId || ''; v.oPeriode = o.periodeKepengurusan || '';
            v.oEmail = o.email || ''; v.oAddress = o.address || ''; v.oPhone = o.phone || '';
            v.orgModal = true;
            render();
          });
        });
        wrap.querySelectorAll('[data-og-toggle]').forEach((b) => {
          b.addEventListener('click', async () => {
            const o = state.orgs.find((x) => x.slug === b.getAttribute('data-og-toggle'));
            if (!o) return;
            try {
              await api.updateOrg(o.slug, { is_active: !o.is_active });
              await refreshMaster();
              toast(o.is_active ? 'Organisasi dinonaktifkan' : 'Organisasi diaktifkan', 'ok');
              renderMainBody();
            } catch (err) {
              toast('Gagal mengubah status organisasi', 'err', err instanceof Error ? err.message : '');
            }
          });
        });
        wrap.querySelectorAll('[data-og-del]').forEach((b) => {
          b.addEventListener('click', () => {
            const o = state.orgs.find((x) => x.slug === b.getAttribute('data-og-del'));
            if (!o) return;
            openConfirmModal({
              title: 'Hapus Organisasi KBOM',
              message: `Yakin ingin menghapus "${o.name}" secara permanen?`,
              confirmText: 'Hapus',
              danger: true,
              onConfirm: async () => {
                await api.deleteOrg(o.slug);
                await refreshMaster();
                toast('Organisasi dihapus permanen', 'ok');
                render();
              },
            });
          });
        });
        return;
      }

      if (v.tab === 'units') {
        const filtered = state.units.filter((u) => `${u.name} ${u.code} ${u.kind}`.toLowerCase().includes(q));
        if (filtered.length === 0) {
          wrap.innerHTML = `<div class="card card-p empty"><div class="eic">${iconSvg('building', 22)}</div><b>Belum ada Fakultas atau Unit Kampus</b><p>Daftarkan fakultas, program studi, atau direktorat universitas untuk menjadi unit afiliasi pejabat dan organisasi.</p></div>`;
          return;
        }
        wrap.innerHTML = `
          <div class="table-wrap">
            <table class="tbl">
              <thead><tr><th>Nama Unit / Fakultas</th><th>Kode</th><th>Jenis</th><th>Status</th><th style="text-align:right">Aksi</th></tr></thead>
              <tbody>
                ${filtered
                  .map((u) => {
                    const count = state.officials.filter((o) => o.unitId === u.slug).length;
                    const uHref = `/admin/organisasi.html?tab=units&id=${encodeURIComponent(u.slug)}`;
                    return `
                      <tr class="rowlink" data-href="${uHref}">
                        <td><b>${escapeHtml(u.name)}</b><div class="t-sub">${count} pejabat terdaftar</div></td>
                        <td class="mono">${escapeHtml(u.code)}</td>
                        <td>${escapeHtml(u.kind)}</td>
                        <td><span class="badge ${u.is_active ? 'b-ok' : 'b-err'}">${u.is_active ? 'Aktif' : 'Nonaktif'}</span></td>
                        <td style="text-align:right" data-stop="1">
                          <div style="display:inline-flex;gap:6px">
                            ${
                              isAdmin
                                ? `<button type="button" class="btn btn-sec btn-sm" data-un-edit="${escapeHtml(u.slug)}">Edit</button>
                                   <button type="button" class="btn btn-sec btn-sm" data-un-toggle="${escapeHtml(u.slug)}">${u.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>
                                   <button type="button" class="btn btn-dan btn-sm" data-un-del="${escapeHtml(u.slug)}">Hapus</button>`
                                : ''
                            }
                            <a href="${uHref}" class="btn btn-pri btn-sm" style="text-decoration:none">Detail</a>
                          </div>
                        </td>
                      </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>`;

        wrap.querySelectorAll('tr[data-href]').forEach((r) => {
          r.addEventListener('click', (e) => {
            if (e.target.closest('[data-stop]')) return;
            window.location.href = r.getAttribute('data-href');
          });
        });
        wrap.querySelectorAll('[data-un-edit]').forEach((b) => {
          b.addEventListener('click', () => {
            const u = state.units.find((x) => x.slug === b.getAttribute('data-un-edit'));
            if (!u) return;
            v.editingUnit = u; v.uName = u.name; v.uCode = u.code; v.uKind = u.kind;
            v.unitModal = true; render();
          });
        });
        wrap.querySelectorAll('[data-un-toggle]').forEach((b) => {
          b.addEventListener('click', async () => {
            const u = state.units.find((x) => x.slug === b.getAttribute('data-un-toggle'));
            if (!u) return;
            try {
              await api.updateUnit(u.slug, { is_active: !u.is_active });
              await refreshMaster();
              toast(u.is_active ? 'Unit dinonaktifkan' : 'Unit diaktifkan', 'ok');
              renderMainBody();
            } catch (err) {
              toast('Gagal mengubah status unit', 'err', err instanceof Error ? err.message : '');
            }
          });
        });
        wrap.querySelectorAll('[data-un-del]').forEach((b) => {
          b.addEventListener('click', () => {
            const u = state.units.find((x) => x.slug === b.getAttribute('data-un-del'));
            if (!u) return;
            openConfirmModal({
              title: 'Hapus Unit / Fakultas',
              message: `Yakin ingin menghapus "${u.name}" permanen?`,
              confirmText: 'Hapus',
              danger: true,
              onConfirm: async () => {
                await api.deleteUnit(u.slug);
                await refreshMaster();
                toast('Unit dihapus permanen', 'ok');
                render();
              },
            });
          });
        });
        return;
      }

      if (v.tab === 'officials') {
        const filtered = state.officials.filter((o) => `${o.name} ${o.title} ${o.unit} ${o.nip} ${o.email || ''}`.toLowerCase().includes(q));
        if (filtered.length === 0) {
          wrap.innerHTML = `<div class="card card-p empty"><div class="eic">${iconSvg('userCheck', 22)}</div><b>Belum ada Pejabat Penyetuju Kampus</b><p>Daftarkan pejabat struktural (Dekan, Kaprodi, DKKA, Presiden/Wapres BEM U, dll.) agar dapat disusun ke dalam Alur Persetujuan.</p></div>`;
          return;
        }
        wrap.innerHTML = `
          <div class="table-wrap">
            <table class="tbl">
              <thead><tr><th>Nama &amp; Email Pejabat</th><th>Jabatan &amp; Kewenangan</th><th>Unit</th><th>NIP / NIM</th><th>Status</th><th style="text-align:right">Aksi</th></tr></thead>
              <tbody>
                ${filtered
                  .map(
                    (o) => `
                    <tr>
                      <td><b>${escapeHtml(o.name)}</b>${o.email ? `<div class="t-sub mono">${escapeHtml(o.email)}</div>` : ''}</td>
                      <td>
                        <div>${escapeHtml(o.title)}</div>
                        ${(o.authorities || []).length ? `<div class="t-sub">${escapeHtml(o.authorities.join(' · '))}</div>` : ''}
                      </td>
                      <td>${escapeHtml(o.unit || '—')}</td>
                      <td class="mono">${escapeHtml(o.nip || '—')}</td>
                      <td><span class="badge ${o.is_active ? 'b-ok' : 'b-err'}">${o.is_active ? 'Aktif' : 'Nonaktif'}</span></td>
                      <td style="text-align:right">
                        <div style="display:inline-flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">
                          <button type="button" class="btn btn-sec btn-sm" data-of-letters="${escapeHtml(o.slug)}">Surat Ditangani</button>
                          ${
                            isAdmin
                              ? `<button type="button" class="btn btn-sec btn-sm" data-of-edit="${escapeHtml(o.slug)}">Edit</button>
                                 <button type="button" class="btn btn-sec btn-sm" data-of-toggle="${escapeHtml(o.slug)}">${o.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>
                                 <button type="button" class="btn btn-dan btn-sm" data-of-del="${escapeHtml(o.slug)}">Hapus</button>`
                              : ''
                          }
                        </div>
                      </td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </div>`;

        wrap.querySelectorAll('[data-of-letters]').forEach((b) => {
          b.addEventListener('click', async () => {
            const o = state.officials.find((x) => x.slug === b.getAttribute('data-of-letters'));
            if (!o) return;
            v.lettersOff = o; v.offLetters = []; v.loadingOffLetters = true; render();
            try {
              v.offLetters = await api.getOfficialLetters(o.slug);
            } catch (err) {
              toast('Gagal memuat surat pejabat', 'err', err instanceof Error ? err.message : '');
            } finally {
              v.loadingOffLetters = false; render();
            }
          });
        });
        wrap.querySelectorAll('[data-of-edit]').forEach((b) => {
          b.addEventListener('click', () => {
            const o = state.officials.find((x) => x.slug === b.getAttribute('data-of-edit'));
            if (!o) return;
            v.editingOff = o; v.ofName = o.name; v.ofTitle = o.title; v.ofNip = o.nip || '';
            v.ofEmail = o.email || ''; v.ofUnitId = o.unitId || ''; v.ofTahap = o.tahap || 'tahap2';
            v.ofAuths = [...(o.authorities || [])]; v.offModal = true; render();
          });
        });
        wrap.querySelectorAll('[data-of-toggle]').forEach((b) => {
          b.addEventListener('click', async () => {
            const o = state.officials.find((x) => x.slug === b.getAttribute('data-of-toggle'));
            if (!o) return;
            try {
              await api.updateOfficial(o.slug, { is_active: !o.is_active });
              await refreshMaster();
              toast(o.is_active ? 'Pejabat dinonaktifkan' : 'Pejabat diaktifkan', 'ok');
              renderMainBody();
            } catch (err) {
              toast('Gagal mengubah status pejabat', 'err', err instanceof Error ? err.message : '');
            }
          });
        });
        wrap.querySelectorAll('[data-of-del]').forEach((b) => {
          b.addEventListener('click', () => {
            const o = state.officials.find((x) => x.slug === b.getAttribute('data-of-del'));
            if (!o) return;
            openConfirmModal({
              title: 'Hapus Pejabat Kampus',
              message: `Yakin ingin menghapus "${o.name}" (${o.title}) permanen?`,
              confirmText: 'Hapus',
              danger: true,
              onConfirm: async () => {
                await api.deleteOfficial(o.slug);
                await refreshMaster();
                toast('Pejabat dihapus permanen', 'ok');
                render();
              },
            });
          });
        });
        return;
      }

      // tab === 'facilities'
      const filteredFac = allFacilities.filter((f) => `${f.name} ${f.code}`.toLowerCase().includes(q));
      if (filteredFac.length === 0) {
        wrap.innerHTML = `<div class="card card-p empty"><div class="eic">${iconSvg('calendar', 22)}</div><b>Belum ada Fasilitas Kampus terdaftar</b><p>Daftarkan ruangan/fasilitas (misalnya Aula, Auditorium, Lapangan, Ruang Seminar) untuk pilihan peminjaman di wizard Buat Surat.</p></div>`;
        return;
      }
      wrap.innerHTML = `
        <div class="table-wrap">
          <table class="tbl">
            <thead><tr><th>Nama Fasilitas</th><th>Kode</th><th>Status</th>${isAdmin ? '<th style="text-align:right">Aksi</th>' : ''}</tr></thead>
            <tbody>
              ${filteredFac
                .map(
                  (f) => `
                  <tr>
                    <td><b>${escapeHtml(f.name)}</b></td>
                    <td class="mono">${escapeHtml(f.code || '—')}</td>
                    <td><span class="badge ${f.is_active ? 'b-ok' : 'b-err'}">${f.is_active ? 'Aktif' : 'Nonaktif'}</span></td>
                    ${
                      isAdmin
                        ? `<td style="text-align:right">
                             <div style="display:inline-flex;gap:6px">
                               <button type="button" class="btn btn-sec btn-sm" data-fc-edit="${f.id}">Edit</button>
                               <button type="button" class="btn btn-sec btn-sm" data-fc-toggle="${f.id}">${f.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>
                               <button type="button" class="btn btn-dan btn-sm" data-fc-del="${f.id}">Hapus</button>
                             </div>
                           </td>`
                        : ''
                    }
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>`;

      wrap.querySelectorAll('[data-fc-edit]').forEach((b) => {
        b.addEventListener('click', () => {
          const f = allFacilities.find((x) => String(x.id) === b.getAttribute('data-fc-edit'));
          if (!f) return;
          v.editingFac = f; v.fName = f.name; v.fCode = f.code || ''; v.facModal = true; render();
        });
      });
      wrap.querySelectorAll('[data-fc-toggle]').forEach((b) => {
        b.addEventListener('click', async () => {
          const f = allFacilities.find((x) => String(x.id) === b.getAttribute('data-fc-toggle'));
          if (!f) return;
          try {
            await api.updateFacility(f.id, { is_active: !f.is_active });
            allFacilities = await api.listFacilities(isAdmin);
            await refreshMaster();
            toast(f.is_active ? 'Fasilitas dinonaktifkan' : 'Fasilitas diaktifkan', 'ok');
            renderMainBody();
          } catch (err) {
            toast('Gagal mengubah status fasilitas', 'err', err instanceof Error ? err.message : '');
          }
        });
      });
      wrap.querySelectorAll('[data-fc-del]').forEach((b) => {
        b.addEventListener('click', () => {
          const f = allFacilities.find((x) => String(x.id) === b.getAttribute('data-fc-del'));
          if (!f) return;
          openConfirmModal({
            title: 'Hapus Fasilitas Kampus',
            message: `Yakin ingin menghapus fasilitas "${f.name}" permanen?`,
            confirmText: 'Hapus',
            danger: true,
            onConfirm: async () => {
              await api.deleteFacility(f.id);
              allFacilities = await api.listFacilities(isAdmin);
              await refreshMaster();
              toast('Fasilitas dihapus permanen', 'ok');
              render();
            },
          });
        });
      });
    }

    function render() {
      setBreadcrumbs([{ label: 'Administrasi' }, { label: 'Organisasi, Unit & Pejabat' }]);

      mount.innerHTML = `
        <div class="section-t">
          <div>
            <h2>Organisasi KBOM, Unit Kampus &amp; Pejabat</h2>
            <p class="sub">Kelola seluruh entitas organisasi kemahasiswaan, fakultas, pejabat penyetuju, dan fasilitas kampus.</p>
          </div>
          ${
            isAdmin
              ? `<div class="page-head-actions">
                   <button type="button" id="btn-new-org" class="btn btn-pri btn-sm">${iconSvg('add', 14)} Organisasi KBOM</button>
                   <button type="button" id="btn-new-unit" class="btn btn-sec btn-sm">${iconSvg('add', 14)} Unit / Fakultas</button>
                   <button type="button" id="btn-new-off" class="btn btn-sec btn-sm">${iconSvg('add', 14)} Pejabat</button>
                   <button type="button" id="btn-new-fac" class="btn btn-sec btn-sm">${iconSvg('add', 14)} Fasilitas</button>
                 </div>`
              : ''
          }
        </div>

        <div class="tabs">
          <button type="button" class="tab${v.tab === 'kbom' ? ' on' : ''}" data-otab="kbom">Organisasi KBOM (${state.orgs.length})</button>
          <button type="button" class="tab${v.tab === 'units' ? ' on' : ''}" data-otab="units">Fakultas &amp; Unit Kampus (${state.units.length})</button>
          <button type="button" class="tab${v.tab === 'officials' ? ' on' : ''}" data-otab="officials">Pejabat Penyetuju (${state.officials.length})</button>
          <button type="button" class="tab${v.tab === 'facilities' ? ' on' : ''}" data-otab="facilities">Fasilitas Kampus (${allFacilities.length})</button>
        </div>

        <div class="toolbar">
          <div class="searchbox">
            ${iconSvg('search', 16)}
            <input id="o-search" type="search" class="input" placeholder="Cari organisasi, unit, pejabat, atau fasilitas..." value="${escapeHtml(v.search)}" />
          </div>
          ${
            v.tab === 'kbom'
              ? `<select id="o-cat" class="select">
                   <option value="all" ${v.catFilter === 'all' ? 'selected' : ''}>Semua Kategori</option>
                   <option value="HIMA" ${v.catFilter === 'HIMA' ? 'selected' : ''}>Himpunan Mahasiswa (HIMA)</option>
                   <option value="BEM" ${v.catFilter === 'BEM' ? 'selected' : ''}>BEM Fakultas</option>
                   <option value="UKM" ${v.catFilter === 'UKM' ? 'selected' : ''}>Unit Kegiatan Mahasiswa (UKM)</option>
                   <option value="Komunitas" ${v.catFilter === 'Komunitas' ? 'selected' : ''}>Komunitas Mahasiswa</option>
                 </select>`
              : ''
          }
        </div>

        <div id="orgs-tab-body"></div>

        ${
          v.orgModal
            ? `<div class="mback" role="dialog" aria-modal="true" aria-label="${v.editingOrg ? 'Edit Organisasi' : 'Tambah Organisasi'}">
                 <div class="modal wide">
                   <div class="m-head">
                     <h3>${v.editingOrg ? `Edit Organisasi — ${escapeHtml(v.editingOrg.short)}` : 'Tambah Organisasi KBOM Baru'}</h3>
                     <button type="button" id="om-close" class="icon-btn" style="width:32px;height:32px">${iconSvg('close', 16)}</button>
                   </div>
                   <form id="org-modal-form">
                     <div class="m-body">
                       <div class="f-row c2">
                         <div class="field"><label for="og-name">Nama Lengkap Organisasi <span class="req">*</span></label><input id="og-name" class="input" required placeholder="Contoh: Himpunan Mahasiswa Teknik Informatika" value="${escapeHtml(v.oName)}" /></div>
                         <div class="field"><label for="og-short">Singkatan Resmi <span class="req">*</span></label><input id="og-short" class="input" required placeholder="Contoh: HIMATIF" value="${escapeHtml(v.oShort)}" /></div>
                       </div>
                       <div class="f-row c3">
                         <div class="field">
                           <label for="og-cat">Kategori Organisasi</label>
                           <select id="og-cat" class="select">
                             <option value="HIMA" ${v.oCategory === 'HIMA' ? 'selected' : ''}>Himpunan Mahasiswa (HIMA)</option>
                             <option value="BEM" ${v.oCategory === 'BEM' ? 'selected' : ''}>BEM Fakultas</option>
                             <option value="UKM" ${v.oCategory === 'UKM' ? 'selected' : ''}>Unit Kegiatan Mahasiswa (UKM)</option>
                             <option value="Komunitas" ${v.oCategory === 'Komunitas' ? 'selected' : ''}>Komunitas Mahasiswa</option>
                           </select>
                         </div>
                         <div class="field">
                           <label for="og-scope">Scope Penomoran Surat</label>
                           <select id="og-scope" class="select">
                             <option value="ORM" ${v.oScope === 'ORM' ? 'selected' : ''}>ORM (HIMA / BEM / Komunitas)</option>
                             <option value="UKM" ${v.oScope === 'UKM' ? 'selected' : ''}>UKM (Unit Kegiatan Mahasiswa)</option>
                           </select>
                         </div>
                         <div class="field"><label for="og-code">Kode Urut Organisasi</label><input id="og-code" class="input mono" required placeholder="002" value="${escapeHtml(v.oCode)}" /></div>
                       </div>
                       <div class="f-row c2">
                         <div class="field">
                           <label for="og-fac">Fakultas / Unit Induk</label>
                           <select id="og-fac" class="select">
                             <option value="">-- Tingkat Universitas / Tidak terikat --</option>
                             ${state.units.map((u) => `<option value="${escapeHtml(u.slug)}" ${v.oFacultyId === u.slug ? 'selected' : ''}>${escapeHtml(u.name)} (${escapeHtml(u.code)})</option>`).join('')}
                           </select>
                         </div>
                         <div class="field"><label for="og-per">Periode Kepengurusan</label><input id="og-per" class="input" placeholder="Contoh: 2025/2026" value="${escapeHtml(v.oPeriode)}" /></div>
                       </div>
                       <div class="f-row c2">
                         <div class="field"><label for="og-email">Email Resmi Organisasi</label><input id="og-email" type="email" class="input" value="${escapeHtml(v.oEmail)}" /></div>
                         <div class="field"><label for="og-phone">Telepon / Narahubung</label><input id="og-phone" class="input" value="${escapeHtml(v.oPhone)}" /></div>
                       </div>
                       <div class="field" style="margin-bottom:0"><label for="og-addr">Alamat Sekretariat (Kop Surat)</label><input id="og-addr" class="input" value="${escapeHtml(v.oAddress)}" /></div>
                     </div>
                     <div class="m-foot">
                       <button type="button" id="om-cancel" class="btn btn-sec">Batal</button>
                       <button type="submit" class="btn btn-pri">Simpan Organisasi</button>
                     </div>
                   </form>
                 </div>
               </div>`
            : ''
        }

        ${
          v.unitModal
            ? `<div class="mback" role="dialog" aria-modal="true" aria-label="${v.editingUnit ? 'Edit Unit' : 'Tambah Unit'}">
                 <div class="modal">
                   <div class="m-head">
                     <h3>${v.editingUnit ? 'Edit Unit / Fakultas' : 'Tambah Unit / Fakultas Kampus'}</h3>
                     <button type="button" id="unm-close" class="icon-btn" style="width:32px;height:32px">${iconSvg('close', 16)}</button>
                   </div>
                   <form id="unit-modal-form">
                     <div class="m-body">
                       <div class="field"><label for="un-name">Nama Unit / Fakultas <span class="req">*</span></label><input id="un-name" class="input" required value="${escapeHtml(v.uName)}" /></div>
                       <div class="f-row c2">
                         <div class="field"><label for="un-code">Kode Singkat <span class="req">*</span></label><input id="un-code" class="input mono" required value="${escapeHtml(v.uCode)}" /></div>
                         <div class="field">
                           <label for="un-kind">Jenis Unit</label>
                           <select id="un-kind" class="select">
                             ${['Fakultas', 'Program Studi', 'Direktorat', 'Organisasi Universitas', 'Unit Lainnya']
                               .map((k) => `<option value="${k}" ${v.uKind === k ? 'selected' : ''}>${k}</option>`)
                               .join('')}
                           </select>
                         </div>
                       </div>
                     </div>
                     <div class="m-foot">
                       <button type="button" id="unm-cancel" class="btn btn-sec">Batal</button>
                       <button type="submit" class="btn btn-pri">Simpan</button>
                     </div>
                   </form>
                 </div>
               </div>`
            : ''
        }

        ${
          v.offModal
            ? `<div class="mback" role="dialog" aria-modal="true" aria-label="${v.editingOff ? 'Edit Pejabat' : 'Tambah Pejabat'}">
                 <div class="modal wide">
                   <div class="m-head">
                     <h3>${v.editingOff ? 'Edit Data Pejabat' : 'Tambah Pejabat Kampus'}</h3>
                     <button type="button" id="ofm-close" class="icon-btn" style="width:32px;height:32px">${iconSvg('close', 16)}</button>
                   </div>
                   <form id="off-modal-form">
                     <div class="m-body">
                       <div class="f-row c2">
                         <div class="field"><label for="of-name">Nama &amp; Gelar <span class="req">*</span></label><input id="of-name" class="input" required value="${escapeHtml(v.ofName)}" /></div>
                         <div class="field"><label for="of-title">Jabatan Resmi <span class="req">*</span></label><input id="of-title" class="input" required placeholder="Contoh: Dekan FTI / Direktur DKKA" value="${escapeHtml(v.ofTitle)}" /></div>
                       </div>
                       <div class="f-row c2">
                         <div class="field"><label for="of-nip">NIP / NIM</label><input id="of-nip" class="input mono" value="${escapeHtml(v.ofNip)}" /></div>
                         <div class="field"><label for="of-email">Email Pejabat</label><input id="of-email" type="email" class="input" placeholder="pejabat@budiluhur.ac.id" value="${escapeHtml(v.ofEmail)}" /></div>
                       </div>
                       <div class="f-row c2">
                         <div class="field">
                           <label for="of-unit">Fakultas / Unit Kampus</label>
                           <select id="of-unit" class="select">
                             <option value="">-- Tidak terikat unit --</option>
                             ${state.units.map((u) => `<option value="${escapeHtml(u.slug)}" ${v.ofUnitId === u.slug ? 'selected' : ''}>${escapeHtml(u.name)} (${escapeHtml(u.code)})</option>`).join('')}
                           </select>
                         </div>
                         <div class="field">
                           <label for="of-tahap">Tahap Penyetujuan Default</label>
                           <select id="of-tahap" class="select">
                             <option value="tahap2" ${v.ofTahap === 'tahap2' ? 'selected' : ''}>Tahap II (Pejabat Kampus)</option>
                             <option value="internal" ${v.ofTahap === 'internal' ? 'selected' : ''}>Tahap I (Internal / BEM)</option>
                             <option value="final" ${v.ofTahap === 'final' ? 'selected' : ''}>Pengesahan Akhir</option>
                           </select>
                         </div>
                       </div>
                       <div class="field" style="margin-bottom:0">
                         <label>Kewenangan Persetujuan (Multi-pilihan)</label>
                         <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px">
                           ${AUTHORITY_OPTIONS.map(
                             (auth) => `
                             <label class="checkrow" style="margin-bottom:0;padding:8px 10px">
                               <input type="checkbox" data-of-auth="${escapeHtml(auth)}" ${v.ofAuths.includes(auth) ? 'checked' : ''} />
                               <span style="font-size:12.5px;color:var(--ink2)">${escapeHtml(auth)}</span>
                             </label>`
                           ).join('')}
                         </div>
                       </div>
                     </div>
                     <div class="m-foot">
                       <button type="button" id="ofm-cancel" class="btn btn-sec">Batal</button>
                       <button type="submit" class="btn btn-pri">Simpan</button>
                     </div>
                   </form>
                 </div>
               </div>`
            : ''
        }

        ${
          v.lettersOff
            ? `<div class="mback" role="dialog" aria-modal="true" aria-label="Surat Ditangani Pejabat">
                 <div class="modal wide">
                   <div class="m-head">
                     <h3>Daftar Surat Ditangani — ${escapeHtml(v.lettersOff.name)}</h3>
                     <button type="button" id="ofl-close" class="icon-btn" style="width:32px;height:32px">${iconSvg('close', 16)}</button>
                   </div>
                   <div class="m-body">
                     ${
                       v.loadingOffLetters
                         ? `<p>Memuat daftar surat dari database...</p>`
                         : v.offLetters.length === 0
                         ? `<div class="empty">Belum ada surat yang ditujukan kepada atau ditangani oleh pejabat ini.</div>`
                         : `<div style="display:grid;gap:8px">
                              ${v.offLetters
                                .map(
                                  (l) => `
                                  <a href="/surat/detail.html?id=${encodeURIComponent(l.id)}" class="cal-ev-card" style="text-decoration:none;margin-bottom:0">
                                    <div style="display:flex;justify-content:space-between;gap:8px">
                                      <span class="mono" style="font-size:12px;color:var(--muted)">${escapeHtml(l.nomor || 'Draft')}</span>
                                      <span class="badge ${statusBadgeClass(l.status)}" style="font-size:11px;padding:2px 8px">${escapeHtml(tr(lang, `st.${l.status}`))}</span>
                                    </div>
                                    <div class="cal-ev-title">${escapeHtml(l.subject)}</div>
                                    <div class="cal-ev-meta">${escapeHtml(l.orgName)} · ${escapeHtml(l.templateName)} · ${escapeHtml(formatDateTime(l.createdAt, lang))}</div>
                                  </a>`
                                )
                                .join('')}
                            </div>`
                     }
                   </div>
                 </div>
               </div>`
            : ''
        }

        ${
          v.facModal
            ? `<div class="mback" role="dialog" aria-modal="true" aria-label="${v.editingFac ? 'Edit Fasilitas' : 'Tambah Fasilitas'}">
                 <div class="modal">
                   <div class="m-head">
                     <h3>${v.editingFac ? 'Edit Fasilitas Kampus' : 'Tambah Fasilitas Kampus'}</h3>
                     <button type="button" id="fcm-close" class="icon-btn" style="width:32px;height:32px">${iconSvg('close', 16)}</button>
                   </div>
                   <form id="fac-modal-form">
                     <div class="m-body">
                       <div class="field"><label for="fc-name">Nama Fasilitas / Ruangan <span class="req">*</span></label><input id="fc-name" class="input" required placeholder="Contoh: Auditorium Utama / Ruang Teater" value="${escapeHtml(v.fName)}" /></div>
                       <div class="field"><label for="fc-code">Kode Singkat</label><input id="fc-code" class="input mono" placeholder="Contoh: AUD" value="${escapeHtml(v.fCode)}" /></div>
                     </div>
                     <div class="m-foot">
                       <button type="button" id="fcm-cancel" class="btn btn-sec">Batal</button>
                       <button type="submit" class="btn btn-pri">Simpan</button>
                     </div>
                   </form>
                 </div>
               </div>`
            : ''
        }
      `;

      // Tabs & filters
      mount.querySelectorAll('[data-otab]').forEach((b) => {
        b.addEventListener('click', () => {
          v.tab = b.getAttribute('data-otab');
          render();
        });
      });
      document.getElementById('o-search')?.addEventListener('input', (e) => { v.search = e.target.value; renderMainBody(); });
      document.getElementById('o-cat')?.addEventListener('change', (e) => { v.catFilter = e.target.value; renderMainBody(); });

      // New buttons
      document.getElementById('btn-new-org')?.addEventListener('click', () => {
        v.editingOrg = null; v.oName = ''; v.oShort = ''; v.oCode = String(state.orgs.length + 1).padStart(3, '0');
        v.oCategory = 'HIMA'; v.oScope = 'ORM'; v.oFacultyId = state.units[0]?.slug || '';
        v.oPeriode = '2025/2026'; v.oEmail = ''; v.oAddress = ''; v.oPhone = '';
        v.orgModal = true; render();
      });
      document.getElementById('btn-new-unit')?.addEventListener('click', () => {
        v.editingUnit = null; v.uName = ''; v.uCode = ''; v.uKind = 'Fakultas';
        v.unitModal = true; render();
      });
      document.getElementById('btn-new-off')?.addEventListener('click', () => {
        v.editingOff = null; v.ofName = ''; v.ofTitle = ''; v.ofNip = ''; v.ofEmail = '';
        v.ofUnitId = state.units[0]?.slug || ''; v.ofTahap = 'tahap2'; v.ofAuths = [];
        v.offModal = true; render();
      });
      document.getElementById('btn-new-fac')?.addEventListener('click', () => {
        v.editingFac = null; v.fName = ''; v.fCode = '';
        v.facModal = true; render();
      });

      // Org Modal bindings
      document.getElementById('om-close')?.addEventListener('click', () => { v.orgModal = false; render(); });
      document.getElementById('om-cancel')?.addEventListener('click', () => { v.orgModal = false; render(); });
      document.getElementById('og-name')?.addEventListener('input', (e) => { v.oName = e.target.value; });
      document.getElementById('og-short')?.addEventListener('input', (e) => { v.oShort = e.target.value; });
      document.getElementById('og-cat')?.addEventListener('change', (e) => {
        v.oCategory = e.target.value;
        v.oScope = v.oCategory === 'UKM' ? 'UKM' : 'ORM';
        const sc = document.getElementById('og-scope');
        if (sc) sc.value = v.oScope;
      });
      document.getElementById('og-scope')?.addEventListener('change', (e) => { v.oScope = e.target.value; });
      document.getElementById('og-code')?.addEventListener('input', (e) => { v.oCode = e.target.value; });
      document.getElementById('og-fac')?.addEventListener('change', (e) => { v.oFacultyId = e.target.value; });
      document.getElementById('og-per')?.addEventListener('input', (e) => { v.oPeriode = e.target.value; });
      document.getElementById('og-email')?.addEventListener('input', (e) => { v.oEmail = e.target.value; });
      document.getElementById('og-phone')?.addEventListener('input', (e) => { v.oPhone = e.target.value; });
      document.getElementById('og-addr')?.addEventListener('input', (e) => { v.oAddress = e.target.value; });
      document.getElementById('org-modal-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const payload = {
            name: v.oName.trim(),
            short: v.oShort.trim(),
            code: v.oCode.trim(),
            category: v.oCategory,
            orgScope: v.oScope,
            facultyUnitId: v.oFacultyId || null,
            periodeKepengurusan: v.oPeriode.trim(),
            email: v.oEmail.trim(),
            address: v.oAddress.trim(),
            phone: v.oPhone.trim(),
          };
          if (v.editingOrg) {
            await api.updateOrg(v.editingOrg.slug, payload);
            toast('Data organisasi diperbarui', 'ok');
          } else {
            await api.createOrg({ slug: `org-${v.oShort.toLowerCase().replace(/[^a-z0-9]/g, '') || Date.now()}`, ...payload });
            toast('Organisasi KBOM ditambahkan', 'ok');
          }
          v.orgModal = false;
          v.tab = 'kbom';
          await refreshMaster();
          render();
        } catch (err) {
          toast('Gagal menyimpan organisasi', 'err', err instanceof Error ? err.message : '');
        }
      });

      // Unit Modal bindings
      document.getElementById('unm-close')?.addEventListener('click', () => { v.unitModal = false; render(); });
      document.getElementById('unm-cancel')?.addEventListener('click', () => { v.unitModal = false; render(); });
      document.getElementById('un-name')?.addEventListener('input', (e) => { v.uName = e.target.value; });
      document.getElementById('un-code')?.addEventListener('input', (e) => { v.uCode = e.target.value; });
      document.getElementById('un-kind')?.addEventListener('change', (e) => { v.uKind = e.target.value; });
      document.getElementById('unit-modal-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          if (v.editingUnit) {
            await api.updateUnit(v.editingUnit.slug, { name: v.uName.trim(), code: v.uCode.trim().toUpperCase(), kind: v.uKind.trim() });
            toast('Unit / Fakultas diperbarui', 'ok');
          } else {
            await api.createUnit({
              slug: `unit-${v.uCode.toLowerCase().replace(/[^a-z0-9]/g, '') || Date.now()}`,
              name: v.uName.trim(),
              code: v.uCode.trim().toUpperCase(),
              kind: v.uKind.trim(),
            });
            toast('Unit / Fakultas ditambahkan', 'ok');
          }
          v.unitModal = false;
          v.tab = 'units';
          await refreshMaster();
          render();
        } catch (err) {
          toast('Gagal menyimpan unit', 'err', err instanceof Error ? err.message : '');
        }
      });

      // Official Modal bindings
      document.getElementById('ofm-close')?.addEventListener('click', () => { v.offModal = false; render(); });
      document.getElementById('ofm-cancel')?.addEventListener('click', () => { v.offModal = false; render(); });
      document.getElementById('of-name')?.addEventListener('input', (e) => { v.ofName = e.target.value; });
      document.getElementById('of-title')?.addEventListener('input', (e) => { v.ofTitle = e.target.value; });
      document.getElementById('of-nip')?.addEventListener('input', (e) => { v.ofNip = e.target.value; });
      document.getElementById('of-email')?.addEventListener('input', (e) => { v.ofEmail = e.target.value; });
      document.getElementById('of-unit')?.addEventListener('change', (e) => { v.ofUnitId = e.target.value; });
      document.getElementById('of-tahap')?.addEventListener('change', (e) => { v.ofTahap = e.target.value; });
      mount.querySelectorAll('[data-of-auth]').forEach((cb) => {
        cb.addEventListener('change', () => {
          const auth = cb.getAttribute('data-of-auth');
          if (cb.checked) {
            if (!v.ofAuths.includes(auth)) v.ofAuths.push(auth);
          } else {
            v.ofAuths = v.ofAuths.filter((a) => a !== auth);
          }
        });
      });
      document.getElementById('off-modal-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const payload = {
            name: v.ofName.trim(),
            title: v.ofTitle.trim(),
            nip: v.ofNip.trim(),
            email: v.ofEmail.trim().toLowerCase(),
            unitId: v.ofUnitId || null,
            tahap: v.ofTahap,
            authorities: v.ofAuths,
          };
          if (v.editingOff) {
            await api.updateOfficial(v.editingOff.slug, payload);
            toast('Data pejabat diperbarui', 'ok');
          } else {
            await api.createOfficial({ slug: `of-${Date.now().toString(36)}`, ...payload });
            toast('Pejabat kampus ditambahkan', 'ok');
          }
          v.offModal = false;
          v.tab = 'officials';
          await refreshMaster();
          render();
        } catch (err) {
          toast('Gagal menyimpan pejabat', 'err', err instanceof Error ? err.message : '');
        }
      });

      document.getElementById('ofl-close')?.addEventListener('click', () => { v.lettersOff = null; render(); });

      // Facility Modal bindings
      document.getElementById('fcm-close')?.addEventListener('click', () => { v.facModal = false; render(); });
      document.getElementById('fcm-cancel')?.addEventListener('click', () => { v.facModal = false; render(); });
      document.getElementById('fc-name')?.addEventListener('input', (e) => { v.fName = e.target.value; });
      document.getElementById('fc-code')?.addEventListener('input', (e) => { v.fCode = e.target.value; });
      document.getElementById('fac-modal-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          if (v.editingFac) {
            await api.updateFacility(v.editingFac.id, { name: v.fName.trim(), code: v.fCode.trim().toUpperCase() });
            toast('Fasilitas diperbarui', 'ok');
          } else {
            await api.createFacility({ name: v.fName.trim(), code: v.fCode.trim().toUpperCase() });
            toast('Fasilitas kampus ditambahkan', 'ok');
          }
          v.facModal = false;
          v.tab = 'facilities';
          allFacilities = await api.listFacilities(isAdmin);
          await refreshMaster();
          render();
        } catch (err) {
          toast('Gagal menyimpan fasilitas', 'err', err instanceof Error ? err.message : '');
        }
      });

      renderMainBody();
    }

    render();
  },
});
