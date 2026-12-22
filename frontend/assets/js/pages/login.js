import { api } from '../../../services/api.js';
import { tr } from '../core/i18n.js';
import { brandCrestSvg, iconSvg } from '../core/icons.js';
import { ensureToastRoot, toast } from '../core/shell.js';
import { escapeHtml } from '../core/workflow.js';

function getUiLang() {
  try {
    return localStorage.getItem('kometa_ui_lang') === 'en' ? 'en' : 'id';
  } catch {
    return 'id';
  }
}

function getUiTheme() {
  try {
    return localStorage.getItem('kometa_ui_theme') === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

async function main() {
  const lang = getUiLang();
  document.documentElement.setAttribute('data-theme', getUiTheme());
  document.documentElement.setAttribute('lang', lang);
  ensureToastRoot();

  let needsSetup = false;
  let bootstrapSecretRequired = false;
  try {
    const st = await api.bootstrapStatus();
    if (st && st.authenticated) {
      window.location.replace('/dashboard.html');
      return;
    }
    needsSetup = Boolean(st && st.needsAdminSetup);
    bootstrapSecretRequired = Boolean(st && st.bootstrapSecretRequired);
  } catch {
    needsSetup = false;
    bootstrapSecretRequired = false;
  }

  const root = document.getElementById('login-root');
  if (!root) return;

  let errorMsg = '';
  let submitting = false;

  const state = {
    email: '',
    password: '',
    adminName: '',
    adminEmail: '',
    adminPassword: '',
    adminPasswordConfirm: '',
    bootstrapSecret: '',
  };

  function render() {
    root.innerHTML = `
      <div class="login-wrap">
        <div class="login-card">
          <div class="login-side">
            <div style="display:flex;align-items:center;gap:12px">
              <div class="brand-mark">${brandCrestSvg(24)}</div>
              <div>
                <div style="font-weight:800;letter-spacing:0.14em;font-size:17px">KOMETA</div>
                <div style="font-size:11.5px;color:#a8bce6">Universitas Budi Luhur</div>
              </div>
            </div>

            <h2>Sistem korespondensi &amp; administrasi organisasi kemahasiswaan Universitas Budi Luhur.</h2>

            ${
              needsSetup
                ? `<div style="margin-top:18px;padding:12px 14px;border-radius:12px;background:rgba(201,151,31,0.16);border:1px solid rgba(201,151,31,0.4);font-size:12.5px;color:#f8e6b0">
                     <b style="display:block;margin-bottom:4px">Inisialisasi Bersih (0 Data Awal)</b>
                     Database belum memiliki Administrator. Buat akun Administrator pertama di samping atau jalankan
                     <span class="mono">python manage.py createsuperuser</span> pada server.
                   </div>`
                : ''
            }

            <div style="margin-top:auto;padding-top:28px;display:flex;flex-direction:column;gap:10px">
              <a href="/verifikasi/index.html" class="btn btn-sec" style="background:rgba(255,255,255,0.1);border-color:rgba(255,255,255,0.2);color:#fff;text-decoration:none;justify-content:flex-start">
                ${iconSvg('qr', 18)}
                <span>${escapeHtml(tr(lang, 'auth.verify'))}</span>
              </a>
              <div style="font-size:11.5px;color:#9ab0df">
                Pihak eksternal atau penerima surat dapat memindai atau memasukkan kode verifikasi QR tanpa perlu masuk ke sistem.
              </div>
            </div>
          </div>

          <div class="login-form">
            ${
              needsSetup
                ? `
                  <div style="display:inline-flex;align-items:center;gap:8px;margin-bottom:10px">
                    <span class="badge b-warn"><span class="dot"></span> Setup Pertama Kali</span>
                  </div>
                  <h1 style="font-size:22px;font-weight:800;margin-bottom:6px">Buat Akun Administrator Pertama</h1>
                  <p style="color:var(--muted);font-size:13.5px;margin-bottom:20px">
                    KOMETA memulai tanpa akun bawaan. Daftarkan Administrator utama untuk membangun Fakultas,
                    Pejabat, Organisasi KBOM, Template, dan Alur Persetujuan dari nol.
                  </p>
                  <form id="bootstrap-form" novalidate>
                    <div class="field">
                      <label for="setup-name">Nama Lengkap Administrator <span class="req">*</span></label>
                      <input id="setup-name" type="text" class="input ${errorMsg ? 'invalid' : ''}" placeholder="Nama lengkap pengelola sistem" value="${escapeHtml(state.adminName)}" />
                    </div>
                    <div class="field">
                      <label for="setup-email">Email Universitas <span class="req">*</span></label>
                      <input id="setup-email" type="email" class="input ${errorMsg ? 'invalid' : ''}" placeholder="admin@budiluhur.ac.id" value="${escapeHtml(state.adminEmail)}" />
                    </div>
                    <div class="f-row c2">
                      <div class="field">
                        <label for="setup-pass">Kata Sandi (Min. 8 karakter) <span class="req">*</span></label>
                        <input id="setup-pass" type="password" autocomplete="new-password" class="input ${errorMsg ? 'invalid' : ''}" placeholder="Minimal 8 karakter" value="${escapeHtml(state.adminPassword)}" />
                      </div>
                      <div class="field">
                        <label for="setup-pass2">Konfirmasi Kata Sandi <span class="req">*</span></label>
                        <input id="setup-pass2" type="password" autocomplete="new-password" class="input ${errorMsg ? 'invalid' : ''}" placeholder="Ulangi kata sandi" value="${escapeHtml(state.adminPasswordConfirm)}" />
                      </div>
                    </div>
                    ${
                      bootstrapSecretRequired
                        ? `<div class="field">
                             <label for="setup-secret">Kode Bootstrap Admin <span class="req">*</span></label>
                             <input id="setup-secret" type="password" autocomplete="off" class="input ${errorMsg ? 'invalid' : ''}" placeholder="Sesuai ADMIN_BOOTSTRAP_SECRET pada server" value="${escapeHtml(state.bootstrapSecret)}" />
                           </div>`
                        : ''
                    }
                    ${
                      errorMsg
                        ? `<div class="f-err" role="alert" style="margin-bottom:16px">${iconSvg('err', 15)}<span>${escapeHtml(errorMsg)}</span></div>`
                        : ''
                    }
                    <button type="submit" class="btn btn-pri btn-lg btn-block" ${submitting ? 'disabled' : ''}>
                      ${submitting ? 'Menyiapkan Sistem...' : 'Simpan Administrator & Masuk'}
                    </button>
                  </form>
                `
                : `
                  <h1 style="font-size:22px;font-weight:800;margin-bottom:6px">${escapeHtml(tr(lang, 'auth.title'))}</h1>
                  <p style="color:var(--muted);font-size:13.5px;margin-bottom:24px">${escapeHtml(tr(lang, 'auth.sub'))}</p>
                  <form id="login-form" novalidate>
                    <div class="field">
                      <label for="login-email">${escapeHtml(tr(lang, 'auth.email'))} <span class="req">*</span></label>
                      <input id="login-email" type="email" autocomplete="username" class="input ${errorMsg ? 'invalid' : ''}" placeholder="nama@budiluhur.ac.id" value="${escapeHtml(state.email)}" />
                    </div>
                    <div class="field">
                      <label for="login-pass">${escapeHtml(tr(lang, 'auth.pass'))} <span class="req">*</span></label>
                      <input id="login-pass" type="password" autocomplete="current-password" class="input ${errorMsg ? 'invalid' : ''}" placeholder="Masukkan kata sandi" value="${escapeHtml(state.password)}" />
                    </div>
                    ${
                      errorMsg
                        ? `<div class="f-err" role="alert" style="margin-bottom:16px">${iconSvg('err', 15)}<span>${escapeHtml(errorMsg)}</span></div>`
                        : ''
                    }
                    <button type="submit" class="btn btn-pri btn-lg btn-block" ${submitting ? 'disabled' : ''}>
                      ${submitting ? 'Memverifikasi...' : escapeHtml(tr(lang, 'auth.login'))}
                    </button>
                  </form>
                `
            }

            <div style="margin-top:28px;padding-top:18px;border-top:1px solid var(--line2);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;font-size:12.5px;color:var(--muted)">
              <span>Portal Korespondensi KBOM · Universitas Budi Luhur</span>
              <a href="/verifikasi/index.html" style="font-weight:700">Cek Keaslian QR &rarr;</a>
            </div>
          </div>
        </div>
      </div>
    `;

    if (needsSetup) {
      const nEl = document.getElementById('setup-name');
      const eEl = document.getElementById('setup-email');
      const pEl = document.getElementById('setup-pass');
      const p2El = document.getElementById('setup-pass2');
      const secEl = document.getElementById('setup-secret');
      nEl?.addEventListener('input', (ev) => { state.adminName = ev.target.value; });
      eEl?.addEventListener('input', (ev) => { state.adminEmail = ev.target.value; });
      pEl?.addEventListener('input', (ev) => { state.adminPassword = ev.target.value; });
      p2El?.addEventListener('input', (ev) => { state.adminPasswordConfirm = ev.target.value; });
      secEl?.addEventListener('input', (ev) => { state.bootstrapSecret = ev.target.value; });

      document.getElementById('bootstrap-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        errorMsg = '';
        if (!state.adminName.trim()) {
          errorMsg = 'Nama lengkap Administrator wajib diisi.';
          render();
          return;
        }
        if (!state.adminEmail.trim() || !state.adminEmail.includes('@')) {
          errorMsg = 'Masukkan alamat email universitas yang valid.';
          render();
          return;
        }
        if (state.adminPassword.length < 8) {
          errorMsg = 'Kata sandi Administrator minimal 8 karakter.';
          render();
          return;
        }
        if (state.adminPassword !== state.adminPasswordConfirm) {
          errorMsg = 'Konfirmasi kata sandi tidak cocok.';
          render();
          return;
        }
        if (bootstrapSecretRequired && !state.bootstrapSecret.trim()) {
          errorMsg = 'Kode bootstrap Administrator wajib diisi.';
          render();
          return;
        }
        submitting = true;
        render();
        try {
          const payload = {
            full_name: state.adminName.trim(),
            email: state.adminEmail.trim().toLowerCase(),
            password: state.adminPassword,
          };
          if (bootstrapSecretRequired) {
            payload.bootstrap_secret = state.bootstrapSecret.trim();
          }
          await api.bootstrapAdmin(payload);
          toast('Administrator pertama berhasil dibuat', 'ok', 'Silakan mulai konfigurasi sistem dari nol.');
          window.location.href = '/dashboard.html';
        } catch (err) {
          submitting = false;
          errorMsg = err instanceof Error ? err.message : 'Gagal membuat akun Administrator awal.';
          render();
        }
      });
    } else {
      const eEl = document.getElementById('login-email');
      const pEl = document.getElementById('login-pass');
      eEl?.addEventListener('input', (ev) => { state.email = ev.target.value; });
      pEl?.addEventListener('input', (ev) => { state.password = ev.target.value; });

      document.getElementById('login-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        errorMsg = '';
        if (!state.email.trim() || !state.password) {
          errorMsg = 'Email universitas dan kata sandi wajib diisi.';
          render();
          return;
        }
        submitting = true;
        render();
        try {
          await api.login(state.email.trim(), state.password);
          toast('Berhasil masuk ke KOMETA', 'ok');
          window.location.href = '/dashboard.html';
        } catch (err) {
          submitting = false;
          errorMsg = err instanceof Error ? err.message : 'Gagal masuk. Periksa email dan kata sandi Anda.';
          render();
        }
      });
    }
  }

  render();
}

main();
