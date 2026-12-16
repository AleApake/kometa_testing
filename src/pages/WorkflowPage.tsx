import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { useApp } from '../contexts/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { tr } from '../utils/i18n';
import { validateWorkflowCompleteness } from '../utils/workflow';
import { AppShell } from '../layouts/AppShell';
import { Icon } from '../components/Icon';
import type { OrgWorkflowConfig, WorkflowStage } from '../types/kometa';

export const WorkflowPage: React.FC = () => {
  const { user } = useAuth();
  const { officials, workflows, templates, lang, toast, refreshMaster } = useApp();

  const [selectedOrgSlug, setSelectedOrgSlug] = useState('');
  const [draftWf, setDraftWf] = useState<OrgWorkflowConfig | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [selectedByTypeSlug, setSelectedByTypeSlug] = useState('');

  const activeOfficials = officials.filter((o) => o.is_active);
  const activeOfficialSlugs = new Set(activeOfficials.map((o) => o.slug));

  useEffect(() => {
    if (workflows.length === 0) {
      setSelectedOrgSlug('');
      setDraftWf(null);
      return;
    }
    if (!selectedOrgSlug || !workflows.some((w) => w.orgId === selectedOrgSlug)) {
      setSelectedOrgSlug(workflows[0].orgId);
    }
  }, [workflows, selectedOrgSlug]);

  useEffect(() => {
    const found = workflows.find((w) => w.orgId === selectedOrgSlug);
    if (found) {
      setDraftWf(JSON.parse(JSON.stringify(found)));
    } else {
      setDraftWf(null);
    }
    setConfirmDelete(false);
  }, [workflows, selectedOrgSlug]);

  useEffect(() => {
    if (templates.length > 0 && (!selectedByTypeSlug || !templates.some((t) => t.slug === selectedByTypeSlug))) {
      const preferred =
        templates.find((t) => /pinjam|fasilitas/i.test(t.slug) || /pinjam|fasilitas/i.test(t.name)) || templates[0];
      setSelectedByTypeSlug(preferred.slug);
    }
  }, [templates, selectedByTypeSlug]);

  if (!user || user.role !== 'admin') {
    return (
      <AppShell title={tr(lang, 'nav.workflow')}>
        <div className="card card-p">Hanya Administrator yang dapat mengubah konfigurasi alur persetujuan.</div>
      </AppShell>
    );
  }

  const toggleTarget = (offSlug: string) => {
    if (!draftWf) return;
    const exists = draftWf.allowedTargets.includes(offSlug);
    const allowedTargets = exists
      ? draftWf.allowedTargets.filter((x) => x !== offSlug)
      : [...draftWf.allowedTargets, offSlug];
    setDraftWf({ ...draftWf, allowedTargets });
  };

  const addStage = () => {
    if (!draftWf) return;
    if (activeOfficials.length === 0) {
      toast('Belum ada Pejabat Penyetuju aktif', 'warn', 'Tambahkan pejabat di menu Unit & Pejabat terlebih dahulu.');
      return;
    }
    const defaultOff = activeOfficials[0].slug;
    const nextStages: WorkflowStage[] = [
      ...draftWf.stages,
      {
        order: draftWf.stages.length + 1,
        phase: 'tahap2',
        mode: 'sequential',
        approvers: [defaultOff],
      },
    ];
    setDraftWf({ ...draftWf, stages: nextStages });
  };

  const moveStage = (idx: number, dir: -1 | 1) => {
    if (!draftWf) return;
    const target = idx + dir;
    if (target < 0 || target >= draftWf.stages.length) return;
    const next = [...draftWf.stages];
    [next[idx], next[target]] = [next[target], next[idx]];
    setDraftWf({
      ...draftWf,
      stages: next.map((s, i) => ({ ...s, order: i + 1 })),
    });
  };

  const removeStage = (idx: number) => {
    if (!draftWf) return;
    const next = draftWf.stages.filter((_, i) => i !== idx).map((s, i) => ({ ...s, order: i + 1 }));
    setDraftWf({ ...draftWf, stages: next });
  };

  const updateStageMode = (idx: number, mode: 'sequential' | 'parallel') => {
    if (!draftWf) return;
    const next = draftWf.stages.map((s, i) => {
      if (i !== idx) return s;
      const approvers = mode === 'sequential' ? s.approvers.slice(0, 1) : s.approvers;
      return { ...s, mode, approvers };
    });
    setDraftWf({ ...draftWf, stages: next });
  };

  const setSingleApprover = (idx: number, offSlug: string) => {
    if (!draftWf) return;
    const next = draftWf.stages.map((s, i) => (i === idx ? { ...s, approvers: offSlug ? [offSlug] : [] } : s));
    setDraftWf({ ...draftWf, stages: next });
  };

  const toggleParallelApprover = (idx: number, offSlug: string) => {
    if (!draftWf) return;
    const next = draftWf.stages.map((s, i) => {
      if (i !== idx) return s;
      const has = s.approvers.includes(offSlug);
      const approvers = has ? s.approvers.filter((x) => x !== offSlug) : [...s.approvers, offSlug];
      return { ...s, approvers };
    });
    setDraftWf({ ...draftWf, stages: next });
  };

  const saveWorkflow = async () => {
    if (!draftWf) return;
    const errMsg = validateWorkflowCompleteness(draftWf, activeOfficialSlugs);
    if (errMsg) {
      toast('Konfigurasi alur belum lengkap', 'warn', errMsg);
      return;
    }
    setSaving(true);
    try {
      await api.updateWorkflow(draftWf.orgId, {
        isActive: draftWf.isActive,
        allowedTargets: draftWf.allowedTargets,
        stages: draftWf.stages,
        byType: draftWf.byType,
      });
      await refreshMaster();
      toast('Konfigurasi alur persetujuan tersimpan ke database', 'ok', draftWf.orgName);
    } catch (err) {
      toast('Gagal menyimpan alur', 'err', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const deleteWorkflow = async () => {
    if (!draftWf) return;
    setSaving(true);
    try {
      await api.deleteWorkflow(draftWf.orgId);
      await refreshMaster();
      setConfirmDelete(false);
      toast('Konfigurasi alur organisasi direset', 'ok', draftWf.orgName);
    } catch (err) {
      toast('Gagal menghapus alur', 'err', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const currentByTypeValue =
    (selectedByTypeSlug && draftWf?.byType?.[selectedByTypeSlug]?.bemU) || '';

  return (
    <AppShell
      title={tr(lang, 'nav.workflow')}
      crumbs={[{ label: 'Administrasi' }, { label: 'Alur Persetujuan' }]}
      actions={
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {draftWf && (
            <button
              type="button"
              className="btn btn-sec btn-sm"
              disabled={saving}
              onClick={() => setConfirmDelete(true)}
              style={{ color: 'var(--err)' }}
            >
              <Icon name="trash" size={14} /> Reset / Hapus Alur
            </button>
          )}
          <button
            type="button"
            className="btn btn-pri btn-sm"
            disabled={saving || !draftWf}
            onClick={saveWorkflow}
          >
            <Icon name="check" size={15} /> {saving ? 'Menyimpan...' : 'Simpan Konfigurasi Alur'}
          </button>
        </div>
      }
    >
      {workflows.length === 0 ? (
        <div className="card card-p">
          <div className="empty">
            <div className="eic">
              <Icon name="workflow" size={24} />
            </div>
            <b>Belum ada Organisasi KBOM terdaftar</b>
            <p>
              Sistem dimulai dari kondisi kosong tanpa alur persetujuan bawaan. Daftarkan Organisasi KBOM
              terlebih dahulu sebelum menyusun alur persetujuan.
            </p>
            <Link to="/admin/kbom" className="btn btn-pri btn-sm" style={{ marginTop: 10 }}>
              Buka Manajemen KBOM
            </Link>
          </div>
        </div>
      ) : (
        <>
          {activeOfficials.length === 0 && (
            <div className="reject-card" style={{ marginBottom: 16 }}>
              <h3>Belum Ada Pejabat Penyetuju Aktif</h3>
              <p style={{ fontSize: 13, margin: '4px 0 8px' }}>
                Anda belum mendaftarkan Pejabat Kampus yang aktif (misalnya Kaprodi, Dekan, Pembina, Presiden
                Mahasiswa, atau Direktur DKKA). Alur persetujuan tidak dapat diaktifkan sebelum minimal 1
                pejabat aktif tersedia.
              </p>
              <Link to="/admin/units" className="btn btn-sec btn-sm">
                Tambah Pejabat di Unit &amp; Pejabat
              </Link>
            </div>
          )}

          <div className="card card-p" style={{ marginBottom: 16 }}>
            <div className="f-row c2" style={{ alignItems: 'end' }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="wf-org">Pilih Organisasi KBOM</label>
                <select
                  id="wf-org"
                  className="select"
                  value={selectedOrgSlug}
                  onChange={(e) => setSelectedOrgSlug(e.target.value)}
                >
                  {workflows.map((w) => (
                    <option key={w.orgId} value={w.orgId}>
                      [{w.category}] {w.orgName} ({w.isActive ? 'Aktif' : 'Belum Aktif'})
                    </option>
                  ))}
                </select>
              </div>

              {draftWf && (
                <label className="checkrow" style={{ marginBottom: 0 }}>
                  <input
                    type="checkbox"
                    checked={draftWf.isActive}
                    onChange={(e) => setDraftWf({ ...draftWf, isActive: e.target.checked })}
                  />
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <b>Alur Aktif</b>
                      <span className={`badge ${draftWf.isActive ? 'b-ok' : 'b-mut'}`}>
                        {draftWf.isActive ? 'Aktif untuk Pengajuan' : 'Nonaktif / Draft Config'}
                      </span>
                    </div>
                    <span>
                      Alur wajib memiliki minimal 1 tahap pejabat aktif sebelum dapat diaktifkan. Perubahan hanya
                      berlaku bagi pengajuan surat baru.
                    </span>
                  </div>
                </label>
              )}
            </div>
          </div>

          {draftWf && (
            <div className="grid g2">
              <div className="card">
                <div className="card-h">
                  <h3>Rantai Tahap Persetujuan ({draftWf.stages.length} Tahap)</h3>
                  <button type="button" className="btn btn-sec btn-sm" onClick={addStage}>
                    <Icon name="add" size={14} /> Tambah Tahap
                  </button>
                </div>
                <div className="card-b">
                  {draftWf.stages.length === 0 ? (
                    <div className="empty" style={{ padding: '24px 12px' }}>
                      <div className="eic">
                        <Icon name="workflow" size={20} />
                      </div>
                      <b>Belum ada tahap persetujuan</b>
                      <p>
                        Klik <b>Tambah Tahap</b> untuk menentukan urutan pejabat pemeriksa sesuai kategori{' '}
                        <b>{draftWf.category}</b> pada Buku Panduan KBOM-2025.
                      </p>
                    </div>
                  ) : (
                    draftWf.stages.map((st, idx) => (
                      <div
                        key={idx}
                        style={{
                          border: '1px solid var(--line)',
                          borderRadius: 12,
                          padding: 14,
                          marginBottom: 12,
                          background: 'var(--surface2)',
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 8,
                            marginBottom: 10,
                          }}
                        >
                          <b>Tahap {idx + 1}</b>
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                            <select
                              className="select"
                              style={{ height: 32, width: 'auto', fontSize: 12 }}
                              aria-label={`Mode tahap ${idx + 1}`}
                              value={st.mode}
                              onChange={(e) => updateStageMode(idx, e.target.value as 'sequential' | 'parallel')}
                            >
                              <option value="sequential">Berurutan (1 Pejabat)</option>
                              <option value="parallel">Paralel (Multi Pejabat)</option>
                            </select>
                            <button
                              type="button"
                              className="icon-btn"
                              style={{ width: 30, height: 30 }}
                              disabled={idx === 0}
                              onClick={() => moveStage(idx, -1)}
                              aria-label={`Naikkan urutan tahap ${idx + 1}`}
                            >
                              &uarr;
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              style={{ width: 30, height: 30 }}
                              disabled={idx === draftWf.stages.length - 1}
                              onClick={() => moveStage(idx, 1)}
                              aria-label={`Turunkan urutan tahap ${idx + 1}`}
                            >
                              &darr;
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              style={{ width: 30, height: 30, color: 'var(--err)' }}
                              onClick={() => removeStage(idx)}
                              aria-label={`Hapus tahap ${idx + 1}`}
                            >
                              <Icon name="trash" size={14} />
                            </button>
                          </div>
                        </div>

                        {st.mode === 'sequential' ? (
                          <select
                            className="select"
                            aria-label={`Pejabat tahap ${idx + 1}`}
                            value={st.approvers[0] || ''}
                            onChange={(e) => setSingleApprover(idx, e.target.value)}
                          >
                            <option value="">-- Pilih Pejabat Penyetuju --</option>
                            {activeOfficials.map((o) => (
                              <option key={o.slug} value={o.slug}>
                                {o.title} — {o.name}
                              </option>
                            ))}
                            {st.approvers[0] &&
                              !activeOfficialSlugs.has(st.approvers[0]) && (
                                <option value={st.approvers[0]}>
                                  {st.approvers[0]} (Nonaktif / Tidak Ditemukan)
                                </option>
                              )}
                          </select>
                        ) : (
                          <div style={{ display: 'grid', gap: 6 }}>
                            <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                              Pilih beberapa pejabat yang menyetujui secara paralel pada tahap ini:
                            </div>
                            {activeOfficials.length === 0 ? (
                              <div style={{ fontSize: 12.5, color: 'var(--warn)' }}>
                                Tidak ada pejabat aktif yang dapat dipilih.
                              </div>
                            ) : (
                              activeOfficials.map((o) => (
                                <label
                                  key={o.slug}
                                  className="checkrow"
                                  style={{ marginBottom: 0, padding: '6px 10px' }}
                                >
                                  <input
                                    type="checkbox"
                                    checked={st.approvers.includes(o.slug)}
                                    onChange={() => toggleParallelApprover(idx, o.slug)}
                                  />
                                  <span style={{ fontSize: 12.5, color: 'var(--ink2)' }}>
                                    {o.title} ({o.name})
                                  </span>
                                </label>
                              ))
                            )}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div className="card">
                  <div className="card-h">
                    <h3>Tertuju Surat yang Diizinkan</h3>
                  </div>
                  <div className="card-b">
                    <p style={{ fontSize: 12.5, color: 'var(--muted)', marginBottom: 10 }}>
                      Pejabat yang dapat dipilih sebagai tujuan ("Kepada Yth.") oleh {draftWf.orgName}. Jika tidak
                      dicentang, organisasi dapat memilih seluruh pejabat aktif.
                    </p>
                    {activeOfficials.length === 0 ? (
                      <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                        Belum ada pejabat aktif terdaftar.
                      </div>
                    ) : (
                      activeOfficials.map((o) => (
                        <label key={o.slug} className="checkrow" style={{ padding: '8px 12px' }}>
                          <input
                            type="checkbox"
                            checked={draftWf.allowedTargets.includes(o.slug)}
                            onChange={() => toggleTarget(o.slug)}
                          />
                          <div>
                            <b>{o.title}</b>
                            <span>{o.name}</span>
                          </div>
                        </label>
                      ))
                    )}
                  </div>
                </div>

                <div className="card">
                  <div className="card-h">
                    <h3>Aturan Perwakilan BEM U (KBOM-2025)</h3>
                  </div>
                  <div className="card-b">
                    {templates.length === 0 ? (
                      <p style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                        Tambahkan template surat terlebih dahulu bila ingin menetapkan penggantian perwakilan BEM
                        Universitas per jenis surat (misalnya Wakil Presiden Mahasiswa untuk Peminjaman Fasilitas).
                      </p>
                    ) : (
                      <>
                        <div className="field">
                          <label htmlFor="wf-tpl-rule">Jenis / Template Surat</label>
                          <select
                            id="wf-tpl-rule"
                            className="select"
                            value={selectedByTypeSlug}
                            onChange={(e) => setSelectedByTypeSlug(e.target.value)}
                          >
                            {templates.map((t) => (
                              <option key={t.slug} value={t.slug}>
                                [{t.code}] {t.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="field" style={{ marginBottom: 0 }}>
                          <label htmlFor="wf-bemu">Pengganti Perwakilan BEM Universitas</label>
                          <select
                            id="wf-bemu"
                            className="select"
                            value={currentByTypeValue}
                            onChange={(e) => {
                              if (!selectedByTypeSlug) return;
                              const nextByType = { ...(draftWf.byType || {}) };
                              if (!e.target.value) {
                                delete nextByType[selectedByTypeSlug];
                              } else {
                                nextByType[selectedByTypeSlug] = {
                                  ...(nextByType[selectedByTypeSlug] || {}),
                                  bemU: e.target.value,
                                };
                              }
                              setDraftWf({ ...draftWf, byType: nextByType });
                            }}
                          >
                            <option value="">-- Gunakan Rantai Default Organisasi --</option>
                            {activeOfficials.map((o) => (
                              <option key={o.slug} value={o.slug}>
                                {o.title} — {o.name}
                              </option>
                            ))}
                          </select>
                          <div className="f-hint">
                            Sesuai Panduan KBOM-2025: peminjaman fasilitas/sarana dapat dialihkan dari Presiden
                            Mahasiswa ke Wakil Presiden Mahasiswa BEM U bila sudah didaftarkan.
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {confirmDelete && draftWf && (
        <div className="mback" role="dialog" aria-modal="true" aria-label="Konfirmasi Hapus Alur Persetujuan">
          <div className="modal">
            <div className="m-head">
              <h3>Hapus / Reset Alur Persetujuan</h3>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 32, height: 32 }}
                onClick={() => setConfirmDelete(false)}
                aria-label="Tutup dialog"
              >
                <Icon name="close" size={16} />
              </button>
            </div>
            <div className="m-body">
              <p style={{ fontSize: 13.5, lineHeight: 1.55 }}>
                Apakah Anda yakin ingin menghapus konfigurasi alur persetujuan untuk <b>{draftWf.orgName}</b>?
                Status alur akan kembali menjadi nonaktif dan surat baru tidak dapat diajukan sampai alur
                dikonfigurasi ulang. Snapshot surat yang sudah berjalan tetap aman di database.
              </p>
            </div>
            <div className="m-foot">
              <button type="button" className="btn btn-sec" onClick={() => setConfirmDelete(false)}>
                Batal
              </button>
              <button
                type="button"
                className="btn btn-pri"
                style={{ background: 'var(--err)' }}
                disabled={saving}
                onClick={deleteWorkflow}
              >
                Ya, Hapus Konfigurasi Alur
              </button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
};
