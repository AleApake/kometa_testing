import { api } from '../../../services/api.js';
import { resolveMediaSrc } from '../core/config.js';
import { iconSvg } from '../core/icons.js';
import { initAuthenticatedPage } from '../core/shell.js';
import { escapeHtml } from '../core/workflow.js';

initAuthenticatedPage({
  activeKey: 'pengaturan',
  titleKey: 'nav.pengaturan',
  onReady: async ({ state, mount, toast, setBreadcrumbs, refreshMaster }) => {
    const { user, orgs } = state;
    setBreadcrumbs([{ label: 'Dasbor', href: '/dashboard.html' }, { label: 'Pengaturan' }]);

    const userOrg = (orgs || []).find((o) => o.slug === user.org_id);
    const canEditOrg =
      Boolean(userOrg) &&
      (user.role === 'admin' || (user.role === 'kbom' && user.kbom_role === 'ketua'));

    let fullName = user.full_name || '';
    let theme = state.theme === 'dark' ? 'dark' : 'light';
    let lang = state.lang === 'en' ? 'en' : 'id';
    let notifApp = user.notif_prefs?.app ?? true;
    let notifEmail = user.notif_prefs?.email ?? true;

    let orgEmail = userOrg?.email || '';
    let orgAddress = userOrg?.address || '';
    let orgPhone = userOrg?.phone || '';

    const rawLogo = userOrg?.logoUrl || userOrg?.logo_url || '';
    const logoPreviewSrc = rawLogo ? resolveMediaSrc(rawLogo) : '';

    mount.innerHTML = `
      <div class="grid g2">
        <div class="card card-p">
          <h3 style="font-size:15px;font-weight:800;margin-bottom:14px">Profil &amp; Tampilan</h3>
          <form id="form-profile">
            <div class="field">
              <label for="st-name">Nama Lengkap</label>
              <input id="st-name" type="text" class="input" value="${escapeHtml(fullName)}" required />
            </div>

            <div class="f-row c2">
              <div class="field">
                <label for="st-theme">Tema Antarmuka</label>
                <select id="st-theme" class="select">
                  <option value="light"${theme === 'light' ? ' selected' : ''}>Terang (Light)</option>
                  <option value="dark"${theme === 'dark' ? ' selected' : ''}>Gelap (Dark)</option>
                </select>
              </div>
              <div class="field">
                <label for="st-lang">Bahasa</label>
                <select id="st-lang" class="select">
                  <option value="id"${lang === 'id' ? ' selected' : ''}>Bahasa Indonesia</option>
                  <option value="en"${lang === 'en' ? ' selected' : ''}>English</option>
                </select>
              </div>
            </div>

            <label class="checkrow">
              <input type="checkbox" id="st-notif-app"${notifApp ? ' checked' : ''} />
              <div>
                <b>Notifikasi Dalam Aplikasi</b>
                <span>Tampilkan notifikasi status surat di panel lonceng KOMETA.</span>
              </div>
            </label>

            <label class="checkrow">
              <input type="checkbox" id="st-notif-email"${notifEmail ? ' checked' : ''} />
              <div>
                <b>Notifikasi Email SMTP</b>
                <span>Kirim pemberitahuan ke email universitas ketika giliran persetujuan tiba.</span>
              </div>
            </label>

            <button type="submit" class="btn btn-pri" style="margin-top:8px">
              ${iconSvg('check', 15)} Simpan Preferensi
            </button>
          </form>
        </div>

        <div style="display:flex;flex-direction:column;gap:16px">
          <div class="card card-p">
            <h3 style="font-size:15px;font-weight:800;margin-bottom:14px">Keamanan Kata Sandi</h3>
            <form id="form-password">
              <div class="field">
                <label for="st-oldpw">Kata Sandi Saat Ini</label>
                <input id="st-oldpw" type="password" class="input" required />
              </div>
              <div class="field">
                <label for="st-newpw">Kata Sandi Baru (Minimal 8 karakter)</label>
                <input id="st-newpw" type="password" class="input" minlength="8" required />
              </div>
              <button type="submit" class="btn btn-sec">
                ${iconSvg('key', 15)} Perbarui Kata Sandi
              </button>
            </form>
          </div>

          ${
            canEditOrg && userOrg
              ? `
            <div class="card card-p">
              <h3 style="font-size:15px;font-weight:800;margin-bottom:14px">
                Kop &amp; Profil Organisasi (${escapeHtml(userOrg.short)})
              </h3>
              ${
                logoPreviewSrc
                  ? `<div style="margin-bottom:12px;display:flex;align-items:center;gap:10px">
                       <img src="${escapeHtml(logoPreviewSrc)}" alt="Logo ${escapeHtml(userOrg.short)}" style="width:44px;height:44px;object-fit:contain;border:1px solid var(--line);border-radius:8px;padding:4px;background:#fff" />
                       <span style="font-size:12px;color:var(--muted)">Logo aktif digunakan pada Kop Surat resmi.</span>
                     </div>`
                  : ''
              }
              <form id="form-org">
                <div class="field">
                  <label for="org-email">Email Resmi Organisasi</label>
                  <input id="org-email" type="email" class="input" value="${escapeHtml(orgEmail)}" />
                </div>
                <div class="field">
                  <label for="org-addr">Alamat Sekretariat</label>
                  <input id="org-addr" type="text" class="input" value="${escapeHtml(orgAddress)}" />
                </div>
                <div class="field">
                  <label for="org-phone">Telepon</label>
                  <input id="org-phone" type="text" class="input" value="${escapeHtml(orgPhone)}" />
                </div>
                <div class="field">
                  <label for="org-logo">Logo Organisasi (PNG/JPG/WEBP · Maks 2 MB)</label>
                  <input id="org-logo" type="file" accept="image/png,image/jpeg,image/webp" class="input" style="padding:7px" />
                </div>
                <button type="submit" class="btn btn-pri">
                  ${iconSvg('check', 15)} Simpan Profil Organisasi
                </button>
              </form>
            </div>
          `
              : ''
          }
        </div>
      </div>
    `;

    mount.querySelector('#form-profile')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nextName = mount.querySelector('#st-name').value.trim() || user.full_name;
      const nextTheme = mount.querySelector('#st-theme').value === 'dark' ? 'dark' : 'light';
      const nextLang = mount.querySelector('#st-lang').value === 'en' ? 'en' : 'id';
      const nextApp = mount.querySelector('#st-notif-app').checked;
      const nextEmail = mount.querySelector('#st-notif-email').checked;

      try {
        await api.updatePreferences({
          full_name: nextName,
          theme: nextTheme,
          lang: nextLang,
          notif_prefs: { app: nextApp, email: nextEmail },
        });
        const langChanged = nextLang !== state.lang;
        state.theme = nextTheme;
        state.lang = nextLang;
        document.documentElement.setAttribute('data-theme', nextTheme);
        document.documentElement.setAttribute('lang', nextLang);
        try {
          localStorage.setItem('kometa_ui_theme', nextTheme);
          localStorage.setItem('kometa_ui_lang', nextLang);
        } catch {
          // ignore storage errors
        }
        toast('Preferensi akun disimpan', 'ok');
        if (langChanged) {
          setTimeout(() => window.location.reload(), 400);
        }
      } catch (err) {
        toast('Gagal menyimpan profil', 'err', err.message);
      }
    });

    mount.querySelector('#form-password')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const oldPw = mount.querySelector('#st-oldpw').value;
      const newPw = mount.querySelector('#st-newpw').value;
      try {
        const res = await api.changePassword(oldPw, newPw);
        mount.querySelector('#st-oldpw').value = '';
        mount.querySelector('#st-newpw').value = '';
        toast('Kata sandi diperbarui', 'ok', res?.detail || '');
      } catch (err) {
        toast('Gagal mengubah kata sandi', 'err', err.message);
      }
    });

    mount.querySelector('#form-org')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!userOrg) return;
      const email = mount.querySelector('#org-email').value.trim();
      const address = mount.querySelector('#org-addr').value.trim();
      const phone = mount.querySelector('#org-phone').value.trim();
      const fileInput = mount.querySelector('#org-logo');
      const logoFile = fileInput?.files?.[0] || null;

      try {
        if (logoFile) {
          const fd = new FormData();
          fd.append('email', email);
          fd.append('address', address);
          fd.append('phone', phone);
          fd.append('logo', logoFile);
          await api.uploadOrgLogo(userOrg.slug, fd);
        } else {
          await api.updateOrg(userOrg.slug, { email, address, phone });
        }
        await refreshMaster();
        if (fileInput) fileInput.value = '';
        toast('Profil organisasi diperbarui', 'ok');
      } catch (err) {
        toast('Gagal memperbarui organisasi', 'err', err.message);
      }
    });
  },
});
