import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApp } from '../contexts/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { tr } from '../utils/i18n';
import { BrandCrest, Icon } from '../components/Icon';

export const LoginPage: React.FC = () => {
  const { login, bootstrapAdmin, bootstrapStatus, loading } = useAuth();
  const { lang, toast, toasts, dismissToast } = useApp();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  // First-run Administrator setup state (only active when 0 admins exist in DB)
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminPasswordConfirm, setAdminPasswordConfirm] = useState('');

  const needsSetup = Boolean(bootstrapStatus?.needsAdminSetup);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!email.trim() || !password) {
      setError('Email universitas dan kata sandi wajib diisi.');
      return;
    }
    try {
      await login(email.trim(), password);
      toast('Berhasil masuk ke KOMETA', 'ok');
      navigate('/dashboard');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal masuk. Periksa email dan kata sandi Anda.';
      setError(msg);
    }
  };

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!adminName.trim()) {
      setError('Nama lengkap Administrator wajib diisi.');
      return;
    }
    if (!adminEmail.trim() || !adminEmail.includes('@')) {
      setError('Masukkan alamat email universitas yang valid.');
      return;
    }
    if (adminPassword.length < 8) {
      setError('Kata sandi Administrator minimal 8 karakter.');
      return;
    }
    if (adminPassword !== adminPasswordConfirm) {
      setError('Konfirmasi kata sandi tidak cocok.');
      return;
    }
    try {
      await bootstrapAdmin({
        full_name: adminName.trim(),
        email: adminEmail.trim().toLowerCase(),
        password: adminPassword,
      });
      toast('Administrator pertama berhasil dibuat', 'ok', 'Silakan mulai konfigurasi sistem dari nol.');
      navigate('/dashboard');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membuat akun Administrator awal.';
      setError(msg);
    }
  };

  return (
    <div className="login-wrap">
      <div className="login-card">
        <div className="login-side">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div className="brand-mark">
              <BrandCrest size={24} />
            </div>
            <div>
              <div style={{ fontWeight: 800, letterSpacing: '0.14em', fontSize: 17 }}>KOMETA</div>
              <div style={{ fontSize: 11.5, color: '#a8bce6' }}>Universitas Budi Luhur</div>
            </div>
          </div>

          <h2>Sistem korespondensi &amp; administrasi organisasi kemahasiswaan Universitas Budi Luhur.</h2>

          {needsSetup && (
            <div
              style={{
                marginTop: 18,
                padding: '12px 14px',
                borderRadius: 12,
                background: 'rgba(201,151,31,0.16)',
                border: '1px solid rgba(201,151,31,0.4)',
                fontSize: 12.5,
                color: '#f8e6b0',
              }}
            >
              <b style={{ display: 'block', marginBottom: 4 }}>Inisialisasi Bersih (0 Data Awal)</b>
              Database belum memiliki Administrator. Buat akun Administrator pertama di samping atau jalankan{' '}
              <span className="mono">python manage.py createsuperuser</span> pada server.
            </div>
          )}

          <div style={{ marginTop: 'auto', paddingTop: 28, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Link
              to="/verifikasi"
              className="btn btn-sec"
              style={{
                background: 'rgba(255,255,255,0.1)',
                borderColor: 'rgba(255,255,255,0.2)',
                color: '#fff',
                textDecoration: 'none',
                justifyContent: 'flex-start',
              }}
            >
              <Icon name="qr" size={18} />
              <span>{tr(lang, 'auth.verify')}</span>
            </Link>
            <div style={{ fontSize: 11.5, color: '#9ab0df' }}>
              Pihak eksternal atau penerima surat dapat memindai atau memasukkan kode verifikasi QR tanpa
              perlu masuk ke sistem.
            </div>
          </div>
        </div>

        <div className="login-form">
          {needsSetup ? (
            <>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <span className="badge b-warn">
                  <span className="dot" /> Setup Pertama Kali
                </span>
              </div>
              <h1 style={{ fontSize: 22, fontWeight: 800, marginBottom: 6 }}>Buat Akun Administrator Pertama</h1>
              <p style={{ color: 'var(--muted)', fontSize: 13.5, marginBottom: 20 }}>
                KOMETA memulai tanpa akun bawaan. Daftarkan Administrator utama untuk membangun Fakultas,
                Pejabat, Organisasi KBOM, Template, dan Alur Persetujuan dari nol.
              </p>

              <form onSubmit={handleBootstrap} noValidate>
                <div className="field">
                  <label htmlFor="setup-name">
                    Nama Lengkap Administrator <span className="req">*</span>
                  </label>
                  <input
                    id="setup-name"
                    type="text"
                    className={`input${error ? ' invalid' : ''}`}
                    placeholder="Nama lengkap pengelola sistem"
                    value={adminName}
                    onChange={(e) => setAdminName(e.target.value)}
                  />
                </div>

                <div className="field">
                  <label htmlFor="setup-email">
                    Email Universitas <span className="req">*</span>
                  </label>
                  <input
                    id="setup-email"
                    type="email"
                    className={`input${error ? ' invalid' : ''}`}
                    placeholder="admin@budiluhur.ac.id"
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                  />
                </div>

                <div className="f-row c2">
                  <div className="field">
                    <label htmlFor="setup-pass">
                      Kata Sandi (Min. 8 karakter) <span className="req">*</span>
                    </label>
                    <input
                      id="setup-pass"
                      type="password"
                      autoComplete="new-password"
                      className={`input${error ? ' invalid' : ''}`}
                      placeholder="Minimal 8 karakter"
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                    />
                  </div>

                  <div className="field">
                    <label htmlFor="setup-pass2">
                      Konfirmasi Kata Sandi <span className="req">*</span>
                    </label>
                    <input
                      id="setup-pass2"
                      type="password"
                      autoComplete="new-password"
                      className={`input${error ? ' invalid' : ''}`}
                      placeholder="Ulangi kata sandi"
                      value={adminPasswordConfirm}
                      onChange={(e) => setAdminPasswordConfirm(e.target.value)}
                    />
                  </div>
                </div>

                {error && (
                  <div className="f-err" role="alert" style={{ marginBottom: 16 }}>
                    <Icon name="err" size={15} />
                    <span>{error}</span>
                  </div>
                )}

                <button
                  type="submit"
                  className="btn btn-pri btn-lg btn-block"
                  disabled={loading}
                >
                  {loading ? 'Menyiapkan Sistem...' : 'Simpan Administrator & Masuk'}
                </button>
              </form>
            </>
          ) : (
            <>
              <h1 style={{ fontSize: 22, fontWeight: 800, marginBottom: 6 }}>{tr(lang, 'auth.title')}</h1>
              <p style={{ color: 'var(--muted)', fontSize: 13.5, marginBottom: 24 }}>{tr(lang, 'auth.sub')}</p>

              <form onSubmit={handleLogin} noValidate>
                <div className="field">
                  <label htmlFor="login-email">
                    {tr(lang, 'auth.email')} <span className="req">*</span>
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    autoComplete="username"
                    className={`input${error ? ' invalid' : ''}`}
                    placeholder="nama@budiluhur.ac.id"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>

                <div className="field">
                  <label htmlFor="login-pass">
                    {tr(lang, 'auth.pass')} <span className="req">*</span>
                  </label>
                  <input
                    id="login-pass"
                    type="password"
                    autoComplete="current-password"
                    className={`input${error ? ' invalid' : ''}`}
                    placeholder="Masukkan kata sandi"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>

                {error && (
                  <div className="f-err" role="alert" style={{ marginBottom: 16 }}>
                    <Icon name="err" size={15} />
                    <span>{error}</span>
                  </div>
                )}

                <button
                  type="submit"
                  className="btn btn-pri btn-lg btn-block"
                  disabled={loading}
                >
                  {loading ? 'Memverifikasi...' : tr(lang, 'auth.login')}
                </button>
              </form>
            </>
          )}

          <div
            style={{
              marginTop: 28,
              paddingTop: 18,
              borderTop: '1px solid var(--line2)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 10,
              fontSize: 12.5,
              color: 'var(--muted)',
            }}
          >
            <span>Portal Korespondensi KBOM · Universitas Budi Luhur</span>
            <Link to="/verifikasi" style={{ fontWeight: 700 }}>
              Cek Keaslian QR &rarr;
            </Link>
          </div>
        </div>
      </div>

      <div id="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            <Icon name={t.kind === 'ok' ? 'ok' : t.kind === 'err' ? 'err' : 'info'} size={18} />
            <div style={{ flex: 1 }}>
              <b>{t.title}</b>
              {t.body && <p>{t.body}</p>}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="btn-ghost"
              style={{ border: 0, cursor: 'pointer', padding: 2 }}
              aria-label="Tutup"
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};
