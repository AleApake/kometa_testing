import { api } from '../../../services/api.js';
import { iconSvg } from '../core/icons.js';
import { initAuthenticatedPage } from '../core/shell.js';
import { escapeHtml, formatDateTime } from '../core/workflow.js';

initAuthenticatedPage({
  activeKey: 'audit-log',
  titleKey: 'nav.audit',
  adminOnly: true,
  onReady: async ({ state, mount, toast, setBreadcrumbs }) => {
    const { lang } = state;
    setBreadcrumbs([{ label: 'Dasbor', href: '/dashboard.html' }, { label: 'Audit Log' }]);

    let actionFilter = '';
    let entityFilter = '';
    let search = '';
    let logs = [];
    let loading = true;

    async function loadLogs() {
      loading = true;
      renderTableArea();
      try {
        const data = await api.listAuditLogs({
          action: actionFilter || undefined,
          entity_type: entityFilter || undefined,
          q: search.trim() || undefined,
          limit: 300,
        });
        logs = Array.isArray(data) ? data : [];
      } catch (err) {
        toast('Gagal memuat Audit Log', 'err', err.message);
      } finally {
        loading = false;
        renderTableArea();
      }
    }

    mount.innerHTML = `
      <div class="section-t">
        <div>
          <h2>Audit Log &amp; Aktivitas Sistem</h2>
          <p class="sub">Rekam jejak seluruh perubahan akun, surat, workflow, dan keamanan sistem.</p>
        </div>
        <button type="button" class="btn btn-sec btn-sm" id="btn-audit-refresh">
          ${iconSvg('refresh', 14)} Muat Ulang
        </button>
      </div>

      <div class="card card-p" style="margin-bottom:14px;background:var(--info-soft);border-color:var(--info-line);display:flex;align-items:center;gap:10px">
        ${iconSvg('shield', 18)}
        <div style="font-size:13px">
          <b>Catatan Audit Immutable (Hanya Baca):</b> Seluruh aktivitas autentikasi, perubahan role, pembuatan/pengajuan surat, revisi, persetujuan, penolakan, perubahan alur persetujuan, dan pengelolaan template tercatat otomatis beserta IP address dan tidak dapat diubah atau dihapus.
        </div>
      </div>

      <div class="toolbar">
        <div class="searchbox" style="flex:1 1 240px">
          ${iconSvg('search', 16)}
          <input type="search" class="input" id="audit-search" placeholder="Cari aktor, email, nomor surat, atau catatan..." aria-label="Cari Audit Log" />
        </div>

        <select class="select" id="audit-action-filter" aria-label="Filter Tindakan">
          <option value="">Semua Tindakan</option>
          <option value="LOGIN">Login</option>
          <option value="LOGOUT">Logout</option>
          <option value="BOOTSTRAP_ADMIN">Bootstrap Admin</option>
          <option value="CREATE_USER">Pembuatan Akun</option>
          <option value="CHANGE_ROLE">Perubahan Role</option>
          <option value="UPDATE_USER">Pembaruan Akun</option>
          <option value="CREATE_DRAFT">Pembuatan Draft Surat</option>
          <option value="UPDATE_DRAFT">Perubahan Draft/Revisi</option>
          <option value="SUBMIT_LETTER">Pengajuan Surat</option>
          <option value="RESUBMIT_LETTER">Pengajuan Ulang Revisi</option>
          <option value="DECIDE_SETUJU">Persetujuan Surat</option>
          <option value="DECIDE_REVISI">Permintaan Revisi</option>
          <option value="DECIDE_TOLAK">Penolakan Surat</option>
          <option value="UPDATE_WORKFLOW">Perubahan Workflow</option>
          <option value="CREATE_TEMPLATE">Pembuatan Template</option>
          <option value="UPDATE_TEMPLATE">Perubahan Template</option>
          <option value="CREATE_FACILITY">Penambahan Fasilitas</option>
        </select>

        <select class="select" id="audit-entity-filter" aria-label="Filter Objek">
          <option value="">Semua Objek</option>
          <option value="User">User</option>
          <option value="Letter">Letter</option>
          <option value="ApprovalWorkflow">ApprovalWorkflow</option>
          <option value="LetterTemplate">LetterTemplate</option>
          <option value="Organization">Organization</option>
          <option value="Facility">Facility</option>
          <option value="CampusOfficial">CampusOfficial</option>
          <option value="CampusUnit">CampusUnit</option>
        </select>
      </div>

      <div id="audit-table-area"></div>
    `;

    function renderTableArea() {
      const area = mount.querySelector('#audit-table-area');
      if (!area) return;
      if (loading) {
        area.innerHTML = '<div class="card card-p">Memuat riwayat audit log...</div>';
        return;
      }
      if (logs.length === 0) {
        area.innerHTML = '<div class="card card-p empty">Belum ada catatan audit log yang sesuai filter.</div>';
        return;
      }
      area.innerHTML = `
        <div class="table-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>Waktu</th>
                <th>Aktor</th>
                <th>Tindakan</th>
                <th>Objek</th>
                <th>Keterangan</th>
                <th>IP Address</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${logs
                .map((log) => {
                  const objCell = log.letterSlug
                    ? `<a href="/surat/detail.html?id=${encodeURIComponent(log.letterSlug)}" class="link-btn">${escapeHtml(log.letterNomor || log.entityId || '')}</a>`
                    : escapeHtml(log.entityId || '');
                  return `
                    <tr>
                      <td style="white-space:nowrap;font-size:12px">${escapeHtml(formatDateTime(log.createdAt, lang))}</td>
                      <td>
                        <b>${escapeHtml(log.actorName || 'Sistem')}</b>
                        ${log.actorEmail ? `<div class="t-sub mono">${escapeHtml(log.actorEmail)}</div>` : ''}
                      </td>
                      <td><span class="mono" style="font-size:12px;font-weight:700">${escapeHtml(log.action)}</span></td>
                      <td>
                        <span>${escapeHtml(log.entityType || '—')}</span>
                        <div class="t-sub mono">${objCell}</div>
                      </td>
                      <td style="max-width:320px;font-size:12.5px">${escapeHtml(log.note || '—')}</td>
                      <td class="mono" style="font-size:11.5px">${escapeHtml(log.ipAddress || '—')}</td>
                      <td><span class="badge ${log.status === 'FAILED' ? 'b-err' : 'b-ok'}">${escapeHtml(log.status)}</span></td>
                    </tr>
                  `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    let searchTimer = null;
    mount.querySelector('#audit-search')?.addEventListener('input', (e) => {
      search = e.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(loadLogs, 220);
    });
    mount.querySelector('#audit-action-filter')?.addEventListener('change', (e) => {
      actionFilter = e.target.value;
      loadLogs();
    });
    mount.querySelector('#audit-entity-filter')?.addEventListener('change', (e) => {
      entityFilter = e.target.value;
      loadLogs();
    });
    mount.querySelector('#btn-audit-refresh')?.addEventListener('click', loadLogs);

    await loadLogs();
  },
});
