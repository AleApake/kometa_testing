import { api } from '../../../services/api.js';
import { iconSvg } from '../core/icons.js';
import { initAuthenticatedPage } from '../core/shell.js';
import { escapeHtml } from '../core/workflow.js';

const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

initAuthenticatedPage({
  activeKey: 'kalender',
  titleKey: 'nav.kalender',
  onReady: async ({ state, mount, toast, setBreadcrumbs }) => {
    setBreadcrumbs([{ label: 'Dasbor', href: '/dashboard.html' }, { label: 'Kalender & Fasilitas' }]);

    const todayIso = new Date().toISOString().slice(0, 10);
    let tab = 'calendar';
    let events = [];
    let bookings = [];
    let bookingStatusFilter = 'ALL';
    let facilityFilter = 'all';
    const now = new Date();
    let cursor = new Date(now.getFullYear(), now.getMonth(), 1);
    let selectedIso = todayIso;

    mount.innerHTML = `<div class="card card-p">Memuat kalender &amp; jadwal fasilitas...</div>`;

    try {
      const [evList, bkList] = await Promise.all([
        api.listCalendarEvents(),
        api.listFacilityBookings().catch(() => []),
      ]);
      events = Array.isArray(evList) ? evList : [];
      bookings = Array.isArray(bkList) ? bkList : [];
      if (events.length > 0 && !events.some((e) => e.date === todayIso)) {
        selectedIso = events[0].date;
        const d = new Date(`${events[0].date}T00:00:00`);
        if (!Number.isNaN(d.getTime())) {
          cursor = new Date(d.getFullYear(), d.getMonth(), 1);
        }
      }
    } catch (err) {
      toast('Gagal memuat kalender', 'err', err.message);
    }

    function eventsOnDate(iso, list) {
      return list.filter((e) => e.date <= iso && (e.endDate || e.date) >= iso);
    }

    function render() {
      const year = cursor.getFullYear();
      const month = cursor.getMonth();
      const firstDayDow = new Date(year, month, 1).getDay();
      const daysInMonth = new Date(year, month + 1, 0).getDate();

      const cells = [];
      for (let i = 0; i < firstDayDow; i++) {
        cells.push({ iso: `pad-start-${i}`, day: 0, inMonth: false });
      }
      for (let d = 1; d <= daysInMonth; d++) {
        const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        cells.push({ iso, day: d, inMonth: true });
      }

      const visibleEvents = events.filter(
        (e) => facilityFilter === 'all' || e.place === facilityFilter
      );
      const visibleBookings = bookings.filter((b) => {
        if (facilityFilter !== 'all' && b.facilityName !== facilityFilter) return false;
        if (bookingStatusFilter !== 'ALL' && b.status !== bookingStatusFilter) return false;
        return true;
      });
      const dayEvents = eventsOnDate(selectedIso, visibleEvents);

      mount.innerHTML = `
        <div class="toolbar">
          <div class="seg" role="tablist" aria-label="Tampilan Kalender & Fasilitas">
            <button type="button" role="tab" aria-selected="${tab === 'calendar'}" class="${tab === 'calendar' ? 'on' : ''}" data-tab="calendar">
              Kalender Agenda (${visibleEvents.length})
            </button>
            <button type="button" role="tab" aria-selected="${tab === 'bookings'}" class="${tab === 'bookings' ? 'on' : ''}" data-tab="bookings">
              Peminjaman Fasilitas (${bookings.length})
            </button>
          </div>

          <select class="select" id="cal-facility-filter" aria-label="Filter Fasilitas">
            <option value="all"${facilityFilter === 'all' ? ' selected' : ''}>Semua Fasilitas Kampus</option>
            ${(state.facilities || [])
              .map(
                (f) => `<option value="${escapeHtml(f.name)}"${facilityFilter === f.name ? ' selected' : ''}>${escapeHtml(f.name)}</option>`
              )
              .join('')}
          </select>

          ${
            tab === 'bookings'
              ? `
            <select class="select" id="cal-booking-status" aria-label="Filter Status Peminjaman">
              <option value="ALL"${bookingStatusFilter === 'ALL' ? ' selected' : ''}>Semua Status</option>
              <option value="APPROVED"${bookingStatusFilter === 'APPROVED' ? ' selected' : ''}>Terkonfirmasi (Disetujui)</option>
              <option value="PENDING"${bookingStatusFilter === 'PENDING' ? ' selected' : ''}>Menunggu Persetujuan</option>
              <option value="REJECTED"${bookingStatusFilter === 'REJECTED' ? ' selected' : ''}>Ditolak</option>
            </select>
          `
              : ''
          }
        </div>

        ${
          tab === 'calendar'
            ? `
          <div class="cal-master">
            <div class="card card-p">
              <div class="cal-head">
                <button type="button" class="icon-btn" id="cal-prev-month" aria-label="Bulan sebelumnya">
                  ${iconSvg('prev', 16)}
                </button>
                <h3>${MONTHS_ID[month]} ${year}</h3>
                <button type="button" class="icon-btn" id="cal-next-month" aria-label="Bulan berikutnya">
                  ${iconSvg('chevRight', 16)}
                </button>
              </div>

              <div class="cal-grid">
                ${['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab']
                  .map((d) => `<div class="cal-dow">${d}</div>`)
                  .join('')}
                ${cells
                  .map((c) => {
                    if (!c.inMonth) {
                      return '<div class="cal-day dim" aria-hidden="true"></div>';
                    }
                    const evs = eventsOnDate(c.iso, visibleEvents);
                    const isSel = selectedIso === c.iso;
                    const isToday = c.iso === todayIso;
                    return `
                      <button type="button" class="cal-day${isSel ? ' sel' : ''}${isToday ? ' today' : ''}" data-iso="${c.iso}">
                        <div class="dn">
                          <span>${c.day}</span>
                          ${evs.length > 0 ? `<span style="font-size:10px;color:var(--info)">${evs.length}</span>` : ''}
                        </div>
                        ${evs
                          .slice(0, 2)
                          .map(
                            (ev) =>
                              `<div class="ev ${escapeHtml(ev.type || 'b')}" title="${escapeHtml(ev.title)}">${escapeHtml(ev.title)}</div>`
                          )
                          .join('')}
                      </button>
                    `;
                  })
                  .join('')}
              </div>
            </div>

            <div class="card card-p">
              <h3 style="font-size:15px;font-weight:800;margin-bottom:12px">Agenda Tanggal ${escapeHtml(selectedIso)}</h3>
              ${
                dayEvents.length === 0
                  ? `<div class="empty" style="padding:24px 10px">
                       <p>${
                         events.length === 0
                           ? 'Belum ada kegiatan disetujui yang tercatat di kalender.'
                           : 'Tidak ada kegiatan disetujui pada tanggal ini.'
                       }</p>
                     </div>`
                  : dayEvents
                      .map(
                        (ev) => `
                      <button type="button" class="cal-ev-card" data-letter-id="${escapeHtml(ev.letterId || '')}">
                        <div class="cal-ev-time">${escapeHtml(ev.startTime || '—')} – ${escapeHtml(ev.endTime || '—')} WIB</div>
                        <div class="cal-ev-title">${escapeHtml(ev.title)}</div>
                        <div class="cal-ev-meta">${escapeHtml(ev.place || 'Kampus Universitas Budi Luhur')}</div>
                      </button>
                    `
                      )
                      .join('')
              }
            </div>
          </div>
        `
            : `
          <div class="card">
            <div class="card-h">
              <h3>Riwayat &amp; Status Peminjaman Fasilitas Kampus</h3>
              <span style="font-size:12px;color:var(--muted)">
                Hanya peminjaman dari surat berstatus Disetujui Penuh yang menjadi jadwal terkonfirmasi.
              </span>
            </div>
            ${
              visibleBookings.length === 0
                ? '<div class="card-b empty">Belum ada catatan peminjaman fasilitas pada filter ini.</div>'
                : `
              <div class="table-wrap">
                <table class="tbl">
                  <thead>
                    <tr>
                      <th>Fasilitas</th>
                      <th>Tanggal</th>
                      <th>Waktu</th>
                      <th>Organisasi</th>
                      <th>Surat Pengajuan</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${visibleBookings
                      .map((b) => {
                        const badgeClass =
                          b.status === 'APPROVED' ? 'b-ok' : b.status === 'REJECTED' ? 'b-err' : 'b-warn';
                        const badgeLabel =
                          b.status === 'APPROVED'
                            ? 'Terkonfirmasi'
                            : b.status === 'REJECTED'
                            ? 'Ditolak'
                            : 'Menunggu Approval';
                        const dateRange =
                          b.startDate === b.endDate
                            ? b.startDate
                            : `${b.startDate} s.d. ${b.endDate}`;
                        return `
                          <tr>
                            <td><b>${escapeHtml(b.facilityName)}</b></td>
                            <td class="mono" style="white-space:nowrap;font-size:12px">${escapeHtml(dateRange)}</td>
                            <td class="mono" style="white-space:nowrap;font-size:12px">${escapeHtml(b.startTime)} – ${escapeHtml(b.endTime)} WIB</td>
                            <td>${escapeHtml(b.orgName)}</td>
                            <td>
                              <a href="/surat/detail.html?id=${encodeURIComponent(b.letterSlug)}" class="link-btn">
                                ${escapeHtml(b.letterNomor || b.letterSubject || b.letterSlug)}
                              </a>
                            </td>
                            <td><span class="badge ${badgeClass}">${badgeLabel}</span></td>
                          </tr>
                        `;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>
            `
            }
          </div>
        `
        }
      `;

      mount.querySelectorAll('[data-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          tab = btn.getAttribute('data-tab') || 'calendar';
          render();
        });
      });

      mount.querySelector('#cal-facility-filter')?.addEventListener('change', (e) => {
        facilityFilter = e.target.value;
        render();
      });

      mount.querySelector('#cal-booking-status')?.addEventListener('change', (e) => {
        bookingStatusFilter = e.target.value;
        render();
      });

      mount.querySelector('#cal-prev-month')?.addEventListener('click', () => {
        cursor = new Date(year, month - 1, 1);
        render();
      });

      mount.querySelector('#cal-next-month')?.addEventListener('click', () => {
        cursor = new Date(year, month + 1, 1);
        render();
      });

      mount.querySelectorAll('.cal-day[data-iso]').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectedIso = btn.getAttribute('data-iso') || selectedIso;
          render();
        });
      });

      mount.querySelectorAll('.cal-ev-card[data-letter-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-letter-id');
          if (id) {
            window.location.href = `/surat/detail.html?id=${encodeURIComponent(id)}`;
          }
        });
      });
    }

    render();
  },
});
