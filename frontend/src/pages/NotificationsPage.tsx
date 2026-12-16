import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { useApp } from '../contexts/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { tr } from '../utils/i18n';
import { formatDateTime } from '../utils/workflow';
import { AppShell } from '../layouts/AppShell';
import { Icon } from '../components/Icon';
import type { EmailLogItem } from '../types/kometa';

export const NotificationsPage: React.FC = () => {
  const { user } = useAuth();
  const { notifications, refreshNotifications, lang, toast } = useApp();
  const navigate = useNavigate();

  const [emailLogs, setEmailLogs] = useState<EmailLogItem[]>([]);
  const [tab, setTab] = useState<'inbox' | 'outbox'>('inbox');

  useEffect(() => {
    refreshNotifications();
    if (user?.role === 'admin') {
      api.listEmailLogs().then(setEmailLogs).catch(() => {});
    }
  }, [user?.role, refreshNotifications]);

  const markOne = async (id: number, letterId: string | null) => {
    try {
      await api.markNotificationRead(id);
      await refreshNotifications();
      if (letterId) navigate(`/surat/${letterId}`);
    } catch {
      if (letterId) navigate(`/surat/${letterId}`);
    }
  };

  const markAll = async () => {
    try {
      await api.markAllNotificationsRead();
      await refreshNotifications();
      toast('Semua notifikasi ditandai sudah dibaca', 'ok');
    } catch (err) {
      toast('Gagal memperbarui notifikasi', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  const retryEmail = async (id: number) => {
    try {
      const updated = await api.retryEmailLog(id);
      setEmailLogs((prev) => prev.map((x) => (x.id === id ? updated : x)));
      toast(`Pengiriman ulang diproses (${updated.status})`, updated.status === 'SENT' ? 'ok' : 'warn');
    } catch (err) {
      toast('Gagal mengirim ulang email', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <AppShell
      title={tr(lang, 'nav.notifikasi')}
      actions={
        <button type="button" className="btn btn-sec btn-sm" onClick={markAll}>
          <Icon name="check" size={14} /> Tandai Semua Dibaca
        </button>
      }
    >
      {user?.role === 'admin' && (
        <div className="tabs">
          <button type="button" className={`tab${tab === 'inbox' ? ' on' : ''}`} onClick={() => setTab('inbox')}>
            Kotak Notifikasi ({notifications.length})
          </button>
          <button type="button" className={`tab${tab === 'outbox' ? ' on' : ''}`} onClick={() => setTab('outbox')}>
            Email Outbox &amp; Retry SMTP ({emailLogs.length})
          </button>
        </div>
      )}

      {tab === 'inbox' ? (
        <div className="card card-p">
          {notifications.length === 0 ? (
            <div className="empty">
              <div className="eic">
                <Icon name="bell" size={22} />
              </div>
              <b>Belum ada notifikasi</b>
              <p>Pemberitahuan pengajuan, revisi, penolakan, dan pengingat persetujuan muncul di sini.</p>
            </div>
          ) : (
            notifications.map((n) => (
              <div
                key={n.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 12,
                  padding: '12px 14px',
                  borderRadius: 10,
                  marginBottom: 8,
                  border: '1px solid var(--line2)',
                  background: n.read ? 'var(--surface)' : 'var(--info-soft)',
                }}
              >
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                    {n.title}{' '}
                    {!n.read && (
                      <span className="badge b-info" style={{ fontSize: 10, padding: '1px 6px' }}>
                        Baru
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--ink2)' }}>{n.message}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 3 }}>
                    {formatDateTime(n.at, lang)} · Kanal: {(n.channels || ['app']).join(', ')}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-sec btn-sm"
                  onClick={() => markOne(n.id, n.letterId)}
                >
                  {n.letterId ? 'Buka Surat' : 'Tandai Dibaca'}
                </button>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Waktu</th>
                <th>Penerima</th>
                <th>Subjek &amp; Event</th>
                <th>Status</th>
                <th>Retry</th>
                <th style={{ textAlign: 'right' }}>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {emailLogs.map((log) => (
                <tr key={log.id}>
                  <td style={{ whiteSpace: 'nowrap', fontSize: 12 }}>{formatDateTime(log.created_at, lang)}</td>
                  <td className="mono">{log.recipient_email}</td>
                  <td>
                    <b>{log.subject}</b>
                    <div className="t-sub mono">{log.event_type}</div>
                    {log.error_message && <div className="t-sub" style={{ color: 'var(--err)' }}>{log.error_message}</div>}
                  </td>
                  <td>
                    <span
                      className={`badge ${
                        log.status === 'SENT' ? 'b-ok' : log.status === 'FAILED' ? 'b-err' : 'b-warn'
                      }`}
                    >
                      {log.status}
                    </span>
                  </td>
                  <td>{log.retry_count}</td>
                  <td style={{ textAlign: 'right' }}>
                    {log.status !== 'SENT' && (
                      <button type="button" className="btn btn-sec btn-sm" onClick={() => retryEmail(log.id)}>
                        <Icon name="refresh" size={14} /> Kirim Ulang
                      </button>
                    )}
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
