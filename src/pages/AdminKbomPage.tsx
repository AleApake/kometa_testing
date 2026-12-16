import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, resolveMediaSrc } from '../services/api';
import { useApp } from '../contexts/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { tr } from '../utils/i18n';
import { formatDateTime, statusBadgeClass } from '../utils/workflow';
import { AppShell } from '../layouts/AppShell';
import { Icon } from '../components/Icon';
import type { Letter, OrgCategory, Organization, OrganizationMember, OrgScope } from '../types/kometa';

export const AdminKbomPage: React.FC = () => {
  const { user } = useAuth();
  const { orgs, units, lang, toast, refreshMaster } = useApp();
  const navigate = useNavigate();

  const isAdmin = user?.role === 'admin';
  const [catFilter, setCatFilter] = useState<'all' | OrgCategory>('all');
  const [search, setSearch] = useState('');

  const [orgModal, setOrgModal] = useState(false);
  const [editingOrg, setEditingOrg] = useState<Organization | null>(null);
  const [oName, setOName] = useState('');
  const [oShort, setOShort] = useState('');
  const [oCode, setOCode] = useState('001');
  const [oCategory, setOCategory] = useState<OrgCategory>('HIMA');
  const [oScope, setOScope] = useState<OrgScope>('ORM');
  const [oFacultyId, setOFacultyId] = useState('');
  const [oPeriode, setOPeriode] = useState('2025/2026');
  const [oEmail, setOEmail] = useState('');
  const [oAddress, setOAddress] = useState('');
  const [oPhone, setOPhone] = useState('');

  const openCreateOrg = () => {
    setEditingOrg(null);
    setOName('');
    setOShort('');
    setOCode(String(orgs.length + 1).padStart(3, '0'));
    setOCategory('HIMA');
    setOScope('ORM');
    setOFacultyId(units[0]?.slug || '');
    setOPeriode('2025/2026');
    setOEmail('');
    setOAddress('');
    setOPhone('');
    setOrgModal(true);
  };

  const openEditOrg = (o: Organization) => {
    setEditingOrg(o);
    setOName(o.name);
    setOShort(o.short);
    setOCode(o.code);
    setOCategory(o.category);
    setOScope(o.orgScope || (o.category === 'UKM' ? 'UKM' : 'ORM'));
    setOFacultyId(o.facultyUnitId || '');
    setOPeriode(o.periodeKepengurusan || '');
    setOEmail(o.email || '');
    setOAddress(o.address || '');
    setOPhone(o.phone || '');
    setOrgModal(true);
  };

  const saveOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        name: oName.trim(),
        short: oShort.trim(),
        code: oCode.trim(),
        category: oCategory,
        orgScope: oScope,
        facultyUnitId: oFacultyId || null,
        periodeKepengurusan: oPeriode.trim(),
        email: oEmail.trim(),
        address: oAddress.trim(),
        phone: oPhone.trim(),
      };
      if (editingOrg) {
        await api.updateOrganization(editingOrg.slug, payload);
        toast('Data organisasi diperbarui', 'ok');
      } else {
        await api.createOrganization({
          slug: `org-${oShort.toLowerCase().replace(/[^a-z0-9]/g, '') || Date.now()}`,
          ...payload,
        });
        toast('Organisasi KBOM ditambahkan', 'ok');
      }
      setOrgModal(false);
      await refreshMaster();
    } catch (err) {
      toast('Gagal menyimpan organisasi', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  const toggleOrgActive = async (o: Organization) => {
    try {
      await api.updateOrganization(o.slug, { is_active: !o.is_active });
      await refreshMaster();
      toast(o.is_active ? 'Organisasi dinonaktifkan' : 'Organisasi diaktifkan', 'ok');
    } catch (err) {
      toast('Gagal mengubah status organisasi', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  const deleteOrg = async (o: Organization) => {
    try {
      await api.deleteOrganization(o.slug);
      await refreshMaster();
      toast('Organisasi dihapus permanen', 'ok');
    } catch (err) {
      toast('Tidak dapat menghapus organisasi', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  const filtered = orgs.filter((o) => {
    if (catFilter !== 'all' && o.category !== catFilter) return false;
    if (search.trim() && !`${o.name} ${o.short} ${o.code}`.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  return (
    <AppShell
      title={tr(lang, 'nav.kbom')}
      actions={
        isAdmin ? (
          <button type="button" className="btn btn-pri btn-sm" onClick={openCreateOrg}>
            <Icon name="add" size={15} /> Tambah Organisasi KBOM
          </button>
        ) : undefined
      }
    >
      <div className="toolbar">
        <div className="searchbox">
          <Icon name="search" size={16} />
          <input
            type="search"
            className="input"
            placeholder="Cari organisasi KBOM..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select className="select" value={catFilter} onChange={(e) => setCatFilter(e.target.value as 'all' | OrgCategory)}>
          <option value="all">Semua Kategori</option>
          <option value="HIMA">Himpunan Mahasiswa (HIMA)</option>
          <option value="BEM">BEM Fakultas</option>
          <option value="UKM">Unit Kegiatan Mahasiswa (UKM)</option>
          <option value="Komunitas">Komunitas Mahasiswa</option>
        </select>
      </div>

      {filtered.length === 0 ? (
        <div className="card card-p empty">
          <div className="eic"><Icon name="clipboard" size={22} /></div>
          <b>Belum ada Organisasi KBOM terdaftar</b>
          <p>Administrator dapat menambahkan Himpunan Mahasiswa, BEM Fakultas, UKM, maupun Komunitas untuk memulai korespondensi.</p>
        </div>
      ) : (
        <div className="grid g2">
          {filtered.map((o) => (
            <div
              key={o.slug}
              className="type-card"
              style={{ flexDirection: 'column', gap: 12, cursor: 'default' }}
            >
              <div
                style={{ display: 'flex', gap: 14, alignItems: 'flex-start', width: '100%', cursor: 'pointer' }}
                onClick={() => navigate(`/kbom/${o.slug}`)}
              >
                <span className="logo-prev" style={{ width: 48, height: 48, fontSize: 12 }}>
                  {resolveMediaSrc(o.logoUrl) ? <img src={resolveMediaSrc(o.logoUrl)!} alt={o.short} /> : o.short}
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <b>{o.name}</b>
                    <div style={{ display: 'inline-flex', gap: 6 }}>
                      <span className="badge b-info" style={{ fontSize: 11, padding: '2px 8px' }}>{o.category}</span>
                      <span className={`badge ${o.is_active ? 'b-ok' : 'b-err'}`} style={{ fontSize: 11, padding: '2px 8px' }}>
                        {o.is_active ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </div>
                  </div>
                  <p>
                    {o.email || 'Belum ada email'} · Kode <span className="mono">{o.orgScope || 'ORM'}/{o.code}</span>
                    {o.periodeKepengurusan ? ` · Periode ${o.periodeKepengurusan}` : ''}
                  </p>
                  <span className="tcode">{o.members.length} Pengurus &amp; Anggota terdaftar</span>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', width: '100%', borderTop: '1px solid var(--line2)', paddingTop: 10 }}>
                {isAdmin && (
                  <>
                    <button type="button" className="btn btn-sec btn-sm" onClick={() => openEditOrg(o)}>
                      Edit
                    </button>
                    <button type="button" className="btn btn-sec btn-sm" onClick={() => toggleOrgActive(o)}>
                      {o.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                    </button>
                    <button type="button" className="btn btn-dan btn-sm" onClick={() => deleteOrg(o)}>
                      Hapus
                    </button>
                  </>
                )}
                <Link to={`/kbom/${o.slug}`} className="btn btn-pri btn-sm" style={{ textDecoration: 'none' }}>
                  Kelola Anggota &rarr;
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}

      {orgModal && (
        <div className="mback" role="dialog" aria-modal="true" aria-label={editingOrg ? 'Edit Organisasi' : 'Tambah Organisasi'}>
          <div className="modal wide">
            <div className="m-head">
              <h3>{editingOrg ? `Edit Organisasi — ${editingOrg.short}` : 'Tambah Organisasi KBOM Baru'}</h3>
              <button type="button" className="icon-btn" style={{ width: 32, height: 32 }} onClick={() => setOrgModal(false)}>
                <Icon name="close" size={16} />
              </button>
            </div>
            <form onSubmit={saveOrg}>
              <div className="m-body">
                <div className="f-row c2">
                  <div className="field">
                    <label htmlFor="og-name">Nama Lengkap Organisasi <span className="req">*</span></label>
                    <input id="og-name" className="input" required placeholder="Contoh: Himpunan Mahasiswa Teknik Informatika" value={oName} onChange={(e) => setOName(e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="og-short">Singkatan Resmi <span className="req">*</span></label>
                    <input id="og-short" className="input" required placeholder="Contoh: HIMATIF" value={oShort} onChange={(e) => setOShort(e.target.value)} />
                  </div>
                </div>

                <div className="f-row c3">
                  <div className="field">
                    <label htmlFor="og-cat">Kategori Organisasi</label>
                    <select
                      id="og-cat"
                      className="select"
                      value={oCategory}
                      onChange={(e) => {
                        const c = e.target.value as OrgCategory;
                        setOCategory(c);
                        setOScope(c === 'UKM' ? 'UKM' : 'ORM');
                      }}
                    >
                      <option value="HIMA">Himpunan Mahasiswa (HIMA)</option>
                      <option value="BEM">BEM Fakultas</option>
                      <option value="UKM">Unit Kegiatan Mahasiswa (UKM)</option>
                      <option value="Komunitas">Komunitas Mahasiswa</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="og-scope">Scope Penomoran Surat</label>
                    <select id="og-scope" className="select" value={oScope} onChange={(e) => setOScope(e.target.value as OrgScope)}>
                      <option value="ORM">ORM (HIMA / BEM / Komunitas)</option>
                      <option value="UKM">UKM (Unit Kegiatan Mahasiswa)</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="og-code">Kode Urut Organisasi</label>
                    <input id="og-code" className="input mono" required placeholder="002" value={oCode} onChange={(e) => setOCode(e.target.value)} />
                  </div>
                </div>

                <div className="f-row c2">
                  <div className="field">
                    <label htmlFor="og-fac">Fakultas / Unit Induk</label>
                    <select id="og-fac" className="select" value={oFacultyId} onChange={(e) => setOFacultyId(e.target.value)}>
                      <option value="">-- Tingkat Universitas / Tidak terikat --</option>
                      {units.map((u) => (
                        <option key={u.slug} value={u.slug}>{u.name} ({u.code})</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="og-per">Periode Kepengurusan</label>
                    <input id="og-per" className="input" placeholder="Contoh: 2025/2026" value={oPeriode} onChange={(e) => setOPeriode(e.target.value)} />
                  </div>
                </div>

                <div className="f-row c2">
                  <div className="field">
                    <label htmlFor="og-email">Email Resmi Organisasi</label>
                    <input id="og-email" type="email" className="input" value={oEmail} onChange={(e) => setOEmail(e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="og-phone">Telepon / Narahubung</label>
                    <input id="og-phone" className="input" value={oPhone} onChange={(e) => setOPhone(e.target.value)} />
                  </div>
                </div>

                <div className="field" style={{ marginBottom: 0 }}>
                  <label htmlFor="og-addr">Alamat Sekretariat (Kop Surat)</label>
                  <input id="og-addr" className="input" value={oAddress} onChange={(e) => setOAddress(e.target.value)} />
                </div>
              </div>
              <div className="m-foot">
                <button type="button" className="btn btn-sec" onClick={() => setOrgModal(false)}>Batal</button>
                <button type="submit" className="btn btn-pri">Simpan Organisasi</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
};

export const KbomDetailPage: React.FC = () => {
  const { id } = useParams();
  const { user } = useAuth();
  const { orgs, lang, refreshMaster, toast } = useApp();
  const navigate = useNavigate();

  const org = orgs.find((o) => o.slug === id);
  const isAdmin = user?.role === 'admin';
  const canEdit =
    !!org &&
    (isAdmin || (user?.role === 'kbom' && user?.org_id === org.slug && user?.kbom_role === 'ketua'));

  const [letters, setLetters] = useState<Letter[]>([]);
  const [mModal, setMModal] = useState(false);
  const [editingMember, setEditingMember] = useState<OrganizationMember | null>(null);
  const [mName, setMName] = useState('');
  const [mRole, setMRole] = useState('Anggota');
  const [mNim, setMNim] = useState('');
  const [mPhone, setMPhone] = useState('');
  const [mEmail, setMEmail] = useState('');

  useEffect(() => {
    if (org) {
      api.listLetters({ org: org.slug }).then(setLetters).catch(() => {});
    }
  }, [org?.slug]);

  const openAddMember = () => {
    setEditingMember(null);
    setMName('');
    setMRole('Anggota');
    setMNim('');
    setMPhone('');
    setMEmail('');
    setMModal(true);
  };

  const openEditMember = (m: OrganizationMember) => {
    setEditingMember(m);
    setMName(m.name);
    setMRole(m.role);
    setMNim(m.nim);
    setMPhone(m.phone || '');
    setMEmail(m.email || '');
    setMModal(true);
  };

  const saveMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!org) return;
    try {
      const payload = {
        name: mName.trim(),
        role: mRole.trim(),
        nim: mNim.trim(),
        phone: mPhone.trim(),
        email: mEmail.trim(),
      };
      if (editingMember) {
        await api.updateMember(org.slug, editingMember.id, payload);
        toast('Data anggota diperbarui', 'ok');
      } else {
        await api.addMember(org.slug, payload);
        toast('Anggota organisasi ditambahkan', 'ok');
      }
      setMModal(false);
      await refreshMaster();
    } catch (err) {
      toast('Gagal menyimpan anggota', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  const removeMember = async (memberId: number) => {
    if (!org) return;
    try {
      await api.deleteMember(org.slug, memberId);
      await refreshMaster();
      toast('Anggota dihapus', 'ok');
    } catch (err) {
      toast('Gagal menghapus anggota', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <AppShell
      title={org?.name || 'Detail Organisasi'}
      crumbs={[{ label: 'KBOM', to: '/kbom' }, { label: org?.short || 'Detail' }]}
      actions={
        canEdit ? (
          <button type="button" className="btn btn-pri btn-sm" onClick={openAddMember}>
            <Icon name="add" size={14} /> Tambah Anggota
          </button>
        ) : undefined
      }
    >
      {org ? (
        <>
          <div className="card card-p" style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
              <div className="logo-prev">
                {resolveMediaSrc(org.logoUrl) ? <img src={resolveMediaSrc(org.logoUrl)!} alt={org.short} /> : org.short}
              </div>
              <div style={{ flex: 1 }}>
                <h3 style={{ fontSize: 17, fontWeight: 800 }}>{org.name}</h3>
                <div style={{ fontSize: 13, color: 'var(--muted)' }}>
                  Kategori: <b>{org.category}</b> · Format Nomor: <span className="mono">{org.orgScope || 'ORM'}/{org.code}</span>
                  {org.periodeKepengurusan ? ` · Periode ${org.periodeKepengurusan}` : ''}
                  {org.email ? ` · ${org.email}` : ''}
                </div>
                {org.address && <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 2 }}>{org.address}</div>}
              </div>
            </div>
          </div>

          <div className="table-wrap" style={{ marginBottom: 18 }}>
            <table className="tbl">
              <thead>
                <tr>
                  <th>Nama Anggota</th>
                  <th>Jabatan</th>
                  <th>NIM</th>
                  <th>Kontak</th>
                  <th style={{ textAlign: 'right' }}>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {org.members.map((m) => (
                  <tr
                    key={m.id}
                    className="rowlink"
                    onClick={() => navigate(`/kbom/${org.slug}/anggota/${m.id}`)}
                  >
                    <td><b>{m.name}</b></td>
                    <td>{m.role}</td>
                    <td className="mono">{m.nim}</td>
                    <td className="mono">{m.email || m.phone || '—'}</td>
                    <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                      <div style={{ display: 'inline-flex', gap: 6 }}>
                        {canEdit && (
                          <>
                            <button type="button" className="btn btn-sec btn-sm" onClick={() => openEditMember(m)}>
                              Edit
                            </button>
                            <button type="button" className="btn btn-dan btn-sm" onClick={() => removeMember(m.id)}>
                              Hapus
                            </button>
                          </>
                        )}
                        <Link
                          to={`/kbom/${org.slug}/anggota/${m.id}`}
                          className="btn btn-pri btn-sm"
                          style={{ textDecoration: 'none' }}
                        >
                          Detail
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
                {org.members.length === 0 && (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', color: 'var(--muted)', padding: 24 }}>
                      Belum ada pengurus atau anggota terdaftar pada organisasi ini.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="card card-p">
            <h3 style={{ fontSize: 15, fontWeight: 800, marginBottom: 12 }}>
              Histori Surat Organisasi ({letters.length})
            </h3>
            {letters.length === 0 ? (
              <p style={{ color: 'var(--muted)', fontSize: 13 }}>Belum ada pengajuan surat dari organisasi ini.</p>
            ) : (
              letters.map((l) => (
                <div className="kv-row" key={l.slug}>
                  <div className="kv-lbl mono" style={{ fontSize: 12 }}>{l.nomor || 'Draft'}</div>
                  <div className="kv-val" style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <Link to={`/surat/${l.slug}`}><b>{l.subject}</b></Link>
                    <span className={`badge ${statusBadgeClass(l.status)}`} style={{ fontSize: 11, padding: '2px 8px' }}>
                      {tr(lang, `st.${l.status}`)} · {formatDateTime(l.updated_at, lang)}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>

          {mModal && (
            <div className="mback" role="dialog" aria-modal="true" aria-label={editingMember ? 'Edit Anggota' : 'Tambah Anggota KBOM'}>
              <div className="modal">
                <div className="m-head">
                  <h3>{editingMember ? 'Edit Anggota' : `Tambah Anggota ${org.short}`}</h3>
                  <button type="button" className="icon-btn" style={{ width: 32, height: 32 }} onClick={() => setMModal(false)}>
                    <Icon name="close" size={16} />
                  </button>
                </div>
                <form onSubmit={saveMember}>
                  <div className="m-body">
                    <div className="field"><label>Nama Lengkap <span className="req">*</span></label><input className="input" required value={mName} onChange={(e) => setMName(e.target.value)} /></div>
                    <div className="field"><label>Jabatan <span className="req">*</span></label><input className="input" required value={mRole} onChange={(e) => setMRole(e.target.value)} /></div>
                    <div className="f-row c2">
                      <div className="field"><label>NIM <span className="req">*</span></label><input className="input mono" required value={mNim} onChange={(e) => setMNim(e.target.value)} /></div>
                      <div className="field"><label>No. HP / WhatsApp</label><input className="input mono" value={mPhone} onChange={(e) => setMPhone(e.target.value)} /></div>
                    </div>
                    <div className="field"><label>Email</label><input type="email" className="input" value={mEmail} onChange={(e) => setMEmail(e.target.value)} /></div>
                  </div>
                  <div className="m-foot">
                    <button type="button" className="btn btn-sec" onClick={() => setMModal(false)}>Batal</button>
                    <button type="submit" className="btn btn-pri">Simpan</button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="card card-p">Organisasi tidak ditemukan.</div>
      )}
    </AppShell>
  );
};

export const MemberDetailPage: React.FC = () => {
  const { id, memberId } = useParams();
  const { orgs } = useApp();
  const [letters, setLetters] = useState<Letter[]>([]);

  const org = orgs.find((o) => o.slug === id);
  const member = org?.members.find((m) => String(m.id) === String(memberId));

  useEffect(() => {
    if (org) {
      api.listLetters({ org: org.slug }).then(setLetters).catch(() => {});
    }
  }, [org?.slug]);

  const picLetters = letters.filter(
    (l) =>
      member &&
      ((l.data?.['Nama PIC'] || '').toLowerCase() === member.name.toLowerCase() ||
        (l.data?.['NIM PIC'] || '') === member.nim)
  );

  return (
    <AppShell
      title={member?.name || 'Detail Anggota'}
      crumbs={[
        { label: 'KBOM', to: '/kbom' },
        { label: org?.short || 'Org', to: `/kbom/${id}` },
        { label: member?.name || 'Anggota' },
      ]}
    >
      {member ? (
        <div className="grid g2">
          <div className="card card-p">
            <h3 style={{ fontSize: 15, fontWeight: 800, marginBottom: 12 }}>Profil Pengurus / Anggota</h3>
            <div className="kv-row"><div className="kv-lbl">Nama</div><div className="kv-val"><b>{member.name}</b></div></div>
            <div className="kv-row"><div className="kv-lbl">Jabatan</div><div className="kv-val">{member.role}</div></div>
            <div className="kv-row"><div className="kv-lbl">NIM</div><div className="kv-val mono">{member.nim}</div></div>
            <div className="kv-row"><div className="kv-lbl">Email</div><div className="kv-val mono">{member.email || '—'}</div></div>
            <div className="kv-row"><div className="kv-lbl">Telepon</div><div className="kv-val mono">{member.phone || '—'}</div></div>
          </div>

          <div className="card card-p">
            <h3 style={{ fontSize: 15, fontWeight: 800, marginBottom: 12 }}>Surat Sebagai PIC ({picLetters.length})</h3>
            {picLetters.map((l) => (
              <div className="kv-row" key={l.slug}>
                <div className="kv-lbl mono" style={{ fontSize: 12 }}>{l.nomor || 'Draft'}</div>
                <div className="kv-val"><Link to={`/surat/${l.slug}`}>{l.subject}</Link></div>
              </div>
            ))}
            {picLetters.length === 0 && <p style={{ color: 'var(--muted)' }}>Belum ada surat tercatat dengan anggota ini sebagai PIC.</p>}
          </div>
        </div>
      ) : (
        <div className="card card-p">Data anggota tidak ditemukan.</div>
      )}
    </AppShell>
  );
};
