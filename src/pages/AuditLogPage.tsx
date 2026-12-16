import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useApp } from '../contexts/AppContext';
import { formatDateTime } from '../utils/workflow';
import { AppShell } from '../layouts/AppShell';
import { Icon } from '../components/Icon';
import type { AuditLogEntry } from '../types/kometa';

export const AuditLogPage: React.FC = () => {
  const { user } = useAuth();
  const { lang, toast } = useApp();

  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionFilter, setActionFilter] = useState('');
  const [entityFilter, setEntityFilter] = useState('');
  const [search, setSearch] = useState('');

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.listAuditLogs({
        action: actionFilter || undefined,
        entity_type: entityFilter || undefined,
        q: search.trim() || undefined,
        limit: 300,
      });
      setLogs(data);
    } catch (err) {
      toast('Gagal memuat Audit Log', 'err', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [actionFilter, entityFilter, search, toast]);

  useEffect(() => {
    if (user?.role === 'admin') loadLogs();
  }, [user?.role, loadLogs]);

  if (!user || user.role !== 'admin') {
    return (
      <AppShell title="Audit Log">
        <div className="card card-p">Halaman Audit Log &amp; Aktivitas Sistem hanya tersedia untuk Administrator.</div>
      </AppShell>
    );
  }

  return (
    <AppShell
      title="Audit Log & Aktivitas Sistem"
      crumbs={[{ label: 'Dasbor', to: '/dashboard' }, { label: 'Audit Log' }]}
      actions={
        <button type="button" className="btn btn-sec btn-sm" onClick={loadLogs}>
          <Icon name="refresh" size={14} /> Muat Ulang
        </button>
      }
    >
      <div
        className="card card-p"
        style={{
          marginBottom: 14,
          background: 'var(--info-soft)',
          borderColor: 'var(--info-line)',
          display: 'flex',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <Icon name="shield" size={18} />
        <div style={{ fontSize: 13 }}>
          <b>Catatan Audit Immutable (Hanya Baca):</b> Seluruh aktivitas autentikasi, perubahan role, pembuatan/pengajuan surat, revisi, persetujuan, penolakan, perubahan alur persetujuan, dan pengelolaan template tercatat otomatis beserta IP address dan tidak dapat diubah atau dihapus.
        </div>
      </div>

      <div className="toolbar">
        <div className="searchbox" style={{ flex: '1 1 240px' }}>
          <Icon name="search" size={16} />
          <input
            type="search"
            className="input"
            placeholder="Cari aktor, email, nomor surat, atau catatan..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Cari Audit Log"
          />
        </div>

        <select
          className="select"
          aria-label="Filter Tindakan"
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
        >
          <option value="">Semua Tindakan</option>
          <option value="LOGIN">Login</option>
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

        <select
          className="select"
          aria-label="Filter Objek"
          value={entityFilter}
          onChange={(e) => setEntityFilter(e.target.value)}
        >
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

      {loading ? (
        <div className="card card-p">Memuat riwayat audit log...</div>
      ) : logs.length === 0 ? (
        <div className="card card-p empty">Belum ada catatan audit log yang sesuai filter.</div>
      ) : (
        <div className="table-wrap">
          <table className="tbl">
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
              {logs.map((log) => (
                <tr key={log.id}>
                  <td style={{ whiteSpace: 'nowrap', fontSize: 12 }}>
                    {formatDateTime(log.createdAt, lang)}
                  </td>
                  <td>
                    <b>{log.actorName}</b>
                    {log.actorEmail && <div className="t-sub mono">{log.actorEmail}</div>}
                  </td>
                  <td>
                    <span className="mono" style={{ fontSize: 12, fontWeight: 700 }}>
                      {log.action}
                    </span>
                  </td>
                  <td>
                    <span>{log.entityType}</span>
                    <div className="t-sub mono">
                      {log.letterSlug ? (
                        <Link to={`/surat/${log.letterSlug}`} className="link-btn">
                          {log.letterNomor || log.entityId}
                        </Link>
                      ) : (
                        log.entityId
                      )}
                    </div>
                  </td>
                  <td style={{ maxWidth: 320, fontSize: 12.5 }}>{log.note || '—'}</td>
                  <td className="mono" style={{ fontSize: 11.5 }}>
                    {log.ipAddress || '—'}
                  </td>
                  <td>
                    <span className={`badge ${log.status === 'FAILED' ? 'b-err' : 'b-ok'}`}>
                      {log.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </AppShell>
  );
};
