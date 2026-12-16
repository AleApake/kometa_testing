import { api } from '../../../services/api.js';
import { tr } from '../core/i18n.js';
import { iconSvg } from '../core/icons.js';
import { initAuthenticatedPage } from '../core/shell.js';
import { escapeHtml, validateWorkflowCompleteness } from '../core/workflow.js';

initAuthenticatedPage({
  activeKey: 'workflow',
  titleKey: 'nav.workflow',
  adminOnly: true,
  onReady: async ({ state, mount, toast, setBreadcrumbs, refreshMaster }) => {
    const { lang } = state;
    setBreadcrumbs([{ label: 'Administrasi' }, { label: tr(lang, 'nav.workflow') }]);

    const v = {
      selectedOrgSlug: state.workflows[0]?.orgId || '',
      draftWf: state.workflows[0] ? JSON.parse(JSON.stringify(state.workflows[0])) : null,
      saving: false,
      confirmDelete: false,
      selectedByTypeSlug: (() => {
        const preferred =
          state.templates.find((t) => /pinjam|fasilitas/i.test(t.slug) || /pinjam|fasilitas/i.test(t.name)) ||
          state.templates[0];
        return preferred?.slug || '';
      })(),
    };

    function syncSelectedWf(orgSlug) {
      v.selectedOrgSlug = orgSlug;
      const found = state.workflows.find((w) => w.orgId === orgSlug);
      v.draftWf = found ? JSON.parse(JSON.stringify(found)) : null;
      v.confirmDelete = false;
    }

    function render() {
      const activeOfficials = state.officials.filter((o) => o.is_active);
      const activeOfficialSlugs = new Set(activeOfficials.map((o) => o.slug));

      if (state.workflows.length === 0) {
        mount.innerHTML = `
          <div class="section-t"><div><h2>${escapeHtml(tr(lang, 'nav.workflow'))}</h2></div></div>
          <div class="card card-p">
            <div class="empty">
              <div class="eic">${iconSvg('workflow', 24)}</div>
              <b>Belum ada Organisasi KBOM terdaftar</b>
              <p>Sistem dimulai dari kondisi kosong tanpa alur persetujuan bawaan. Daftarkan Organisasi KBOM terlebih dahulu sebelum menyusun alur persetujuan.</p>
              <a href="/admin/organisasi.html?tab=kbom" class="btn btn-pri btn-sm" style="margin-top:10px;text-decoration:none">Buka Manajemen KBOM</a>
            </div>
          </div>`;
        return;
      }

      if (!v.selectedOrgSlug || !state.workflows.some((w) => w.orgId === v.selectedOrgSlug)) {
        syncSelectedWf(state.workflows[0].orgId);
      }

      const wf = v.draftWf;
      const currentByTypeValue = (v.selectedByTypeSlug && wf?.byType?.[v.selectedByTypeSlug]?.bemU) || '';

      mount.innerHTML = `
        <div class="section-t">
          <div>
            <h2>${escapeHtml(tr(lang, 'nav.workflow'))}</h2>
            <p class="sub">Susun tahapan berurutan atau paralel untuk setiap organisasi KBOM sebelum pengajuan resmi dibuka.</p>
          </div>
          <div class="page-head-actions">
            ${
              wf
                ? `<button type="button" id="btn-wf-del" class="btn btn-sec btn-sm" ${v.saving ? 'disabled' : ''} style="color:var(--err)">${iconSvg('trash', 14)} Reset / Hapus Alur</button>`
                : ''
            }
            <button type="button" id="btn-wf-save" class="btn btn-pri btn-sm" ${v.saving || !wf ? 'disabled' : ''}>
              ${iconSvg('check', 15)} ${v.saving ? 'Menyimpan...' : 'Simpan Konfigurasi Alur'}
            </button>
          </div>
        </div>

        ${
          activeOfficials.length === 0
            ? `<div class="reject-card" style="margin-bottom:16px">
                 <h3>Belum Ada Pejabat Penyetuju Aktif</h3>
                 <p style="font-size:13px;margin:4px 0 8px">Anda belum mendaftarkan Pejabat Kampus yang aktif (misalnya Kaprodi, Dekan, Pembina, Presiden Mahasiswa, atau Direktur DKKA). Alur persetujuan tidak dapat diaktifkan sebelum minimal 1 pejabat aktif tersedia.</p>
                 <a href="/admin/organisasi.html?tab=officials" class="btn btn-sec btn-sm" style="text-decoration:none">Tambah Pejabat di Unit &amp; Pejabat</a>
               </div>`
            : ''
        }

        <div class="card card-p" style="margin-bottom:16px">
          <div class="f-row c2" style="align-items:end">
            <div class="field" style="margin-bottom:0">
              <label for="wf-org">Pilih Organisasi KBOM</label>
              <select id="wf-org" class="select">
                ${state.workflows
                  .map(
                    (w) =>
                      `<option value="${escapeHtml(w.orgId)}" ${w.orgId === v.selectedOrgSlug ? 'selected' : ''}>[${escapeHtml(w.category)}] ${escapeHtml(w.orgName)} (${w.isActive ? 'Aktif' : 'Belum Aktif'})</option>`
                  )
                  .join('')}
              </select>
            </div>

            ${
              wf
                ? `<label class="checkrow" style="margin-bottom:0">
                     <input id="wf-active" type="checkbox" ${wf.isActive ? 'checked' : ''} />
                     <div>
                       <div style="display:flex;align-items:center;gap:8px">
                         <b>Alur Aktif</b>
                         <span class="badge ${wf.isActive ? 'b-ok' : 'b-mut'}">${wf.isActive ? 'Aktif untuk Pengajuan' : 'Nonaktif / Draft Config'}</span>
                       </div>
                       <span>Alur wajib memiliki minimal 1 tahap pejabat aktif sebelum dapat diaktifkan. Perubahan hanya berlaku bagi pengajuan surat baru.</span>
                     </div>
                   </label>`
                : ''
            }
          </div>
        </div>

        ${
          wf
            ? `<div class="grid g2">
                 <div class="card">
                   <div class="card-h">
                     <h3>Rantai Tahap Persetujuan (${wf.stages.length} Tahap)</h3>
                     <button type="button" id="btn-add-stage" class="btn btn-sec btn-sm">${iconSvg('add', 14)} Tambah Tahap</button>
                   </div>
                   <div class="card-b">
                     ${
                       wf.stages.length === 0
                         ? `<div class="empty" style="padding:24px 12px">
                              <div class="eic">${iconSvg('workflow', 20)}</div>
                              <b>Belum ada tahap persetujuan</b>
                              <p>Klik <b>Tambah Tahap</b> untuk menentukan urutan pejabat pemeriksa sesuai kategori <b>${escapeHtml(wf.category)}</b>.</p>
                            </div>`
                         : wf.stages
                             .map(
                               (st, idx) => `
                               <div style="border:1px solid var(--line);border-radius:12px;padding:14px;margin-bottom:12px;background:var(--surface2)">
                                 <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px">
                                   <b>Tahap ${idx + 1}</b>
                                   <div style="display:flex;gap:6px;align-items:center">
                                     <select class="select" style="height:32px;width:auto;font-size:12px" data-st-mode="${idx}" aria-label="Mode tahap ${idx + 1}">
                                       <option value="sequential" ${st.mode === 'sequential' ? 'selected' : ''}>Berurutan (1 Pejabat)</option>
                                       <option value="parallel" ${st.mode === 'parallel' ? 'selected' : ''}>Paralel (Multi Pejabat)</option>
                                     </select>
                                     <button type="button" class="icon-btn" style="width:30px;height:30px" ${idx === 0 ? 'disabled' : ''} data-st-up="${idx}" aria-label="Naikkan tahap">&uarr;</button>
                                     <button type="button" class="icon-btn" style="width:30px;height:30px" ${idx === wf.stages.length - 1 ? 'disabled' : ''} data-st-down="${idx}" aria-label="Turunkan tahap">&darr;</button>
                                     <button type="button" class="icon-btn" style="width:30px;height:30px;color:var(--err)" data-st-del="${idx}" aria-label="Hapus tahap">${iconSvg('trash', 14)}</button>
                                   </div>
                                 </div>
                                 ${
                                   st.mode === 'sequential'
                                     ? `<select class="select" data-st-single="${idx}" aria-label="Pejabat tahap ${idx + 1}">
                                          <option value="">-- Pilih Pejabat Penyetuju --</option>
                                          ${activeOfficials
                                            .map((o) => `<option value="${escapeHtml(o.slug)}" ${st.approvers[0] === o.slug ? 'selected' : ''}>${escapeHtml(o.title)} — ${escapeHtml(o.name)}</option>`)
                                            .join('')}
                                          ${
                                            st.approvers[0] && !activeOfficialSlugs.has(st.approvers[0])
                                              ? `<option value="${escapeHtml(st.approvers[0])}" selected>${escapeHtml(st.approvers[0])} (Nonaktif / Tidak Ditemukan)</option>`
                                              : ''
                                          }
                                        </select>`
                                     : `<div style="display:grid;gap:6px">
                                          <div style="font-size:12px;color:var(--muted)">Pilih beberapa pejabat yang menyetujui secara paralel pada tahap ini:</div>
                                          ${
                                            activeOfficials.length === 0
                                              ? `<div style="font-size:12.5px;color:var(--warn)">Tidak ada pejabat aktif yang dapat dipilih.</div>`
                                              : activeOfficials
                                                  .map(
                                                    (o) => `
                                                    <label class="checkrow" style="margin-bottom:0;padding:6px 10px">
                                                      <input type="checkbox" data-st-par-idx="${idx}" data-st-par-off="${escapeHtml(o.slug)}" ${st.approvers.includes(o.slug) ? 'checked' : ''} />
                                                      <span style="font-size:12.5px;color:var(--ink2)">${escapeHtml(o.title)} (${escapeHtml(o.name)})</span>
                                                    </label>`
                                                  )
                                                  .join('')
                                          }
                                        </div>`
                                 }
                               </div>`
                             )
                             .join('')
                     }
                   </div>
                 </div>

                 <div style="display:flex;flex-direction:column;gap:16px">
                   <div class="card">
                     <div class="card-h"><h3>Tertuju Surat yang Diizinkan</h3></div>
                     <div class="card-b">
                       <p style="font-size:12.5px;color:var(--muted);margin-bottom:10px">
                         Pejabat yang dapat dipilih sebagai tujuan ("Kepada Yth.") oleh ${escapeHtml(wf.orgName)}. Jika tidak dicentang, organisasi dapat memilih seluruh pejabat aktif.
                       </p>
                       ${
                         activeOfficials.length === 0
                           ? `<div style="font-size:12.5px;color:var(--muted)">Belum ada pejabat aktif terdaftar.</div>`
                           : activeOfficials
                               .map(
                                 (o) => `
                                 <label class="checkrow" style="padding:8px 12px">
                                   <input type="checkbox" data-wf-target="${escapeHtml(o.slug)}" ${wf.allowedTargets.includes(o.slug) ? 'checked' : ''} />
                                   <div><b>${escapeHtml(o.title)}</b><span>${escapeHtml(o.name)}</span></div>
                                 </label>`
                               )
                               .join('')
                       }
                     </div>
                   </div>

                   <div class="card">
                     <div class="card-h"><h3>Aturan Perwakilan BEM U (KBOM-2025)</h3></div>
                     <div class="card-b">
                       ${
                         state.templates.length === 0
                           ? `<p style="font-size:12.5px;color:var(--muted)">Tambahkan template surat terlebih dahulu bila ingin menetapkan penggantian perwakilan BEM Universitas per jenis surat.</p>`
                           : `
                             <div class="field">
                               <label for="wf-tpl-rule">Jenis / Template Surat</label>
                               <select id="wf-tpl-rule" class="select">
                                 ${state.templates.map((t) => `<option value="${escapeHtml(t.slug)}" ${t.slug === v.selectedByTypeSlug ? 'selected' : ''}>[${escapeHtml(t.code)}] ${escapeHtml(t.name)}</option>`).join('')}
                               </select>
                             </div>
                             <div class="field" style="margin-bottom:0">
                               <label for="wf-bemu">Pengganti Perwakilan BEM Universitas</label>
                               <select id="wf-bemu" class="select">
                                 <option value="">-- Gunakan Rantai Default Organisasi --</option>
                                 ${activeOfficials.map((o) => `<option value="${escapeHtml(o.slug)}" ${currentByTypeValue === o.slug ? 'selected' : ''}>${escapeHtml(o.title)} — ${escapeHtml(o.name)}</option>`).join('')}
                               </select>
                               <div class="f-hint">Sesuai Panduan KBOM-2025: peminjaman fasilitas/sarana dapat dialihkan dari Presiden Mahasiswa ke Wakil Presiden Mahasiswa BEM U bila sudah didaftarkan.</div>
                             </div>`
                       }
                     </div>
                   </div>
                 </div>
               </div>`
            : ''
        }

        ${
          v.confirmDelete && wf
            ? `<div class="mback" role="dialog" aria-modal="true" aria-label="Konfirmasi Hapus Alur Persetujuan">
                 <div class="modal">
                   <div class="m-head">
                     <h3>Hapus / Reset Alur Persetujuan</h3>
                     <button type="button" id="wfd-close" class="icon-btn" style="width:32px;height:32px">${iconSvg('close', 16)}</button>
                   </div>
                   <div class="m-body">
                     <p style="font-size:13.5px;line-height:1.55">
                       Apakah Anda yakin ingin menghapus konfigurasi alur persetujuan untuk <b>${escapeHtml(wf.orgName)}</b>?
                       Status alur akan kembali menjadi nonaktif dan surat baru tidak dapat diajukan sampai alur dikonfigurasi ulang. Snapshot surat yang sudah berjalan tetap aman di database.
                     </p>
                   </div>
                   <div class="m-foot">
                     <button type="button" id="wfd-cancel" class="btn btn-sec">Batal</button>
                     <button type="button" id="wfd-confirm" class="btn btn-dan" ${v.saving ? 'disabled' : ''}>Ya, Hapus Konfigurasi Alur</button>
                   </div>
                 </div>
               </div>`
            : ''
        }
      `;

      document.getElementById('wf-org')?.addEventListener('change', (e) => {
        syncSelectedWf(e.target.value);
        render();
      });
      document.getElementById('wf-active')?.addEventListener('change', (e) => {
        if (v.draftWf) { v.draftWf.isActive = e.target.checked; render(); }
      });

      document.getElementById('btn-add-stage')?.addEventListener('click', () => {
        if (!v.draftWf) return;
        if (activeOfficials.length === 0) {
          toast('Belum ada Pejabat Penyetuju aktif', 'warn', 'Tambahkan pejabat di menu Unit & Pejabat terlebih dahulu.');
          return;
        }
        v.draftWf.stages.push({
          order: v.draftWf.stages.length + 1,
          phase: 'tahap2',
          mode: 'sequential',
          approvers: [activeOfficials[0].slug],
        });
        render();
      });

      mount.querySelectorAll('[data-st-mode]').forEach((el) => {
        el.addEventListener('change', (e) => {
          const idx = Number(el.getAttribute('data-st-mode'));
          const mode = e.target.value;
          const st = v.draftWf.stages[idx];
          st.mode = mode;
          if (mode === 'sequential') st.approvers = st.approvers.slice(0, 1);
          render();
        });
      });
      mount.querySelectorAll('[data-st-up]').forEach((el) => {
        el.addEventListener('click', () => {
          const idx = Number(el.getAttribute('data-st-up'));
          if (idx <= 0) return;
          const arr = v.draftWf.stages;
          [arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]];
          v.draftWf.stages = arr.map((s, i) => ({ ...s, order: i + 1 }));
          render();
        });
      });
      mount.querySelectorAll('[data-st-down]').forEach((el) => {
        el.addEventListener('click', () => {
          const idx = Number(el.getAttribute('data-st-down'));
          const arr = v.draftWf.stages;
          if (idx >= arr.length - 1) return;
          [arr[idx + 1], arr[idx]] = [arr[idx], arr[idx + 1]];
          v.draftWf.stages = arr.map((s, i) => ({ ...s, order: i + 1 }));
          render();
        });
      });
      mount.querySelectorAll('[data-st-del]').forEach((el) => {
        el.addEventListener('click', () => {
          const idx = Number(el.getAttribute('data-st-del'));
          v.draftWf.stages = v.draftWf.stages.filter((_, i) => i !== idx).map((s, i) => ({ ...s, order: i + 1 }));
          render();
        });
      });
      mount.querySelectorAll('[data-st-single]').forEach((el) => {
        el.addEventListener('change', (e) => {
          const idx = Number(el.getAttribute('data-st-single'));
          v.draftWf.stages[idx].approvers = e.target.value ? [e.target.value] : [];
        });
      });
      mount.querySelectorAll('[data-st-par-idx]').forEach((cb) => {
        cb.addEventListener('change', () => {
          const idx = Number(cb.getAttribute('data-st-par-idx'));
          const slug = cb.getAttribute('data-st-par-off');
          const st = v.draftWf.stages[idx];
          if (cb.checked) {
            if (!st.approvers.includes(slug)) st.approvers.push(slug);
          } else {
            st.approvers = st.approvers.filter((x) => x !== slug);
          }
        });
      });
      mount.querySelectorAll('[data-wf-target]').forEach((cb) => {
        cb.addEventListener('change', () => {
          const slug = cb.getAttribute('data-wf-target');
          if (cb.checked) {
            if (!v.draftWf.allowedTargets.includes(slug)) v.draftWf.allowedTargets.push(slug);
          } else {
            v.draftWf.allowedTargets = v.draftWf.allowedTargets.filter((x) => x !== slug);
          }
        });
      });

      document.getElementById('wf-tpl-rule')?.addEventListener('change', (e) => {
        v.selectedByTypeSlug = e.target.value;
        render();
      });
      document.getElementById('wf-bemu')?.addEventListener('change', (e) => {
        if (!v.draftWf || !v.selectedByTypeSlug) return;
        const nextByType = { ...(v.draftWf.byType || {}) };
        if (!e.target.value) {
          delete nextByType[v.selectedByTypeSlug];
        } else {
          nextByType[v.selectedByTypeSlug] = { ...(nextByType[v.selectedByTypeSlug] || {}), bemU: e.target.value };
        }
        v.draftWf.byType = nextByType;
      });

      document.getElementById('btn-wf-save')?.addEventListener('click', async () => {
        if (!v.draftWf) return;
        const errMsg = validateWorkflowCompleteness(v.draftWf, activeOfficialSlugs);
        if (errMsg) {
          toast('Konfigurasi alur belum lengkap', 'warn', errMsg);
          return;
        }
        v.saving = true;
        render();
        try {
          await api.saveWorkflow(v.draftWf.orgId, {
            isActive: v.draftWf.isActive,
            allowedTargets: v.draftWf.allowedTargets,
            stages: v.draftWf.stages,
            byType: v.draftWf.byType,
          });
          await refreshMaster();
          syncSelectedWf(v.draftWf.orgId);
          toast('Konfigurasi alur persetujuan tersimpan ke database', 'ok', v.draftWf.orgName);
        } catch (err) {
          toast('Gagal menyimpan alur', 'err', err instanceof Error ? err.message : '');
        } finally {
          v.saving = false;
          render();
        }
      });

      document.getElementById('btn-wf-del')?.addEventListener('click', () => { v.confirmDelete = true; render(); });
      document.getElementById('wfd-close')?.addEventListener('click', () => { v.confirmDelete = false; render(); });
      document.getElementById('wfd-cancel')?.addEventListener('click', () => { v.confirmDelete = false; render(); });
      document.getElementById('wfd-confirm')?.addEventListener('click', async () => {
        if (!v.draftWf) return;
        v.saving = true;
        render();
        try {
          await api.deleteWorkflow(v.draftWf.orgId);
          await refreshMaster();
          syncSelectedWf(v.draftWf.orgId);
          toast('Konfigurasi alur organisasi direset', 'ok', v.draftWf?.orgName || '');
        } catch (err) {
          toast('Gagal menghapus alur', 'err', err instanceof Error ? err.message : '');
        } finally {
          v.saving = false;
          v.confirmDelete = false;
          render();
        }
      });
    }

    render();
  },
});
