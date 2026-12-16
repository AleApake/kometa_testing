import { api } from '../../../services/api.js';
import { getPathSegmentAfter, getQueryParam } from '../core/config.js';
import { tr } from '../core/i18n.js';
import { iconSvg } from '../core/icons.js';
import { bindPaperSheetEvents, renderPaperSheetHtml } from '../core/paper-sheet.js';
import { initAuthenticatedPage } from '../core/shell.js';
import { escapeHtml } from '../core/workflow.js';

const ALL_CATEGORIES = ['HIMA', 'BEM', 'UKM', 'Komunitas'];

function resolveTemplateSlug() {
  const q = getQueryParam('id');
  if (q) return q;
  const seg = getPathSegmentAfter('template');
  if (!seg || seg === 'template.html') return null;
  return seg;
}

initAuthenticatedPage({
  activeKey: 'template',
  titleKey: 'nav.template',
  adminOnly: true,
  onReady: async ({ state, mount, toast, openConfirmModal, setBreadcrumbs, refreshMaster }) => {
    const { lang } = state;
    const detailSlug = resolveTemplateSlug();

    if (detailSlug) {
      const tpl = state.templates.find((t) => t.slug === detailSlug);
      const sampleOrg = state.orgs[0];
      setBreadcrumbs(
        [{ label: 'Template Surat', href: '/admin/template.html' }, { label: tpl?.code || 'Detail' }],
        tpl?.name || 'Detail Template'
      );
      if (!tpl) {
        mount.innerHTML = `<div class="card card-p">Template tidak ditemukan.</div>`;
        return;
      }
      const sampleLetter = {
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
      };
      mount.innerHTML = `
        <div class="section-t">
          <div><h2>[${escapeHtml(tpl.code)}] ${escapeHtml(tpl.name)}</h2><p class="sub">${escapeHtml(tpl.desc || 'Pratinjau struktur & layout A4')}</p></div>
          <a href="/admin/template.html" class="btn btn-sec btn-sm" style="text-decoration:none">${iconSvg('back', 14)} Kembali</a>
        </div>
        <div class="grid g2">
          <div class="card card-p">
            <h3 style="font-size:15px;font-weight:800;margin-bottom:12px">Struktur Template [${escapeHtml(tpl.code)}]</h3>
            <div class="kv-row"><div class="kv-lbl">Nama</div><div class="kv-val"><b>${escapeHtml(tpl.name)}</b></div></div>
            <div class="kv-row"><div class="kv-lbl">Deskripsi</div><div class="kv-val">${escapeHtml(tpl.desc || '—')}</div></div>
            <div class="kv-row"><div class="kv-lbl">Kategori Berlaku</div><div class="kv-val">${(tpl.allowedCategories || []).length ? escapeHtml(tpl.allowedCategories.join(', ')) : 'Semua Kategori KBOM'}</div></div>
            <div class="kv-row"><div class="kv-lbl">Alur Rujukan</div><div class="kv-val">${escapeHtml(tpl.target || 'Mengikuti konfigurasi Workflow organisasi')}</div></div>
            <div class="kv-row"><div class="kv-lbl">Status</div><div class="kv-val">${tpl.active ? 'Aktif' : 'Nonaktif'}</div></div>
            <div style="margin-top:14px">
              <b>Pertanyaan Form Tambahan:</b>
              <ul style="margin:6px 0 0 18px;font-size:13px">
                ${
                  (tpl.questions || []).length
                    ? tpl.questions.map((q) => `<li>${escapeHtml(q.label)} (${escapeHtml(q.type)}${q.req ? ', wajib' : ''})</li>`).join('')
                    : `<li style="color:var(--muted)">Hanya menggunakan field standar kegiatan.</li>`
                }
              </ul>
            </div>
          </div>
          <div class="card card-p pv-inline">
            <h3 style="font-size:15px;font-weight:800;margin-bottom:10px">Pratinjau Layout Surat</h3>
            <div id="tpl-paper-wrap">${renderPaperSheetHtml({ letter: sampleLetter, org: sampleOrg, state, previewMode: true })}</div>
          </div>
        </div>`;
      bindPaperSheetEvents(mount, null, toast);
      return;
    }

    setBreadcrumbs([{ label: 'Administrasi' }, { label: tr(lang, 'nav.template') }]);

    const v = {
      search: '',
      modalOpen: false,
      editingTpl: null,
      tName: '',
      tCode: '',
      tDesc: '',
      tTarget: '',
      tBody: 'Dengan ini kami dari "{{asal_instansi}}" mengajukan permohonan terkait kegiatan **"{{nama_acara}}"**.',
      tCategories: [],
      tQuestions: [],
      tFields: [],
      tShowPengesahan: true,
    };

    function renderList() {
      const wrap = document.getElementById('tpl-table-wrap');
      if (!wrap) return;
      const filtered = state.templates.filter((t) =>
        `${t.name} ${t.code} ${t.desc}`.toLowerCase().includes(v.search.toLowerCase())
      );
      if (filtered.length === 0) {
        wrap.innerHTML = `<div class="card card-p empty"><div class="eic">${iconSvg('template', 22)}</div><b>Belum ada Template Surat Operasional</b><p>Buat template jenis surat (misal: Peminjaman Fasilitas, Perizinan Acara, Pengajuan Dana) agar pengurus KBOM dapat mulai menyusun surat.</p></div>`;
        return;
      }
      wrap.innerHTML = `
        <div class="table-wrap">
          <table class="tbl">
            <thead>
              <tr><th>Kode</th><th>Nama Template &amp; Deskripsi</th><th>Kategori Berlaku</th><th>Pertanyaan / Field</th><th>Status</th><th style="text-align:right">Aksi</th></tr>
            </thead>
            <tbody>
              ${filtered
                .map((t) => {
                  const tHref = `/admin/template.html?id=${encodeURIComponent(t.slug)}`;
                  return `
                    <tr class="rowlink" data-href="${tHref}">
                      <td class="mono"><b>[${escapeHtml(t.code)}]</b></td>
                      <td><b>${escapeHtml(t.name)}</b><div class="t-sub">${escapeHtml(t.desc || '—')}</div></td>
                      <td>${(t.allowedCategories || []).length ? escapeHtml(t.allowedCategories.join(', ')) : 'Semua Kategori KBOM'}</td>
                      <td>${(t.questions || []).length} pertanyaan · ${(t.fields || []).length} field</td>
                      <td><span class="badge ${t.active ? 'b-ok' : 'b-mut'}">${t.active ? 'Aktif' : 'Nonaktif'}</span></td>
                      <td style="text-align:right" data-stop="1">
                        <div style="display:inline-flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">
                          <button type="button" class="btn btn-sec btn-sm" data-tp-edit="${escapeHtml(t.slug)}">Edit</button>
                          <button type="button" class="btn btn-sec btn-sm" data-tp-toggle="${escapeHtml(t.slug)}">${t.active ? 'Nonaktifkan' : 'Aktifkan'}</button>
                          <button type="button" class="btn btn-dan btn-sm" data-tp-del="${escapeHtml(t.slug)}">Hapus</button>
                          <a href="${tHref}" class="btn btn-pri btn-sm" style="text-decoration:none">Pratinjau</a>
                        </div>
                      </td>
                    </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>`;

      wrap.querySelectorAll('tr[data-href]').forEach((row) => {
        row.addEventListener('click', (e) => {
          if (e.target.closest('[data-stop]')) return;
          window.location.href = row.getAttribute('data-href');
        });
      });
      wrap.querySelectorAll('[data-tp-edit]').forEach((b) => {
        b.addEventListener('click', () => {
          const tpl = state.templates.find((x) => x.slug === b.getAttribute('data-tp-edit'));
          if (!tpl) return;
          v.editingTpl = tpl;
          v.tName = tpl.name; v.tCode = tpl.code; v.tDesc = tpl.desc || ''; v.tTarget = tpl.target || '';
          v.tBody = tpl.body || ''; v.tCategories = [...(tpl.allowedCategories || [])];
          v.tQuestions = (tpl.questions || []).map((q) => ({ ...q }));
          v.tFields = (tpl.fields || []).map((f) => ({ ...f }));
          v.tShowPengesahan = tpl.layoutConfig?.showPengesahan !== false;
          v.modalOpen = true;
          render();
        });
      });
      wrap.querySelectorAll('[data-tp-toggle]').forEach((b) => {
        b.addEventListener('click', async () => {
          const tpl = state.templates.find((x) => x.slug === b.getAttribute('data-tp-toggle'));
          if (!tpl) return;
          try {
            await api.updateTemplate(tpl.slug, { active: !tpl.active });
            await refreshMaster();
            toast(!tpl.active ? 'Template diaktifkan' : 'Template dinonaktifkan', 'ok');
            renderList();
          } catch (err) {
            toast('Gagal mengubah template', 'err', err instanceof Error ? err.message : '');
          }
        });
      });
      wrap.querySelectorAll('[data-tp-del]').forEach((b) => {
        b.addEventListener('click', () => {
          const tpl = state.templates.find((x) => x.slug === b.getAttribute('data-tp-del'));
          if (!tpl) return;
          openConfirmModal({
            title: 'Hapus Template Surat',
            message: `Yakin ingin menghapus template "${tpl.name}" permanen?`,
            confirmText: 'Hapus',
            danger: true,
            onConfirm: async () => {
              await api.deleteTemplate(tpl.slug);
              await refreshMaster();
              toast('Template dihapus permanen', 'ok');
              renderList();
            },
          });
        });
      });
    }

    function render() {
      mount.innerHTML = `
        <div class="section-t">
          <div>
            <h2>${escapeHtml(tr(lang, 'nav.template'))}</h2>
            <p class="sub">Kelola jenis surat resmi, redaksi standar, kategori organisasi berlaku, dan pertanyaan tambahan.</p>
          </div>
          <div class="page-head-actions">
            <button type="button" id="btn-new-tpl" class="btn btn-pri btn-sm">${iconSvg('add', 15)} Template Baru</button>
          </div>
        </div>

        <div class="toolbar">
          <div class="searchbox">
            ${iconSvg('search', 16)}
            <input id="tp-search" type="search" class="input" placeholder="Cari nama atau kode template..." value="${escapeHtml(v.search)}" />
          </div>
        </div>

        <div id="tpl-table-wrap"></div>

        ${
          v.modalOpen
            ? `<div class="mback" role="dialog" aria-modal="true" aria-label="${v.editingTpl ? 'Edit Template' : 'Tambah Template'}">
                 <div class="modal wide">
                   <div class="m-head">
                     <h3>${v.editingTpl ? `Edit Template — [${escapeHtml(v.editingTpl.code)}]` : 'Tambah Template Surat Baru'}</h3>
                     <button type="button" id="tm-close" class="icon-btn" style="width:32px;height:32px">${iconSvg('close', 16)}</button>
                   </div>
                   <form id="tpl-modal-form">
                     <div class="m-body">
                       <div class="f-row c2">
                         <div class="field"><label for="tp-name">Nama Jenis Surat <span class="req">*</span></label><input id="tp-name" class="input" required placeholder="Contoh: Peminjaman Fasilitas" value="${escapeHtml(v.tName)}" /></div>
                         <div class="field"><label for="tp-code">Kode Surat (KBOM-2025) <span class="req">*</span></label><input id="tp-code" class="input mono" required placeholder="Contoh: P, I, A, K" value="${escapeHtml(v.tCode)}" /></div>
                       </div>
                       <div class="f-row c2">
                         <div class="field"><label for="tp-desc">Deskripsi Singkat</label><input id="tp-desc" class="input" value="${escapeHtml(v.tDesc)}" /></div>
                         <div class="field"><label for="tp-target">Ringkasan Alur Rujukan</label><input id="tp-target" class="input" placeholder="Opsional: Ketum -> Dekan -> DKKA" value="${escapeHtml(v.tTarget)}" /></div>
                       </div>
                       <div class="field">
                         <label>Kategori Organisasi yang Diizinkan (kosongkan = semua kategori)</label>
                         <div style="display:flex;gap:8px;flex-wrap:wrap">
                           ${ALL_CATEGORIES.map(
                             (cat) => `
                             <label class="checkrow" style="margin-bottom:0;padding:6px 12px">
                               <input type="checkbox" data-tp-cat="${cat}" ${v.tCategories.includes(cat) ? 'checked' : ''} />
                               <span style="color:var(--ink2);font-weight:700">${cat}</span>
                             </label>`
                           ).join('')}
                         </div>
                       </div>
                       <div class="field">
                         <label for="tp-body">Paragraf Standar Redaksi Surat</label>
                         <textarea id="tp-body" class="input" rows="4">${escapeHtml(v.tBody)}</textarea>
                         <div class="f-hint">Placeholder: <span class="mono">{{nama_acara}}</span>, <span class="mono">{{asal_instansi}}</span>, <span class="mono">{{tertuju}}</span>, <span class="mono">{{hari}}</span>, <span class="mono">{{tanggal}}</span>, <span class="mono">{{tempat}}</span>.</div>
                       </div>
                       <label class="checkrow" style="margin-bottom:14px">
                         <input id="tp-pengesahan" type="checkbox" ${v.tShowPengesahan ? 'checked' : ''} />
                         <div><b>Sertakan Lembar Pengesahan Resmi</b><span>Menyesuaikan format tabel borderless 4 kategori (HIMA / BEM / UKM / Komunitas).</span></div>
                       </label>

                       <div style="border-top:1px solid var(--line2);padding-top:12px;margin-bottom:12px">
                         <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
                           <b style="font-size:13px">Pertanyaan Tambahan (${v.tQuestions.length})</b>
                           <button type="button" id="btn-add-q" class="btn btn-sec btn-sm">+ Pertanyaan</button>
                         </div>
                         ${v.tQuestions
                           .map(
                             (q, idx) => `
                             <div style="display:flex;gap:6px;margin-bottom:6px;align-items:center">
                               <input class="input" placeholder="Label pertanyaan (misal: Estimasi Dana)" data-q-lbl="${idx}" value="${escapeHtml(q.label)}" />
                               <select class="select" style="width:130px" data-q-type="${idx}">
                                 <option value="text" ${q.type === 'text' ? 'selected' : ''}>Teks</option>
                                 <option value="textarea" ${q.type === 'textarea' ? 'selected' : ''}>Paragraf</option>
                                 <option value="number" ${q.type === 'number' ? 'selected' : ''}>Angka</option>
                                 <option value="date" ${q.type === 'date' ? 'selected' : ''}>Tanggal</option>
                               </select>
                               <label style="font-size:12px;white-space:nowrap;display:inline-flex;gap:4px;align-items:center">
                                 <input type="checkbox" data-q-req="${idx}" ${q.req ? 'checked' : ''} /> Wajib
                               </label>
                               <button type="button" class="icon-btn" style="width:32px;height:32px;color:var(--err)" data-q-del="${idx}">${iconSvg('trash', 14)}</button>
                             </div>`
                           )
                           .join('')}
                       </div>

                       <div style="border-top:1px solid var(--line2);padding-top:12px">
                         <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
                           <b style="font-size:13px">Field Tambahan Surat (${v.tFields.length})</b>
                           <button type="button" id="btn-add-f" class="btn btn-sec btn-sm">+ Field</button>
                         </div>
                         ${v.tFields
                           .map(
                             (f, idx) => `
                             <div style="display:flex;gap:6px;margin-bottom:6px;align-items:center">
                               <input class="input" placeholder="Nama field tambahan" data-f-lbl="${idx}" value="${escapeHtml(f.label)}" />
                               <button type="button" class="icon-btn" style="width:32px;height:32px;color:var(--err)" data-f-del="${idx}">${iconSvg('trash', 14)}</button>
                             </div>`
                           )
                           .join('')}
                       </div>
                     </div>
                     <div class="m-foot">
                       <button type="button" id="tm-cancel" class="btn btn-sec">Batal</button>
                       <button type="submit" class="btn btn-pri">Simpan Template</button>
                     </div>
                   </form>
                 </div>
               </div>`
            : ''
        }
      `;

      document.getElementById('btn-new-tpl')?.addEventListener('click', () => {
        v.editingTpl = null;
        v.tName = ''; v.tCode = ''; v.tDesc = ''; v.tTarget = '';
        v.tBody = 'Dengan ini kami dari "{{asal_instansi}}" mengajukan permohonan terkait kegiatan **"{{nama_acara}}"**.';
        v.tCategories = []; v.tQuestions = []; v.tFields = []; v.tShowPengesahan = true;
        v.modalOpen = true;
        render();
      });
      document.getElementById('tp-search')?.addEventListener('input', (e) => { v.search = e.target.value; renderList(); });

      // Modal events
      document.getElementById('tm-close')?.addEventListener('click', () => { v.modalOpen = false; render(); });
      document.getElementById('tm-cancel')?.addEventListener('click', () => { v.modalOpen = false; render(); });
      document.getElementById('tp-name')?.addEventListener('input', (e) => { v.tName = e.target.value; });
      document.getElementById('tp-code')?.addEventListener('input', (e) => { v.tCode = e.target.value; });
      document.getElementById('tp-desc')?.addEventListener('input', (e) => { v.tDesc = e.target.value; });
      document.getElementById('tp-target')?.addEventListener('input', (e) => { v.tTarget = e.target.value; });
      document.getElementById('tp-body')?.addEventListener('input', (e) => { v.tBody = e.target.value; });
      document.getElementById('tp-pengesahan')?.addEventListener('change', (e) => { v.tShowPengesahan = e.target.checked; });

      mount.querySelectorAll('[data-tp-cat]').forEach((cb) => {
        cb.addEventListener('change', () => {
          const cat = cb.getAttribute('data-tp-cat');
          if (cb.checked) {
            if (!v.tCategories.includes(cat)) v.tCategories.push(cat);
          } else {
            v.tCategories = v.tCategories.filter((c) => c !== cat);
          }
        });
      });

      document.getElementById('btn-add-q')?.addEventListener('click', () => {
        v.tQuestions.push({ label: '', type: 'text', req: 1, options: '' });
        render();
      });
      document.getElementById('btn-add-f')?.addEventListener('click', () => {
        v.tFields.push({ label: '', type: 'text', req: 0, options: '' });
        render();
      });
      mount.querySelectorAll('[data-q-lbl]').forEach((el) => {
        el.addEventListener('input', (e) => { v.tQuestions[Number(el.getAttribute('data-q-lbl'))].label = e.target.value; });
      });
      mount.querySelectorAll('[data-q-type]').forEach((el) => {
        el.addEventListener('change', (e) => { v.tQuestions[Number(el.getAttribute('data-q-type'))].type = e.target.value; });
      });
      mount.querySelectorAll('[data-q-req]').forEach((el) => {
        el.addEventListener('change', (e) => { v.tQuestions[Number(el.getAttribute('data-q-req'))].req = e.target.checked ? 1 : 0; });
      });
      mount.querySelectorAll('[data-q-del]').forEach((el) => {
        el.addEventListener('click', () => {
          v.tQuestions = v.tQuestions.filter((_, i) => i !== Number(el.getAttribute('data-q-del')));
          render();
        });
      });
      mount.querySelectorAll('[data-f-lbl]').forEach((el) => {
        el.addEventListener('input', (e) => { v.tFields[Number(el.getAttribute('data-f-lbl'))].label = e.target.value; });
      });
      mount.querySelectorAll('[data-f-del]').forEach((el) => {
        el.addEventListener('click', () => {
          v.tFields = v.tFields.filter((_, i) => i !== Number(el.getAttribute('data-f-del')));
          render();
        });
      });

      document.getElementById('tpl-modal-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const cleanQuestions = v.tQuestions
            .filter((q) => q.label.trim())
            .map((q, i) => ({ kind: 'question', label: q.label.trim(), type: q.type || 'text', req: q.req ? 1 : 0, options: q.options || '', sort_order: i }));
          const cleanFields = v.tFields
            .filter((f) => f.label.trim())
            .map((f, i) => ({ kind: 'field', label: f.label.trim(), type: f.type || 'text', req: f.req ? 1 : 0, options: f.options || '', sort_order: i }));

          const payload = {
            name: v.tName.trim(),
            code: v.tCode.trim().toUpperCase().slice(0, 6),
            desc: v.tDesc.trim(),
            target: v.tTarget.trim(),
            body: v.tBody,
            allowedCategories: v.tCategories,
            layoutConfig: { showKop: true, showPengesahan: v.tShowPengesahan },
            questions_input: cleanQuestions,
            fields_input: cleanFields,
          };

          if (v.editingTpl) {
            await api.updateTemplate(v.editingTpl.slug, payload);
            toast('Template surat diperbarui', 'ok');
          } else {
            await api.createTemplate({
              slug: v.tName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || `tpl-${Date.now().toString(36)}`,
              active: true,
              ...payload,
            });
            toast('Template surat baru dibuat', 'ok');
          }
          v.modalOpen = false;
          await refreshMaster();
          render();
        } catch (err) {
          toast('Gagal menyimpan template', 'err', err instanceof Error ? err.message : '');
        }
      });

      renderList();
    }

    render();
  },
});
