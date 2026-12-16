import { api } from '../../../services/api.js';
import { tr } from '../core/i18n.js';
import { iconSvg } from '../core/icons.js';
import { initAuthenticatedPage, isSecretaryAnywhere } from '../core/shell.js';
import { REJECT_CAT_COLORS, escapeHtml, formatDateTime, statusBadgeClass, waitingOnUser } from '../core/workflow.js';

const analyticsOnly = document.body?.getAttribute('data-analytics-only') === 'true';

initAuthenticatedPage({
  activeKey: analyticsOnly ? 'analytics' : 'dashboard',
  titleKey: analyticsOnly ? undefined : 'nav.dashboard',
  titleText: analyticsOnly ? 'Analitik Eksekutif & Laporan' : undefined,
  adminOnly: analyticsOnly,
  onReady: async ({ state, mount, toast, setBreadcrumbs }) => {
    const { user, lang, units, officials, orgs, templates, workflows, facilities } = state;
    const isAdmin = user.role === 'admin';
    const isSec = isSecretaryAnywhere(user);

    if (analyticsOnly) {
      setBreadcrumbs([{ label: 'Administrasi' }, { label: 'Analitik Eksekutif' }]);
    } else {
      setBreadcrumbs([{ label: tr(lang, 'nav.overview') }, { label: tr(lang, 'nav.dashboard') }]);
    }

    const view = {
      period: 'all',
      scopeOrg: 'all',
      scopeCategory: 'all',
      tab: 'overview',
      analytics: null,
      letters: state.letters || [],
      events: [],
      userCount: 0,
      loading: true,
    };

    async function loadData() {
      view.loading = true;
      render();
      try {
        const reqs = [
          api.getAnalytics(view.period, view.scopeOrg, view.scopeCategory),
          api.listLetters(),
          api.listCalendarEvents(),
        ];
        if (isAdmin) reqs.push(api.listUsers());
        const [an, ltrs, evs, usrs] = await Promise.all(reqs);
        view.analytics = an;
        view.letters = Array.isArray(ltrs) ? ltrs : [];
        view.events = Array.isArray(evs) ? evs : [];
        if (Array.isArray(usrs)) view.userCount = usrs.length;
      } catch (err) {
        toast('Gagal memuat analitik dasbor', 'err', err instanceof Error ? err.message : '');
      } finally {
        view.loading = false;
        render();
      }
    }

    function renderChecklistCard() {
      const activeWorkflowsCount = workflows.filter((w) => w.isActive && (w.stages || []).length > 0).length;
      const activeTemplatesCount = templates.filter((t) => t.active).length;

      const checklist = [
        { label: '1. Daftarkan Fakultas & Unit Kampus', count: units.length, done: units.length > 0, href: '/admin/organisasi.html?tab=units', cta: 'Kelola Unit' },
        { label: '2. Daftarkan Pejabat Penyetuju Kampus', count: officials.length, done: officials.length > 0, href: '/admin/organisasi.html?tab=officials', cta: 'Kelola Pejabat' },
        { label: '3. Daftarkan Fasilitas Kampus', count: facilities.length, done: facilities.length > 0, href: '/admin/organisasi.html?tab=facilities', cta: 'Kelola Fasilitas' },
        { label: '4. Daftarkan Organisasi KBOM & Anggota', count: orgs.length, done: orgs.length > 0, href: '/admin/organisasi.html?tab=kbom', cta: 'Kelola KBOM' },
        { label: '5. Buat Akun Pengguna (KBOM & Pejabat)', count: view.userCount, done: view.userCount > 1, href: '/admin/pengguna.html', cta: 'Kelola Pengguna' },
        { label: '6. Buat Template Surat Operasional', count: activeTemplatesCount, done: activeTemplatesCount > 0, href: '/admin/template.html', cta: 'Kelola Template' },
        { label: '7. Konfigurasikan Alur Persetujuan KBOM', count: activeWorkflowsCount, done: activeWorkflowsCount > 0, href: '/admin/workflow.html', cta: 'Atur Alur' },
      ];
      const completed = checklist.filter((x) => x.done).length;
      const isCleanInitial =
        isAdmin && !analyticsOnly && (orgs.length === 0 || units.length === 0 || officials.length === 0 || activeTemplatesCount === 0 || activeWorkflowsCount === 0);
      if (!isCleanInitial) return '';

      return `
        <div class="card" style="margin-bottom:18px;border-color:var(--warn-line)">
          <div class="card-h">
            <div>
              <h3>Panduan Konfigurasi Awal Sistem KOMETA (${completed}/${checklist.length} Selesai)</h3>
              <p style="font-size:12.5px;color:var(--muted);margin-top:2px">
                Sistem dimulai dalam kondisi kosong tanpa data dummy. Lengkapi master data operasional secara berurutan di bawah ini.
              </p>
            </div>
            <span class="badge b-warn"><span class="dot"></span> Konfigurasi Awal</span>
          </div>
          <div class="card-b">
            <div class="progress" style="margin-bottom:14px">
              <i style="width:${Math.round((completed / checklist.length) * 100)}%"></i>
            </div>
            <div style="display:grid;gap:8px">
              ${checklist
                .map(
                  (item) => `
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 14px;border-radius:10px;border:1px solid var(--line2);background:${item.done ? 'var(--ok-soft)' : 'var(--surface2)'}">
                    <div style="display:flex;align-items:center;gap:10px">
                      ${iconSvg(item.done ? 'ok' : 'clock', 17)}
                      <div>
                        <b style="font-size:13px">${escapeHtml(item.label)}</b>
                        <div style="font-size:12px;color:var(--muted)">Tercatat di database: <b>${item.count}</b> entri</div>
                      </div>
                    </div>
                    <a href="${item.href}" class="btn btn-sm ${item.done ? 'btn-sec' : 'btn-pri'}" style="text-decoration:none">${escapeHtml(item.cta)} &rarr;</a>
                  </div>`
                )
                .join('')}
            </div>
          </div>
        </div>
      `;
    }

    function renderAnalyticsTab() {
      const an = view.analytics;
      const kpi = an?.kpi;
      if (view.loading) {
        return `<div class="card card-p">Memuat data analitik dari database...</div>`;
      }

      if (view.tab === 'overview') {
        const monthlySeries = an?.monthlySeries || [];
        const monthlyMax = Math.max(1, ...monthlySeries.map((m) => Math.max(m.submitted, m.selesai, m.ditolak)));
        let lineSvg = `<div class="empty">Belum ada transaksi surat pada periode ini.</div>`;
        if (monthlySeries.length) {
          const stepX = monthlySeries.length > 1 ? 350 / (monthlySeries.length - 1) : 0;
          const mkPath = (key) =>
            monthlySeries
              .map((p, i) => {
                const x = 44 + i * stepX;
                const y = 140 - (p[key] / monthlyMax) * 112;
                return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
              })
              .join(' ');
          lineSvg = `
            <svg viewBox="0 0 420 175" class="an-svg" style="width:100%">
              <line x1="32" y1="140" x2="404" y2="140" class="base-l" />
              <line x1="32" y1="80" x2="404" y2="80" class="grid-l" />
              <line x1="32" y1="20" x2="404" y2="20" class="grid-l" />
              <path d="${mkPath('submitted')}" class="an-line" stroke="var(--info)" />
              <path d="${mkPath('selesai')}" class="an-line" stroke="var(--ok)" />
              <path d="${mkPath('ditolak')}" class="an-line" stroke="var(--err)" />
              ${monthlySeries
                .map((p, i) => `<text x="${44 + i * stepX}" y="160" text-anchor="middle" class="ax">${escapeHtml(p.month)}</text>`)
                .join('')}
            </svg>
            <div style="display:flex;gap:16px;font-size:12px;margin-top:8px">
              <span style="color:var(--info);font-weight:700">● Diajukan</span>
              <span style="color:var(--ok);font-weight:700">● Selesai</span>
              <span style="color:var(--err);font-weight:700">● Ditolak</span>
            </div>`;
        }

        let donutHtml = `<div class="empty">Belum ada surat tercatat di database (0 surat).</div>`;
        if (kpi && kpi.total > 0) {
          const items = [
            { label: tr(lang, 'st.SELESAI'), value: kpi.selesai, color: 'var(--ok)' },
            { label: tr(lang, 'st.ON_PROGRESS'), value: kpi.inProgress, color: 'var(--info)' },
            { label: tr(lang, 'st.REVISI'), value: kpi.revisi, color: 'var(--warn)' },
            { label: tr(lang, 'st.DITOLAK'), value: kpi.ditolak, color: 'var(--err)' },
            { label: tr(lang, 'st.DRAFT'), value: kpi.draft, color: 'var(--muted)' },
          ];
          const sum = items.reduce((a, b) => a + b.value, 0) || 1;
          const r = 52;
          const c = 2 * Math.PI * r;
          let offset = 0;
          const segs = items.map((it) => {
            const len = (it.value / sum) * c;
            const s = { ...it, len, offset, pct: Math.round((it.value / sum) * 100) };
            offset += len;
            return s;
          });
          donutHtml = `
            <div class="donut-wrap">
              <svg width="140" height="140" viewBox="0 0 140 140" aria-label="Diagram Donut Status">
                <g transform="rotate(-90 70 70)">
                  ${segs
                    .map(
                      (s) =>
                        `<circle cx="70" cy="70" r="52" fill="none" stroke="${s.color}" stroke-width="18" stroke-dasharray="${s.len} ${326.73 - s.len}" stroke-dashoffset="${-s.offset}" />`
                    )
                    .join('')}
                </g>
                <text x="70" y="68" text-anchor="middle" font-size="19" font-weight="800" fill="var(--ink)">${kpi.total}</text>
                <text x="70" y="84" text-anchor="middle" font-size="10" fill="var(--muted)">SURAT</text>
              </svg>
              <div class="lgnd">
                ${segs
                  .map(
                    (s) => `
                    <div class="lgnd-it">
                      <span class="lgnd-sw" style="background:${s.color}"></span>
                      <span>${escapeHtml(s.label)}</span>
                      <span class="pct">${s.value} (${s.pct}%)</span>
                    </div>`
                  )
                  .join('')}
              </div>
            </div>`;
        }

        const byType = an?.byType || [];
        const maxType = Math.max(1, ...byType.map((x) => x.count));
        const byTypeHtml = byType.length
          ? byType
              .map(
                (t) => `
                <div class="hbar-row">
                  <div class="hbar-lbl" title="${escapeHtml(t.name)}">${escapeHtml(t.name)}</div>
                  <div class="hbar-track"><div class="hbar-fill" style="width:${(t.count / maxType) * 100}%;background:var(--navy)"></div></div>
                  <div class="hbar-val">${t.count}</div>
                </div>`
              )
              .join('')
          : `<div class="empty">Belum ada volume surat berdasarkan template.</div>`;

        return `
          <div class="grid g2">
            <div class="card">
              <div class="card-h"><h3>Tren Pengajuan vs Selesai vs Ditolak</h3></div>
              <div class="card-b">${lineSvg}</div>
            </div>
            <div class="card">
              <div class="card-h"><h3>Distribusi Status Surat</h3></div>
              <div class="card-b">${donutHtml}</div>
            </div>
            <div class="card" style="grid-column:1 / -1">
              <div class="card-h"><h3>Volume Per Jenis Surat</h3></div>
              <div class="card-b hbar">${byTypeHtml}</div>
            </div>
          </div>`;
      }

      if (view.tab === 'success') {
        const rej = an?.rejectBreakdown || [];
        const maxRej = Math.max(1, ...rej.map((x) => x.count));
        const rejHtml = rej.length
          ? rej
              .map(
                (r) => `
                <div class="hbar-row">
                  <div class="hbar-lbl">${escapeHtml(tr(lang, `rc.${r.category}`))}</div>
                  <div class="hbar-track"><div class="hbar-fill" style="width:${(r.count / maxRej) * 100}%;background:${REJECT_CAT_COLORS[r.category] || 'var(--muted)'}"></div></div>
                  <div class="hbar-val">${r.count}</div>
                </div>`
              )
              .join('')
          : `<div class="empty">Belum ada surat ditolak atau revisi pada filter ini.</div>`;

        return `
          <div class="grid g2">
            <div class="card">
              <div class="card-h"><h3>Rincian Kategori Alasan Penolakan &amp; Revisi</h3></div>
              <div class="card-b hbar">${rejHtml}</div>
            </div>
            <div class="card">
              <div class="card-h"><h3>Ringkasan Rasio Keputusan</h3></div>
              <div class="card-b">
                <div class="org-stats">
                  <div class="org-stat"><b style="color:var(--ok)">${kpi?.selesai ?? 0}</b><span>Disetujui</span></div>
                  <div class="org-stat"><b style="color:var(--err)">${kpi?.ditolak ?? 0}</b><span>Ditolak (${kpi?.rejectionRate ?? 0}%)</span></div>
                  <div class="org-stat"><b style="color:var(--warn)">${kpi?.totalRevisions ?? kpi?.revisi ?? 0}</b><span>Total Revisi</span></div>
                  <div class="org-stat"><b style="color:var(--navy)">${kpi?.successRate ?? 0}%</b><span>Success Rate</span></div>
                </div>
              </div>
            </div>
          </div>`;
      }

      if (view.tab === 'speed') {
        const bns = an?.bottlenecks || [];
        const maxBn = Math.max(1, ...bns.map((x) => x.avgHours));
        const html = bns.length
          ? bns
              .map(
                (b) => `
                <div class="hbar-row">
                  <div class="hbar-lbl" title="${escapeHtml(b.role)}">${escapeHtml(b.role)}</div>
                  <div class="hbar-track"><div class="hbar-fill" style="width:${(b.avgHours / maxBn) * 100}%;background:${b.avgHours > 24 ? 'var(--warn)' : 'var(--info)'}"></div></div>
                  <div class="hbar-val">${b.avgHours} jam (${b.samples}x)</div>
                </div>`
              )
              .join('')
          : `<div class="empty">Belum ada data waktu persetujuan antar tahap.</div>`;

        return `
          <div class="card">
            <div class="card-h"><h3>Waktu Tunggu Rata-Rata Per Pejabat / Tahap (Bottleneck)</h3></div>
            <div class="card-b hbar">${html}</div>
          </div>`;
      }

      // tab === 'org'
      const byOrg = an?.byOrg || [];
      const maxOrg = Math.max(1, ...byOrg.map((x) => x.total));
      const facList = an?.facilities || [];
      const maxFac = Math.max(1, ...facList.map((x) => x.bookings));
      const byCat = an?.byCategory || [];
      const maxCat = Math.max(1, ...byCat.map((x) => x.total));

      return `
        <div class="grid g2">
          <div class="card">
            <div class="card-h"><h3>Keaktifan Organisasi KBOM</h3></div>
            <div class="card-b hbar">
              ${
                byOrg.length
                  ? byOrg
                      .map(
                        (o) => `
                        <div class="hbar-row">
                          <div class="hbar-lbl">${escapeHtml(o.org)}</div>
                          <div class="hbar-track"><div class="hbar-fill" style="width:${(o.total / maxOrg) * 100}%;background:var(--navy)"></div></div>
                          <div class="hbar-val">${o.total} (${o.selesai} selesai)</div>
                        </div>`
                      )
                      .join('')
                  : `<div class="empty">Belum ada aktivitas pengajuan organisasi KBOM.</div>`
              }
            </div>
          </div>
          <div class="card">
            <div class="card-h"><h3>Utilisasi Peminjaman Fasilitas</h3></div>
            <div class="card-b hbar">
              ${
                facList.length
                  ? facList
                      .map(
                        (f) => `
                        <div class="hbar-row">
                          <div class="hbar-lbl">${escapeHtml(f.facility)}</div>
                          <div class="hbar-track"><div class="hbar-fill" style="width:${(f.bookings / maxFac) * 100}%;background:var(--gold)"></div></div>
                          <div class="hbar-val">${f.bookings} agenda</div>
                        </div>`
                      )
                      .join('')
                  : `<div class="empty">Belum ada peminjaman fasilitas terverifikasi.</div>`
              }
            </div>
          </div>
          <div class="card" style="grid-column:1 / -1">
            <div class="card-h"><h3>Statistik Per Kategori KBOM (HIMA · BEM · UKM · Komunitas)</h3></div>
            <div class="card-b hbar">
              ${
                byCat.some((c) => c.total > 0)
                  ? byCat
                      .map(
                        (c) => `
                        <div class="hbar-row">
                          <div class="hbar-lbl">${escapeHtml(c.category)}</div>
                          <div class="hbar-track"><div class="hbar-fill" style="width:${(c.total / maxCat) * 100}%;background:var(--info)"></div></div>
                          <div class="hbar-val">${c.total} surat (${c.selesai} selesai · ${c.ditolak} ditolak)</div>
                        </div>`
                      )
                      .join('')
                  : `<div class="empty">Belum ada data surat berdasarkan kategori organisasi KBOM.</div>`
              }
            </div>
          </div>
        </div>`;
    }

    function render() {
      const kpi = view.analytics?.kpi;
      const pendingMine = view.letters.filter((l) => waitingOnUser(l, user));
      const activeWorkflowsCount = workflows.filter((w) => w.isActive && (w.stages || []).length > 0).length;

      const headerActions = isAdmin
        ? `<div class="page-head-actions">
             <button type="button" id="btn-exp-pdf" class="btn btn-sec btn-sm">${iconSvg('download', 15)} Ekspor PDF</button>
             <button type="button" id="btn-exp-xlsx" class="btn btn-pri btn-sm">${iconSvg('download', 15)} Ekspor Excel (.xlsx)</button>
           </div>`
        : isSec
        ? `<div class="page-head-actions">
             <a href="/surat/buat.html" class="btn btn-pri btn-sm" style="text-decoration:none">${iconSvg('plus', 15)} Buat Surat Baru</a>
           </div>`
        : '';

      const personalList = user.role === 'pejabat' ? pendingMine : view.letters;

      mount.innerHTML = `
        <div class="section-t">
          <div>
            <h2>${analyticsOnly ? 'Analitik Eksekutif & Laporan Kinerja' : 'Ringkasan Operasional Korespondensi'}</h2>
            <p class="sub">${escapeHtml(user.full_name)} · Data real-time dari basis data</p>
          </div>
          ${headerActions}
        </div>

        <section class="grid g4" style="margin-bottom:18px" aria-label="Ringkasan KPI">
          <a href="/surat/daftar.html?mode=riwayat" class="kpi" style="text-decoration:none">
            <span class="ic" style="background:var(--navy-soft);color:var(--navy)">${iconSvg('template', 20)}</span>
            <div>
              <div class="num">${kpi?.total ?? 0}</div>
              <div class="lbl">Total Surat</div>
            </div>
          </a>
          <a href="/surat/daftar.html?mode=antrian" class="kpi" style="text-decoration:none">
            <span class="ic" style="background:var(--warn-soft);color:var(--warn)">${iconSvg('clock', 20)}</span>
            <div>
              <div class="num">${isAdmin ? kpi?.inProgress ?? 0 : pendingMine.length}</div>
              <div class="lbl">${isAdmin ? 'Menunggu / Diproses' : 'Perlu Tindakan Saya'}</div>
            </div>
          </a>
          <a href="/surat/daftar.html?mode=arsip" class="kpi" style="text-decoration:none">
            <span class="ic" style="background:var(--ok-soft);color:var(--ok)">${iconSvg('ok', 20)}</span>
            <div>
              <div class="num">${kpi ? `${kpi.successRate}%` : '0%'}</div>
              <div class="lbl">Tingkat Keberhasilan (${kpi?.selesai ?? 0} Selesai)</div>
            </div>
          </a>
          <a href="/kalender.html" class="kpi" style="text-decoration:none">
            <span class="ic" style="background:var(--info-soft);color:var(--info)">${iconSvg('calendar', 20)}</span>
            <div>
              <div class="num">${kpi ? `${kpi.avgHours}j` : '0j'}</div>
              <div class="lbl">Rata-rata Penyelesaian</div>
            </div>
          </a>
        </section>

        ${
          isAdmin && !analyticsOnly
            ? `<section class="grid g4" style="margin-bottom:18px" aria-label="Statistik Master Database">
                 <a href="/admin/pengguna.html" class="kpi" style="text-decoration:none">
                   <span class="ic" style="background:var(--surface2);color:var(--ink2)">${iconSvg('users', 18)}</span>
                   <div><div class="num">${view.userCount}</div><div class="lbl">Total Pengguna</div></div>
                 </a>
                 <a href="/admin/organisasi.html?tab=units" class="kpi" style="text-decoration:none">
                   <span class="ic" style="background:var(--surface2);color:var(--ink2)">${iconSvg('building', 18)}</span>
                   <div><div class="num">${units.length}</div><div class="lbl">Fakultas / Unit · ${officials.length} Pejabat</div></div>
                 </a>
                 <a href="/admin/organisasi.html?tab=kbom" class="kpi" style="text-decoration:none">
                   <span class="ic" style="background:var(--surface2);color:var(--ink2)">${iconSvg('clipboard', 18)}</span>
                   <div><div class="num">${orgs.length}</div><div class="lbl">Organisasi KBOM</div></div>
                 </a>
                 <a href="/admin/template.html" class="kpi" style="text-decoration:none">
                   <span class="ic" style="background:var(--surface2);color:var(--ink2)">${iconSvg('workflow', 18)}</span>
                   <div><div class="num">${templates.length}</div><div class="lbl">Template · ${activeWorkflowsCount} Alur Aktif</div></div>
                 </a>
               </section>`
            : ''
        }

        ${renderChecklistCard()}

        ${
          isAdmin
            ? `
              <div class="an-filter" style="justify-content:space-between">
                <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
                  <div style="display:inline-flex;align-items:center;gap:6px">
                    <span class="fl">Periode:</span>
                    <select id="an-period" class="select" aria-label="Filter Periode">
                      <option value="all" ${view.period === 'all' ? 'selected' : ''}>Semua Waktu</option>
                      <option value="30" ${view.period === '30' ? 'selected' : ''}>30 Hari Terakhir</option>
                      <option value="90" ${view.period === '90' ? 'selected' : ''}>90 Hari Terakhir</option>
                      <option value="year" ${view.period === 'year' ? 'selected' : ''}>Tahun Ini</option>
                    </select>
                  </div>
                  <div style="display:inline-flex;align-items:center;gap:6px">
                    <span class="fl">Kategori:</span>
                    <select id="an-cat" class="select" aria-label="Filter Kategori">
                      <option value="all" ${view.scopeCategory === 'all' ? 'selected' : ''}>Semua Kategori</option>
                      <option value="HIMA" ${view.scopeCategory === 'HIMA' ? 'selected' : ''}>HIMA</option>
                      <option value="BEM" ${view.scopeCategory === 'BEM' ? 'selected' : ''}>BEM</option>
                      <option value="UKM" ${view.scopeCategory === 'UKM' ? 'selected' : ''}>UKM</option>
                      <option value="Komunitas" ${view.scopeCategory === 'Komunitas' ? 'selected' : ''}>Komunitas</option>
                    </select>
                  </div>
                  <div style="display:inline-flex;align-items:center;gap:6px">
                    <span class="fl">Organisasi:</span>
                    <select id="an-org" class="select" aria-label="Filter Organisasi">
                      <option value="all" ${view.scopeOrg === 'all' ? 'selected' : ''}>Semua KBOM</option>
                      ${orgs
                        .map((o) => `<option value="${escapeHtml(o.slug)}" ${view.scopeOrg === o.slug ? 'selected' : ''}>${escapeHtml(o.short)}</option>`)
                        .join('')}
                    </select>
                  </div>
                </div>
              </div>
              <div style="margin-bottom:14px">
                <div class="seg" role="tablist" aria-label="Tab Analitik">
                  <button type="button" data-an-tab="overview" class="${view.tab === 'overview' ? 'on' : ''}">Ringkasan &amp; Tren</button>
                  <button type="button" data-an-tab="success" class="${view.tab === 'success' ? 'on' : ''}">Keberhasilan &amp; Penolakan</button>
                  <button type="button" data-an-tab="speed" class="${view.tab === 'speed' ? 'on' : ''}">Kecepatan &amp; Bottleneck</button>
                  <button type="button" data-an-tab="org" class="${view.tab === 'org' ? 'on' : ''}">Organisasi &amp; Fasilitas</button>
                </div>
              </div>
              ${renderAnalyticsTab()}
            `
            : `
              <div class="grid g2">
                <div class="card">
                  <div class="card-h">
                    <h3>${user.role === 'pejabat' ? 'Surat Menunggu Keputusan Anda' : 'Surat Terbaru Organisasi'}</h3>
                    <a href="/surat/daftar.html?mode=antrian" class="link-btn" style="text-decoration:none">Lihat Semua &rarr;</a>
                  </div>
                  <div class="card-b">
                    ${
                      personalList.length
                        ? personalList
                            .slice(0, 5)
                            .map(
                              (l) => `
                              <a href="/surat/detail.html?id=${encodeURIComponent(l.slug)}" class="cal-ev-card" style="text-decoration:none">
                                <div style="display:flex;justify-content:space-between;gap:8px;align-items:center">
                                  <span class="mono" style="font-size:12px;color:var(--muted)">${escapeHtml(l.nomor || 'Draft')}</span>
                                  <span class="badge ${statusBadgeClass(l.status)}" style="font-size:11px;padding:2px 8px">
                                    <span class="dot"></span> ${escapeHtml(tr(lang, `st.${l.status}`))}
                                  </span>
                                </div>
                                <div class="cal-ev-title">${escapeHtml(l.subject)}</div>
                                <div class="cal-ev-meta">${escapeHtml(l.orgName)} · ${escapeHtml(formatDateTime(l.updated_at, lang))}</div>
                              </a>`
                            )
                            .join('')
                        : `<div class="empty">Tidak ada surat yang menunggu tindakan Anda saat ini.</div>`
                    }
                  </div>
                </div>
                <div class="card">
                  <div class="card-h">
                    <h3>Agenda Kegiatan Kampus Terdekat</h3>
                    <a href="/kalender.html" class="link-btn" style="text-decoration:none">Kalender &rarr;</a>
                  </div>
                  <div class="card-b">
                    ${
                      view.events.length
                        ? view.events
                            .slice(0, 5)
                            .map(
                              (ev) => `
                              <div style="display:flex;gap:12px;align-items:center;margin-bottom:10px">
                                <div class="agenda-badge">
                                  <span class="ad-day">${escapeHtml(ev.date.slice(8, 10))}</span>
                                  <span class="ad-mon">${escapeHtml(new Date(`${ev.date}T00:00:00`).toLocaleDateString('id-ID', { month: 'short' }).toUpperCase())}</span>
                                </div>
                                <div style="min-width:0;flex:1">
                                  <div style="font-weight:700;font-size:13.5px">${escapeHtml(ev.title)}</div>
                                  <div style="font-size:12px;color:var(--muted)">${escapeHtml(ev.startTime)}–${escapeHtml(ev.endTime)} WIB · ${escapeHtml(ev.place)}</div>
                                </div>
                              </div>`
                            )
                            .join('')
                        : `<div class="empty">Belum ada agenda terverifikasi.</div>`
                    }
                  </div>
                </div>
              </div>
            `
        }
      `;

      document.getElementById('btn-exp-pdf')?.addEventListener('click', () => {
        api.exportAnalyticsPdf(view.period, view.scopeOrg, view.scopeCategory).catch((e) => toast('Gagal ekspor PDF', 'err', e.message));
      });
      document.getElementById('btn-exp-xlsx')?.addEventListener('click', () => {
        api.exportAnalyticsXlsx(view.period, view.scopeOrg, view.scopeCategory).catch((e) => toast('Gagal ekspor Excel', 'err', e.message));
      });
      mount.querySelectorAll('[data-an-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          view.tab = btn.getAttribute('data-an-tab') || 'overview';
          render();
        });
      });
      document.getElementById('an-period')?.addEventListener('change', (e) => {
        view.period = e.target.value;
        loadData();
      });
      document.getElementById('an-cat')?.addEventListener('change', (e) => {
        view.scopeCategory = e.target.value;
        loadData();
      });
      document.getElementById('an-org')?.addEventListener('change', (e) => {
        view.scopeOrg = e.target.value;
        loadData();
      });
    }

    await loadData();
  },
});
