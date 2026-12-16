import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../services/api';
import { useApp } from '../contexts/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { tr } from '../utils/i18n';
import { formatDateTime } from '../utils/workflow';
import { AppShell } from '../layouts/AppShell';
import { Icon } from '../components/Icon';
import type { KbomRole, MembershipItem, User, UserActivityEntry, UserRole } from '../types/kometa';

export const AdminUsersPage: React.FC = () => {
  const { user: me } = useAuth();
  const { orgs, officials, lang, toast } = useApp();
  const navigate = useNavigate();

  const [users, setUsers] = useState<User[]>([]);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);

  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('kbom');
  const [newOffId, setNewOffId] = useState('');
  const [memberships, setMemberships] = useState<MembershipItem[]>([]);

  // Reset Password Modal
  const [resetTarget, setResetTarget] = useState<User | null>(null);
  const [resetPw, setResetPw] = useState('');

  const load = () => {
    api
      .listUsers()
      .then(setUsers)
      .catch((e) => toast('Gagal memuat daftar pengguna', 'err', e.message));
  };

  useEffect(() => {
    if (me?.role === 'admin') load();
  }, [me?.role]);

  if (!me || me.role !== 'admin') {
    return (
      <AppShell title={tr(lang, 'nav.pengguna')}>
        <div className="card card-p">Akses khusus Administrator.</div>
      </AppShell>
    );
  }

  const openCreateModal = () => {
    setEditingUser(null);
    setNewName('');
    setNewEmail('');
    setNewPassword('');
    setNewRole('kbom');
    setNewOffId(officials[0]?.slug || '');
    setMemberships(
      orgs[0]
        ? [{ orgId: orgs[0].slug, kbom_role: 'sekretaris', position_title: 'Sekretaris Umum', is_primary: true }]
        : []
    );
    setModalOpen(true);
  };

  const openEditModal = (u: User) => {
    setEditingUser(u);
    setNewName(u.full_name);
    setNewEmail(u.email);
    setNewPassword('');
    setNewRole(u.role);
    setNewOffId(u.official_id || officials[0]?.slug || '');
    if (u.memberships && u.memberships.length > 0) {
      setMemberships(u.memberships.map((m) => ({ ...m })));
    } else if (u.org_id) {
      setMemberships([
        {
          orgId: u.org_id,
          kbom_role: u.kbom_role || 'sekretaris',
          position_title: '',
          is_primary: true,
        },
      ]);
    } else {
      setMemberships([]);
    }
    setModalOpen(true);
  };

  const addMembershipRow = () => {
    const unused = orgs.find((o) => !memberships.some((m) => m.orgId === o.slug)) || orgs[0];
    if (!unused) return;
    setMemberships((prev) => [
      ...prev,
      {
        orgId: unused.slug,
        kbom_role: 'sekretaris',
        position_title: '',
        is_primary: prev.length === 0,
      },
    ]);
  };

  const updateMembershipRow = (idx: number, patch: Partial<MembershipItem>) => {
    setMemberships((prev) =>
      prev.map((m, i) => {
        if (patch.is_primary) {
          return i === idx ? { ...m, ...patch, is_primary: true } : { ...m, is_primary: false };
        }
        return i === idx ? { ...m, ...patch } : m;
      })
    );
  };

  const removeMembershipRow = (idx: number) => {
    setMemberships((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      if (next.length > 0 && !next.some((m) => m.is_primary)) {
        next[0] = { ...next[0], is_primary: true };
      }
      return next;
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser && newPassword.length < 8) {
      toast('Kata sandi awal wajib diisi minimal 8 karakter', 'warn');
      return;
    }
    if (editingUser && newPassword && newPassword.length < 8) {
      toast('Kata sandi baru minimal 8 karakter', 'warn');
      return;
    }
    const primaryMem = memberships.find((m) => m.is_primary) || memberships[0];
    if (newRole === 'kbom' && !primaryMem) {
      toast('Pilih minimal 1 organisasi untuk akun KBOM', 'warn');
      return;
    }
    try {
      const payload: Parameters<typeof api.createUser>[0] = {
        full_name: newName.trim(),
        email: newEmail.trim().toLowerCase(),
        password: newPassword,
        role: newRole,
        role_code: newRole,
        kbom_role: newRole === 'kbom' ? (primaryMem?.kbom_role || 'sekretaris') : '',
        org_id: newRole === 'kbom' ? (primaryMem?.orgId || null) : null,
        org_slug: newRole === 'kbom' ? (primaryMem?.orgId || null) : null,
        official_id: newRole === 'pejabat' ? (newOffId || null) : null,
        official_slug: newRole === 'pejabat' ? (newOffId || null) : null,
        memberships_input: newRole === 'kbom' ? memberships : [],
      };
      if (editingUser) {
        const patch = { ...payload } as Partial<typeof payload>;
        if (!newPassword) delete patch.password;
        await api.updateUser(editingUser.slug, patch);
        toast('Data pengguna diperbarui', 'ok');
      } else {
        await api.createUser({ ...payload, slug: `u-${Date.now().toString(36)}` });
        toast('Pengguna baru ditambahkan', 'ok');
      }
      setModalOpen(false);
      load();
    } catch (err) {
      toast('Gagal menyimpan pengguna', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    if (resetPw.length < 8) {
      toast('Kata sandi baru minimal 8 karakter', 'warn');
      return;
    }
    try {
      const res = await api.resetUserPassword(resetTarget.slug, resetPw);
      setResetTarget(null);
      setResetPw('');
      toast('Kata sandi direset', 'ok', res.detail);
    } catch (err) {
      toast('Gagal mereset kata sandi', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  const toggleActive = async (target: User) => {
    try {
      const updated = await api.updateUser(target.slug, { is_active: !target.is_active });
      setUsers((prev) => prev.map((x) => (x.slug === updated.slug ? updated : x)));
      toast(updated.is_active ? 'Akun diaktifkan' : 'Akun dinonaktifkan', 'ok');
    } catch (err) {
      toast('Gagal mengubah status akun', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  const deleteUser = async (target: User) => {
    try {
      await api.deleteUser(target.slug);
      setUsers((prev) => prev.filter((x) => x.slug !== target.slug));
      toast('Pengguna dihapus permanen', 'ok');
    } catch (err) {
      toast('Tidak dapat menghapus permanen', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  const filtered = users.filter((u) => {
    if (roleFilter !== 'all' && u.role !== roleFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      if (!`${u.full_name} ${u.email}`.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  return (
    <AppShell
      title={tr(lang, 'nav.pengguna')}
      actions={
        <button type="button" className="btn btn-pri btn-sm" onClick={openCreateModal}>
          <Icon name="add" size={15} /> Tambah Pengguna
        </button>
      }
    >
      <div className="toolbar">
        <div className="searchbox">
          <Icon name="search" size={16} />
          <input
            type="search"
            className="input"
            placeholder="Cari nama atau email..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select className="select" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
          <option value="all">Semua Peran</option>
          <option value="kbom">KBOM</option>
          <option value="pejabat">Pejabat Kampus</option>
          <option value="admin">Administrator</option>
        </select>
      </div>

      <div className="table-wrap">
        <table className="tbl">
          <thead>
            <tr>
              <th>Nama &amp; Email</th>
              <th>Peran</th>
              <th>Unit / Organisasi</th>
              <th>Status</th>
              <th style={{ textAlign: 'right' }}>Aksi</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((u) => {
              const org = orgs.find((o) => o.slug === u.org_id);
              const off = officials.find((o) => o.slug === u.official_id);
              const memSummary =
                u.memberships && u.memberships.length > 0
                  ? u.memberships.map((m) => `${m.orgShort || m.orgId} (${m.kbom_role || 'pengurus'})`).join(', ')
                  : org?.name;
              return (
                <tr key={u.slug} className="rowlink" onClick={() => navigate(`/pengguna/${u.slug}`)}>
                  <td>
                    <b>{u.full_name}</b>
                    <div className="t-sub mono">{u.email}</div>
                  </td>
                  <td>
                    <span className="badge b-info">{u.role.toUpperCase()}</span>
                    {u.kbom_role && <div className="t-sub">{u.kbom_role}</div>}
                  </td>
                  <td>{memSummary || off?.title || 'Sistem Pusat'}</td>
                  <td>
                    <span className={`badge ${u.is_active ? 'b-ok' : 'b-err'}`}>
                      {u.is_active ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </td>
                  <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                    <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                      <button type="button" className="btn btn-sec btn-sm" onClick={() => openEditModal(u)}>
                        Edit
                      </button>
                      <button type="button" className="btn btn-sec btn-sm" onClick={() => { setResetTarget(u); setResetPw(''); }}>
                        Reset Sandi
                      </button>
                      {u.slug !== me.slug && (
                        <>
                          <button type="button" className="btn btn-sec btn-sm" onClick={() => toggleActive(u)}>
                            {u.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                          </button>
                          <button type="button" className="btn btn-dan btn-sm" onClick={() => deleteUser(u)}>
                            Hapus
                          </button>
                        </>
                      )}
                      <Link to={`/pengguna/${u.slug}`} className="btn btn-pri btn-sm" style={{ textDecoration: 'none' }}>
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

      {/* CREATE / EDIT USER MODAL */}
      {modalOpen && (
        <div className="mback" role="dialog" aria-modal="true" aria-label={editingUser ? 'Edit Pengguna' : 'Tambah Pengguna Baru'}>
          <div className="modal wide">
            <div className="m-head">
              <h3>{editingUser ? `Edit Pengguna — ${editingUser.full_name}` : 'Tambah Pengguna Baru'}</h3>
              <button type="button" className="icon-btn" style={{ width: 32, height: 32 }} onClick={() => setModalOpen(false)}>
                <Icon name="close" size={16} />
              </button>
            </div>
            <form onSubmit={handleSave}>
              <div className="m-body">
                <div className="f-row c2">
                  <div className="field">
                    <label htmlFor="nu-name">Nama Lengkap <span className="req">*</span></label>
                    <input id="nu-name" className="input" required value={newName} onChange={(e) => setNewName(e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="nu-email">Email Universitas <span className="req">*</span></label>
                    <input id="nu-email" type="email" className="input" required value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
                  </div>
                </div>

                <div className="f-row c2">
                  <div className="field">
                    <label htmlFor="nu-pw">
                      {editingUser ? 'Kata Sandi Baru (Opsional)' : 'Kata Sandi (Min. 8 karakter)'}{' '}
                      {!editingUser && <span className="req">*</span>}
                    </label>
                    <input
                      id="nu-pw"
                      type="password"
                      autoComplete="new-password"
                      className="input"
                      required={!editingUser}
                      placeholder={editingUser ? 'Kosongkan jika tidak ingin mengubah' : 'Minimal 8 karakter'}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="nu-role">Peran Utama</label>
                    <select id="nu-role" className="select" value={newRole} onChange={(e) => setNewRole(e.target.value as UserRole)}>
                      <option value="kbom">Pengurus KBOM</option>
                      <option value="pejabat">Pejabat Kampus</option>
                      <option value="admin">Administrator</option>
                    </select>
                  </div>
                </div>

                {newRole === 'kbom' && (
                  <div style={{ borderTop: '1px solid var(--line2)', paddingTop: 14, marginTop: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                      <b style={{ fontSize: 13.5 }}>Keanggotaan &amp; Jabatan Organisasi KBOM</b>
                      {orgs.length > 0 && (
                        <button type="button" className="btn btn-sec btn-sm" onClick={addMembershipRow}>
                          <Icon name="add" size={14} /> Tambah Organisasi
                        </button>
                      )}
                    </div>
                    {orgs.length === 0 ? (
                      <div className="f-err">Belum ada organisasi KBOM. Daftarkan organisasi di menu KBOM terlebih dahulu.</div>
                    ) : (
                      memberships.map((m, idx) => (
                        <div
                          key={idx}
                          style={{
                            border: '1px solid var(--line)',
                            borderRadius: 10,
                            padding: 12,
                            marginBottom: 8,
                            background: 'var(--surface2)',
                          }}
                        >
                          <div className="f-row c3">
                            <div className="field" style={{ marginBottom: 0 }}>
                              <label>Organisasi</label>
                              <select
                                className="select"
                                value={m.orgId}
                                onChange={(e) => updateMembershipRow(idx, { orgId: e.target.value })}
                              >
                                {orgs.map((o) => (
                                  <option key={o.slug} value={o.slug}>{o.short} — {o.name}</option>
                                ))}
                              </select>
                            </div>
                            <div className="field" style={{ marginBottom: 0 }}>
                              <label>Peran KBOM</label>
                              <select
                                className="select"
                                value={m.kbom_role}
                                onChange={(e) => updateMembershipRow(idx, { kbom_role: e.target.value as KbomRole })}
                              >
                                <option value="sekretaris">Sekretaris</option>
                                <option value="ketua">Ketua Umum</option>
                                <option value="ketupel">Ketua Pelaksana</option>
                              </select>
                            </div>
                            <div className="field" style={{ marginBottom: 0 }}>
                              <label>Jabatan Spesifik</label>
                              <input
                                className="input"
                                placeholder="Misal: Sekretaris Umum"
                                value={m.position_title}
                                onChange={(e) => updateMembershipRow(idx, { position_title: e.target.value })}
                              />
                            </div>
                          </div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
                            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                              <input
                                type="radio"
                                name="primary-org"
                                checked={m.is_primary}
                                onChange={() => updateMembershipRow(idx, { is_primary: true })}
                              />
                              <span>Organisasi Utama</span>
                            </label>
                            {memberships.length > 1 && (
                              <button type="button" className="btn btn-ghost btn-sm" style={{ color: 'var(--err)' }} onClick={() => removeMembershipRow(idx)}>
                                Hapus baris
                              </button>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {newRole === 'pejabat' && (
                  <div className="field">
                    <label>Jabatan Pejabat Kampus</label>
                    {officials.length === 0 ? (
                      <div className="f-err">Belum ada pejabat terdaftar. Tambahkan pejabat terlebih dahulu di menu Unit Kampus.</div>
                    ) : (
                      <select className="select" value={newOffId} onChange={(e) => setNewOffId(e.target.value)}>
                        <option value="">-- Pilih Pejabat --</option>
                        {officials.map((o) => (
                          <option key={o.slug} value={o.slug}>{o.title} — {o.name}</option>
                        ))}
                      </select>
                    )}
                  </div>
                )}
              </div>
              <div className="m-foot">
                <button type="button" className="btn btn-sec" onClick={() => setModalOpen(false)}>Batal</button>
                <button type="submit" className="btn btn-pri">Simpan</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* RESET PASSWORD MODAL */}
      {resetTarget && (
        <div className="mback" role="dialog" aria-modal="true" aria-label="Reset Kata Sandi">
          <div className="modal">
            <div className="m-head">
              <h3>Reset Kata Sandi Pengguna</h3>
              <button type="button" className="icon-btn" style={{ width: 32, height: 32 }} onClick={() => setResetTarget(null)}>
                <Icon name="close" size={16} />
              </button>
            </div>
            <form onSubmit={handleResetPassword}>
              <div className="m-body">
                <p style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 12 }}>
                  Atur kata sandi baru untuk <b>{resetTarget.full_name}</b> (<span className="mono">{resetTarget.email}</span>).
                </p>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label htmlFor="rst-pw">Kata Sandi Baru (Minimal 8 karakter) <span className="req">*</span></label>
                  <input
                    id="rst-pw"
                    type="password"
                    autoComplete="new-password"
                    className="input"
                    required
                    value={resetPw}
                    onChange={(e) => setResetPw(e.target.value)}
                  />
                </div>
              </div>
              <div className="m-foot">
                <button type="button" className="btn btn-sec" onClick={() => setResetTarget(null)}>Batal</button>
                <button type="submit" className="btn btn-pri">Reset Kata Sandi</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
};

export const UserDetailPage: React.FC = () => {
  const { id } = useParams();
  const { orgs, officials, lang, toast } = useApp();
  const [u, setU] = useState<User | null>(null);
  const [activity, setActivity] = useState<UserActivityEntry[]>([]);

  useEffect(() => {
    if (id) {
      api.getUser(id).then(setU).catch((e) => toast('Gagal memuat pengguna', 'err', e.message));
      api.getUserActivity(id).then(setActivity).catch(() => {});
    }
  }, [id, toast]);

  const org = orgs.find((o) => o.slug === u?.org_id);
  const off = officials.find((o) => o.slug === u?.official_id);

  return (
    <AppShell
      title={u?.full_name || 'Detail Pengguna'}
      crumbs={[{ label: 'Pengguna', to: '/pengguna' }, { label: u?.full_name || 'Detail' }]}
    >
      {u ? (
        <div className="grid g2">
          <div className="card card-p">
            <h3 style={{ fontSize: 15, fontWeight: 800, marginBottom: 12 }}>Profil Akun</h3>
            <div className="kv-row"><div className="kv-lbl">Nama Lengkap</div><div className="kv-val"><b>{u.full_name}</b></div></div>
            <div className="kv-row"><div className="kv-lbl">Email</div><div className="kv-val mono">{u.email}</div></div>
            <div className="kv-row"><div className="kv-lbl">Peran</div><div className="kv-val">{u.role.toUpperCase()} {u.kbom_role ? `(${u.kbom_role})` : ''}</div></div>
            <div className="kv-row"><div className="kv-lbl">Afiliasi Utama</div><div className="kv-val">{org?.name || off?.title || 'Administrator Pusat'}</div></div>
            <div className="kv-row"><div className="kv-lbl">Status Akun</div><div className="kv-val">{u.is_active ? 'Aktif' : 'Nonaktif'}</div></div>
            {u.memberships && u.memberships.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <b style={{ fontSize: 13 }}>Keanggotaan Organisasi ({u.memberships.length}):</b>
                <ul style={{ margin: '6px 0 0 18px', fontSize: 13 }}>
                  {u.memberships.map((m, idx) => (
                    <li key={idx}>
                      {m.orgName || m.orgId} — {m.kbom_role} {m.position_title ? `(${m.position_title})` : ''}{' '}
                      {m.is_primary ? <b>[Utama]</b> : ''}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <div className="card card-p">
            <h3 style={{ fontSize: 15, fontWeight: 800, marginBottom: 12 }}>Histori Aktivitas Pengguna ({activity.length})</h3>
            {activity.length === 0 ? (
              <p style={{ color: 'var(--muted)', fontSize: 13 }}>Belum ada catatan aktivitas untuk akun ini.</p>
            ) : (
              <div style={{ maxHeight: 380, overflowY: 'auto' }}>
                {activity.map((a) => (
                  <div className="kv-row" key={a.id}>
                    <div className="kv-lbl" style={{ width: 130, fontSize: 11.5 }}>{formatDateTime(a.createdAt, lang)}</div>
                    <div className="kv-val" style={{ fontSize: 12.5 }}>
                      <span className="mono"><b>{a.action}</b></span> · {a.entityType}
                      {a.letterSubject && (
                        <div>
                          Surat: <Link to={`/surat/${a.letterSlug}`}>{a.letterSubject}</Link>
                        </div>
                      )}
                      {a.note && <div style={{ color: 'var(--muted)' }}>{a.note}</div>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="card card-p">Memuat detail pengguna...</div>
      )}
    </AppShell>
  );
};
