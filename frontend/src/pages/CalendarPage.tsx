import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { useApp } from '../contexts/AppContext';
import { tr } from '../utils/i18n';
import { AppShell } from '../layouts/AppShell';
import { Icon } from '../components/Icon';
import type { CalendarEventItem, FacilityBookingItem } from '../types/kometa';

const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

export const CalendarPage: React.FC = () => {
  const { facilities, lang, toast } = useApp();
  const navigate = useNavigate();

  const todayIso = new Date().toISOString().slice(0, 10);
  const [tab, setTab] = useState<'calendar' | 'bookings'>('calendar');
  const [events, setEvents] = useState<CalendarEventItem[]>([]);
  const [bookings, setBookings] = useState<FacilityBookingItem[]>([]);
  const [bookingStatusFilter, setBookingStatusFilter] = useState('ALL');
  const [cursor, setCursor] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedIso, setSelectedIso] = useState(todayIso);
  const [facilityFilter, setFacilityFilter] = useState('all');

  useEffect(() => {
    api
      .listCalendarEvents()
      .then((list) => {
        setEvents(list);
        if (list.length > 0 && !list.some((e) => e.date === todayIso)) {
          setSelectedIso(list[0].date);
          const d = new Date(`${list[0].date}T00:00:00`);
          if (!Number.isNaN(d.getTime())) setCursor(new Date(d.getFullYear(), d.getMonth(), 1));
        }
      })
      .catch((err) => toast('Gagal memuat kalender', 'err', err.message));

    api
      .listFacilityBookings()
      .then(setBookings)
      .catch(() => {});
  }, [toast, todayIso]);

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const firstDayDow = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const cells: { iso: string; day: number; inMonth: boolean }[] = [];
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

  const eventsOnDate = (iso: string) =>
    visibleEvents.filter((e) => e.date <= iso && (e.endDate || e.date) >= iso);

  const dayEvents = eventsOnDate(selectedIso);

  return (
    <AppShell title={tr(lang, 'nav.kalender')}>
      <div className="toolbar">
        <div className="seg" role="tablist" aria-label="Tampilan Kalender & Fasilitas">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'calendar'}
            className={tab === 'calendar' ? 'on' : ''}
            onClick={() => setTab('calendar')}
          >
            Kalender Agenda ({visibleEvents.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'bookings'}
            className={tab === 'bookings' ? 'on' : ''}
            onClick={() => setTab('bookings')}
          >
            Peminjaman Fasilitas ({bookings.length})
          </button>
        </div>

        <select
          className="select"
          aria-label="Filter Fasilitas"
          value={facilityFilter}
          onChange={(e) => setFacilityFilter(e.target.value)}
        >
          <option value="all">Semua Fasilitas Kampus</option>
          {facilities.map((f) => (
            <option key={f.id} value={f.name}>
              {f.name}
            </option>
          ))}
        </select>

        {tab === 'bookings' && (
          <select
            className="select"
            aria-label="Filter Status Peminjaman"
            value={bookingStatusFilter}
            onChange={(e) => setBookingStatusFilter(e.target.value)}
          >
            <option value="ALL">Semua Status</option>
            <option value="APPROVED">Terkonfirmasi (Disetujui)</option>
            <option value="PENDING">Menunggu Persetujuan</option>
            <option value="REJECTED">Ditolak</option>
          </select>
        )}
      </div>

      {tab === 'calendar' ? (
        <div className="cal-master">
          <div className="card card-p">
            <div className="cal-head">
              <button
                type="button"
                className="icon-btn"
                onClick={() => setCursor(new Date(year, month - 1, 1))}
                aria-label="Bulan sebelumnya"
              >
                <Icon name="prev" size={16} />
              </button>
              <h3>
                {MONTHS_ID[month]} {year}
              </h3>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setCursor(new Date(year, month + 1, 1))}
                aria-label="Bulan berikutnya"
              >
                <Icon name="chevRight" size={16} />
              </button>
            </div>

            <div className="cal-grid">
              {['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'].map((d) => (
                <div className="cal-dow" key={d}>
                  {d}
                </div>
              ))}

              {cells.map((c) => {
                if (!c.inMonth) {
                  return <div key={c.iso} className="cal-day dim" aria-hidden="true" />;
                }
                const evs = eventsOnDate(c.iso);
                const isSel = selectedIso === c.iso;
                const isToday = c.iso === todayIso;
                return (
                  <button
                    type="button"
                    key={c.iso}
                    className={`cal-day${isSel ? ' sel' : ''}${isToday ? ' today' : ''}`}
                    onClick={() => setSelectedIso(c.iso)}
                  >
                    <div className="dn">
                      <span>{c.day}</span>
                      {evs.length > 0 && (
                        <span style={{ fontSize: 10, color: 'var(--info)' }}>{evs.length}</span>
                      )}
                    </div>
                    {evs.slice(0, 2).map((ev) => (
                      <div key={ev.id} className={`ev ${ev.type || 'b'}`} title={ev.title}>
                        {ev.title}
                      </div>
                    ))}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="card card-p">
            <h3 style={{ fontSize: 15, fontWeight: 800, marginBottom: 12 }}>
              Agenda Tanggal {selectedIso}
            </h3>
            {dayEvents.length === 0 ? (
              <div className="empty" style={{ padding: '24px 10px' }}>
                <p>
                  {events.length === 0
                    ? 'Belum ada kegiatan disetujui yang tercatat di kalender.'
                    : 'Tidak ada kegiatan disetujui pada tanggal ini.'}
                </p>
              </div>
            ) : (
              dayEvents.map((ev) => (
                <button
                  type="button"
                  key={ev.id}
                  className="cal-ev-card"
                  onClick={() => {
                    if (ev.letterId) navigate(`/surat/${ev.letterId}`);
                  }}
                >
                  <div className="cal-ev-time">
                    {ev.startTime} – {ev.endTime} WIB
                  </div>
                  <div className="cal-ev-title">{ev.title}</div>
                  <div className="cal-ev-meta">{ev.place}</div>
                </button>
              ))
            )}
          </div>
        </div>
      ) : (
        <div className="card">
          <div className="card-h">
            <h3>Riwayat &amp; Status Peminjaman Fasilitas Kampus</h3>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>
              Hanya peminjaman dari surat berstatus Disetujui Penuh yang menjadi jadwal terkonfirmasi.
            </span>
          </div>
          {visibleBookings.length === 0 ? (
            <div className="card-b empty">Belum ada catatan peminjaman fasilitas pada filter ini.</div>
          ) : (
            <div className="table-wrap">
              <table className="tbl">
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
                  {visibleBookings.map((b) => (
                    <tr key={b.id}>
                      <td><b>{b.facilityName}</b></td>
                      <td className="mono" style={{ whiteSpace: 'nowrap', fontSize: 12 }}>
                        {b.startDate === b.endDate ? b.startDate : `${b.startDate} s.d. ${b.endDate}`}
                      </td>
                      <td className="mono" style={{ whiteSpace: 'nowrap', fontSize: 12 }}>
                        {b.startTime} – {b.endTime} WIB
                      </td>
                      <td>{b.orgName}</td>
                      <td>
                        <Link to={`/surat/${b.letterSlug}`} className="link-btn">
                          {b.letterNomor || b.letterSubject || b.letterSlug}
                        </Link>
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            b.status === 'APPROVED'
                              ? 'b-ok'
                              : b.status === 'REJECTED'
                              ? 'b-err'
                              : 'b-warn'
                          }`}
                        >
                          {b.status === 'APPROVED'
                            ? 'Terkonfirmasi'
                            : b.status === 'REJECTED'
                            ? 'Ditolak'
                            : 'Menunggu Approval'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </AppShell>
  );
};
