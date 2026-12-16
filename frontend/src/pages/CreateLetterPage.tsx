import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../services/api';
import { useApp } from '../contexts/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { computeHariRange, formatLetterNumberPreview, formatLongIndonesianDate } from '../utils/workflow';
import { AppShell } from '../layouts/AppShell';
import { Icon } from '../components/Icon';
import { PaperSheet } from '../components/PaperSheet';
import type { CalendarEventItem, FacilityConflictResult, LetterAttachment } from '../types/kometa';

const HOURS = ['08.00', '09.00', '10.00', '11.00', '12.00', '13.00', '14.00', '15.00', '16.00', '17.00'];

interface PendingAttachment {
  kind: 'file' | 'text' | 'table';
  title: string;
  file?: File;
  text_content?: string;
  table_data?: { headers?: string[]; rows?: string[][] };
  existing?: LetterAttachment;
}

export const CreateLetterPage: React.FC = () => {
  const { user } = useAuth();
  const { orgs, officials, templates, workflows, facilities, toast } = useApp();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const editSlug = searchParams.get('edit');
  const supersedesSlug = searchParams.get('supersedes');

  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [step, setStep] = useState(1);
  const [typeId, setTypeId] = useState('');
  const [subject, setSubject] = useState('');
  const [targetId, setTargetId] = useState('');
  const [ketupelUserId, setKetupelUserId] = useState('');
  const [formData, setFormData] = useState<Record<string, string>>({
    'Tanggal mulai': new Date().toISOString().slice(0, 10),
    'Tanggal selesai': new Date().toISOString().slice(0, 10),
    'Waktu mulai': '08.00',
    'Waktu selesai': '12.00',
  });
  const [renderedBody, setRenderedBody] = useState('');
  const [extraBody, setExtraBody] = useState('');
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  // Facility slot picker modal state
  const [calEvents, setCalEvents] = useState<CalendarEventItem[]>([]);
  const [facilityConflict, setFacilityConflict] = useState<FacilityConflictResult | null>(null);
  const [slotModalOpen, setSlotModalOpen] = useState(false);
  const [slotHoursSelected, setSlotHoursSelected] = useState<string[]>([]);

  // Attachment modal state
  const [attModalOpen, setAttModalOpen] = useState(false);
  const [attKind, setAttKind] = useState<'file' | 'text' | 'table'>('file');
  const [attTitle, setAttTitle] = useState('');
  const [attFile, setAttFile] = useState<File | null>(null);
  const [attText, setAttText] = useState('');
  const [attCols, setAttCols] = useState('No, Uraian, Jumlah');
  const [attRowsText, setAttRowsText] = useState('1, Konsumsi Peserta, Rp 500.000');

  // Determine organizations where user has Sekretaris (or unspecified primary KBOM) privileges
  const sekretarisMemberships = (user?.memberships || []).filter(
    (m) => m.kbom_role === 'sekretaris' || !m.kbom_role
  );
  const eligibleOrgSlugs = (() => {
    if (!user || user.role !== 'kbom') return [] as string[];
    const list = sekretarisMemberships.map((m) => m.orgId).filter(Boolean);
    if (list.length > 0) return Array.from(new Set(list));
    if (user.org_id && (!user.kbom_role || user.kbom_role === 'sekretaris')) {
      return [user.org_id];
    }
    return [] as string[];
  })();

  const eligibleOrgs = orgs.filter((o) => eligibleOrgSlugs.includes(o.slug) && o.is_active);
  const activeOrgSlug =
    selectedOrgId && eligibleOrgSlugs.includes(selectedOrgId)
      ? selectedOrgId
      : eligibleOrgs[0]?.slug || eligibleOrgSlugs[0] || user?.org_id || '';

  const userOrg = orgs.find((o) => o.slug === activeOrgSlug);
  const orgWf = workflows.find((w) => w.orgId === activeOrgSlug);
  const hasActiveWorkflow = Boolean(orgWf?.isActive && orgWf?.stages?.length);

  const activeFacilities = facilities.filter((f) => f.is_active);
  const allowedOfficials = officials.filter(
    (o) => o.is_active && (!orgWf?.allowedTargets?.length || orgWf.allowedTargets.includes(o.slug))
  );
  const activeTemplates = templates.filter(
    (t) =>
      t.active &&
      (!userOrg || !t.allowedCategories?.length || t.allowedCategories.includes(userOrg.category))
  );
  const selectedTpl = templates.find((t) => t.slug === typeId);

  useEffect(() => {
    if (eligibleOrgSlugs.length > 0 && (!selectedOrgId || !eligibleOrgSlugs.includes(selectedOrgId))) {
      setSelectedOrgId(eligibleOrgs[0]?.slug || eligibleOrgSlugs[0]);
    }
  }, [eligibleOrgSlugs.join(','), eligibleOrgs.length]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    api.listCalendarEvents().then(setCalEvents).catch(() => {});
  }, []);

  const facilityChoice = formData['Tempat / Fasilitas'] || '';
  const startDateChoice = formData['Tanggal mulai'] || '';
  const endDateChoice = formData['Tanggal selesai'] || '';
  const startTimeChoice = formData['Waktu mulai'] || '';
  const endTimeChoice = formData['Waktu selesai'] || '';

  useEffect(() => {
    if (!facilityChoice || facilityChoice === '__other' || !startDateChoice) {
      setFacilityConflict(null);
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      api
        .checkFacilityConflict({
          facility: facilityChoice,
          start_date: startDateChoice,
          end_date: endDateChoice || startDateChoice,
          start_time: startTimeChoice || '08.00',
          end_time: endTimeChoice || '17.00',
          exclude_letter: editSlug || undefined,
        })
        .then((res) => {
          if (alive) setFacilityConflict(res);
        })
        .catch(() => {
          if (alive) setFacilityConflict(null);
        });
    }, 220);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [facilityChoice, startDateChoice, endDateChoice, startTimeChoice, endTimeChoice, editSlug]);

  // Load edit or supersedes letter
  useEffect(() => {
    const slugToLoad = editSlug || supersedesSlug;
    if (!slugToLoad) return;
    api
      .getLetter(slugToLoad)
      .then((ltr) => {
        if (ltr.orgId) setSelectedOrgId(ltr.orgId);
        setTypeId(ltr.typeId);
        setSubject(supersedesSlug ? `${ltr.subject} (Pengajuan Ulang)` : ltr.subject);
        setTargetId(ltr.targetId || '');
        setKetupelUserId(ltr.ketupelUserId || '');
        setFormData({ ...(ltr.data || {}) });
        setRenderedBody(ltr.renderedBody || '');
        setExtraBody(ltr.extraBody || '');
        if (editSlug && ltr.files?.length) {
          setAttachments(
            ltr.files.map((f) => ({
              kind: f.kind,
              title: f.title,
              text_content: f.text_content,
              table_data: f.table_data,
              existing: f,
            }))
          );
        }
        setStep(2);
      })
      .catch((err) => toast('Gagal memuat data surat', 'err', err.message));
  }, [editSlug, supersedesSlug, toast]);

  if (!user || user.role !== 'kbom') {
    return (
      <AppShell title="Buat Surat">
        <div className="card card-p">
          <p>Halaman penyusunan surat hanya tersedia untuk akun pengurus organisasi kemahasiswaan (KBOM).</p>
        </div>
      </AppShell>
    );
  }

  if (eligibleOrgSlugs.length === 0 || !userOrg) {
    return (
      <AppShell title="Buat Surat" crumbs={[{ label: 'Dasbor', to: '/dashboard' }, { label: 'Buat Surat' }]}>
        <div className="card card-p">
          <div className="empty">
            <div className="eic">
              <Icon name="building" size={24} />
            </div>
            <b>Organisasi atau Akses Sekretaris Belum Tersedia</b>
            <p>
              Hanya akun KBOM dengan penugasan <b>Sekretaris</b> pada Organisasi KBOM aktif yang dapat menyusun dan
              mengajukan surat resmi. Hubungi Administrator untuk memperbarui penugasan organisasi Anda.
            </p>
          </div>
        </div>
      </AppShell>
    );
  }

  const updateField = (key: string, val: string) => {
    setFormData((prev) => ({ ...prev, [key]: val }));
  };

  const selectTemplate = (slug: string) => {
    const tpl = templates.find((t) => t.slug === slug);
    setTypeId(slug);
    if (tpl) {
      if (!editSlug && !renderedBody) setRenderedBody(tpl.body);
      if (!targetId && allowedOfficials.length) {
        setTargetId(allowedOfficials[0].slug);
      }
    }
  };

  const applyFormat = (wrap: '**' | '*' | '__' | '\n- ') => {
    if (wrap === '\n- ') {
      setExtraBody((b) => (b ? `${b}\n- Poin tambahan` : '- Poin tambahan'));
    } else if (wrap === '__') {
      setExtraBody((b) => `${b}${b ? ' ' : ''}__Rp 1.000.000,-__`);
    } else {
      setExtraBody((b) => `${b}${b ? ' ' : ''}${wrap}teks${wrap}`);
    }
  };

  const busyHoursForDateAndPlace = (() => {
    const d = formData['Tanggal mulai'];
    const place = formData['Tempat / Fasilitas'];
    if (!d || !place || place === '__other') return new Set<string>();
    const set = new Set<string>();
    for (const ev of calEvents) {
      if (ev.place === place && ev.date <= d && (ev.endDate || ev.date) >= d) {
        for (const h of HOURS) {
          if (h >= ev.startTime && h <= ev.endTime) set.add(h);
        }
      }
    }
    return set;
  })();

  const toggleSlotHour = (h: string) => {
    if (busyHoursForDateAndPlace.has(h)) return;
    setSlotHoursSelected((prev) => {
      const next = prev.includes(h) ? prev.filter((x) => x !== h) : [...prev, h];
      return next.sort();
    });
  };

  const applySlotModal = () => {
    if (slotHoursSelected.length > 0) {
      const first = slotHoursSelected[0];
      const last = slotHoursSelected[slotHoursSelected.length - 1];
      const lastIdx = HOURS.indexOf(last);
      const endH = lastIdx >= 0 && lastIdx + 1 < HOURS.length ? HOURS[lastIdx + 1] : '18.00';
      updateField('Waktu mulai', first);
      updateField('Waktu selesai', endH);
    }
    setSlotModalOpen(false);
  };

  const handleAddAttachment = () => {
    if (!attTitle.trim()) {
      toast('Judul lampiran wajib diisi', 'warn');
      return;
    }
    if (attKind === 'file') {
      if (!attFile) {
        toast('Pilih file lampiran terlebih dahulu', 'warn');
        return;
      }
      setAttachments((prev) => [...prev, { kind: 'file', title: attTitle.trim(), file: attFile }]);
    } else if (attKind === 'text') {
      setAttachments((prev) => [...prev, { kind: 'text', title: attTitle.trim(), text_content: attText }]);
    } else {
      const headers = attCols.split(',').map((s) => s.trim()).filter(Boolean);
      const rows = attRowsText
        .split('\n')
        .map((line) => line.split(',').map((c) => c.trim()))
        .filter((r) => r.some(Boolean));
      setAttachments((prev) => [
        ...prev,
        { kind: 'table', title: attTitle.trim(), table_data: { headers, rows } },
      ]);
    }
    setAttTitle('');
    setAttFile(null);
    setAttText('');
    setAttModalOpen(false);
  };

  const validateStep = (targetStep: number): boolean => {
    const errs: string[] = [];
    if (targetStep >= 2 && !typeId) errs.push('Pilih jenis surat terlebih dahulu.');
    if (targetStep >= 3) {
      if (!subject.trim()) errs.push('Perihal surat wajib diisi.');
      if (!formData['Nama acara']?.trim()) errs.push('Nama kegiatan wajib diisi.');
      if (!formData['Tanggal mulai']) errs.push('Tanggal mulai kegiatan wajib diisi.');
      if (!formData['Nama PIC']?.trim()) errs.push('Nama PIC wajib diisi.');
      if (facilityConflict?.hasConflict) {
        const c = facilityConflict.conflicts[0];
        errs.push(
          `Jadwal fasilitas "${c.facilityName}" bentrok dengan "${c.letterSubject}" (${c.startDate} ${c.startTime}–${c.endTime}).`
        );
      }
      for (const q of selectedTpl?.questions || []) {
        if (q.req && !formData[`Q:${q.label}`]?.trim()) {
          errs.push(`Pertanyaan "${q.label}" wajib diisi.`);
        }
      }
    }
    setErrors(errs);
    if (errs.length) {
      toast('Lengkapi data terlebih dahulu', 'warn', errs[0]);
      return false;
    }
    return true;
  };

  const saveOrSubmit = async (submitNow: boolean) => {
    if (submitNow && !hasActiveWorkflow) {
      toast(
        'Alur persetujuan belum aktif',
        'warn',
        'Hubungi Administrator untuk mengaktifkan alur persetujuan organisasi sebelum mengajukan surat resmi.'
      );
      return;
    }
    if (submitNow && !validateStep(4)) return;
    if (!typeId || !subject.trim()) {
      toast('Pilih jenis surat dan isi perihal sebelum menyimpan', 'warn');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        orgId: activeOrgSlug,
        typeId,
        subject: subject.trim(),
        targetId: targetId || null,
        ketupelUserId: ketupelUserId || null,
        supersedesId: supersedesSlug || null,
        data: formData,
        renderedBody: renderedBody || selectedTpl?.body || '',
        extraBody,
      };

      let saved = editSlug
        ? await api.updateLetter(editSlug, payload)
        : await api.createLetter({ ...payload, submit: false });

      // Upload new pending attachments
      for (const att of attachments) {
        if (att.existing) continue;
        if (att.kind === 'file' && att.file) {
          await api.addAttachmentFile(saved.slug, att.title, att.file);
        } else if (att.kind === 'text' || att.kind === 'table') {
          await api.addAttachmentStructured(saved.slug, {
            title: att.title,
            kind: att.kind,
            text_content: att.text_content,
            table_data: att.table_data
              ? { headers: att.table_data.headers || [], rows: att.table_data.rows || [] }
              : undefined,
          });
        }
      }

      if (submitNow) {
        saved = await api.submitLetter(saved.slug);
        toast('Surat resmi berhasil diajukan!', 'ok', saved.nomor || undefined);
      } else {
        toast('Draft surat tersimpan di database.', 'ok');
      }
      navigate(`/surat/${saved.slug}`);
    } catch (err) {
      toast('Gagal memproses surat', 'err', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const numberPreview = selectedTpl
    ? formatLetterNumberPreview({
        templateCode: selectedTpl.code,
        orgScope: userOrg.orgScope || (userOrg.category === 'UKM' || userOrg.category === 'Komunitas' ? 'UKM' : 'ORM'),
        orgCode: userOrg.code || '001',
        seq: 1,
      })
    : null;

  const previewLetterObj = {
    slug: editSlug || 'DRAFT',
    orgId: userOrg.slug,
    orgName: userOrg.name,
    orgCategory: userOrg.category,
    typeId,
    subject,
    targetId,
    status: 'DRAFT' as const,
    data: formData,
    renderedBody: renderedBody || selectedTpl?.body || '',
    extraBody,
    files: attachments.map((a, idx) => ({
      id: a.existing?.id || idx + 1,
      title: a.title,
      kind: a.kind,
      file_name: a.file?.name || a.existing?.file_name || a.title,
      mime_type: a.file?.type || a.existing?.mime_type || '',
      file_size: a.file?.size || a.existing?.file_size || 0,
      text_content: a.text_content || '',
      table_data: a.table_data || {},
      downloadUrl: a.existing?.downloadUrl || null,
    })),
  };

  const ketupelUsers = (userOrg.members || []).filter((m) => m.userId && /ketua pelaksana/i.test(m.role));

  return (
    <AppShell
      title={editSlug ? 'Edit / Revisi Surat' : 'Buat Surat Baru'}
      crumbs={[{ label: 'Dasbor', to: '/dashboard' }, { label: 'Buat Surat' }]}
    >
      {/* Wizard Step Indicator */}
      <div className="wz-head" role="tablist" aria-label="Langkah Pembuatan Surat">
        {[
          { n: 1, label: '1. Jenis Surat' },
          { n: 2, label: '2. Data & Kegiatan' },
          { n: 3, label: '3. Isi & Lampiran' },
          { n: 4, label: '4. Pratinjau & Kirim' },
        ].map((s) => (
          <button
            type="button"
            key={s.n}
            className={`wz-s${step === s.n ? ' now' : step > s.n ? ' done' : ''}`}
            onClick={() => {
              if (s.n <= step || validateStep(s.n)) setStep(s.n);
            }}
          >
            <span className="n">{step > s.n ? '✓' : s.n}</span>
            <span>{s.label}</span>
          </button>
        ))}
      </div>

      {!hasActiveWorkflow && (
        <div className="reject-card" style={{ marginBottom: 14, borderColor: 'var(--warn)', background: 'var(--warn-soft)' }}>
          <h3>Alur Persetujuan Belum Diaktifkan</h3>
          <p style={{ fontSize: 13 }}>
            Organisasi <b>{userOrg.name}</b> belum memiliki alur persetujuan aktif dari Administrator. Anda dapat
            menyusun dan menyimpan <b>Draft</b>, namun tombol pengajuan resmi akan aktif setelah Administrator
            mengonfigurasi dan mengaktifkan alur persetujuan.
          </p>
        </div>
      )}

      {errors.length > 0 && (
        <div className="reject-card" role="alert">
          <h3>Periksa Kembali Data Pengajuan</h3>
          <ul style={{ margin: '4px 0 0 18px', fontSize: 13 }}>
            {errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </div>
      )}

      {/* STEP 1: CHOOSE ORG (IF MULTI) & TEMPLATE */}
      {step === 1 && (
        <div>
          <div className="card card-p" style={{ marginBottom: 16 }}>
            <div className="f-row c2" style={{ alignItems: 'center' }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="f-org-select">Organisasi Pengaju</label>
                {eligibleOrgs.length > 1 && !editSlug ? (
                  <select
                    id="f-org-select"
                    className="select"
                    value={activeOrgSlug}
                    onChange={(e) => {
                      setSelectedOrgId(e.target.value);
                      setTypeId('');
                      setTargetId('');
                    }}
                  >
                    {eligibleOrgs.map((o) => (
                      <option key={o.slug} value={o.slug}>
                        [{o.category}] {o.name} ({o.orgScope || 'ORM'} · {o.code})
                      </option>
                    ))}
                  </select>
                ) : (
                  <div style={{ fontSize: 14, fontWeight: 700, padding: '8px 0' }}>
                    {userOrg.name}{' '}
                    <span className="badge b-info" style={{ marginLeft: 6 }}>
                      {userOrg.category} · {userOrg.orgScope || (userOrg.category === 'UKM' || userOrg.category === 'Komunitas' ? 'UKM' : 'ORM')} · Kode {userOrg.code}
                    </span>
                  </div>
                )}
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                Format Nomor Surat KBOM-2025:{' '}
                <span className="mono" style={{ fontWeight: 700, color: 'var(--ink)' }}>
                  {numberPreview || `[KODE]/UBL/${userOrg.orgScope || 'ORM'}/${userOrg.code}/001/...`}
                </span>
              </div>
            </div>
          </div>

          <div className="section-t">
            <div>
              <h2>Pilih Jenis / Template Surat Resmi</h2>
              <p className="sub">
                Menampilkan template aktif yang berlaku untuk kategori <b>{userOrg.category}</b> sesuai Pedoman
                Korespondensi KBOM-2025.
              </p>
            </div>
          </div>

          {activeTemplates.length === 0 ? (
            <div className="card card-p">
              <div className="empty">
                <div className="eic">
                  <Icon name="template" size={24} />
                </div>
                <b>Belum Ada Template Surat Aktif untuk Kategori {userOrg.category}</b>
                <p>
                  Administrator belum menambahkan atau mengaktifkan template surat untuk kategori{' '}
                  <b>{userOrg.category}</b>. Hubungi Administrator untuk menyiapkan template di menu Template Surat.
                </p>
              </div>
            </div>
          ) : (
            <div className="grid g3">
              {activeTemplates.map((t) => (
                <button
                  type="button"
                  key={t.slug}
                  className={`type-card${typeId === t.slug ? ' sel' : ''}`}
                  onClick={() => selectTemplate(t.slug)}
                >
                  <span className="tic">
                    <Icon name="template" size={20} />
                  </span>
                  <div>
                    <b>{t.name}</b>
                    <p>{t.desc}</p>
                    <span className="tcode">
                      Kode [{t.code}] · {t.target}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 20 }}>
            <button
              type="button"
              className="btn btn-pri"
              disabled={activeTemplates.length === 0}
              onClick={() => {
                if (validateStep(2)) setStep(2);
              }}
            >
              Lanjut ke Data &amp; Kegiatan <Icon name="next" size={16} />
            </button>
          </div>
        </div>
      )}

      {/* STEP 2: DATA & KEGIATAN */}
      {step === 2 && (
        <div className="card card-p">
          <div className="f-row c2">
            <div className="field">
              <label htmlFor="f-subject">
                Perihal Surat <span className="req">*</span>
              </label>
              <input
                id="f-subject"
                type="text"
                className="input"
                placeholder="Contoh: Permohonan Peminjaman Aula untuk Seminar Nasional"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="f-target">Tujuan Surat (Kepada Yth.)</label>
              <select
                id="f-target"
                className="select"
                value={targetId}
                onChange={(e) => setTargetId(e.target.value)}
              >
                <option value="">-- Pilih Pejabat Tujuan --</option>
                {allowedOfficials.map((o) => (
                  <option key={o.slug} value={o.slug}>
                    {o.title} ({o.name})
                  </option>
                ))}
              </select>
              <div className="f-hint">
                Tertuju dicetak tebal sesuai Pedoman KBOM-2025 sebagai penerima surat resmi.
              </div>
            </div>
          </div>

          <div className="f-row c2">
            <div className="field">
              <label htmlFor="f-acara">
                Nama Kegiatan / Acara <span className="req">*</span>
              </label>
              <input
                id="f-acara"
                type="text"
                className="input"
                placeholder="Nama kegiatan resmi (dicetak tebal & tanda kutip)"
                value={formData['Nama acara'] || ''}
                onChange={(e) => updateField('Nama acara', e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="f-tempat">Tempat / Fasilitas</label>
              <select
                id="f-tempat"
                className="select"
                value={formData['Tempat / Fasilitas'] || ''}
                onChange={(e) => updateField('Tempat / Fasilitas', e.target.value)}
              >
                <option value="">-- Pilih Fasilitas Kampus --</option>
                {activeFacilities.map((f) => (
                  <option key={f.id} value={f.name}>
                    {f.name}
                  </option>
                ))}
                <option value="__other">Lokasi Luar Kampus (Isi Manual)</option>
              </select>
            </div>
          </div>

          {formData['Tempat / Fasilitas'] === '__other' && (
            <div className="field">
              <label htmlFor="f-tempat-other">Alamat / Lokasi Luar Kampus</label>
              <input
                id="f-tempat-other"
                type="text"
                className="input"
                placeholder="Tuliskan lokasi kegiatan di luar kampus"
                value={formData['Tempat (Luar Kampus)'] || ''}
                onChange={(e) => updateField('Tempat (Luar Kampus)', e.target.value)}
              />
            </div>
          )}

          <div className="f-row c3">
            <div className="field">
              <label htmlFor="f-tgl1">
                Tanggal Mulai <span className="req">*</span>
              </label>
              <input
                id="f-tgl1"
                type="date"
                className="input"
                value={formData['Tanggal mulai'] || ''}
                onChange={(e) => {
                  const v = e.target.value;
                  setFormData((prev) => ({
                    ...prev,
                    'Tanggal mulai': v,
                    'Tanggal selesai':
                      !prev['Tanggal selesai'] || prev['Tanggal selesai'] < v ? v : prev['Tanggal selesai'],
                  }));
                }}
              />
              <div className="f-hint">
                Hari: <b>{computeHariRange(formData['Tanggal mulai'], formData['Tanggal selesai']) || '—'}</b> ·{' '}
                {formatLongIndonesianDate(formData['Tanggal mulai'], formData['Tanggal selesai'])}
              </div>
            </div>

            <div className="field">
              <label htmlFor="f-tgl2">Tanggal Selesai</label>
              <input
                id="f-tgl2"
                type="date"
                className="input"
                value={formData['Tanggal selesai'] || ''}
                onChange={(e) => updateField('Tanggal selesai', e.target.value)}
              />
            </div>

            <div className="field">
              <label>Waktu Pelaksanaan</label>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input
                  type="text"
                  className="input mono"
                  aria-label="Waktu mulai"
                  value={formData['Waktu mulai'] || ''}
                  onChange={(e) => updateField('Waktu mulai', e.target.value)}
                />
                <span>s.d.</span>
                <input
                  type="text"
                  className="input mono"
                  aria-label="Waktu selesai"
                  value={formData['Waktu selesai'] || ''}
                  onChange={(e) => updateField('Waktu selesai', e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-sec btn-sm"
                  onClick={() => {
                    setSlotHoursSelected([]);
                    setSlotModalOpen(true);
                  }}
                >
                  <Icon name="calendar" size={14} /> Slot
                </button>
              </div>
            </div>
          </div>

          {facilityConflict?.hasConflict && (
            <div className="reject-card" role="alert" style={{ marginBottom: 14 }}>
              <h3>Konflik Jadwal Fasilitas Terdeteksi</h3>
              <p style={{ fontSize: 13, marginBottom: 6 }}>
                Fasilitas <b>{facilityConflict.conflicts[0].facilityName}</b> sudah terjadwal pada rentang waktu yang sama:
              </p>
              <ul style={{ margin: '0 0 0 18px', fontSize: 12.5 }}>
                {facilityConflict.conflicts.map((c) => (
                  <li key={c.id}>
                    <b>{c.letterSubject}</b> ({c.orgName}) — {c.startDate}
                    {c.endDate !== c.startDate ? ` s.d. ${c.endDate}` : ''} · {c.startTime}–{c.endTime} WIB [{c.status}]
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="f-row c3">
            <div className="field">
              <label htmlFor="f-pic">
                Nama PIC / Penanggung Jawab <span className="req">*</span>
              </label>
              <input
                id="f-pic"
                type="text"
                className="input"
                value={formData['Nama PIC'] || ''}
                onChange={(e) => updateField('Nama PIC', e.target.value)}
                list="org-members-datalist"
              />
              <datalist id="org-members-datalist">
                {(userOrg.members || []).map((m) => (
                  <option key={m.id} value={m.name} />
                ))}
              </datalist>
            </div>

            <div className="field">
              <label htmlFor="f-nim">NIM PIC</label>
              <input
                id="f-nim"
                type="text"
                className="input mono"
                value={formData['NIM PIC'] || ''}
                onChange={(e) => updateField('NIM PIC', e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="f-telp">No. Telepon / WhatsApp PIC</label>
              <input
                id="f-telp"
                type="text"
                className="input mono"
                value={formData['No. Telepon PIC'] || ''}
                onChange={(e) => updateField('No. Telepon PIC', e.target.value)}
              />
            </div>
          </div>

          {ketupelUsers.length > 0 && (
            <div className="field">
              <label htmlFor="f-ketupel">Ketua Pelaksana Terkait (Opsional untuk persetujuan internal)</label>
              <select
                id="f-ketupel"
                className="select"
                value={ketupelUserId}
                onChange={(e) => setKetupelUserId(e.target.value)}
              >
                <option value="">-- Tidak melibatkan akun Ketupel terpisah --</option>
                {ketupelUsers.map((m) => (
                  <option key={m.id} value={m.userId!}>
                    {m.name} ({m.nim})
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Dynamic Template Questions */}
          {(selectedTpl?.questions || []).length > 0 && (
            <div style={{ marginTop: 12, paddingTop: 16, borderTop: '1px solid var(--line2)' }}>
              <h3 style={{ fontSize: 14, fontWeight: 800, marginBottom: 12 }}>
                Pertanyaan Khusus Template {selectedTpl?.name}
              </h3>
              {selectedTpl!.questions.map((q, idx) => (
                <div className="field" key={idx}>
                  <label>
                    {q.label} {q.req ? <span className="req">*</span> : null}
                  </label>
                  {q.type === 'textarea' ? (
                    <textarea
                      className="input"
                      value={formData[`Q:${q.label}`] || ''}
                      onChange={(e) => updateField(`Q:${q.label}`, e.target.value)}
                    />
                  ) : (
                    <input
                      type={q.type === 'number' ? 'number' : q.type === 'date' ? 'date' : 'text'}
                      className="input"
                      value={formData[`Q:${q.label}`] || ''}
                      onChange={(e) => updateField(`Q:${q.label}`, e.target.value)}
                    />
                  )}
                </div>
              ))}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 18 }}>
            <button type="button" className="btn btn-sec" onClick={() => setStep(1)}>
              <Icon name="back" size={16} /> Kembali
            </button>
            <button
              type="button"
              className="btn btn-pri"
              onClick={() => {
                if (validateStep(3)) setStep(3);
              }}
            >
              Lanjut ke Isi &amp; Lampiran <Icon name="next" size={16} />
            </button>
          </div>
        </div>
      )}

      {/* STEP 3: BODY EDITOR + ATTACHMENTS + LIVE PREVIEW */}
      {step === 3 && (
        <div className="wz-split">
          <div className="card card-p">
            <div className="field">
              <label htmlFor="f-body">Paragraf Utama Surat</label>
              <textarea
                id="f-body"
                className="input"
                rows={5}
                value={renderedBody}
                onChange={(e) => setRenderedBody(e.target.value)}
              />
              <div className="f-hint">
                Placeholder otomatis: <span className="mono">{'{{nama_acara}}'}</span>,{' '}
                <span className="mono">{'{{asal_instansi}}'}</span>, <span className="mono">{'{{tertuju}}'}</span>.
              </div>
            </div>

            <div className="field">
              <label htmlFor="f-extra">Tambahan Redaksi / Catatan Penutup</label>
              <div className="fmt-bar">
                <button type="button" className="fmt-btn" title="Cetak Tebal" onClick={() => applyFormat('**')}>
                  <b>B</b>
                </button>
                <button type="button" className="fmt-btn" title="Cetak Miring" onClick={() => applyFormat('*')}>
                  <i>I</i>
                </button>
                <button
                  type="button"
                  className="fmt-btn"
                  title="Tebal & Garis Bawah (Nominal Rupiah)"
                  onClick={() => applyFormat('__')}
                >
                  <u>
                    <b>Rp</b>
                  </u>
                </button>
                <button type="button" className="fmt-btn" onClick={() => applyFormat('\n- ')}>
                  • List
                </button>
              </div>
              <textarea
                id="f-extra"
                className="input"
                rows={4}
                placeholder="Paragraf tambahan opsional (gunakan **tebal** atau __Rp nominal,-__ sesuai KBOM-2025)..."
                value={extraBody}
                onChange={(e) => setExtraBody(e.target.value)}
              />
            </div>

            <div style={{ borderTop: '1px solid var(--line2)', paddingTop: 14, marginTop: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <h3 style={{ fontSize: 14, fontWeight: 800 }}>Lampiran Surat ({attachments.length})</h3>
                <button
                  type="button"
                  className="btn btn-sec btn-sm"
                  onClick={() => setAttModalOpen(true)}
                >
                  <Icon name="add" size={14} /> Tambah Lampiran
                </button>
              </div>

              {attachments.map((att, idx) => (
                <div className="file-row" key={idx}>
                  <span className="fic">
                    <Icon name={att.kind === 'file' ? 'fileUp' : 'template'} size={18} />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>{att.title}</div>
                    <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                      {att.kind === 'file' ? att.file?.name || att.existing?.file_name : `Lampiran ${att.kind}`}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label={`Hapus lampiran ${att.title}`}
                  >
                    <Icon name="trash" size={15} />
                  </button>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 20, gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-sec" onClick={() => setStep(2)}>
                <Icon name="back" size={16} /> Kembali
              </button>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-sec" disabled={saving} onClick={() => saveOrSubmit(false)}>
                  Simpan Draft
                </button>
                <button type="button" className="btn btn-pri" onClick={() => setStep(4)}>
                  Pratinjau Akhir <Icon name="next" size={16} />
                </button>
              </div>
            </div>
          </div>

          <div className="wz-split-preview">
            <PaperSheet letter={previewLetterObj} org={userOrg} previewMode />
          </div>
        </div>
      )}

      {/* STEP 4: FINAL PREVIEW & SUBMIT */}
      {step === 4 && (
        <div>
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
              <h3 style={{ fontSize: 15, fontWeight: 800 }}>Periksa Pratinjau Dokumen Resmi</h3>
              <p style={{ fontSize: 13, color: 'var(--muted)' }}>
                Setelah diajukan, nomor surat ({numberPreview || 'otomatis'}) terbit dan alur persetujuan dikunci
                sebagai snapshot permanen.
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-sec" onClick={() => setStep(3)}>
                <Icon name="back" size={16} /> Ubah Isi
              </button>
              <button type="button" className="btn btn-sec" disabled={saving} onClick={() => saveOrSubmit(false)}>
                Simpan Draft
              </button>
              <button
                type="button"
                className="btn btn-pri"
                disabled={saving || !hasActiveWorkflow || Boolean(facilityConflict?.hasConflict)}
                onClick={() => saveOrSubmit(true)}
              >
                <Icon name="send" size={16} />{' '}
                {saving
                  ? 'Mengirim...'
                  : facilityConflict?.hasConflict
                  ? 'Jadwal Fasilitas Bentrok'
                  : hasActiveWorkflow
                  ? 'Ajukan Surat Resmi'
                  : 'Alur Persetujuan Belum Aktif'}
              </button>
            </div>
          </div>

          <div className="pv-inline">
            <PaperSheet letter={previewLetterObj} org={userOrg} previewMode />
          </div>
        </div>
      )}

      {/* FACILITY SLOT PICKER MODAL */}
      {slotModalOpen && (
        <div className="mback" role="dialog" aria-modal="true" aria-label="Pilih Slot Jam Fasilitas">
          <div className="modal">
            <div className="m-head">
              <h3>Ketersediaan Slot Fasilitas ({formData['Tanggal mulai']})</h3>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 32, height: 32 }}
                onClick={() => setSlotModalOpen(false)}
                aria-label="Tutup slot fasilitas"
              >
                <Icon name="close" size={16} />
              </button>
            </div>
            <div className="m-body">
              <p style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 10 }}>
                Lokasi: <b>{formData['Tempat / Fasilitas'] || 'Belum dipilih'}</b>. Slot merah sudah dipakai agenda
                disetujui.
              </p>
              <div className="pk-hours">
                {HOURS.map((h) => {
                  const busy = busyHoursForDateAndPlace.has(h);
                  const sel = slotHoursSelected.includes(h);
                  return (
                    <button
                      type="button"
                      key={h}
                      disabled={busy}
                      className={`pk-hour${busy ? ' busy' : sel ? ' sel' : ''}`}
                      onClick={() => toggleSlotHour(h)}
                    >
                      <b>{h}</b>
                      <div style={{ fontSize: 10 }}>{busy ? 'Terpakai' : sel ? 'Dipilih' : 'Tersedia'}</div>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="m-foot">
              <button type="button" className="btn btn-sec" onClick={() => setSlotModalOpen(false)}>
                Batal
              </button>
              <button type="button" className="btn btn-pri" onClick={applySlotModal}>
                Terapkan Jam
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ATTACHMENT MODAL */}
      {attModalOpen && (
        <div className="mback" role="dialog" aria-modal="true" aria-label="Tambah Lampiran">
          <div className="modal">
            <div className="m-head">
              <h3>Tambah Lampiran Surat</h3>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 32, height: 32 }}
                onClick={() => setAttModalOpen(false)}
                aria-label="Tutup modal lampiran"
              >
                <Icon name="close" size={16} />
              </button>
            </div>
            <div className="m-body">
              <div className="field">
                <label>Tipe Lampiran</label>
                <div className="seg">
                  <button type="button" className={attKind === 'file' ? 'on' : ''} onClick={() => setAttKind('file')}>
                    Berkas File
                  </button>
                  <button type="button" className={attKind === 'text' ? 'on' : ''} onClick={() => setAttKind('text')}>
                    Teks / Susunan
                  </button>
                  <button type="button" className={attKind === 'table' ? 'on' : ''} onClick={() => setAttKind('table')}>
                    Tabel RAB / Jadwal
                  </button>
                </div>
              </div>

              <div className="field">
                <label htmlFor="att-title">Judul Lampiran</label>
                <input
                  id="att-title"
                  type="text"
                  className="input"
                  placeholder="Contoh: Proposal Kegiatan / Rincian Anggaran"
                  value={attTitle}
                  onChange={(e) => setAttTitle(e.target.value)}
                />
              </div>

              {attKind === 'file' && (
                <div className="field">
                  <label htmlFor="att-file">Unggah File (PDF, DOC/X, XLS/X, PPT/X, JPG/PNG · Maks 10 MB)</label>
                  <input
                    id="att-file"
                    type="file"
                    accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.jpg,.jpeg,.png"
                    className="input"
                    style={{ padding: 7 }}
                    onChange={(e) => setAttFile(e.target.files?.[0] || null)}
                  />
                </div>
              )}

              {attKind === 'text' && (
                <div className="field">
                  <label htmlFor="att-text">Isi Lampiran Teks</label>
                  <textarea
                    id="att-text"
                    className="input"
                    rows={4}
                    value={attText}
                    onChange={(e) => setAttText(e.target.value)}
                  />
                </div>
              )}

              {attKind === 'table' && (
                <>
                  <div className="field">
                    <label htmlFor="att-cols">Kolom Header (pisahkan dengan koma)</label>
                    <input
                      id="att-cols"
                      type="text"
                      className="input"
                      value={attCols}
                      onChange={(e) => setAttCols(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="att-rows">Baris Tabel (1 baris per line, kolom dipisah koma)</label>
                    <textarea
                      id="att-rows"
                      className="input mono"
                      rows={4}
                      value={attRowsText}
                      onChange={(e) => setAttRowsText(e.target.value)}
                    />
                  </div>
                </>
              )}
            </div>
            <div className="m-foot">
              <button type="button" className="btn btn-sec" onClick={() => setAttModalOpen(false)}>
                Batal
              </button>
              <button type="button" className="btn btn-pri" onClick={handleAddAttachment}>
                Tambahkan
              </button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
};
