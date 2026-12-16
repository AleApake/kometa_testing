import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { useApp } from '../contexts/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { tr } from '../utils/i18n';
import { REJECT_CAT_COLORS, formatDateTime, statusBadgeClass, waitingOnUser } from '../utils/workflow';
import { AppShell } from '../layouts/AppShell';
import { Icon } from '../components/Icon';
import type { AnalyticsPayload, CalendarEventItem, Letter } from '../types/kometa';

export const DashboardPage: React.FC = () => {
  const { user } = useAuth();
  const { units, officials, orgs, templates, workflows, facilities, lang, toast } = useApp();
  const navigate = useNavigate();

  const [period, setPeriod] = useState('all');
  const [scopeOrg, setScopeOrg] = useState('all');
  const [scopeCategory, setScopeCategory] = useState('all');
  const [tab, setTab] = useState<'overview' | 'success' | 'speed' | 'org'>('overview');
  const [analytics, setAnalytics] = useState<AnalyticsPayload | null>(null);
  const [letters, setLetters] = useState<Letter[]>([]);
  const [events, setEvents] = useState<CalendarEventItem[]>([]);
  const [userCount, setUserCount] = useState<number>(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const reqs: Promise<unknown>[] = [
      api.getAnalytics(period, scopeOrg, scopeCategory),
      api.listLetters(),
      api.listCalendarEvents(),
    ];
    if (user?.role === 'admin') {
      reqs.push(api.listUsers());
    }
    Promise.all(reqs)
      .then(([an, ltrs, evs, usrs]) => {
        if (!alive) return;
        setAnalytics(an as AnalyticsPayload);
        setLetters(ltrs as Letter[]);
        setEvents(evs as CalendarEventItem[]);
        if (Array.isArray(usrs)) setUserCount(usrs.length);
      })
      .catch((err) => {
        if (alive) toast('Gagal memuat analitik dasbor', 'err', err.message);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [period, scopeOrg, scopeCategory, user?.role, toast]);

  if (!user) return null;

  const isAdmin = user.role === 'admin';
  const kpi = analytics?.kpi;
  const pendingMine = letters.filter((l) => waitingOnUser(l, user));

  const activeWorkflowsCount = workflows.filter((w) => w.isActive && w.stages.length > 0).length;
  const activeTemplatesCount = templates.filter((t) => t.active).length;

  const setupChecklist = [
    {
      label: '1. Daftarkan Fakultas & Unit Kampus',
      count: units.length,
      done: units.length > 0,
      to: '/unit',
      cta: 'Kelola Unit',
    },
    {
      label: '2. Daftarkan Pejabat Penyetuju Kampus',
      count: officials.length,
      done: officials.length > 0,
      to: '/unit',
      cta: 'Kelola Pejabat',
    },
    {
      label: '3. Daftarkan Fasilitas Kampus',
      count: facilities.length,
      done: facilities.length > 0,
      to: '/unit',
      cta: 'Kelola Fasilitas',
    },
    {
      label: '4. Daftarkan Organisasi KBOM & Anggota',
      count: orgs.length,
      done: orgs.length > 0,
      to: '/kbom',
      cta: 'Kelola KBOM',
    },
    {
      label: '5. Buat Akun Pengguna (KBOM & Pejabat)',
      count: userCount,
      done: userCount > 1,
      to: '/pengguna',
      cta: 'Kelola Pengguna',
    },
    {
      label: '6. Buat Template Surat Operasional',
      count: activeTemplatesCount,
      done: activeTemplatesCount > 0,
      to: '/template',
      cta: 'Kelola Template',
    },
    {
      label: '7. Konfigurasikan Alur Persetujuan KBOM',
      count: activeWorkflowsCount,
      done: activeWorkflowsCount > 0,
      to: '/workflow',
      cta: 'Atur Alur',
    },
  ];
  const setupCompleted = setupChecklist.filter((x) => x.done).length;
  const isCleanInitialSystem =
    isAdmin && (orgs.length === 0 || units.length === 0 || officials.length === 0 || activeTemplatesCount === 0 || activeWorkflowsCount === 0);

  // SVG Donut paths helper (pure real DB counts)
  const donutSegments = (() => {
    if (!kpi || kpi.total === 0) return [];
    const items = [
      { label: tr(lang, 'st.SELESAI'), value: kpi.selesai, color: 'var(--ok)' },
      { label: tr(lang, 'st.ON_PROGRESS'), value: kpi.inProgress, color: 'var(--info)' },
      { label: tr(lang, 'st.REVISI'), value: kpi.revisi, color: 'var(--warn)' },
      { label: tr(lang, 'st.DITOLAK'), value: kpi.ditolak, color: 'var(--err)' },
      { label: tr(lang, 'st.DRAFT'), value: kpi.draft, color: 'var(--muted)' },
    ];
    const sum = items.reduce((a, b) => a + b.value, 0) || 1;
    let offset = 0;
    const r = 52;
    const c = 2 * Math.PI * r;
    return items.map((it) => {
      const len = (it.value / sum) * c;
      const seg = { ...it, len, offset, pct: Math.round((it.value / sum) * 100) };
      offset += len;
      return seg;
    });
  })();

  const monthlyMax = Math.max(
    1,
    ...(analytics?.monthlySeries || []).map((m) => Math.max(m.submitted, m.selesai, m.ditolak))
  );

  const actions = isAdmin ? (
    <>
      <button
        type="button"
        className="btn btn-sec btn-sm"
        onClick={() =>
          api
            .downloadAnalyticsPdf(period, scopeOrg, scopeCategory)
            .catch((e) => toast('Gagal ekspor PDF', 'err', e.message))
        }
      >
        <Icon name="download" size={15} /> Ekspor PDF
      </button>
      <button
        type="button"
        className="btn btn-pri btn-sm"
        onClick={() =>
          api
            .downloadAnalyticsXlsx(period, scopeOrg, scopeCategory)
            .catch((e) => toast('Gagal ekspor Excel', 'err', e.message))
        }
      >
        <Icon name="download" size={15} /> Ekspor Excel (.xlsx)
      </button>
    </>
  ) : user.role === 'kbom' && (user.kbom_role === 'sekretaris' || !user.kbom_role) ? (
    <Link to="/buat" className="btn btn-pri btn-sm" style={{ textDecoration: 'none' }}>
      <Icon name="plus" size={15} /> Buat Surat Baru
    </Link>
  ) : undefined;

  return (
    <AppShell title={tr(lang, 'nav.dashboard')} actions={actions}>
      {/* Top KPI Cards (strictly queried from database) */}
      <section className="grid g4" style={{ marginBottom: 18 }} aria-label="Ringkasan KPI">
        <button type="button" className="kpi" onClick={() => navigate('/riwayat')}>
          <span className="ic" style={{ background: 'var(--navy-soft)', color: 'var(--navy)' }}>
            <Icon name="template" size={20} />
          </span>
          <div>
            <div className="num">{kpi?.total ?? 0}</div>
            <div className="lbl">Total Surat</div>
          </div>
        </button>

        <button type="button" className="kpi" onClick={() => navigate('/antrian')}>
          <span className="ic" style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}>
            <Icon name="clock" size={20} />
          </span>
          <div>
            <div className="num">{isAdmin ? kpi?.inProgress ?? 0 : pendingMine.length}</div>
            <div className="lbl">{isAdmin ? 'Menunggu / Diproses' : 'Perlu Tindakan Saya'}</div>
          </div>
        </button>

        <button type="button" className="kpi" onClick={() => navigate('/arsip')}>
          <span className="ic" style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}>
            <Icon name="ok" size={20} />
          </span>
          <div>
            <div className="num">{kpi ? `${kpi.successRate}%` : '0%'}</div>
            <div className="lbl">Tingkat Keberhasilan ({kpi?.selesai ?? 0} Selesai)</div>
          </div>
        </button>

        <button type="button" className="kpi" onClick={() => navigate('/kalender')}>
          <span className="ic" style={{ background: 'var(--info-soft)', color: 'var(--info)' }}>
            <Icon name="calendar" size={20} />
          </span>
          <div>
            <div className="num">{kpi ? `${kpi.avgHours}j` : '0j'}</div>
            <div className="lbl">Rata-rata Penyelesaian</div>
          </div>
        </button>
      </section>

      {isAdmin && (
        <section className="grid g4" style={{ marginBottom: 18 }} aria-label="Statistik Master Database">
          <button type="button" className="kpi" onClick={() => navigate('/pengguna')}>
            <span className="ic" style={{ background: 'var(--surface2)', color: 'var(--ink2)' }}>
              <Icon name="users" size={18} />
            </span>
            <div>
              <div className="num">{userCount}</div>
              <div className="lbl">Total Pengguna</div>
            </div>
          </button>

          <button type="button" className="kpi" onClick={() => navigate('/unit')}>
            <span className="ic" style={{ background: 'var(--surface2)', color: 'var(--ink2)' }}>
              <Icon name="building" size={18} />
            </span>
            <div>
              <div className="num">{units.length}</div>
              <div className="lbl">Fakultas / Unit · {officials.length} Pejabat</div>
            </div>
          </button>

          <button type="button" className="kpi" onClick={() => navigate('/kbom')}>
            <span className="ic" style={{ background: 'var(--surface2)', color: 'var(--ink2)' }}>
              <Icon name="clipboard" size={18} />
            </span>
            <div>
              <div className="num">{orgs.length}</div>
              <div className="lbl">Organisasi KBOM</div>
            </div>
          </button>

          <button type="button" className="kpi" onClick={() => navigate('/template')}>
            <span className="ic" style={{ background: 'var(--surface2)', color: 'var(--ink2)' }}>
              <Icon name="workflow" size={18} />
            </span>
            <div>
              <div className="num">{templates.length}</div>
              <div className="lbl">Template · {activeWorkflowsCount} Alur Aktif</div>
            </div>
          </button>
        </section>
      )}

      {/* Admin Initial System Configuration Guide when clean initialization is incomplete */}
      {isCleanInitialSystem && (
        <div className="card" style={{ marginBottom: 18, borderColor: 'var(--warn-line)' }}>
          <div className="card-h">
            <div>
              <h3>Panduan Konfigurasi Awal Sistem KOMETA ({setupCompleted}/{setupChecklist.length} Selesai)</h3>
              <p style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 2 }}>
                Sistem dimulai dalam kondisi kosong tanpa data dummy. Lengkapi master data operasional secara berurutan di bawah ini.
              </p>
            </div>
            <span className="badge b-warn">
              <span className="dot" /> Konfigurasi Awal
            </span>
          </div>
          <div className="card-b">
            <div className="progress" style={{ marginBottom: 14 }}>
              <i style={{ width: `${Math.round((setupCompleted / setupChecklist.length) * 100)}%` }} />
            </div>
            <div style={{ display: 'grid', gap: 8 }}>
              {setupChecklist.map((item) => (
                <div
                  key={item.label}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    padding: '10px 14px',
                    borderRadius: 10,
                    border: '1px solid var(--line2)',
                    background: item.done ? 'var(--ok-soft)' : 'var(--surface2)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <Icon name={item.done ? 'ok' : 'clock'} size={17} />
                    <div>
                      <b style={{ fontSize: 13 }}>{item.label}</b>
                      <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                        Tercatat di database: <b>{item.count}</b> entri
                      </div>
                    </div>
                  </div>
                  <Link
                    to={item.to}
                    className={`btn btn-sm ${item.done ? 'btn-sec' : 'btn-pri'}`}
                    style={{ textDecoration: 'none' }}
                  >
                    {item.cta} &rarr;
                  </Link>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {isAdmin ? (
        <>
          {/* Admin Filters & Analytics Tabs */}
          <div className="an-filter">
            <div className="seg" role="tablist" aria-label="Tab Analitik">
              <button type="button" role="tab" aria-selected={tab === 'overview'} className={tab === 'overview' ? 'on' : ''} onClick={() => setTab('overview')}>
                Ringkasan &amp; Tren
              </button>
              <button type="button" role="tab" aria-selected={tab === 'success'} className={tab === 'success' ? 'on' : ''} onClick={() => setTab('success')}>
                Keberhasilan &amp; Penolakan
              </button>
              <button type="button" role="tab" aria-selected={tab === 'speed'} className={tab === 'speed' ? 'on' : ''} onClick={() => setTab('speed')}>
                Kecepatan &amp; Bottleneck
              </button>
              <button type="button" role="tab" aria-selected={tab === 'org'} className={tab === 'org' ? 'on' : ''} onClick={() => setTab('org')}>
                Organisasi &amp; Fasilitas
              </button>
            </div>

            <div style={{ flex: '1 1 12px' }} />

            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span className="fl">Periode:</span>
              <select
                className="select"
                aria-label="Filter Periode"
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
              >
                <option value="all">Semua Waktu</option>
                <option value="30">30 Hari Terakhir</option>
                <option value="90">90 Hari Terakhir</option>
                <option value="year">Tahun Ini</option>
              </select>
            </div>

            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span className="fl">Kategori:</span>
              <select
                className="select"
                aria-label="Filter Kategori"
                value={scopeCategory}
                onChange={(e) => setScopeCategory(e.target.value)}
              >
                <option value="all">Semua Kategori</option>
                <option value="HIMA">HIMA</option>
                <option value="BEM">BEM</option>
                <option value="UKM">UKM</option>
                <option value="Komunitas">Komunitas</option>
              </select>
            </div>

            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span className="fl">Organisasi:</span>
              <select
                className="select"
                aria-label="Filter Organisasi"
                value={scopeOrg}
                onChange={(e) => setScopeOrg(e.target.value)}
              >
                <option value="all">Semua KBOM</option>
                {orgs.map((o) => (
                  <option key={o.slug} value={o.slug}>
                    {o.short}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {loading ? (
            <div className="card card-p">Memuat data analitik dari database...</div>
          ) : (
            <>
              {tab === 'overview' && (
                <div className="grid g2">
                  <div className="card">
                    <div className="card-h">
                      <h3>Tren Pengajuan vs Selesai vs Ditolak</h3>
                    </div>
                    <div className="card-b">
                      {analytics?.monthlySeries.length ? (
                        <>
                          <svg viewBox="0 0 420 175" className="an-svg" style={{ width: '100%' }}>
                            <line x1="32" y1="140" x2="404" y2="140" className="base-l" />
                            <line x1="32" y1="80" x2="404" y2="80" className="grid-l" />
                            <line x1="32" y1="20" x2="404" y2="20" className="grid-l" />
                            {(() => {
                              const pts = analytics.monthlySeries;
                              const stepX = pts.length > 1 ? 350 / (pts.length - 1) : 0;
                              const mkPath = (key: 'submitted' | 'selesai' | 'ditolak') =>
                                pts
                                  .map((p, i) => {
                                    const x = 44 + i * stepX;
                                    const y = 140 - (p[key] / monthlyMax) * 112;
                                    return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
                                  })
                                  .join(' ');
                              return (
                                <>
                                  <path d={mkPath('submitted')} className="an-line" stroke="var(--info)" />
                                  <path d={mkPath('selesai')} className="an-line" stroke="var(--ok)" />
                                  <path d={mkPath('ditolak')} className="an-line" stroke="var(--err)" />
                                  {pts.map((p, i) => {
                                    const x = 44 + i * stepX;
                                    return (
                                      <text key={p.month} x={x} y="160" textAnchor="middle" className="ax">
                                        {p.month}
                                      </text>
                                    );
                                  })}
                                </>
                              );
                            })()}
                          </svg>
                          <div style={{ display: 'flex', gap: 16, fontSize: 12, marginTop: 8 }}>
                            <span style={{ color: 'var(--info)', fontWeight: 700 }}>● Diajukan</span>
                            <span style={{ color: 'var(--ok)', fontWeight: 700 }}>● Selesai</span>
                            <span style={{ color: 'var(--err)', fontWeight: 700 }}>● Ditolak</span>
                          </div>
                        </>
                      ) : (
                        <div className="empty">Belum ada transaksi surat pada periode ini.</div>
                      )}
                    </div>
                  </div>

                  <div className="card">
                    <div className="card-h">
                      <h3>Distribusi Status Surat</h3>
                    </div>
                    <div className="card-b">
                      {kpi && kpi.total > 0 ? (
                        <div className="donut-wrap">
                          <svg width="140" height="140" viewBox="0 0 140 140" aria-label="Diagram Donut Status">
                            <g transform="rotate(-90 70 70)">
                              {donutSegments.map((s) => (
                                <circle
                                  key={s.label}
                                  cx="70"
                                  cy="70"
                                  r="52"
                                  fill="none"
                                  stroke={s.color}
                                  strokeWidth="18"
                                  strokeDasharray={`${s.len} ${326.73 - s.len}`}
                                  strokeDashoffset={-s.offset}
                                />
                              ))}
                            </g>
                            <text x="70" y="68" textAnchor="middle" fontSize="19" fontWeight="800" fill="var(--ink)">
                              {kpi.total}
                            </text>
                            <text x="70" y="84" textAnchor="middle" fontSize="10" fill="var(--muted)">
                              SURAT
                            </text>
                          </svg>
                          <div className="lgnd">
                            {donutSegments.map((s) => (
                              <div className="lgnd-it" key={s.label}>
                                <span className="lgnd-sw" style={{ background: s.color }} />
                                <span>{s.label}</span>
                                <span className="pct">
                                  {s.value} ({s.pct}%)
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <div className="empty">Belum ada surat tercatat di database (0 surat).</div>
                      )}
                    </div>
                  </div>

                  <div className="card" style={{ gridColumn: '1 / -1' }}>
                    <div className="card-h">
                      <h3>Volume Per Jenis Surat</h3>
                    </div>
                    <div className="card-b hbar">
                      {(analytics?.byType || []).length ? (
                        analytics!.byType.map((t) => {
                          const max = Math.max(1, ...analytics!.byType.map((x) => x.count));
                          return (
                            <div className="hbar-row" key={t.name}>
                              <div className="hbar-lbl" title={t.name}>
                                {t.name}
                              </div>
                              <div className="hbar-track">
                                <div
                                  className="hbar-fill"
                                  style={{ width: `${(t.count / max) * 100}%`, background: 'var(--navy)' }}
                                />
                              </div>
                              <div className="hbar-val">{t.count}</div>
                            </div>
                          );
                        })
                      ) : (
                        <div className="empty">Belum ada volume surat berdasarkan template.</div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {tab === 'success' && (
                <div className="grid g2">
                  <div className="card">
                    <div className="card-h">
                      <h3>Rincian Kategori Alasan Penolakan &amp; Revisi</h3>
                    </div>
                    <div className="card-b hbar">
                      {(analytics?.rejectBreakdown || []).length ? (
                        analytics!.rejectBreakdown.map((r) => {
                          const max = Math.max(1, ...analytics!.rejectBreakdown.map((x) => x.count));
                          return (
                            <div className="hbar-row" key={r.category}>
                              <div className="hbar-lbl">{tr(lang, `rc.${r.category}`)}</div>
                              <div className="hbar-track">
                                <div
                                  className="hbar-fill"
                                  style={{
                                    width: `${(r.count / max) * 100}%`,
                                    background: REJECT_CAT_COLORS[r.category] || 'var(--muted)',
                                  }}
                                />
                              </div>
                              <div className="hbar-val">{r.count}</div>
                            </div>
                          );
                        })
                      ) : (
                        <div className="empty">Belum ada surat ditolak atau revisi pada filter ini.</div>
                      )}
                    </div>
                  </div>

                  <div className="card">
                    <div className="card-h">
                      <h3>Ringkasan Rasio Keputusan</h3>
                    </div>
                    <div className="card-b">
                      <div className="org-stats">
                        <div className="org-stat">
                          <b style={{ color: 'var(--ok)' }}>{kpi?.selesai ?? 0}</b>
                          <span>Disetujui</span>
                        </div>
                        <div className="org-stat">
                          <b style={{ color: 'var(--err)' }}>{kpi?.ditolak ?? 0}</b>
                          <span>Ditolak ({kpi?.rejectionRate ?? 0}%)</span>
                        </div>
                        <div className="org-stat">
                          <b style={{ color: 'var(--warn)' }}>{kpi?.totalRevisions ?? kpi?.revisi ?? 0}</b>
                          <span>Total Revisi</span>
                        </div>
                        <div className="org-stat">
                          <b style={{ color: 'var(--navy)' }}>{kpi?.successRate ?? 0}%</b>
                          <span>Success Rate</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {tab === 'speed' && (
                <div className="card">
                  <div className="card-h">
                    <h3>Waktu Tunggu Rata-Rata Per Pejabat / Tahap (Bottleneck)</h3>
                  </div>
                  <div className="card-b hbar">
                    {(analytics?.bottlenecks || []).length ? (
                      analytics!.bottlenecks.map((b) => {
                        const max = Math.max(1, ...analytics!.bottlenecks.map((x) => x.avgHours));
                        return (
                          <div className="hbar-row" key={b.role}>
                            <div className="hbar-lbl" title={b.role}>
                              {b.role}
                            </div>
                            <div className="hbar-track">
                              <div
                                className="hbar-fill"
                                style={{
                                  width: `${(b.avgHours / max) * 100}%`,
                                  background: b.avgHours > 24 ? 'var(--warn)' : 'var(--info)',
                                }}
                              />
                            </div>
                            <div className="hbar-val">
                              {b.avgHours} jam ({b.samples}x)
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      <div className="empty">Belum ada data waktu persetujuan antar tahap.</div>
                    )}
                  </div>
                </div>
              )}

              {tab === 'org' && (
                <div className="grid g2">
                  <div className="card">
                    <div className="card-h">
                      <h3>Keaktifan Organisasi KBOM</h3>
                    </div>
                    <div className="card-b hbar">
                      {(analytics?.byOrg || []).length ? (
                        analytics!.byOrg.map((o) => {
                          const max = Math.max(1, ...analytics!.byOrg.map((x) => x.total));
                          return (
                            <div className="hbar-row" key={o.org}>
                              <div className="hbar-lbl">{o.org}</div>
                              <div className="hbar-track">
                                <div
                                  className="hbar-fill"
                                  style={{ width: `${(o.total / max) * 100}%`, background: 'var(--navy)' }}
                                />
                              </div>
                              <div className="hbar-val">
                                {o.total} ({o.selesai} selesai)
                              </div>
                            </div>
                          );
                        })
                      ) : (
                        <div className="empty">Belum ada aktivitas pengajuan organisasi KBOM.</div>
                      )}
                    </div>
                  </div>

                  <div className="card">
                    <div className="card-h">
                      <h3>Utilisasi Peminjaman Fasilitas</h3>
                    </div>
                    <div className="card-b hbar">
                      {(analytics?.facilities || []).length ? (
                        analytics!.facilities.map((f) => {
                          const max = Math.max(1, ...analytics!.facilities.map((x) => x.bookings));
                          return (
                            <div className="hbar-row" key={f.facility}>
                              <div className="hbar-lbl">{f.facility}</div>
                              <div className="hbar-track">
                                <div
                                  className="hbar-fill"
                                  style={{ width: `${(f.bookings / max) * 100}%`, background: 'var(--gold)' }}
                                />
                              </div>
                              <div className="hbar-val">{f.bookings} agenda</div>
                            </div>
                          );
                        })
                      ) : (
                        <div className="empty">Belum ada peminjaman fasilitas terverifikasi.</div>
                      )}
                    </div>
                  </div>

                  <div className="card" style={{ gridColumn: '1 / -1' }}>
                    <div className="card-h">
                      <h3>Statistik Per Kategori KBOM (HIMA · BEM · UKM · Komunitas)</h3>
                    </div>
                    <div className="card-b hbar">
                      {(analytics?.byCategory || []).some((c) => c.total > 0) ? (
                        analytics!.byCategory!.map((c) => {
                          const max = Math.max(1, ...(analytics!.byCategory || []).map((x) => x.total));
                          return (
                            <div className="hbar-row" key={c.category}>
                              <div className="hbar-lbl">{c.category}</div>
                              <div className="hbar-track">
                                <div
                                  className="hbar-fill"
                                  style={{ width: `${(c.total / max) * 100}%`, background: 'var(--info)' }}
                                />
                              </div>
                              <div className="hbar-val">
                                {c.total} surat ({c.selesai} selesai · {c.ditolak} ditolak)
                              </div>
                            </div>
                          );
                        })
                      ) : (
                        <div className="empty">Belum ada data surat berdasarkan kategori organisasi KBOM.</div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </>
      ) : (
        /* KBOM & PEJABAT PERSONAL DASHBOARD */
        <div className="grid g2">
          <div className="card">
            <div className="card-h">
              <h3>{user.role === 'pejabat' ? 'Surat Menunggu Keputusan Anda' : 'Surat Terbaru Organisasi'}</h3>
              <Link to="/antrian" className="link-btn" style={{ textDecoration: 'none' }}>
                Lihat Semua &rarr;
              </Link>
            </div>
            <div className="card-b">
              {(user.role === 'pejabat' ? pendingMine : letters).slice(0, 5).map((l) => (
                <button
                  key={l.slug}
                  type="button"
                  onClick={() => navigate(`/surat/${l.slug}`)}
                  className="cal-ev-card"
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                    <span className="mono" style={{ fontSize: 12, color: 'var(--muted)' }}>
                      {l.nomor || 'Draft'}
                    </span>
                    <span className={`badge ${statusBadgeClass(l.status)}`} style={{ fontSize: 11, padding: '2px 8px' }}>
                      <span className="dot" /> {tr(lang, `st.${l.status}`)}
                    </span>
                  </div>
                  <div className="cal-ev-title">{l.subject}</div>
                  <div className="cal-ev-meta">
                    {l.orgName} · {formatDateTime(l.updated_at, lang)}
                  </div>
                </button>
              ))}
              {!(user.role === 'pejabat' ? pendingMine : letters).length && (
                <div className="empty">Tidak ada surat yang menunggu tindakan Anda saat ini.</div>
              )}
            </div>
          </div>

          <div className="card">
            <div className="card-h">
              <h3>Agenda Kegiatan Kampus Terdekat</h3>
              <Link to="/kalender" className="link-btn" style={{ textDecoration: 'none' }}>
                Kalender &rarr;
              </Link>
            </div>
            <div className="card-b">
              {events.slice(0, 5).map((ev) => (
                <div
                  key={ev.id}
                  style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 10 }}
                >
                  <div className="agenda-badge">
                    <span className="ad-day">{ev.date.slice(8, 10)}</span>
                    <span className="ad-mon">
                      {new Date(`${ev.date}T00:00:00`).toLocaleDateString('id-ID', { month: 'short' }).toUpperCase()}
                    </span>
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 700, fontSize: 13.5 }}>{ev.title}</div>
                    <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                      {ev.startTime}–{ev.endTime} WIB · {ev.place}
                    </div>
                  </div>
                </div>
              ))}
              {!events.length && <div className="empty">Belum ada agenda terverifikasi.</div>}
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
};
