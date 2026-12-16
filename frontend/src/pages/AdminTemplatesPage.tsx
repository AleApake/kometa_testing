import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../services/api';
import { useApp } from '../contexts/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { tr } from '../utils/i18n';
import { AppShell } from '../layouts/AppShell';
import { Icon } from '../components/Icon';
import { PaperSheet } from '../components/PaperSheet';
import type { LetterTemplate, OrgCategory, TemplateFieldItem } from '../types/kometa';

const ALL_CATEGORIES: OrgCategory[] = ['HIMA', 'BEM', 'UKM', 'Komunitas'];

export const AdminTemplatesPage: React.FC = () => {
  const { user } = useAuth();
  const { templates, lang, refreshMaster, toast } = useApp();
  const navigate = useNavigate();

  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTpl, setEditingTpl] = useState<LetterTemplate | null>(null);

  const [tName, setTName] = useState('');
  const [tCode, setTCode] = useState('');
  const [tDesc, setTDesc] = useState('');
  const [tTarget, setTTarget] = useState('');
  const [tBody, setTBody] = useState('Dengan ini kami dari "{{asal_instansi}}" mengajukan permohonan terkait kegiatan **"{{nama_acara}}"**.');
  const [tCategories, setTCategories] = useState<OrgCategory[]>([]);
  const [tQuestions, setTQuestions] = useState<TemplateFieldItem[]>([]);
  const [tFields, setTFields] = useState<TemplateFieldItem[]>([]);
  const [tShowPengesahan, setTShowPengesahan] = useState(true);

  if (!user || user.role !== 'admin') {
    return (
      <AppShell title={tr(lang, 'nav.template')}>
        <div className="card card-p">Halaman pengelolaan template khusus Administrator.</div>
      </AppShell>
    );
  }

  const openCreateModal = () => {
    setEditingTpl(null);
    setTName('');
    setTCode('');
    setTDesc('');
    setTTarget('');
    setTBody('Dengan ini kami dari "{{asal_instansi}}" mengajukan permohonan terkait kegiatan **"{{nama_acara}}"**.');
    setTCategories([]);
    setTQuestions([]);
    setTFields([]);
    setTShowPengesahan(true);
    setModalOpen(true);
  };

  const openEditModal = (tpl: LetterTemplate) => {
    setEditingTpl(tpl);
    setTName(tpl.name);
    setTCode(tpl.code);
    setTDesc(tpl.desc);
    setTTarget(tpl.target);
    setTBody(tpl.body);
    setTCategories(tpl.allowedCategories || []);
    setTQuestions((tpl.questions || []).map((q) => ({ ...q })));
    setTFields((tpl.fields || []).map((f) => ({ ...f })));
    setTShowPengesahan(tpl.layoutConfig?.showPengesahan !== false);
    setModalOpen(true);
  };

  const toggleCat = (cat: OrgCategory) => {
    setTCategories((prev) => (prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]));
  };

  const addQuestion = () => {
    setTQuestions((prev) => [...prev, { label: '', type: 'text', req: 1, options: '' }]);
  };

  const addField = () => {
    setTFields((prev) => [...prev, { label: '', type: 'text', req: 0, options: '' }]);
  };

  const toggleActive = async (slug: string, current: boolean) => {
    try {
      await api.updateTemplate(slug, { active: !current });
      await refreshMaster();
      toast(!current ? 'Template diaktifkan' : 'Template dinonaktifkan', 'ok');
    } catch (err) {
      toast('Gagal mengubah template', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  const deleteTemplate = async (tpl: LetterTemplate) => {
    try {
      await api.deleteTemplate(tpl.slug);
      await refreshMaster();
      toast('Template dihapus permanen', 'ok');
    } catch (err) {
      toast('Tidak dapat menghapus template', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const cleanQuestions = tQuestions
        .filter((q) => q.label.trim())
        .map((q, i) => ({
          kind: 'question',
          label: q.label.trim(),
          type: q.type || 'text',
          req: q.req ? 1 : 0,
          options: q.options || '',
          sort_order: i,
        }));
      const cleanFields = tFields
        .filter((f) => f.label.trim())
        .map((f, i) => ({
          kind: 'field',
          label: f.label.trim(),
          type: f.type || 'text',
          req: f.req ? 1 : 0,
          options: f.options || '',
          sort_order: i,
        }));

      const payload = {
        name: tName.trim(),
        code: tCode.trim().toUpperCase().slice(0, 6),
        desc: tDesc.trim(),
        target: tTarget.trim(),
        body: tBody,
        allowedCategories: tCategories,
        layoutConfig: { showKop: true, showPengesahan: tShowPengesahan },
        questions_input: cleanQuestions,
        fields_input: cleanFields,
      };

      if (editingTpl) {
        await api.updateTemplate(editingTpl.slug, payload);
        toast('Template surat diperbarui', 'ok');
      } else {
        await api.createTemplate({
          slug: tName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || `tpl-${Date.now().toString(36)}`,
          active: true,
          ...payload,
        });
        toast('Template surat baru dibuat', 'ok');
      }
      setModalOpen(false);
      await refreshMaster();
    } catch (err) {
      toast('Gagal menyimpan template', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  const filtered = templates.filter((t) =>
    `${t.name} ${t.code} ${t.desc}`.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <AppShell
      title={tr(lang, 'nav.template')}
      actions={
        <button type="button" className="btn btn-pri btn-sm" onClick={openCreateModal}>
          <Icon name="add" size={15} /> Template Baru
        </button>
      }
    >
      <div className="toolbar">
        <div className="searchbox">
          <Icon name="search" size={16} />
          <input
            type="search"
            className="input"
            placeholder="Cari nama atau kode template..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="card card-p empty">
          <div className="eic"><Icon name="template" size={22} /></div>
          <b>Belum ada Template Surat Operasional</b>
          <p>Buat template jenis surat (misal: Peminjaman Fasilitas, Perizinan Acara, Pengajuan Dana) agar pengurus KBOM dapat mulai menyusun surat.</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Kode</th>
                <th>Nama Template &amp; Deskripsi</th>
                <th>Kategori Berlaku</th>
                <th>Pertanyaan / Field</th>
                <th>Status</th>
                <th style={{ textAlign: 'right' }}>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((t) => (
                <tr key={t.slug} className="rowlink" onClick={() => navigate(`/template/${t.slug}`)}>
                  <td className="mono"><b>[{t.code}]</b></td>
                  <td>
                    <b>{t.name}</b>
                    <div className="t-sub">{t.desc || '—'}</div>
                  </td>
                  <td>
                    {(t.allowedCategories || []).length > 0
                      ? t.allowedCategories!.join(', ')
                      : 'Semua Kategori KBOM'}
                  </td>
                  <td>{t.questions.length} pertanyaan · {t.fields.length} field</td>
                  <td>
                    <span className={`badge ${t.active ? 'b-ok' : 'b-mut'}`}>
                      {t.active ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </td>
                  <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                    <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                      <button type="button" className="btn btn-sec btn-sm" onClick={() => openEditModal(t)}>
                        Edit
                      </button>
                      <button type="button" className="btn btn-sec btn-sm" onClick={() => toggleActive(t.slug, t.active)}>
                        {t.active ? 'Nonaktifkan' : 'Aktifkan'}
                      </button>
                      <button type="button" className="btn btn-dan btn-sm" onClick={() => deleteTemplate(t)}>
                        Hapus
                      </button>
                      <Link to={`/template/${t.slug}`} className="btn btn-pri btn-sm" style={{ textDecoration: 'none' }}>
                        Pratinjau
                      </Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modalOpen && (
        <div className="mback" role="dialog" aria-modal="true" aria-label={editingTpl ? 'Edit Template' : 'Tambah Template'}>
          <div className="modal wide">
            <div className="m-head">
              <h3>{editingTpl ? `Edit Template — [${editingTpl.code}]` : 'Tambah Template Surat Baru'}</h3>
              <button type="button" className="icon-btn" style={{ width: 32, height: 32 }} onClick={() => setModalOpen(false)}>
                <Icon name="close" size={16} />
              </button>
            </div>
            <form onSubmit={handleSave}>
              <div className="m-body">
                <div className="f-row c2">
                  <div className="field">
                    <label htmlFor="tp-name">Nama Jenis Surat <span className="req">*</span></label>
                    <input id="tp-name" className="input" required placeholder="Contoh: Peminjaman Fasilitas" value={tName} onChange={(e) => setTName(e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="tp-code">Kode Surat (KBOM-2025) <span className="req">*</span></label>
                    <input id="tp-code" className="input mono" required placeholder="Contoh: P, I, A, K" value={tCode} onChange={(e) => setTCode(e.target.value)} />
                  </div>
                </div>

                <div className="f-row c2">
                  <div className="field">
                    <label htmlFor="tp-desc">Deskripsi Singkat</label>
                    <input id="tp-desc" className="input" value={tDesc} onChange={(e) => setTDesc(e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="tp-target">Ringkasan Alur Rujukan</label>
                    <input id="tp-target" className="input" placeholder="Opsional: Ketum -> Dekan -> DKKA" value={tTarget} onChange={(e) => setTTarget(e.target.value)} />
                  </div>
                </div>

                <div className="field">
                  <label>Kategori Organisasi yang Diizinkan (kosongkan = semua kategori)</label>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {ALL_CATEGORIES.map((cat) => (
                      <label key={cat} className="checkrow" style={{ marginBottom: 0, padding: '6px 12px' }}>
                        <input type="checkbox" checked={tCategories.includes(cat)} onChange={() => toggleCat(cat)} />
                        <span style={{ color: 'var(--ink2)', fontWeight: 700 }}>{cat}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="tp-body">Paragraf Standar Redaksi Surat</label>
                  <textarea id="tp-body" className="input" rows={4} value={tBody} onChange={(e) => setTBody(e.target.value)} />
                  <div className="f-hint">
                    Placeholder: <span className="mono">{'{{nama_acara}}'}</span>, <span className="mono">{'{{asal_instansi}}'}</span>, <span className="mono">{'{{tertuju}}'}</span>, <span className="mono">{'{{hari}}'}</span>, <span className="mono">{'{{tanggal}}'}</span>, <span className="mono">{'{{tempat}}'}</span>.
                  </div>
                </div>

                <label className="checkrow" style={{ marginBottom: 14 }}>
                  <input type="checkbox" checked={tShowPengesahan} onChange={(e) => setTShowPengesahan(e.target.checked)} />
                  <div>
                    <b>Sertakan Lembar Pengesahan Resmi</b>
                    <span>Menyesuaikan format tabel borderless 4 kategori (HIMA / BEM / UKM / Komunitas).</span>
                  </div>
                </label>

                <div style={{ borderTop: '1px solid var(--line2)', paddingTop: 12, marginBottom: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <b style={{ fontSize: 13 }}>Pertanyaan Tambahan ({tQuestions.length})</b>
                    <button type="button" className="btn btn-sec btn-sm" onClick={addQuestion}>+ Pertanyaan</button>
                  </div>
                  {tQuestions.map((q, idx) => (
                    <div key={idx} style={{ display: 'flex', gap: 6, marginBottom: 6, alignItems: 'center' }}>
                      <input
                        className="input"
                        placeholder="Label pertanyaan (misal: Estimasi Dana)"
                        value={q.label}
                        onChange={(e) => setTQuestions((p) => p.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))}
                      />
                      <select
                        className="select"
                        style={{ width: 130 }}
                        value={q.type}
                        onChange={(e) => setTQuestions((p) => p.map((x, i) => (i === idx ? { ...x, type: e.target.value } : x)))}
                      >
                        <option value="text">Teks</option>
                        <option value="textarea">Paragraf</option>
                        <option value="number">Angka</option>
                        <option value="date">Tanggal</option>
                      </select>
                      <label style={{ fontSize: 12, whiteSpace: 'nowrap', display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                        <input
                          type="checkbox"
                          checked={Boolean(q.req)}
                          onChange={(e) => setTQuestions((p) => p.map((x, i) => (i === idx ? { ...x, req: e.target.checked ? 1 : 0 } : x)))}
                        />
                        Wajib
                      </label>
                      <button type="button" className="icon-btn" style={{ width: 32, height: 32, color: 'var(--err)' }} onClick={() => setTQuestions((p) => p.filter((_, i) => i !== idx))}>
                        <Icon name="trash" size={14} />
                      </button>
                    </div>
                  ))}
                </div>

                <div style={{ borderTop: '1px solid var(--line2)', paddingTop: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <b style={{ fontSize: 13 }}>Field Tambahan Surat ({tFields.length})</b>
                    <button type="button" className="btn btn-sec btn-sm" onClick={addField}>+ Field</button>
                  </div>
                  {tFields.map((f, idx) => (
                    <div key={idx} style={{ display: 'flex', gap: 6, marginBottom: 6, alignItems: 'center' }}>
                      <input
                        className="input"
                        placeholder="Nama field tambahan"
                        value={f.label}
                        onChange={(e) => setTFields((p) => p.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))}
                      />
                      <button type="button" className="icon-btn" style={{ width: 32, height: 32, color: 'var(--err)' }} onClick={() => setTFields((p) => p.filter((_, i) => i !== idx))}>
                        <Icon name="trash" size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
              <div className="m-foot">
                <button type="button" className="btn btn-sec" onClick={() => setModalOpen(false)}>Batal</button>
                <button type="submit" className="btn btn-pri">Simpan Template</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
};

export const TemplateDetailPage: React.FC = () => {
  const { id } = useParams();
  const { templates, orgs } = useApp();
  const tpl = templates.find((t) => t.slug === id);
  const sampleOrg = orgs[0];

  return (
    <AppShell
      title={tpl?.name || 'Detail Template'}
      crumbs={[{ label: 'Template Surat', to: '/template' }, { label: tpl?.code || 'Detail' }]}
    >
      {tpl ? (
        <div className="grid g2">
          <div className="card card-p">
            <h3 style={{ fontSize: 15, fontWeight: 800, marginBottom: 12 }}>Struktur Template [{tpl.code}]</h3>
            <div className="kv-row"><div className="kv-lbl">Nama</div><div className="kv-val"><b>{tpl.name}</b></div></div>
            <div className="kv-row"><div className="kv-lbl">Deskripsi</div><div className="kv-val">{tpl.desc || '—'}</div></div>
            <div className="kv-row"><div className="kv-lbl">Kategori Berlaku</div><div className="kv-val">{(tpl.allowedCategories || []).length ? tpl.allowedCategories!.join(', ') : 'Semua Kategori KBOM'}</div></div>
            <div className="kv-row"><div className="kv-lbl">Alur Rujukan</div><div className="kv-val">{tpl.target || 'Mengikuti konfigurasi Workflow organisasi'}</div></div>
            <div className="kv-row"><div className="kv-lbl">Status</div><div className="kv-val">{tpl.active ? 'Aktif' : 'Nonaktif'}</div></div>
            <div style={{ marginTop: 14 }}>
              <b>Pertanyaan Form Tambahan:</b>
              <ul style={{ margin: '6px 0 0 18px', fontSize: 13 }}>
                {tpl.questions.map((q, i) => (
                  <li key={i}>{q.label} ({q.type}{q.req ? ', wajib' : ''})</li>
                ))}
                {tpl.questions.length === 0 && <li style={{ color: 'var(--muted)' }}>Hanya menggunakan field standar kegiatan.</li>}
              </ul>
            </div>
          </div>

          <div className="card card-p pv-inline">
            <h3 style={{ fontSize: 15, fontWeight: 800, marginBottom: 10 }}>Pratinjau Layout Surat</h3>
            <PaperSheet
              previewMode
              org={sampleOrg}
              letter={{
                slug: 'SAMPLE',
                typeId: tpl.slug,
                orgName: sampleOrg?.name || '[Organisasi KBOM belum didaftarkan]',
                subject: `Pratinjau ${tpl.name}`,
                renderedBody: tpl.body,
                data: {
                  'Nama acara': '[Nama Kegiatan]',
                  'Tempat / Fasilitas': '[Lokasi Kegiatan]',
                  'Tanggal mulai': new Date().toISOString().slice(0, 10),
                  'Waktu mulai': '09.00',
                  'Waktu selesai': '12.00',
                  'Nama PIC': '[Nama PIC]',
                },
              }}
            />
          </div>
        </div>
      ) : (
        <div className="card card-p">Template tidak ditemukan.</div>
      )}
    </AppShell>
  );
};
