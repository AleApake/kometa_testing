import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { useApp } from '../contexts/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { tr } from '../utils/i18n';
import {
  countProgressRatio,
  formatDateTime,
  statusBadgeClass,
  waitingOnUser,
} from '../utils/workflow';
import { AppShell } from '../layouts/AppShell';
import { Icon } from '../components/Icon';
import type { Letter } from '../types/kometa';

interface LetterTableViewProps {
  mode: 'antrian' | 'draft' | 'riwayat' | 'arsip';
}

export const LetterListPage: React.FC<LetterTableViewProps> = ({ mode }) => {
  const { user } = useAuth();
  const { orgs, templates, lang, toast } = useApp();
  const navigate = useNavigate();

  const [letters, setLetters] = useState<Letter[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [orgFilter, setOrgFilter] = useState('all');
  const [onlyMine, setOnlyMine] = useState(mode === 'antrian' && user?.role === 'pejabat');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const req = mode === 'arsip' ? api.listArchives(search) : api.listLetters();
    req
      .then((list) => {
        if (alive) setLetters(list);
      })
      .catch((err) => {
        if (alive) toast('Gagal memuat daftar surat', 'err', err.message);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [mode, toast]);

  if (!user) return null;

  const title =
    mode === 'antrian'
      ? tr(lang, 'nav.antrian')
      : mode === 'draft'
      ? tr(lang, 'nav.draft')
      : mode === 'riwayat'
      ? tr(lang, 'nav.riwayat')
      : tr(lang, 'nav.arsip');

  const filtered = letters.filter((l) => {
    if (mode === 'antrian') {
      if (!['DIAJUKAN', 'MENUNGGU_PERSETUJUAN', 'ON_PROGRESS'].includes(l.status)) return false;
      if (onlyMine && !waitingOnUser(l, user)) return false;
    } else if (mode === 'draft') {
      if (!['DRAFT', 'REVISI'].includes(l.status)) return false;
    } else if (mode === 'arsip') {
      if (!['SELESAI', 'DITOLAK'].includes(l.status)) return false;
    }

    if (statusFilter !== 'all' && l.status !== statusFilter) return false;
    if (typeFilter !== 'all' && l.typeId !== typeFilter) return false;
    if (orgFilter !== 'all' && l.orgId !== orgFilter) return false;

    if (search.trim()) {
      const q = search.toLowerCase();
      const hay = `${l.nomor || ''} ${l.subject} ${l.orgName} ${l.typeName}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const actions =
    user.role === 'kbom' && (user.kbom_role === 'sekretaris' || !user.kbom_role) ? (
      <Link to="/buat" className="btn btn-pri btn-sm" style={{ textDecoration: 'none' }}>
        <Icon name="plus" size={15} /> Buat Surat
      </Link>
    ) : undefined;

  return (
    <AppShell title={title} actions={actions}>
      <div className="toolbar">
        <div className="searchbox">
          <Icon name="search" size={16} />
          <input
            type="search"
            className="input"
            placeholder={tr(lang, 'c.search')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <select
          className="select"
          aria-label="Filter Jenis Surat"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
        >
          <option value="all">Semua Jenis</option>
          {templates.map((t) => (
            <option key={t.slug} value={t.slug}>
              [{t.code}] {t.name}
            </option>
          ))}
        </select>

        {user.role !== 'kbom' && (
          <select
            className="select"
            aria-label="Filter Organisasi"
            value={orgFilter}
            onChange={(e) => setOrgFilter(e.target.value)}
          >
            <option value="all">Semua KBOM</option>
            {orgs.map((o) => (
              <option key={o.slug} value={o.slug}>
                {o.short}
              </option>
            ))}
          </select>
        )}

        {mode === 'riwayat' && (
          <select
            className="select"
            aria-label="Filter Status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="all">Semua Status</option>
            <option value="DRAFT">Draft</option>
            <option value="ON_PROGRESS">Dalam Proses</option>
            <option value="REVISI">Perlu Revisi</option>
            <option value="SELESAI">Disetujui / Selesai</option>
            <option value="DITOLAK">Ditolak</option>
          </select>
        )}

        {mode === 'antrian' && (
          <label className="checkrow" style={{ marginBottom: 0, padding: '8px 12px' }}>
            <input
              type="checkbox"
              checked={onlyMine}
              onChange={(e) => setOnlyMine(e.target.checked)}
            />
            <span style={{ fontSize: 13, color: 'var(--ink2)', fontWeight: 600 }}>
              Hanya Giliran Saya
            </span>
          </label>
        )}
      </div>

      {loading ? (
        <div className="card card-p">Memuat data surat...</div>
      ) : filtered.length === 0 ? (
        <div className="card card-p empty">
          <div className="eic">
            <Icon name="inbox" size={22} />
          </div>
          <b>Tidak ada surat ditemukan</b>
          <p>Ubah filter pencarian atau buat pengajuan surat baru sesuai kewenangan organisasi Anda.</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Nomor &amp; Perihal</th>
                <th>Organisasi</th>
                <th>Jenis</th>
                <th>Progres</th>
                <th>Status</th>
                <th>Diperbarui</th>
                <th style={{ textAlign: 'right' }}>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((l) => {
                const { done, total } = countProgressRatio(l);
                const pct = total ? Math.round((done / total) * 100) : 0;
                const mine = waitingOnUser(l, user);
                return (
                  <tr
                    key={l.slug}
                    className="rowlink"
                    onClick={() => navigate(`/surat/${l.slug}`)}
                  >
                    <td>
                      <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span>{l.subject}</span>
                        {mine && (
                          <span className="badge b-warn" style={{ fontSize: 10.5, padding: '1px 7px' }}>
                            Giliran Anda
                          </span>
                        )}
                      </div>
                      <div className="t-sub mono">{l.nomor || 'Belum bernomor (Draft)'}</div>
                    </td>
                    <td>
                      <b>{l.orgName}</b>
                      <div className="t-sub">{l.orgCategory}</div>
                    </td>
                    <td>{l.typeName}</td>
                    <td style={{ minWidth: 110 }}>
                      <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 4 }}>
                        {done}/{total} tahap
                      </div>
                      <div className="progress">
                        <i style={{ width: `${pct}%` }} />
                      </div>
                    </td>
                    <td>
                      <span className={`badge ${statusBadgeClass(l.status)}`}>
                        <span className="dot" /> {tr(lang, `st.${l.status}`)}
                      </span>
                    </td>
                    <td style={{ whiteSpace: 'nowrap', fontSize: 12.5, color: 'var(--muted)' }}>
                      {formatDateTime(l.updated_at, lang)}
                    </td>
                    <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                      <div style={{ display: 'inline-flex', gap: 6 }}>
                        {mode === 'draft' &&
                          user.role === 'kbom' &&
                          (user.kbom_role === 'sekretaris' || !user.kbom_role) && (
                            <Link
                              to={`/buat?edit=${l.slug}`}
                              className="btn btn-sec btn-sm"
                              style={{ textDecoration: 'none' }}
                            >
                              <Icon name="edit" size={14} /> Edit
                            </Link>
                          )}
                        <Link
                          to={`/surat/${l.slug}`}
                          className="btn btn-pri btn-sm"
                          style={{ textDecoration: 'none' }}
                        >
                          Detail
                        </Link>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </AppShell>
  );
};
