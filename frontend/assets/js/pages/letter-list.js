import { api } from '../../../services/api.js';
import { getQueryParam } from '../core/config.js';
import { tr } from '../core/i18n.js';
import { iconSvg } from '../core/icons.js';
import { initAuthenticatedPage, isSecretaryAnywhere } from '../core/shell.js';
import { countProgressRatio, escapeHtml, formatDateTime, statusBadgeClass, waitingOnUser } from '../core/workflow.js';

function resolveMode() {
  const attr = document.body?.getAttribute('data-list-mode');
  if (attr) return attr;
  const q = (getQueryParam('mode') || '').toLowerCase();
  if (['antrian', 'draft', 'riwayat', 'arsip', 'persetujuan'].includes(q)) return q;
  const p = window.location.pathname.replace(/\/+$/, '');
  if (p === '/draft') return 'draft';
  if (p === '/riwayat') return 'riwayat';
  if (p === '/arsip') return 'arsip';
  if (p.includes('/persetujuan')) return 'persetujuan';
  return 'antrian';
}

const mode = resolveMode();
const activeKey = mode === 'persetujuan' ? 'persetujuan' : mode;

initAuthenticatedPage({
  activeKey,
  titleKey: mode === 'persetujuan' ? undefined : `nav.${mode}`,
  titleText: mode === 'persetujuan' ? 'Persetujuan Pejabat Kampus' : undefined,
  onReady: async ({ state, mount, toast, setBreadcrumbs }) => {
    const { user, orgs, templates, lang } = state;
    const isSec = isSecretaryAnywhere(user);

    const modeTitle =
      mode === 'persetujuan'
        ? 'Antrian Persetujuan Pejabat'
        : mode === 'antrian'
        ? tr(lang, 'nav.antrian')
        : mode === 'draft'
        ? tr(lang, 'nav.draft')
        : mode === 'riwayat'
        ? tr(lang, 'nav.riwayat')
        : tr(lang, 'nav.arsip');

    setBreadcrumbs([{ label: tr(lang, 'nav.letters') }, { label: modeTitle }]);

    const view = {
      letters: [],
      loading: true,
      search: '',
      statusFilter: 'all',
      typeFilter: 'all',
      orgFilter: 'all',
      onlyMine: mode === 'persetujuan' || (mode === 'antrian' && user.role === 'pejabat'),
    };

    async function load() {
      view.loading = true;
      render();
      try {
        view.letters = mode === 'arsip' ? await api.listArchives() : await api.listLetters();
      } catch (err) {
        toast('Gagal memuat daftar surat', 'err', err instanceof Error ? err.message : '');
      } finally {
        view.loading = false;
        render();
      }
    }

    function getFiltered() {
      return view.letters.filter((l) => {
        if (mode === 'antrian' || mode === 'persetujuan') {
          if (!['DIAJUKAN', 'MENUNGGU_PERSETUJUAN', 'ON_PROGRESS'].includes(l.status)) return false;
          if (view.onlyMine && !waitingOnUser(l, user)) return false;
        } else if (mode === 'draft') {
          if (!['DRAFT', 'REVISI'].includes(l.status)) return false;
        } else if (mode === 'arsip') {
          if (!['SELESAI', 'DITOLAK'].includes(l.status)) return false;
        }

        if (view.statusFilter !== 'all' && l.status !== view.statusFilter) return false;
        if (view.typeFilter !== 'all' && l.typeId !== view.typeFilter) return false;
        if (view.orgFilter !== 'all' && l.orgId !== view.orgFilter) return false;

        if (view.search.trim()) {
          const q = view.search.toLowerCase();
          const hay = `${l.nomor || ''} ${l.subject} ${l.orgName} ${l.typeName}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }

    function renderRows() {
      const wrap = document.getElementById('letter-list-body');
      if (!wrap) return;
      if (view.loading) {
        wrap.innerHTML = `<div class="card card-p">Memuat data surat...</div>`;
        return;
      }
      const filtered = getFiltered();
      if (filtered.length === 0) {
        wrap.innerHTML = `
          <div class="card card-p empty">
            <div class="eic">${iconSvg('inbox', 22)}</div>
            <b>Tidak ada surat ditemukan</b>
            <p>Ubah filter pencarian atau buat pengajuan surat baru sesuai kewenangan organisasi Anda.</p>
          </div>`;
        return;
      }

      wrap.innerHTML = `
        <div class="table-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>Nomor &amp; Perihal</th>
                <th>Organisasi</th>
                <th>Jenis</th>
                <th>Progres</th>
                <th>Status</th>
                <th>Diperbarui</th>
                <th style="text-align:right">Aksi</th>
              </tr>
            </thead>
            <tbody>
              ${filtered
                .map((l) => {
                  const { done, total } = countProgressRatio(l);
                  const pct = total ? Math.round((done / total) * 100) : 0;
                  const mine = waitingOnUser(l, user);
                  const detailHref = `/surat/detail.html?id=${encodeURIComponent(l.slug)}`;
                  return `
                    <tr class="rowlink" data-href="${detailHref}">
                      <td>
                        <div style="font-weight:700;display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                          <span>${escapeHtml(l.subject)}</span>
                          ${mine ? `<span class="badge b-warn" style="font-size:10.5px;padding:1px 7px">Giliran Anda</span>` : ''}
                        </div>
                        <div class="t-sub mono">${escapeHtml(l.nomor || 'Belum bernomor (Draft)')}</div>
                      </td>
                      <td>
                        <b>${escapeHtml(l.orgName)}</b>
                        <div class="t-sub">${escapeHtml(l.orgCategory)}</div>
                      </td>
                      <td>${escapeHtml(l.typeName)}</td>
                      <td style="min-width:110px">
                        <div style="font-size:12px;font-weight:700;margin-bottom:4px">${done}/${total} tahap</div>
                        <div class="progress"><i style="width:${pct}%"></i></div>
                      </td>
                      <td>
                        <span class="badge ${statusBadgeClass(l.status)}"><span class="dot"></span> ${escapeHtml(tr(lang, `st.${l.status}`))}</span>
                      </td>
                      <td style="white-space:nowrap;font-size:12.5px;color:var(--muted)">${escapeHtml(formatDateTime(l.updated_at, lang))}</td>
                      <td style="text-align:right" data-stop-prop="1">
                        <div style="display:inline-flex;gap:6px">
                          ${
                            mode === 'draft' && isSec
                              ? `<a href="/surat/buat.html?edit=${encodeURIComponent(l.slug)}" class="btn btn-sec btn-sm" style="text-decoration:none">${iconSvg('edit', 14)} Edit</a>`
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

      wrap.querySelectorAll('tr[data-href]').forEach((trEl) => {
        trEl.addEventListener('click', (e) => {
          if (e.target.closest('[data-stop-prop]')) return;
          window.location.href = trEl.getAttribute('data-href');
        });
      });
    }

    function render() {
      mount.innerHTML = `
        <div class="section-t">
          <div>
            <h2>${escapeHtml(modeTitle)}</h2>
            <p class="sub">${
              mode === 'persetujuan'
                ? 'Daftar surat resmi yang berada pada giliran atau tahap persetujuan pejabat kampus.'
                : 'Kelola, pantau progres persetujuan berjenjang, dan tinjau dokumen surat.'
            }</p>
          </div>
          ${
            isSec
              ? `<div class="page-head-actions"><a href="/surat/buat.html" class="btn btn-pri btn-sm" style="text-decoration:none">${iconSvg('plus', 15)} Buat Surat</a></div>`
              : ''
          }
        </div>

        <div class="toolbar">
          <div class="searchbox">
            ${iconSvg('search', 16)}
            <input id="ll-search" type="search" class="input" placeholder="${escapeHtml(tr(lang, 'c.search'))}" value="${escapeHtml(view.search)}" />
          </div>

          <select id="ll-type" class="select" aria-label="Filter Jenis Surat">
            <option value="all">Semua Jenis</option>
            ${templates
              .map((t) => `<option value="${escapeHtml(t.slug)}" ${view.typeFilter === t.slug ? 'selected' : ''}>[${escapeHtml(t.code)}] ${escapeHtml(t.name)}</option>`)
              .join('')}
          </select>

          ${
            user.role !== 'kbom'
              ? `<select id="ll-org" class="select" aria-label="Filter Organisasi">
                   <option value="all">Semua KBOM</option>
                   ${orgs
                     .map((o) => `<option value="${escapeHtml(o.slug)}" ${view.orgFilter === o.slug ? 'selected' : ''}>${escapeHtml(o.short)}</option>`)
                     .join('')}
                 </select>`
              : ''
          }

          ${
            mode === 'riwayat'
              ? `<select id="ll-status" class="select" aria-label="Filter Status">
                   <option value="all" ${view.statusFilter === 'all' ? 'selected' : ''}>Semua Status</option>
                   <option value="DRAFT" ${view.statusFilter === 'DRAFT' ? 'selected' : ''}>Draft</option>
                   <option value="ON_PROGRESS" ${view.statusFilter === 'ON_PROGRESS' ? 'selected' : ''}>Dalam Proses</option>
                   <option value="REVISI" ${view.statusFilter === 'REVISI' ? 'selected' : ''}>Perlu Revisi</option>
                   <option value="SELESAI" ${view.statusFilter === 'SELESAI' ? 'selected' : ''}>Disetujui / Selesai</option>
                   <option value="DITOLAK" ${view.statusFilter === 'DITOLAK' ? 'selected' : ''}>Ditolak</option>
                 </select>`
              : ''
          }

          ${
            mode === 'antrian' || mode === 'persetujuan'
              ? `<label class="checkrow" style="margin-bottom:0;padding:8px 12px">
                   <input id="ll-mine" type="checkbox" ${view.onlyMine ? 'checked' : ''} />
                   <span style="font-size:13px;color:var(--ink2);font-weight:600">Hanya Giliran Saya</span>
                 </label>`
              : ''
          }
        </div>

        <div id="letter-list-body"></div>
      `;

      document.getElementById('ll-search')?.addEventListener('input', (e) => {
        view.search = e.target.value;
        renderRows();
      });
      document.getElementById('ll-type')?.addEventListener('change', (e) => {
        view.typeFilter = e.target.value;
        renderRows();
      });
      document.getElementById('ll-org')?.addEventListener('change', (e) => {
        view.orgFilter = e.target.value;
        renderRows();
      });
      document.getElementById('ll-status')?.addEventListener('change', (e) => {
        view.statusFilter = e.target.value;
        renderRows();
      });
      document.getElementById('ll-mine')?.addEventListener('change', (e) => {
        view.onlyMine = e.target.checked;
        renderRows();
      });

      renderRows();
    }

    await load();
  },
});
