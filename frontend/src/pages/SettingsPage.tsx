import React, { useState } from 'react';
import { api } from '../services/api';
import { useApp } from '../contexts/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { tr } from '../utils/i18n';
import { AppShell } from '../layouts/AppShell';
import { Icon } from '../components/Icon';

export const SettingsPage: React.FC = () => {
  const { user, updatePreferences } = useAuth();
  const { theme, setTheme, lang, setLang, orgs, refreshMaster, toast } = useApp();

  const [fullName, setFullName] = useState(user?.full_name || '');
  const [notifApp, setNotifApp] = useState(user?.notif_prefs?.app ?? true);
  const [notifEmail, setNotifEmail] = useState(user?.notif_prefs?.email ?? true);

  const [oldPw, setOldPw] = useState('');
  const [newPw, setNewPw] = useState('');

  const userOrg = orgs.find((o) => o.slug === user?.org_id);
  const canEditOrg =
    !!userOrg &&
    (user?.role === 'admin' || (user?.role === 'kbom' && user?.kbom_role === 'ketua'));

  const [orgEmail, setOrgEmail] = useState(userOrg?.email || '');
  const [orgAddress, setOrgAddress] = useState(userOrg?.address || '');
  const [orgPhone, setOrgPhone] = useState(userOrg?.phone || '');
  const [orgLogo, setOrgLogo] = useState<File | null>(null);

  if (!user) return null;

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updatePreferences({
        full_name: fullName.trim() || user.full_name,
        theme,
        lang,
        notif_prefs: { app: notifApp, email: notifEmail },
      });
      toast('Preferensi akun disimpan', 'ok');
    } catch (err) {
      toast('Gagal menyimpan profil', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  const changePw = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.changePassword(oldPw, newPw);
      setOldPw('');
      setNewPw('');
      toast('Kata sandi diperbarui', 'ok', res.detail);
    } catch (err) {
      toast('Gagal mengubah kata sandi', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  const saveOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userOrg) return;
    try {
      if (orgLogo) {
        const fd = new FormData();
        fd.append('email', orgEmail);
        fd.append('address', orgAddress);
        fd.append('phone', orgPhone);
        fd.append('logo', orgLogo);
        await api.updateOrganization(userOrg.slug, fd);
      } else {
        await api.updateOrganization(userOrg.slug, {
          email: orgEmail,
          address: orgAddress,
          phone: orgPhone,
        });
      }
      await refreshMaster();
      setOrgLogo(null);
      toast('Profil organisasi diperbarui', 'ok');
    } catch (err) {
      toast('Gagal memperbarui organisasi', 'err', err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <AppShell title={tr(lang, 'nav.pengaturan')}>
      <div className="grid g2">
        <div className="card card-p">
          <h3 style={{ fontSize: 15, fontWeight: 800, marginBottom: 14 }}>Profil &amp; Tampilan</h3>
          <form onSubmit={saveProfile}>
            <div className="field">
              <label htmlFor="st-name">Nama Lengkap</label>
              <input
                id="st-name"
                type="text"
                className="input"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
              />
            </div>

            <div className="f-row c2">
              <div className="field">
                <label htmlFor="st-theme">Tema Antarmuka</label>
                <select
                  id="st-theme"
                  className="select"
                  value={theme}
                  onChange={(e) => setTheme(e.target.value as 'light' | 'dark')}
                >
                  <option value="light">Terang (Light)</option>
                  <option value="dark">Gelap (Dark)</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="st-lang">Bahasa</label>
                <select
                  id="st-lang"
                  className="select"
                  value={lang}
                  onChange={(e) => setLang(e.target.value as 'id' | 'en')}
                >
                  <option value="id">Bahasa Indonesia</option>
                  <option value="en">English</option>
                </select>
              </div>
            </div>

            <label className="checkrow">
              <input type="checkbox" checked={notifApp} onChange={(e) => setNotifApp(e.target.checked)} />
              <div>
                <b>Notifikasi Dalam Aplikasi</b>
                <span>Tampilkan notifikasi status surat di panel lonceng KOMETA.</span>
              </div>
            </label>

            <label className="checkrow">
              <input type="checkbox" checked={notifEmail} onChange={(e) => setNotifEmail(e.target.checked)} />
              <div>
                <b>Notifikasi Email SMTP</b>
                <span>Kirim pemberitahuan ke email universitas ketika giliran persetujuan tiba.</span>
              </div>
            </label>

            <button type="submit" className="btn btn-pri" style={{ marginTop: 8 }}>
              <Icon name="check" size={15} /> Simpan Preferensi
            </button>
          </form>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card card-p">
            <h3 style={{ fontSize: 15, fontWeight: 800, marginBottom: 14 }}>Keamanan Kata Sandi</h3>
            <form onSubmit={changePw}>
              <div className="field">
                <label htmlFor="st-oldpw">Kata Sandi Saat Ini</label>
                <input
                  id="st-oldpw"
                  type="password"
                  className="input"
                  value={oldPw}
                  onChange={(e) => setOldPw(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="st-newpw">Kata Sandi Baru (Minimal 8 karakter)</label>
                <input
                  id="st-newpw"
                  type="password"
                  className="input"
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                />
              </div>
              <button type="submit" className="btn btn-sec">
                <Icon name="key" size={15} /> Perbarui Kata Sandi
              </button>
            </form>
          </div>

          {canEditOrg && userOrg && (
            <div className="card card-p">
              <h3 style={{ fontSize: 15, fontWeight: 800, marginBottom: 14 }}>
                Kop &amp; Profil Organisasi ({userOrg.short})
              </h3>
              <form onSubmit={saveOrg}>
                <div className="field">
                  <label htmlFor="org-email">Email Resmi Organisasi</label>
                  <input
                    id="org-email"
                    type="email"
                    className="input"
                    value={orgEmail}
                    onChange={(e) => setOrgEmail(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="org-addr">Alamat Sekretariat</label>
                  <input
                    id="org-addr"
                    type="text"
                    className="input"
                    value={orgAddress}
                    onChange={(e) => setOrgAddress(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="org-phone">Telepon</label>
                  <input
                    id="org-phone"
                    type="text"
                    className="input"
                    value={orgPhone}
                    onChange={(e) => setOrgPhone(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="org-logo">Logo Organisasi (PNG/JPG/WEBP · Maks 2 MB)</label>
                  <input
                    id="org-logo"
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="input"
                    style={{ padding: 7 }}
                    onChange={(e) => setOrgLogo(e.target.files?.[0] || null)}
                  />
                </div>
                <button type="submit" className="btn btn-pri">
                  <Icon name="check" size={15} /> Simpan Profil Organisasi
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
};
