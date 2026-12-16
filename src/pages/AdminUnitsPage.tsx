import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../services/api';
import { useApp } from '../contexts/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { tr } from '../utils/i18n';
import { formatDateTime, statusBadgeClass } from '../utils/workflow';
import { AppShell } from '../layouts/AppShell';
import { Icon } from '../components/Icon';
import type { CampusOfficial, CampusUnit, FacilityItem, OfficialHandledLetter } from '../types/kometa';

const AUTHORITY_OPTIONS = [
  'Persetujuan Internal / Fakultas',
  'Persetujuan Kegiatan Mahasiswa',
  'Peminjaman Fasilitas Kampus',
  'Perizinan Dispen / Akademik',
  'Pengesahan BEM Universitas',
  'Pengesahan Akhir Universitas (DKKA)',
];

export const AdminUnitsPage: React.FC = () => {
  const { user } = useAuth();
  const { units, officials, lang, toast, refreshMaster } = useApp();
  const navigate = useNavigate();

  const isAdmin = user?.role === 'admin';
  const [tab, setTab] = useState<'units' | 'officials' | 'facilities'>('units');
  const [search, setSearch] = useState('');

  // Unit Create/Edit Modal
  const [unitModal, setUnitModal] = useState(false);
  const [editingUnit, setEditingUnit] = useState<CampusUnit | null>(null);
  const [uName, setUName] = useState('');
  const [uCode, setUCode] = useState('');
  const [uKind, setUKind] = useState('Fakultas');

  // Official Create/Edit Modal
  const [offModal, setOffModal] = useState(false);
  const [editingOff, setEditingOff] = useState<CampusOfficial | null>(null);
  const [oName, setOName] = useState('');
  const [oTitle, setOTitle] = useState('');
  const [oNip, setONip] = useState('');
  const [oEmail, setOEmail] = useState('');
  const [oUnitId, setOUnitId] = useState('');
  const [oTahap, setOTahap] = useState('tahap2');
  const [oAuthorities, setOAuthorities] = useState<string[]>([]);

  // Official Handled Letters Modal
  const [lettersOff, setLettersOff] = useState<CampusOfficial | null>(null);
  const [offLetters, setOffLetters] = useState<OfficialHandledLetter[]>([]);
  const [loadingOffLetters, setLoadingOffLetters] = useState(false);

  // Facilities tab state (includes inactive for Admin)
  const [allFacilities, setAllFacilities] = useState<FacilityItem[]>([]);
  const [facModal, setFacModal] = useState(false);
  const [editingFac, setEditingFac] = useState<FacilityItem | null>(null);
  const [fName, setFName] = useState('');
  const [fCode, setFCode] = useState('');

  const loadAllFacilities = () => {
    api.listFacilities(isAdmin).then(setAllFacilities).catch(() => {});
  };

  useEffect(() => {
    loadAllFacilities();
  }, [isAdmin]);

  // Unit handlers
  const openCreateUnit = () => {
    setEditingUnit(null);
    setUName('');
    setUCode('');
    setUKind('Fakultas');
    setUnitModal(true);
  };

  const openEditUnit = (u: CampusUnit) => {
    setEditingUnit(u);
    setUName(u.name);
    setUCode(u.code);
    setUKind(u.kind);
    setUnitModal(true);
  };

  const saveUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingUnit) {
        await api.updateUnit(editingUnit.slug, {
          name: uName.trim(),
          code: uCode.trim().toUpperCase(),
          kind: uKind.trim(),
        });
        toast('Unit / Fakultas diperbarui', 'ok');
      } else {
        await api.createUnit({
          slug: `unit-${uCode.toLowerCase().replace(/[^a-z0-9]/g, '') || Date.now()}`,
          name: uName.trim(),
          code: uCode.trim().toUpperCase(),
          kind: uKind.trim(),
        });
        toast('Unit / Fakultas ditambahkan', 'ok');
      }
      setUnitModal(false);
      await refreshMaster();
    } catch (err) {
      toast('Gagal menyimpan unit', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  const toggleUnitActive = async (u: CampusUnit) => {
    try {
      await api.updateUnit(u.slug, { is_active: !u.is_active });
      await refreshMaster();
      toast(u.is_active ? 'Unit dinonaktifkan' : 'Unit diaktifkan', 'ok');
    } catch (err) {
      toast('Gagal mengubah status unit', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  const deleteUnit = async (u: CampusUnit) => {
    try {
      await api.deleteUnit(u.slug);
      await refreshMaster();
      toast('Unit dihapus permanen', 'ok');
    } catch (err) {
      toast('Tidak dapat menghapus unit', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  // Official handlers
  const openCreateOfficial = () => {
    setEditingOff(null);
    setOName('');
    setOTitle('');
    setONip('');
    setOEmail('');
    setOUnitId(units[0]?.slug || '');
    setOTahap('tahap2');
    setOAuthorities([]);
    setOffModal(true);
  };

  const openEditOfficial = (o: CampusOfficial) => {
    setEditingOff(o);
    setOName(o.name);
    setOTitle(o.title);
    setONip(o.nip);
    setOEmail(o.email || '');
    setOUnitId(o.unitId || '');
    setOTahap(o.tahap || 'tahap2');
    setOAuthorities(o.authorities || []);
    setOffModal(true);
  };

  const toggleAuthority = (auth: string) => {
    setOAuthorities((prev) => (prev.includes(auth) ? prev.filter((a) => a !== auth) : [...prev, auth]));
  };

  const saveOfficial = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        name: oName.trim(),
        title: oTitle.trim(),
        nip: oNip.trim(),
        email: oEmail.trim().toLowerCase(),
        unitId: oUnitId || null,
        tahap: oTahap,
        authorities: oAuthorities,
      };
      if (editingOff) {
        await api.updateOfficial(editingOff.slug, payload);
        toast('Data pejabat diperbarui', 'ok');
      } else {
        await api.createOfficial({
          slug: `of-${Date.now().toString(36)}`,
          ...payload,
        });
        toast('Pejabat kampus ditambahkan', 'ok');
      }
      setOffModal(false);
      await refreshMaster();
    } catch (err) {
      toast('Gagal menyimpan pejabat', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  const toggleOfficialActive = async (o: CampusOfficial) => {
    try {
      await api.updateOfficial(o.slug, { is_active: !o.is_active });
      await refreshMaster();
      toast(o.is_active ? 'Pejabat dinonaktifkan' : 'Pejabat diaktifkan', 'ok');
    } catch (err) {
      toast('Gagal mengubah status pejabat', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  const deleteOfficial = async (o: CampusOfficial) => {
    try {
      await api.deleteOfficial(o.slug);
      await refreshMaster();
      toast('Pejabat dihapus permanen', 'ok');
    } catch (err) {
      toast('Tidak dapat menghapus pejabat', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  const openOfficialLetters = async (o: CampusOfficial) => {
    setLettersOff(o);
    setOffLetters([]);
    setLoadingOffLetters(true);
    try {
      const rows = await api.getOfficialLetters(o.slug);
      setOffLetters(rows);
    } catch (err) {
      toast('Gagal memuat surat pejabat', 'err', err instanceof Error ? err.message : undefined);
    } finally {
      setLoadingOffLetters(false);
    }
  };

  // Facility handlers
  const openCreateFac = () => {
    setEditingFac(null);
    setFName('');
    setFCode('');
    setFacModal(true);
  };

  const openEditFac = (f: FacilityItem) => {
    setEditingFac(f);
    setFName(f.name);
    setFCode(f.code);
    setFacModal(true);
  };

  const saveFacility = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingFac) {
        await api.updateFacility(editingFac.id, { name: fName.trim(), code: fCode.trim().toUpperCase() });
        toast('Fasilitas diperbarui', 'ok');
      } else {
        await api.createFacility({ name: fName.trim(), code: fCode.trim().toUpperCase() });
        toast('Fasilitas kampus ditambahkan', 'ok');
      }
      setFacModal(false);
      loadAllFacilities();
      await refreshMaster();
    } catch (err) {
      toast('Gagal menyimpan fasilitas', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  const toggleFacilityActive = async (f: FacilityItem) => {
    try {
      await api.updateFacility(f.id, { is_active: !f.is_active });
      loadAllFacilities();
      await refreshMaster();
      toast(f.is_active ? 'Fasilitas dinonaktifkan' : 'Fasilitas diaktifkan', 'ok');
    } catch (err) {
      toast('Gagal mengubah status fasilitas', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  const deleteFacility = async (f: FacilityItem) => {
    try {
      await api.deleteFacility(f.id);
      loadAllFacilities();
      await refreshMaster();
      toast('Fasilitas dihapus permanen', 'ok');
    } catch (err) {
      toast('Tidak dapat menghapus fasilitas', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  const q = search.trim().toLowerCase();
  const filteredUnits = units.filter((u) => `${u.name} ${u.code} ${u.kind}`.toLowerCase().includes(q));
  const filteredOfficials = officials.filter((o) =>
    `${o.name} ${o.title} ${o.unit} ${o.nip} ${o.email || ''}`.toLowerCase().includes(q)
  );
  const filteredFacilities = allFacilities.filter((f) => `${f.name} ${f.code}`.toLowerCase().includes(q));

  return (
    <AppShell
      title={tr(lang, 'nav.unit')}
      actions={
        isAdmin ? (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sec btn-sm" onClick={openCreateUnit}>
              <Icon name="add" size={14} /> Unit / Fakultas Baru
            </button>
            <button type="button" className="btn btn-sec btn-sm" onClick={openCreateOfficial}>
              <Icon name="add" size={14} /> Pejabat Baru
            </button>
            <button type="button" className="btn btn-pri btn-sm" onClick={openCreateFac}>
              <Icon name="add" size={14} /> Fasilitas Baru
            </button>
          </div>
        ) : undefined
      }
    >
      <div className="tabs">
        <button type="button" className={`tab${tab === 'units' ? ' on' : ''}`} onClick={() => setTab('units')}>
          Fakultas &amp; Unit Kampus ({units.length})
        </button>
        <button type="button" className={`tab${tab === 'officials' ? ' on' : ''}`} onClick={() => setTab('officials')}>
          Pejabat Penyetuju ({officials.length})
        </button>
        <button type="button" className={`tab${tab === 'facilities' ? ' on' : ''}`} onClick={() => setTab('facilities')}>
          Fasilitas Kampus ({allFacilities.length})
        </button>
      </div>

      <div className="toolbar">
        <div className="searchbox">
          <Icon name="search" size={16} />
          <input
            type="search"
            className="input"
            placeholder="Cari unit, pejabat, atau fasilitas..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {tab === 'units' && (
        filteredUnits.length === 0 ? (
          <div className="card card-p empty">
            <div className="eic"><Icon name="building" size={22} /></div>
            <b>Belum ada Fakultas atau Unit Kampus</b>
            <p>Daftarkan fakultas, program studi, atau direktorat universitas untuk menjadi unit afiliasi pejabat dan organisasi.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Nama Unit / Fakultas</th>
                  <th>Kode</th>
                  <th>Jenis</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {filteredUnits.map((u) => {
                  const count = officials.filter((o) => o.unitId === u.slug).length;
                  return (
                    <tr key={u.slug} className="rowlink" onClick={() => navigate(`/unit/${u.slug}`)}>
                      <td>
                        <b>{u.name}</b>
                        <div className="t-sub">{count} pejabat terdaftar</div>
                      </td>
                      <td className="mono">{u.code}</td>
                      <td>{u.kind}</td>
                      <td>
                        <span className={`badge ${u.is_active ? 'b-ok' : 'b-err'}`}>
                          {u.is_active ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                        <div style={{ display: 'inline-flex', gap: 6 }}>
                          {isAdmin && (
                            <>
                              <button type="button" className="btn btn-sec btn-sm" onClick={() => openEditUnit(u)}>
                                Edit
                              </button>
                              <button type="button" className="btn btn-sec btn-sm" onClick={() => toggleUnitActive(u)}>
                                {u.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                              </button>
                              <button type="button" className="btn btn-dan btn-sm" onClick={() => deleteUnit(u)}>
                                Hapus
                              </button>
                            </>
                          )}
                          <Link to={`/unit/${u.slug}`} className="btn btn-pri btn-sm" style={{ textDecoration: 'none' }}>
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
        )
      )}

      {tab === 'officials' && (
        filteredOfficials.length === 0 ? (
          <div className="card card-p empty">
            <div className="eic"><Icon name="userCheck" size={22} /></div>
            <b>Belum ada Pejabat Penyetuju Kampus</b>
            <p>Daftarkan pejabat struktural (Dekan, Kaprodi, DKKA, Presiden/Wapres BEM U, dll.) agar dapat disusun ke dalam Alur Persetujuan.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Nama &amp; Email Pejabat</th>
                  <th>Jabatan &amp; Kewenangan</th>
                  <th>Unit</th>
                  <th>NIP / NIM</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {filteredOfficials.map((o) => (
                  <tr key={o.slug}>
                    <td>
                      <b>{o.name}</b>
                      {o.email && <div className="t-sub mono">{o.email}</div>}
                    </td>
                    <td>
                      <div>{o.title}</div>
                      {(o.authorities || []).length > 0 && (
                        <div className="t-sub">{o.authorities!.join(' · ')}</div>
                      )}
                    </td>
                    <td>{o.unit || '—'}</td>
                    <td className="mono">{o.nip || '—'}</td>
                    <td>
                      <span className={`badge ${o.is_active ? 'b-ok' : 'b-err'}`}>
                        {o.is_active ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        <button type="button" className="btn btn-sec btn-sm" onClick={() => openOfficialLetters(o)}>
                          Surat Ditangani
                        </button>
                        {isAdmin && (
                          <>
                            <button type="button" className="btn btn-sec btn-sm" onClick={() => openEditOfficial(o)}>
                              Edit
                            </button>
                            <button type="button" className="btn btn-sec btn-sm" onClick={() => toggleOfficialActive(o)}>
                              {o.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                            </button>
                            <button type="button" className="btn btn-dan btn-sm" onClick={() => deleteOfficial(o)}>
                              Hapus
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {tab === 'facilities' && (
        filteredFacilities.length === 0 ? (
          <div className="card card-p empty">
            <div className="eic"><Icon name="calendar" size={22} /></div>
            <b>Belum ada Fasilitas Kampus terdaftar</b>
            <p>Daftarkan ruangan/fasilitas (misalnya Aula, Auditorium, Lapangan, Ruang Seminar) untuk pilihan peminjaman di wizard Buat Surat.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Nama Fasilitas</th>
                  <th>Kode</th>
                  <th>Status</th>
                  {isAdmin && <th style={{ textAlign: 'right' }}>Aksi</th>}
                </tr>
              </thead>
              <tbody>
                {filteredFacilities.map((f) => (
                  <tr key={f.id}>
                    <td><b>{f.name}</b></td>
                    <td className="mono">{f.code || '—'}</td>
                    <td>
                      <span className={`badge ${f.is_active ? 'b-ok' : 'b-err'}`}>
                        {f.is_active ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </td>
                    {isAdmin && (
                      <td style={{ textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', gap: 6 }}>
                          <button type="button" className="btn btn-sec btn-sm" onClick={() => openEditFac(f)}>
                            Edit
                          </button>
                          <button type="button" className="btn btn-sec btn-sm" onClick={() => toggleFacilityActive(f)}>
                            {f.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                          </button>
                          <button type="button" className="btn btn-dan btn-sm" onClick={() => deleteFacility(f)}>
                            Hapus
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {/* UNIT MODAL */}
      {unitModal && (
        <div className="mback" role="dialog" aria-modal="true" aria-label={editingUnit ? 'Edit Unit' : 'Tambah Unit'}>
          <div className="modal">
            <div className="m-head">
              <h3>{editingUnit ? 'Edit Unit / Fakultas' : 'Tambah Unit / Fakultas Kampus'}</h3>
              <button type="button" className="icon-btn" style={{ width: 32, height: 32 }} onClick={() => setUnitModal(false)}>
                <Icon name="close" size={16} />
              </button>
            </div>
            <form onSubmit={saveUnit}>
              <div className="m-body">
                <div className="field">
                  <label htmlFor="un-name">Nama Unit / Fakultas <span className="req">*</span></label>
                  <input id="un-name" className="input" required value={uName} onChange={(e) => setUName(e.target.value)} />
                </div>
                <div className="f-row c2">
                  <div className="field">
                    <label htmlFor="un-code">Kode Singkat <span className="req">*</span></label>
                    <input id="un-code" className="input mono" required value={uCode} onChange={(e) => setUCode(e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="un-kind">Jenis Unit</label>
                    <select id="un-kind" className="select" value={uKind} onChange={(e) => setUKind(e.target.value)}>
                      <option value="Fakultas">Fakultas</option>
                      <option value="Program Studi">Program Studi</option>
                      <option value="Direktorat">Direktorat</option>
                      <option value="Organisasi Universitas">Organisasi Universitas</option>
                      <option value="Unit Lainnya">Unit Lainnya</option>
                    </select>
                  </div>
                </div>
              </div>
              <div className="m-foot">
                <button type="button" className="btn btn-sec" onClick={() => setUnitModal(false)}>Batal</button>
                <button type="submit" className="btn btn-pri">Simpan</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* OFFICIAL MODAL */}
      {offModal && (
        <div className="mback" role="dialog" aria-modal="true" aria-label={editingOff ? 'Edit Pejabat' : 'Tambah Pejabat'}>
          <div className="modal wide">
            <div className="m-head">
              <h3>{editingOff ? 'Edit Data Pejabat' : 'Tambah Pejabat Kampus'}</h3>
              <button type="button" className="icon-btn" style={{ width: 32, height: 32 }} onClick={() => setOffModal(false)}>
                <Icon name="close" size={16} />
              </button>
            </div>
            <form onSubmit={saveOfficial}>
              <div className="m-body">
                <div className="f-row c2">
                  <div className="field">
                    <label htmlFor="of-name">Nama &amp; Gelar <span className="req">*</span></label>
                    <input id="of-name" className="input" required value={oName} onChange={(e) => setOName(e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="of-title">Jabatan Resmi <span className="req">*</span></label>
                    <input id="of-title" className="input" required placeholder="Contoh: Dekan FTI / Direktur DKKA" value={oTitle} onChange={(e) => setOTitle(e.target.value)} />
                  </div>
                </div>
                <div className="f-row c2">
                  <div className="field">
                    <label htmlFor="of-nip">NIP / NIM</label>
                    <input id="of-nip" className="input mono" value={oNip} onChange={(e) => setONip(e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="of-email">Email Pejabat</label>
                    <input id="of-email" type="email" className="input" placeholder="pejabat@budiluhur.ac.id" value={oEmail} onChange={(e) => setOEmail(e.target.value)} />
                  </div>
                </div>
                <div className="f-row c2">
                  <div className="field">
                    <label htmlFor="of-unit">Fakultas / Unit Kampus</label>
                    <select id="of-unit" className="select" value={oUnitId} onChange={(e) => setOUnitId(e.target.value)}>
                      <option value="">-- Tidak terikat unit --</option>
                      {units.map((u) => (
                        <option key={u.slug} value={u.slug}>{u.name} ({u.code})</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="of-tahap">Tahap Penyetujuan Default</label>
                    <select id="of-tahap" className="select" value={oTahap} onChange={(e) => setOTahap(e.target.value)}>
                      <option value="tahap2">Tahap II (Pejabat Kampus)</option>
                      <option value="internal">Tahap I (Internal / BEM)</option>
                      <option value="final">Pengesahan Akhir</option>
                    </select>
                  </div>
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Kewenangan Persetujuan (Multi-pilihan)</label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6 }}>
                    {AUTHORITY_OPTIONS.map((auth) => (
                      <label key={auth} className="checkrow" style={{ marginBottom: 0, padding: '8px 10px' }}>
                        <input
                          type="checkbox"
                          checked={oAuthorities.includes(auth)}
                          onChange={() => toggleAuthority(auth)}
                        />
                        <span style={{ fontSize: 12.5, color: 'var(--ink2)' }}>{auth}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
              <div className="m-foot">
                <button type="button" className="btn btn-sec" onClick={() => setOffModal(false)}>Batal</button>
                <button type="submit" className="btn btn-pri">Simpan</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* OFFICIAL HANDLED LETTERS MODAL */}
      {lettersOff && (
        <div className="mback" role="dialog" aria-modal="true" aria-label="Surat Ditangani Pejabat">
          <div className="modal wide">
            <div className="m-head">
              <h3>Daftar Surat Ditangani — {lettersOff.name}</h3>
              <button type="button" className="icon-btn" style={{ width: 32, height: 32 }} onClick={() => setLettersOff(null)}>
                <Icon name="close" size={16} />
              </button>
            </div>
            <div className="m-body">
              {loadingOffLetters ? (
                <p>Memuat daftar surat dari database...</p>
              ) : offLetters.length === 0 ? (
                <div className="empty">Belum ada surat yang ditujukan kepada atau ditangani oleh pejabat ini.</div>
              ) : (
                <div style={{ display: 'grid', gap: 8 }}>
                  {offLetters.map((l) => (
                    <Link
                      key={l.id}
                      to={`/surat/${l.id}`}
                      onClick={() => setLettersOff(null)}
                      className="cal-ev-card"
                      style={{ textDecoration: 'none', marginBottom: 0 }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <span className="mono" style={{ fontSize: 12, color: 'var(--muted)' }}>{l.nomor || 'Draft'}</span>
                        <span className={`badge ${statusBadgeClass(l.status)}`} style={{ fontSize: 11, padding: '2px 8px' }}>
                          {tr(lang, `st.${l.status}`)}
                        </span>
                      </div>
                      <div className="cal-ev-title">{l.subject}</div>
                      <div className="cal-ev-meta">{l.orgName} · {l.templateName} · {formatDateTime(l.createdAt, lang)}</div>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* FACILITY MODAL */}
      {facModal && (
        <div className="mback" role="dialog" aria-modal="true" aria-label={editingFac ? 'Edit Fasilitas' : 'Tambah Fasilitas'}>
          <div className="modal">
            <div className="m-head">
              <h3>{editingFac ? 'Edit Fasilitas Kampus' : 'Tambah Fasilitas Kampus'}</h3>
              <button type="button" className="icon-btn" style={{ width: 32, height: 32 }} onClick={() => setFacModal(false)}>
                <Icon name="close" size={16} />
              </button>
            </div>
            <form onSubmit={saveFacility}>
              <div className="m-body">
                <div className="field">
                  <label htmlFor="fc-name">Nama Fasilitas / Ruangan <span className="req">*</span></label>
                  <input id="fc-name" className="input" required placeholder="Contoh: Auditorium Utama / Ruang Teater" value={fName} onChange={(e) => setFName(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="fc-code">Kode Singkat</label>
                  <input id="fc-code" className="input mono" placeholder="Contoh: AUD" value={fCode} onChange={(e) => setFCode(e.target.value)} />
                </div>
              </div>
              <div className="m-foot">
                <button type="button" className="btn btn-sec" onClick={() => setFacModal(false)}>Batal</button>
                <button type="submit" className="btn btn-pri">Simpan</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
};

export const UnitDetailPage: React.FC = () => {
  const { id } = useParams();
  const { units, officials, orgs } = useApp();
  const unit = units.find((u) => u.slug === id);
  const unitOfficials = officials.filter((o) => o.unitId === id);
  const unitOrgs = orgs.filter((o) => o.facultyUnitId === id);

  return (
    <AppShell
      title={unit?.name || 'Detail Unit'}
      crumbs={[{ label: 'Unit Kampus', to: '/unit' }, { label: unit?.code || 'Detail' }]}
    >
      {unit ? (
        <div className="grid g2">
          <div className="card card-p">
            <h3 style={{ fontSize: 15, fontWeight: 800, marginBottom: 12 }}>Pejabat pada Unit ({unitOfficials.length})</h3>
            {unitOfficials.map((o) => (
              <div className="kv-row" key={o.slug}>
                <div className="kv-lbl">{o.title}</div>
                <div className="kv-val">
                  <b>{o.name}</b> <span className="mono" style={{ fontSize: 12, color: 'var(--muted)' }}>({o.nip || '—'})</span>
                </div>
              </div>
            ))}
            {unitOfficials.length === 0 && <p style={{ color: 'var(--muted)' }}>Belum ada pejabat terdaftar pada unit ini.</p>}
          </div>

          <div className="card card-p">
            <h3 style={{ fontSize: 15, fontWeight: 800, marginBottom: 12 }}>Organisasi di Bawah Unit ({unitOrgs.length})</h3>
            {unitOrgs.map((o) => (
              <div className="kv-row" key={o.slug}>
                <div className="kv-lbl">{o.category}</div>
                <div className="kv-val">
                  <Link to={`/kbom/${o.slug}`}><b>{o.name}</b></Link>
                </div>
              </div>
            ))}
            {unitOrgs.length === 0 && <p style={{ color: 'var(--muted)' }}>Tidak ada organisasi fakultas khusus di unit ini.</p>}
          </div>
        </div>
      ) : (
        <div className="card card-p">Unit kampus tidak ditemukan.</div>
      )}
    </AppShell>
  );
};
