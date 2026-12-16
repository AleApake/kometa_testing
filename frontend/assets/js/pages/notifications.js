import { api } from '../../../services/api.js';
import { iconSvg } from '../core/icons.js';
import { initAuthenticatedPage } from '../core/shell.js';
import { escapeHtml, formatDateTime } from '../core/workflow.js';

initAuthenticatedPage({
  activeKey: 'notifikasi',
  titleKey: 'nav.notifikasi',
  onReady: async ({ state, mount, toast, setBreadcrumbs, refreshNotifications }) => {
    const { user, lang } = state;
    const isAdmin = user.role === 'admin';
    setBreadcrumbs([{ label: 'Dasbor', href: '/dashboard.html' }, { label: 'Notifikasi' }]);

    let tab = 'inbox';
    let emailLogs = [];

    if (isAdmin) {
      emailLogs = await api.listEmailLogs().catch(() => []);
    }

    async function handleMarkAll() {
      try {
        await api.markAllRead();
        await refreshNotifications();
        toast('Semua notifikasi ditandai sudah dibaca', 'ok');
        render();
      } catch (err) {
        toast('Gagal memperbarui notifikasi', 'err', err.message);
      }
    }

    async function handleMarkOne(id, letterId) {
      try {
        await api.markNotificationRead(id);
        await refreshNotifications();
      } catch {
        // continue navigation if letterId exists
      }
      if (letterId) {
        window.location.href = `/surat/detail.html?id=${encodeURIComponent(letterId)}`;
      } else {
        render();
      }
    }

    async function handleRetryEmail(id) {
      try {
        const updated = await api.retryEmailLog(id);
        emailLogs = emailLogs.map((x) => (x.id === id ? updated : x));
        toast(
          `Pengiriman ulang diproses (${updated.status})`,
          updated.status === 'SENT' ? 'ok' : 'warn'
        );
        render();
      } catch (err) {
        toast('Gagal mengirim ulang email', 'err', err.message);
      }
    }

    function render() {
      const notifications = state.notifications || [];

      mount.innerHTML = `
        <div class="section-t">
          <div>
            <h2>Pusat Notifikasi</h2>
            <p class="sub">Pemberitahuan pengajuan, permintaan revisi, persetujuan, dan email otomatis sistem.</p>
          </div>
          <button type="button" class="btn btn-sec btn-sm" id="btn-mark-all-read">
            ${iconSvg('check', 14)} Tandai Semua Dibaca
          </button>
        </div>

        ${
          isAdmin
            ? `
          <div class="tabs">
            <button type="button" class="tab${tab === 'inbox' ? ' on' : ''}" data-tab="inbox">
              Kotak Notifikasi (${notifications.length})
            </button>
            <button type="button" class="tab${tab === 'outbox' ? ' on' : ''}" data-tab="outbox">
              Email Outbox &amp; Retry SMTP (${emailLogs.length})
            </button>
          </div>
        `
            : ''
        }

        ${
          tab === 'inbox'
            ? `
          <div class="card card-p">
            ${
              notifications.length === 0
                ? `
              <div class="empty">
                <div class="eic">${iconSvg('bell', 22)}</div>
                <b>Belum ada notifikasi</b>
                <p>Pemberitahuan pengajuan, revisi, penolakan, dan pengingat persetujuan muncul di sini.</p>
              </div>
            `
                : notifications
                    .map(
                      (n) => `
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 14px;border-radius:10px;margin-bottom:8px;border:1px solid var(--line2);background:${
                    n.read ? 'var(--surface)' : 'var(--info-soft)'
                  }">
                    <div style="flex:1;min-width:0">
                      <div style="font-weight:700;font-size:13.5px">
                        ${escapeHtml(n.title)}
                        ${
                          !n.read
                            ? '<span class="badge b-info" style="font-size:10px;padding:1px 6px;margin-left:6px">Baru</span>'
                            : ''
                        }
                      </div>
                      <div style="font-size:13px;color:var(--ink2)">${escapeHtml(n.message)}</div>
                      <div style="font-size:11.5px;color:var(--muted);margin-top:3px">
                        ${escapeHtml(formatDateTime(n.at, lang))} · Kanal: ${escapeHtml((n.channels || ['app']).join(', '))}
                      </div>
                    </div>
                    <button type="button" class="btn btn-sec btn-sm" data-mark-id="${n.id}" data-letter-id="${escapeHtml(n.letterId || '')}">
                      ${n.letterId ? 'Buka Surat' : 'Tandai Dibaca'}
                    </button>
                  </div>
                `
                    )
                    .join('')
            }
          </div>
        `
            : `
          <div class="table-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th>Waktu</th>
                  <th>Penerima</th>
                  <th>Subjek &amp; Event</th>
                  <th>Status</th>
                  <th>Retry</th>
                  <th style="text-align:right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                ${
                  emailLogs.length === 0
                    ? '<tr><td colspan="6" class="empty">Belum ada log pengiriman email outbox.</td></tr>'
                    : emailLogs
                        .map((log) => {
                          const badgeCls =
                            log.status === 'SENT' ? 'b-ok' : log.status === 'FAILED' ? 'b-err' : 'b-warn';
                          return `
                            <tr>
                              <td style="white-space:nowrap;font-size:12px">${escapeHtml(formatDateTime(log.created_at, lang))}</td>
                              <td class="mono">${escapeHtml(log.recipient_email)}</td>
                              <td>
                                <b>${escapeHtml(log.subject)}</b>
                                <div class="t-sub mono">${escapeHtml(log.event_type)}</div>
                                ${
                                  log.error_message
                                    ? `<div class="t-sub" style="color:var(--err)">${escapeHtml(log.error_message)}</div>`
                                    : ''
                                }
                              </td>
                              <td><span class="badge ${badgeCls}">${escapeHtml(log.status)}</span></td>
                              <td>${escapeHtml(String(log.retry_count ?? 0))}</td>
                              <td style="text-align:right">
                                ${
                                  log.status !== 'SENT'
                                    ? `<button type="button" class="btn btn-sec btn-sm" data-retry-id="${log.id}">${iconSvg('refresh', 14)} Kirim Ulang</button>`
                                    : '—'
                                }
                              </td>
                            </tr>
                          `;
                        })
                        .join('')
                }
              </tbody>
            </table>
          </div>
        `
        }
      `;

      mount.querySelector('#btn-mark-all-read')?.addEventListener('click', handleMarkAll);

      mount.querySelectorAll('[data-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          tab = btn.getAttribute('data-tab') || 'inbox';
          render();
        });
      });

      mount.querySelectorAll('[data-mark-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = Number(btn.getAttribute('data-mark-id'));
          const lid = btn.getAttribute('data-letter-id') || null;
          handleMarkOne(id, lid);
        });
      });

      mount.querySelectorAll('[data-retry-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = Number(btn.getAttribute('data-retry-id'));
          handleRetryEmail(id);
        });
      });
    }

    render();
  },
});
