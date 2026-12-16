import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../services/api';
import { useApp } from '../contexts/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { tr } from '../utils/i18n';
import { buildVerifyUrl } from '../utils/qr';
import {
  REJECT_CATS,
  formatBytes,
  formatDateTime,
  statusBadgeClass,
  waitingOnUser,
} from '../utils/workflow';
import { AppShell } from '../layouts/AppShell';
import { Icon } from '../components/Icon';
import { PaperSheet } from '../components/PaperSheet';
import { QrCanvas } from '../components/QrCanvas';
import type { Letter } from '../types/kometa';

export const LetterDetailPage: React.FC = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { lang, toast, openDocViewer, refreshNotifications } = useApp();

  const [letter, setLetter] = useState<Letter | null>(null);
  const [loading, setLoading] = useState(true);
  const [decision, setDecision] = useState<'setuju' | 'revisi' | 'tolak'>('setuju');
  const [rejectCategory, setRejectCategory] = useState<string>('dokumen_kurang');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadLetter = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const data = await api.getLetter(id);
      setLetter(data);
    } catch (err) {
      toast('Gagal memuat detail surat', 'err', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [id, toast]);

  useEffect(() => {
    loadLetter();
  }, [loadLetter]);

  if (!user) return null;

  const canDecide = letter ? waitingOnUser(letter, user) : false;
  const isKbomSek =
    user.role === 'kbom' &&
    user.org_id === letter?.orgId &&
    (user.kbom_role === 'sekretaris' || !user.kbom_role);

  const handleDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!letter) return;
    if ((decision === 'revisi' || decision === 'tolak') && !note.trim()) {
      toast('Catatan wajib diisi saat meminta revisi atau menolak surat', 'warn');
      return;
    }
    setSubmitting(true);
    try {
      const updated = await api.decideLetter(letter.slug, {
        decision,
        note: note.trim(),
        rejectCategory: decision === 'setuju' ? undefined : rejectCategory,
      });
      setLetter(updated);
      setNote('');
      await refreshNotifications();
      toast('Keputusan persetujuan tersimpan', 'ok');
    } catch (err) {
      toast('Gagal mengirim keputusan', 'err', err instanceof Error ? err.message : undefined);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemind = async () => {
    if (!letter) return;
    try {
      const res = await api.remindApprover(letter.slug);
      toast('Pengingat terkirim', 'ok', res.detail);
    } catch (err) {
      toast('Gagal mengirim pengingat', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  const actions = letter ? (
    <>
      <button type="button" className="btn btn-sec btn-sm" onClick={() => openDocViewer(letter)}>
        <Icon name="maximize" size={15} /> Pratinjau Penuh
      </button>
      <button
        type="button"
        className="btn btn-pri btn-sm"
        onClick={() =>
          api
            .downloadLetterPdf(letter.slug, `KOMETA-${(letter.nomor || letter.slug).replaceAll('/', '_')}.pdf`)
            .catch((e) => toast('Gagal mengunduh PDF', 'err', e.message))
        }
      >
        <Icon name="download" size={15} /> {tr(lang, 'c.download_pdf')}
      </button>
    </>
  ) : undefined;

  return (
    <AppShell
      title={letter?.subject || 'Detail Surat'}
      crumbs={[{ label: 'Antrian & Riwayat', to: '/riwayat' }, { label: letter?.nomor || letter?.slug || 'Detail' }]}
      actions={actions}
    >
      {loading ? (
        <div className="card card-p">Memuat rincian surat...</div>
      ) : !letter ? (
        <div className="card card-p empty">Surat tidak ditemukan atau Anda tidak memiliki hak akses.</div>
      ) : (
        <>
          {/* Terminal Rejected Notice */}
          {letter.status === 'DITOLAK' && (
            <div className="reject-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <h3>Surat Ditolak Secara Final ({tr(lang, `rc.${letter.reject_category || 'lainnya'}`)})</h3>
                  <p style={{ fontSize: 13 }}>
                    Surat berstatus Ditolak bersifat final dan diarsipkan. Ajukan surat baru jika ingin memperbaiki permohonan.
                  </p>
                </div>
                {isKbomSek && (
                  <Link
                    to={`/buat?supersedes=${letter.slug}`}
                    className="btn btn-dan btn-sm"
                    style={{ textDecoration: 'none' }}
                  >
                    <Icon name="plus" size={14} /> Buat Pengajuan Baru
                  </Link>
                )}
              </div>
            </div>
          )}

          {/* Revision Notice */}
          {letter.status === 'REVISI' && isKbomSek && (
            <div
              className="card card-p"
              style={{
                marginBottom: 16,
                background: 'var(--warn-soft)',
                borderColor: 'var(--warn-line)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <div>
                <b style={{ color: 'var(--warn)' }}>Surat Memerlukan Perbaikan / Revisi</b>
                <p style={{ fontSize: 13 }}>Silakan perbaiki isi atau lampiran berdasarkan catatan pejabat, lalu ajukan ulang.</p>
              </div>
              <Link
                to={`/buat?edit=${letter.slug}`}
                className="btn btn-pri btn-sm"
                style={{ textDecoration: 'none' }}
              >
                <Icon name="edit" size={14} /> Perbaiki &amp; Ajukan Ulang
              </Link>
            </div>
          )}

          {/* Draft Submit CTA */}
          {letter.status === 'DRAFT' && isKbomSek && (
            <div
              className="card card-p"
              style={{
                marginBottom: 16,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <div>
                <b>Draft Belum Diajukan</b>
                <p style={{ fontSize: 13, color: 'var(--muted)' }}>
                  Lanjutkan pengeditan atau ajukan surat resmi untuk mendapatkan nomor surat dan mengunci alur persetujuan.
                </p>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <Link to={`/buat?edit=${letter.slug}`} className="btn btn-sec btn-sm" style={{ textDecoration: 'none' }}>
                  <Icon name="edit" size={14} /> Edit Draft
                </Link>
                <button
                  type="button"
                  className="btn btn-pri btn-sm"
                  onClick={() =>
                    api
                      .submitLetter(letter.slug)
                      .then((u) => {
                        setLetter(u);
                        toast('Surat diajukan!', 'ok', u.nomor || undefined);
                      })
                      .catch((e) => toast('Gagal mengajukan', 'err', e.message))
                  }
                >
                  <Icon name="send" size={14} /> Ajukan Sekarang
                </button>
              </div>
            </div>
          )}

          {/* Pejabat / Ketua Umum Decision Form */}
          {canDecide && (
            <div className="card card-p" style={{ marginBottom: 16, borderColor: 'var(--info)' }}>
              <h3 style={{ fontSize: 15, fontWeight: 800, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Icon name="userCheck" size={17} /> Keputusan Persetujuan Tahap Aktif
              </h3>
              <form onSubmit={handleDecision}>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
                  {(
                    [
                      ['setuju', 'Setujui & Bubuhkan QR', 'var(--ok)'],
                      ['revisi', 'Kembalikan untuk Revisi', 'var(--warn)'],
                      ['tolak', 'Tolak Surat (Final)', 'var(--err)'],
                    ] as const
                  ).map(([val, lbl, col]) => (
                    <label
                      key={val}
                      className="checkrow"
                      style={{
                        flex: '1 1 180px',
                        marginBottom: 0,
                        borderColor: decision === val ? col : undefined,
                      }}
                    >
                      <input
                        type="radio"
                        name="decision"
                        value={val}
                        checked={decision === val}
                        onChange={() => setDecision(val)}
                      />
                      <div>
                        <b>{lbl}</b>
                      </div>
                    </label>
                  ))}
                </div>

                {(decision === 'revisi' || decision === 'tolak') && (
                  <div className="field">
                    <label htmlFor="dec-cat">
                      Kategori Alasan <span className="req">*</span>
                    </label>
                    <select
                      id="dec-cat"
                      className="select"
                      value={rejectCategory}
                      onChange={(e) => setRejectCategory(e.target.value)}
                    >
                      {REJECT_CATS.map((c) => (
                        <option key={c} value={c}>
                          {tr(lang, `rc.${c}`)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="field">
                  <label htmlFor="dec-note">
                    Catatan Keputusan {decision !== 'setuju' && <span className="req">*</span>}
                  </label>
                  <textarea
                    id="dec-note"
                    className="input"
                    rows={3}
                    placeholder={
                      decision === 'setuju'
                        ? 'Catatan persetujuan (opsional)...'
                        : 'Jelaskan alasan revisi atau penolakan secara spesifik...'
                    }
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </div>

                <button type="submit" className="btn btn-pri" disabled={submitting}>
                  {submitting ? 'Memproses...' : 'Kirim Keputusan Resmi'}
                </button>
              </form>
            </div>
          )}

          {/* TWO-COLUMN DETAIL GRID */}
          <div className="dt-cols">
            {/* Metadata & Verification Card */}
            <div className="card">
              <div className="card-h">
                <h3>Informasi Surat</h3>
                <span className={`badge ${statusBadgeClass(letter.status)}`}>
                  <span className="dot" /> {tr(lang, `st.${letter.status}`)}
                </span>
              </div>
              <div className="card-b">
                <div style={{ display: 'flex', gap: 16, alignItems: 'center', marginBottom: 14 }}>
                  {letter.status === 'SELESAI' && letter.verificationCode ? (
                    <QrCanvas
                      value={buildVerifyUrl(letter.verificationCode)}
                      size={104}
                      inspector={{
                        sigCode: letter.verificationCode,
                        signerName: 'Verifikasi Final Dokumen KOMETA',
                        signerTitle: letter.orgName,
                        nomor: letter.nomor || undefined,
                        subject: letter.subject,
                        approvedAt: letter.completed_at || undefined,
                      }}
                    />
                  ) : (
                    <div className="qr-ph">QR Final terbit setelah semua tahap disetujui</div>
                  )}

                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="mono" style={{ fontSize: 13, fontWeight: 700 }}>
                      {letter.nomor || 'Belum bernomor (Draft)'}
                    </div>
                    <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 4 }}>
                      {letter.typeName} · {letter.orgName} ({letter.orgCategory})
                    </div>
                    {letter.verificationCode && (
                      <div style={{ marginTop: 8 }}>
                        <Link
                          to={`/verifikasi/${encodeURIComponent(letter.verificationCode)}`}
                          className="link-btn"
                        >
                          Verifikasi Publik: <span className="mono">{letter.verificationCode}</span>
                        </Link>
                      </div>
                    )}
                  </div>
                </div>

                <div className="kv-row">
                  <div className="kv-lbl">Diajukan pada</div>
                  <div className="kv-val">{formatDateTime(letter.submitted_at, lang)}</div>
                </div>
                {letter.completed_at && (
                  <div className="kv-row">
                    <div className="kv-lbl">Selesai pada</div>
                    <div className="kv-val">{formatDateTime(letter.completed_at, lang)}</div>
                  </div>
                )}
                {Object.entries(letter.data || {}).map(([k, v]) =>
                  v && k !== 'Tempat / Fasilitas' ? (
                    <div className="kv-row" key={k}>
                      <div className="kv-lbl">{k.replace(/^(Q|F):/, '')}</div>
                      <div className="kv-val">{v}</div>
                    </div>
                  ) : null
                )}
              </div>
            </div>

            {/* Approval Timeline Card */}
            <div className="card">
              <div className="card-h">
                <h3>Alur Persetujuan Berjenjang</h3>
                {isKbomSek && ['ON_PROGRESS', 'MENUNGGU_PERSETUJUAN', 'DIAJUKAN'].includes(letter.status) && (
                  <button type="button" className="btn btn-sec btn-sm" onClick={handleRemind}>
                    <Icon name="mail" size={14} /> Ingatkan Pejabat
                  </button>
                )}
              </div>
              <div className="card-b">
                {letter.workflowSnapshot?.snapshotAt && (
                  <div
                    style={{
                      fontSize: 12,
                      color: 'var(--muted)',
                      background: 'var(--surface2)',
                      padding: '8px 10px',
                      borderRadius: 8,
                      border: '1px solid var(--line2)',
                      marginBottom: 12,
                    }}
                  >
                    Snapshot Alur: <b>{letter.workflowSnapshot.workflowName || letter.orgName}</b> · Dikunci pada{' '}
                    {formatDateTime(letter.workflowSnapshot.snapshotAt, lang)}
                  </div>
                )}
                {letter.steps.length === 0 ? (
                  <div className="empty">Snapshot persetujuan dibentuk saat surat diajukan.</div>
                ) : (
                  <div className="tl">
                    {letter.steps.map((st) => (
                      <div
                        key={st.id}
                        className={`tl-it ${
                          st.status === 'APPROVED'
                            ? 'ok'
                            : st.status === 'REJECTED'
                            ? 'err'
                            : st.status === 'REVISED'
                            ? 'warn'
                            : st.status === 'ACTIVE'
                            ? 'info'
                            : ''
                        }`}
                      >
                        <div className="tt">
                          <span>
                            Tahap {st.order} {st.mode === 'parallel' ? '(Paralel)' : ''}
                          </span>
                          <span
                            className={`badge ${
                              st.status === 'APPROVED'
                                ? 'b-ok'
                                : st.status === 'REJECTED'
                                ? 'b-err'
                                : st.status === 'REVISED'
                                ? 'b-warn'
                                : st.status === 'ACTIVE'
                                ? 'b-info'
                                : 'b-mut'
                            }`}
                            style={{ fontSize: 10.5, padding: '2px 8px' }}
                          >
                            {st.status}
                          </span>
                        </div>

                        {st.approvers.map((ap) => (
                          <div key={ap.decisionId} style={{ marginTop: 6 }}>
                            <div className="tm">
                              <b>{ap.name}</b> · {ap.title}
                              {ap.at ? ` · ${formatDateTime(ap.at, lang)}` : ''}
                            </div>
                            {ap.note && <div className="tx">{ap.note}</div>}
                            {!ap.decision && st.status === 'ACTIVE' && (
                              <div className="tx tl-wait">Menunggu keputusan tahap aktif</div>
                            )}
                            {ap.sigCode && (
                              <div style={{ marginTop: 6 }}>
                                <QrCanvas
                                  value={buildVerifyUrl(ap.sigCode)}
                                  size={58}
                                  inspector={{
                                    sigCode: ap.sigCode,
                                    signerName: ap.name,
                                    signerTitle: ap.title,
                                    nomor: letter.nomor || undefined,
                                    subject: letter.subject,
                                    approvedAt: ap.at || undefined,
                                    order: ap.approvalOrder || undefined,
                                    approvedAfter: ap.approvedAfter || undefined,
                                  }}
                                />
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Attachments Card */}
            <div className="card">
              <div className="card-h">
                <h3>Lampiran ({letter.files.length})</h3>
              </div>
              <div className="card-b">
                {letter.files.length === 0 ? (
                  <p style={{ color: 'var(--muted)', fontSize: 13 }}>Tidak ada lampiran tambahan.</p>
                ) : (
                  letter.files.map((att) => (
                    <div className="file-row" key={att.id}>
                      <span className="fic">
                        <Icon name={att.kind === 'file' ? 'template' : 'clipboard'} size={18} />
                      </span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 700, fontSize: 13 }}>{att.title}</div>
                        <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                          {att.kind === 'file'
                            ? `${att.file_name} (${formatBytes(att.file_size)})`
                            : att.kind === 'text'
                            ? att.text_content.slice(0, 80)
                            : `${att.table_data?.rows?.length || 0} baris tabel`}
                        </div>
                      </div>
                      {att.kind === 'file' && att.downloadUrl && (
                        <button
                          type="button"
                          className="btn btn-sec btn-sm"
                          onClick={() =>
                            api
                              .downloadAttachment(letter.slug, att.id, att.file_name)
                              .catch((e) => toast('Gagal mengunduh lampiran', 'err', e.message))
                          }
                        >
                          <Icon name="download" size={14} /> Unduh
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Audit Trail Card */}
            <div className="card">
              <div className="card-h">
                <h3>Jejak Audit Aktivitas</h3>
              </div>
              <div className="card-b">
                {letter.history.length === 0 ? (
                  <p style={{ color: 'var(--muted)', fontSize: 13 }}>Belum ada catatan aktivitas.</p>
                ) : (
                  letter.history.map((h, i) => (
                    <div className="kv-row" key={i}>
                      <div className="kv-lbl" style={{ width: 130, fontSize: 11.5 }}>
                        {formatDateTime(h.at, lang)}
                      </div>
                      <div className="kv-val" style={{ fontSize: 12.5 }}>
                        <b>{h.by}</b> · <span className="mono">{h.action}</span>
                        {h.tx && <div style={{ color: 'var(--muted)' }}>{h.tx}</div>}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Revision History Card */}
            {((letter.revisionHistory && letter.revisionHistory.length > 0) || (letter.revisionCount || 0) > 0) && (
              <div className="card" style={{ gridColumn: '1 / -1' }}>
                <div className="card-h">
                  <h3>Riwayat Revisi ({letter.revisionHistory?.length ?? letter.revisionCount ?? 0}x)</h3>
                </div>
                <div className="card-b">
                  {(letter.revisionHistory || []).map((rev, idx) => (
                    <div className="kv-row" key={idx}>
                      <div className="kv-lbl" style={{ width: 150, fontSize: 11.5 }}>
                        {formatDateTime(rev.at, lang)}
                      </div>
                      <div className="kv-val" style={{ fontSize: 12.5 }}>
                        <b>{rev.by}</b> ({rev.title}) ·{' '}
                        <span className="badge b-warn" style={{ fontSize: 10.5, padding: '1px 7px' }}>
                          {tr(lang, `rc.${rev.rejectCategory || 'lainnya'}`)}
                        </span>
                        {rev.note && <div style={{ color: 'var(--muted)', marginTop: 4 }}>{rev.note}</div>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Inline Paper Sheet Preview */}
          <div className="card" style={{ marginTop: 16 }}>
            <div className="card-h">
              <h3>Pratinjau Dokumen Resmi &amp; Lembar Pengesahan</h3>
              <button type="button" className="btn btn-sec btn-sm" onClick={() => navigate('/riwayat')}>
                Kembali ke Daftar
              </button>
            </div>
            <div className="card-b pv-inline">
              <PaperSheet letter={letter} />
            </div>
          </div>
        </>
      )}
    </AppShell>
  );
};
