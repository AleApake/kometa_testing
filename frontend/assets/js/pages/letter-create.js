import { api } from '../../../services/api.js';
import { getQueryParam } from '../core/config.js';
import { iconSvg } from '../core/icons.js';
import { bindPaperSheetEvents, renderPaperSheetHtml } from '../core/paper-sheet.js';
import { initAuthenticatedPage } from '../core/shell.js';
import { computeHariRange, escapeHtml, formatLetterNumberPreview, formatLongIndonesianDate } from '../core/workflow.js';

const HOURS = ['08.00', '09.00', '10.00', '11.00', '12.00', '13.00', '14.00', '15.00', '16.00', '17.00'];

initAuthenticatedPage({
  activeKey: 'buat',
  titleText: 'Buat Surat Baru',
  onReady: async ({ state, mount, toast, setBreadcrumbs }) => {
    const { user, orgs, officials, templates, workflows, facilities } = state;
    const editSlug = getQueryParam('edit');
    const supersedesSlug = getQueryParam('supersedes');

    setBreadcrumbs([
      { label: 'Dasbor', href: '/dashboard.html' },
      { label: editSlug ? 'Edit / Revisi Surat' : 'Buat Surat' },
    ], editSlug ? 'Edit / Revisi Surat' : 'Buat Surat Baru');

    const sekretarisMemberships = (user.memberships || []).filter(
      (m) => m.kbom_role === 'sekretaris' || !m.kbom_role
    );
    const eligibleOrgSlugs = (() => {
      if (user.role !== 'kbom') return [];
      const list = sekretarisMemberships.map((m) => m.orgId).filter(Boolean);
      if (list.length > 0) return Array.from(new Set(list));
      if (user.org_id && (!user.kbom_role || user.kbom_role === 'sekretaris')) return [user.org_id];
      return [];
    })();

    const eligibleOrgs = orgs.filter((o) => eligibleOrgSlugs.includes(o.slug) && o.is_active);

    if (user.role !== 'kbom') {
      mount.innerHTML = `<div class="card card-p"><p>Halaman penyusunan surat hanya tersedia untuk akun pengurus organisasi kemahasiswaan (KBOM).</p></div>`;
      return;
    }

    if (eligibleOrgSlugs.length === 0 || eligibleOrgs.length === 0) {
      mount.innerHTML = `
        <div class="card card-p">
          <div class="empty">
            <div class="eic">${iconSvg('building', 24)}</div>
            <b>Organisasi atau Akses Sekretaris Belum Tersedia</b>
            <p>Hanya akun KBOM dengan penugasan <b>Sekretaris</b> pada Organisasi KBOM aktif yang dapat menyusun dan mengajukan surat resmi. Hubungi Administrator untuk memperbarui penugasan organisasi Anda.</p>
          </div>
        </div>`;
      return;
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    const wizard = {
      selectedOrgId: eligibleOrgs[0].slug,
      step: 1,
      typeId: '',
      subject: '',
      targetId: '',
      ketupelUserId: '',
      formData: {
        'Tanggal mulai': todayIso,
        'Tanggal selesai': todayIso,
        'Waktu mulai': '08.00',
        'Waktu selesai': '12.00',
      },
      renderedBody: '',
      extraBody: '',
      attachments: [],
      saving: false,
      errors: [],
      calEvents: [],
      facilityConflict: null,
      slotModalOpen: false,
      slotHoursSelected: [],
      attModalOpen: false,
      attKind: 'file',
      attTitle: '',
      attFile: null,
      attText: '',
      attCols: 'No, Uraian, Jumlah',
      attRowsText: '1, Konsumsi Peserta, Rp 500.000',
    };

    try {
      wizard.calEvents = await api.listCalendarEvents();
    } catch {
      wizard.calEvents = [];
    }

    if (editSlug || supersedesSlug) {
      try {
        const ltr = await api.getLetter(editSlug || supersedesSlug);
        if (ltr.orgId && eligibleOrgSlugs.includes(ltr.orgId)) wizard.selectedOrgId = ltr.orgId;
        wizard.typeId = ltr.typeId || '';
        wizard.subject = supersedesSlug ? `${ltr.subject} (Pengajuan Ulang)` : ltr.subject;
        wizard.targetId = ltr.targetId || '';
        wizard.ketupelUserId = ltr.ketupelUserId || '';
        wizard.formData = { ...wizard.formData, ...(ltr.data || {}) };
        wizard.renderedBody = ltr.renderedBody || '';
        wizard.extraBody = ltr.extraBody || '';
        if (editSlug && Array.isArray(ltr.files)) {
          wizard.attachments = ltr.files.map((f) => ({
            kind: f.kind,
            title: f.title,
            text_content: f.text_content,
            table_data: f.table_data,
            existing: f,
          }));
        }
        wizard.step = 2;
      } catch (err) {
        toast('Gagal memuat data surat', 'err', err instanceof Error ? err.message : '');
      }
    }

    let conflictTimer = null;
    function scheduleConflictCheck() {
      if (conflictTimer) clearTimeout(conflictTimer);
      const fac = wizard.formData['Tempat / Fasilitas'] || '';
      const d1 = wizard.formData['Tanggal mulai'] || '';
      if (!fac || fac === '__other' || !d1) {
        wizard.facilityConflict = null;
        return;
      }
      conflictTimer = setTimeout(async () => {
        try {
          wizard.facilityConflict = await api.checkFacilityConflict({
            facility: fac,
            start_date: d1,
            end_date: wizard.formData['Tanggal selesai'] || d1,
            start_time: wizard.formData['Waktu mulai'] || '08.00',
            end_time: wizard.formData['Waktu selesai'] || '17.00',
            exclude_letter: editSlug || undefined,
          });
        } catch {
          wizard.facilityConflict = null;
        }
        render();
      }, 220);
    }

    function getContext() {
      const userOrg = eligibleOrgs.find((o) => o.slug === wizard.selectedOrgId) || eligibleOrgs[0];
      const orgWf = workflows.find((w) => w.orgId === userOrg.slug);
      const hasActiveWorkflow = Boolean(orgWf && orgWf.isActive && (orgWf.stages || []).length > 0);
      const activeFacilities = facilities.filter((f) => f.is_active);
      const allowedOfficials = officials.filter(
        (o) => o.is_active && (!orgWf?.allowedTargets?.length || orgWf.allowedTargets.includes(o.slug))
      );
      const activeTemplates = templates.filter(
        (t) => t.active && (!t.allowedCategories?.length || t.allowedCategories.includes(userOrg.category))
      );
      const selectedTpl = templates.find((t) => t.slug === wizard.typeId);
      return { userOrg, orgWf, hasActiveWorkflow, activeFacilities, allowedOfficials, activeTemplates, selectedTpl };
    }

    function validateStep(targetStep) {
      const { selectedTpl } = getContext();
      const errs = [];
      if (targetStep >= 2 && !wizard.typeId) errs.push('Pilih jenis surat terlebih dahulu.');
      if (targetStep >= 3) {
        if (!wizard.subject.trim()) errs.push('Perihal surat wajib diisi.');
        if (!(wizard.formData['Nama acara'] || '').trim()) errs.push('Nama kegiatan wajib diisi.');
        if (!wizard.formData['Tanggal mulai']) errs.push('Tanggal mulai kegiatan wajib diisi.');
        if (!(wizard.formData['Nama PIC'] || '').trim()) errs.push('Nama PIC wajib diisi.');
        if (wizard.facilityConflict?.hasConflict) {
          const c = wizard.facilityConflict.conflicts[0];
          errs.push(`Jadwal fasilitas "${c.facilityName}" bentrok dengan "${c.letterSubject}" (${c.startDate} ${c.startTime}–${c.endTime}).`);
        }
        for (const q of selectedTpl?.questions || []) {
          if (q.req && !(wizard.formData[`Q:${q.label}`] || '').trim()) {
            errs.push(`Pertanyaan "${q.label}" wajib diisi.`);
          }
        }
      }
      wizard.errors = errs;
      if (errs.length) {
        toast('Lengkapi data terlebih dahulu', 'warn', errs[0]);
        render();
        return false;
      }
      return true;
    }

    async function saveOrSubmit(submitNow) {
      const { userOrg, hasActiveWorkflow, selectedTpl } = getContext();
      if (submitNow && !hasActiveWorkflow) {
        toast('Alur persetujuan belum aktif', 'warn', 'Hubungi Administrator untuk mengaktifkan alur persetujuan organisasi sebelum mengajukan surat resmi.');
        return;
      }
      if (submitNow && !validateStep(4)) return;
      if (!wizard.typeId || !wizard.subject.trim()) {
        toast('Pilih jenis surat dan isi perihal sebelum menyimpan', 'warn');
        return;
      }
      wizard.saving = true;
      render();
      try {
        const payload = {
          orgId: userOrg.slug,
          typeId: wizard.typeId,
          subject: wizard.subject.trim(),
          targetId: wizard.targetId || null,
          ketupelUserId: wizard.ketupelUserId || null,
          supersedesId: supersedesSlug || null,
          data: wizard.formData,
          renderedBody: wizard.renderedBody || selectedTpl?.body || '',
          extraBody: wizard.extraBody,
        };
        let saved = editSlug
          ? await api.updateLetter(editSlug, payload)
          : await api.createLetter({ ...payload, submit: false });

        for (const att of wizard.attachments) {
          if (att.existing) continue;
          if (att.kind === 'file' && att.file) {
            await api.uploadAttachmentFile(saved.slug, att.file, att.title);
          } else if (att.kind === 'text' || att.kind === 'table') {
            await api.addAttachmentContent(saved.slug, {
              title: att.title,
              kind: att.kind,
              text_content: att.text_content,
              table_data: att.table_data ? { headers: att.table_data.headers || [], rows: att.table_data.rows || [] } : undefined,
            });
          }
        }

        if (submitNow) {
          saved = await api.submitLetter(saved.slug);
          toast('Surat resmi berhasil diajukan!', 'ok', saved.nomor || undefined);
        } else {
          toast('Draft surat tersimpan di database.', 'ok');
        }
        window.location.href = `/surat/detail.html?id=${encodeURIComponent(saved.slug)}`;
      } catch (err) {
        wizard.saving = false;
        toast('Gagal memproses surat', 'err', err instanceof Error ? err.message : '');
        render();
      }
    }

    function updateLivePreviews() {
      const { userOrg, selectedTpl } = getContext();
      const previewLetter = {
        slug: editSlug || 'DRAFT',
        orgId: userOrg.slug,
        orgName: userOrg.name,
        orgCategory: userOrg.category,
        typeId: wizard.typeId,
        subject: wizard.subject,
        targetId: wizard.targetId,
        status: 'DRAFT',
        data: wizard.formData,
        renderedBody: wizard.renderedBody || selectedTpl?.body || '',
        extraBody: wizard.extraBody,
        files: wizard.attachments.map((a, idx) => ({
          id: a.existing?.id || idx + 1,
          title: a.title,
          kind: a.kind,
          file_name: a.file?.name || a.existing?.file_name || a.title,
          mime_type: a.file?.type || a.existing?.mime_type || '',
          file_size: a.file?.size || a.existing?.file_size || 0,
          text_content: a.text_content || '',
          table_data: a.table_data || {},
          downloadUrl: a.existing?.downloadUrl || null,
        })),
      };
      const slot = document.getElementById('wz-preview-slot');
      if (slot) {
        slot.innerHTML = renderPaperSheetHtml({ letter: previewLetter, org: userOrg, state, previewMode: true });
        bindPaperSheetEvents(slot, previewLetter.slug, toast);
      }
    }

    function render() {
      const { userOrg, hasActiveWorkflow, activeFacilities, allowedOfficials, activeTemplates, selectedTpl } = getContext();
      const numberPreview = selectedTpl
        ? formatLetterNumberPreview({
            templateCode: selectedTpl.code,
            orgScope: userOrg.orgScope || (userOrg.category === 'UKM' || userOrg.category === 'Komunitas' ? 'UKM' : 'ORM'),
            orgCode: userOrg.code || '001',
            seq: 1,
          })
        : null;
      const ketupelUsers = (userOrg.members || []).filter((m) => m.userId && /ketua pelaksana/i.test(m.role));

      const stepTabs = [
        { n: 1, label: '1. Jenis Surat' },
        { n: 2, label: '2. Data & Kegiatan' },
        { n: 3, label: '3. Isi & Lampiran' },
        { n: 4, label: '4. Pratinjau & Kirim' },
      ];

      let stepBodyHtml = '';
      if (wizard.step === 1) {
        stepBodyHtml = `
          <div>
            <div class="card card-p" style="margin-bottom:16px">
              <div class="f-row c2" style="align-items:center">
                <div class="field" style="margin-bottom:0">
                  <label for="f-org-select">Organisasi Pengaju</label>
                  ${
                    eligibleOrgs.length > 1 && !editSlug
                      ? `<select id="f-org-select" class="select">
                           ${eligibleOrgs
                             .map((o) => `<option value="${escapeHtml(o.slug)}" ${o.slug === userOrg.slug ? 'selected' : ''}>[${escapeHtml(o.category)}] ${escapeHtml(o.name)} (${escapeHtml(o.orgScope || 'ORM')} · ${escapeHtml(o.code)})</option>`)
                             .join('')}
                         </select>`
                      : `<div style="font-size:14px;font-weight:700;padding:8px 0">
                           ${escapeHtml(userOrg.name)}
                           <span class="badge b-info" style="margin-left:6px">${escapeHtml(userOrg.category)} · ${escapeHtml(userOrg.orgScope || 'ORM')} · Kode ${escapeHtml(userOrg.code)}</span>
                         </div>`
                  }
                </div>
                <div style="font-size:12.5px;color:var(--muted)">
                  Format Nomor Surat KBOM-2025:
                  <span class="mono" style="font-weight:700;color:var(--ink)">${escapeHtml(numberPreview || `[KODE]/UBL/${userOrg.orgScope || 'ORM'}/${userOrg.code}/001/...`)}</span>
                </div>
              </div>
            </div>

            <div class="section-t">
              <div>
                <h2>Pilih Jenis / Template Surat Resmi</h2>
                <p class="sub">Menampilkan template aktif yang berlaku untuk kategori <b>${escapeHtml(userOrg.category)}</b> sesuai Pedoman Korespondensi KBOM-2025.</p>
              </div>
            </div>

            ${
              activeTemplates.length === 0
                ? `<div class="card card-p"><div class="empty"><div class="eic">${iconSvg('template', 24)}</div><b>Belum Ada Template Surat Aktif untuk Kategori ${escapeHtml(userOrg.category)}</b><p>Administrator belum menambahkan atau mengaktifkan template surat untuk kategori <b>${escapeHtml(userOrg.category)}</b>.</p></div></div>`
                : `<div class="grid g3">
                     ${activeTemplates
                       .map(
                         (t) => `
                         <button type="button" data-tpl="${escapeHtml(t.slug)}" class="type-card${wizard.typeId === t.slug ? ' sel' : ''}">
                           <span class="tic">${iconSvg('template', 20)}</span>
                           <div>
                             <b>${escapeHtml(t.name)}</b>
                             <p>${escapeHtml(t.desc)}</p>
                             <span class="tcode">Kode [${escapeHtml(t.code)}] · ${escapeHtml(t.target || 'Umum')}</span>
                           </div>
                         </button>`
                       )
                       .join('')}
                   </div>`
            }

            <div style="display:flex;justify-content:flex-end;margin-top:20px">
              <button type="button" id="wz-next-2" class="btn btn-pri" ${activeTemplates.length === 0 ? 'disabled' : ''}>
                Lanjut ke Data &amp; Kegiatan ${iconSvg('next', 16)}
              </button>
            </div>
          </div>`;
      } else if (wizard.step === 2) {
        const d1 = wizard.formData['Tanggal mulai'] || '';
        const d2 = wizard.formData['Tanggal selesai'] || '';
        const hariTxt = computeHariRange(d1, d2) || '—';
        const longDateTxt = formatLongIndonesianDate(d1, d2);
        stepBodyHtml = `
          <div class="card card-p">
            <div class="f-row c2">
              <div class="field">
                <label for="f-subject">Perihal Surat <span class="req">*</span></label>
                <input id="f-subject" type="text" class="input" placeholder="Contoh: Permohonan Peminjaman Aula untuk Seminar Nasional" value="${escapeHtml(wizard.subject)}" />
              </div>
              <div class="field">
                <label for="f-target">Tujuan Surat (Kepada Yth.)</label>
                <select id="f-target" class="select">
                  <option value="">-- Pilih Pejabat Tujuan --</option>
                  ${allowedOfficials
                    .map((o) => `<option value="${escapeHtml(o.slug)}" ${wizard.targetId === o.slug ? 'selected' : ''}>${escapeHtml(o.title)} (${escapeHtml(o.name)})</option>`)
                    .join('')}
                </select>
                <div class="f-hint">Tertuju dicetak tebal sesuai Pedoman KBOM-2025 sebagai penerima surat resmi.</div>
              </div>
            </div>

            <div class="f-row c2">
              <div class="field">
                <label for="f-acara">Nama Kegiatan / Acara <span class="req">*</span></label>
                <input id="f-acara" type="text" class="input" placeholder="Nama kegiatan resmi (dicetak tebal &amp; tanda kutip)" value="${escapeHtml(wizard.formData['Nama acara'] || '')}" />
              </div>
              <div class="field">
                <label for="f-tempat">Tempat / Fasilitas</label>
                <select id="f-tempat" class="select">
                  <option value="">-- Pilih Fasilitas Kampus --</option>
                  ${activeFacilities
                    .map((f) => `<option value="${escapeHtml(f.name)}" ${wizard.formData['Tempat / Fasilitas'] === f.name ? 'selected' : ''}>${escapeHtml(f.name)}</option>`)
                    .join('')}
                  <option value="__other" ${wizard.formData['Tempat / Fasilitas'] === '__other' ? 'selected' : ''}>Lokasi Luar Kampus (Isi Manual)</option>
                </select>
              </div>
            </div>

            ${
              wizard.formData['Tempat / Fasilitas'] === '__other'
                ? `<div class="field">
                     <label for="f-tempat-other">Alamat / Lokasi Luar Kampus</label>
                     <input id="f-tempat-other" type="text" class="input" placeholder="Tuliskan lokasi kegiatan di luar kampus" value="${escapeHtml(wizard.formData['Tempat (Luar Kampus)'] || '')}" />
                   </div>`
                : ''
            }

            <div class="f-row c3">
              <div class="field">
                <label for="f-tgl1">Tanggal Mulai <span class="req">*</span></label>
                <input id="f-tgl1" type="date" class="input" value="${escapeHtml(d1)}" />
                <div class="f-hint" id="f-hari-hint">Hari: <b>${escapeHtml(hariTxt)}</b> · ${escapeHtml(longDateTxt)}</div>
              </div>
              <div class="field">
                <label for="f-tgl2">Tanggal Selesai</label>
                <input id="f-tgl2" type="date" class="input" value="${escapeHtml(d2)}" />
              </div>
              <div class="field">
                <label>Waktu Pelaksanaan</label>
                <div style="display:flex;gap:6px;align-items:center">
                  <input id="f-w1" type="text" class="input mono" aria-label="Waktu mulai" value="${escapeHtml(wizard.formData['Waktu mulai'] || '')}" />
                  <span>s.d.</span>
                  <input id="f-w2" type="text" class="input mono" aria-label="Waktu selesai" value="${escapeHtml(wizard.formData['Waktu selesai'] || '')}" />
                  <button type="button" id="btn-open-slot" class="btn btn-sec btn-sm">${iconSvg('calendar', 14)} Slot</button>
                </div>
              </div>
            </div>

            ${
              wizard.facilityConflict?.hasConflict
                ? `<div class="reject-card" role="alert" style="margin-bottom:14px">
                     <h3>Konflik Jadwal Fasilitas Terdeteksi</h3>
                     <p style="font-size:13px;margin-bottom:6px">Fasilitas <b>${escapeHtml(wizard.facilityConflict.conflicts[0].facilityName)}</b> sudah terjadwal pada rentang waktu yang sama:</p>
                     <ul style="margin:0 0 0 18px;font-size:12.5px">
                       ${wizard.facilityConflict.conflicts
                         .map(
                           (c) =>
                             `<li><b>${escapeHtml(c.letterSubject)}</b> (${escapeHtml(c.orgName)}) — ${escapeHtml(c.startDate)}${c.endDate !== c.startDate ? ` s.d. ${escapeHtml(c.endDate)}` : ''} · ${escapeHtml(c.startTime)}–${escapeHtml(c.endTime)} WIB [${escapeHtml(c.status)}]</li>`
                         )
                         .join('')}
                     </ul>
                   </div>`
                : ''
            }

            <div class="f-row c3">
              <div class="field">
                <label for="f-pic">Nama PIC / Penanggung Jawab <span class="req">*</span></label>
                <input id="f-pic" type="text" class="input" list="org-members-datalist" value="${escapeHtml(wizard.formData['Nama PIC'] || '')}" />
                <datalist id="org-members-datalist">
                  ${(userOrg.members || []).map((m) => `<option value="${escapeHtml(m.name)}"></option>`).join('')}
                </datalist>
              </div>
              <div class="field">
                <label for="f-nim">NIM PIC</label>
                <input id="f-nim" type="text" class="input mono" value="${escapeHtml(wizard.formData['NIM PIC'] || '')}" />
              </div>
              <div class="field">
                <label for="f-telp">No. Telepon / WhatsApp PIC</label>
                <input id="f-telp" type="text" class="input mono" value="${escapeHtml(wizard.formData['No. Telepon PIC'] || '')}" />
              </div>
            </div>

            ${
              ketupelUsers.length > 0
                ? `<div class="field">
                     <label for="f-ketupel">Ketua Pelaksana Terkait (Opsional untuk persetujuan internal)</label>
                     <select id="f-ketupel" class="select">
                       <option value="">-- Tidak melibatkan akun Ketupel terpisah --</option>
                       ${ketupelUsers
                         .map((m) => `<option value="${escapeHtml(m.userId)}" ${wizard.ketupelUserId === m.userId ? 'selected' : ''}>${escapeHtml(m.name)} (${escapeHtml(m.nim)})</option>`)
                         .join('')}
                     </select>
                   </div>`
                : ''
            }

            ${
              (selectedTpl?.questions || []).length > 0
                ? `<div style="margin-top:12px;padding-top:16px;border-top:1px solid var(--line2)">
                     <h3 style="font-size:14px;font-weight:800;margin-bottom:12px">Pertanyaan Khusus Template ${escapeHtml(selectedTpl.name)}</h3>
                     ${selectedTpl.questions
                       .map((q, idx) => {
                         const val = wizard.formData[`Q:${q.label}`] || '';
                         const inputHtml =
                           q.type === 'textarea'
                             ? `<textarea class="input" data-q-label="${escapeHtml(q.label)}">${escapeHtml(val)}</textarea>`
                             : `<input type="${q.type === 'number' ? 'number' : q.type === 'date' ? 'date' : 'text'}" class="input" data-q-label="${escapeHtml(q.label)}" value="${escapeHtml(val)}" />`;
                         return `<div class="field" data-q-idx="${idx}"><label>${escapeHtml(q.label)} ${q.req ? '<span class="req">*</span>' : ''}</label>${inputHtml}</div>`;
                       })
                       .join('')}
                   </div>`
                : ''
            }

            <div style="display:flex;justify-content:space-between;margin-top:18px">
              <button type="button" id="wz-back-1" class="btn btn-sec">${iconSvg('back', 16)} Kembali</button>
              <button type="button" id="wz-next-3" class="btn btn-pri">Lanjut ke Isi &amp; Lampiran ${iconSvg('next', 16)}</button>
            </div>
          </div>`;
      } else if (wizard.step === 3) {
        stepBodyHtml = `
          <div class="wz-split">
            <div class="card card-p">
              <div class="field">
                <label for="f-body">Paragraf Utama Surat</label>
                <textarea id="f-body" class="input" rows="5">${escapeHtml(wizard.renderedBody)}</textarea>
                <div class="f-hint">Placeholder otomatis: <span class="mono">{{nama_acara}}</span>, <span class="mono">{{asal_instansi}}</span>, <span class="mono">{{tertuju}}</span>.</div>
              </div>
              <div class="field">
                <label for="f-extra">Tambahan Redaksi / Catatan Penutup</label>
                <div class="fmt-bar">
                  <button type="button" class="fmt-btn" data-fmt="**" title="Cetak Tebal"><b>B</b></button>
                  <button type="button" class="fmt-btn" data-fmt="*" title="Cetak Miring"><i>I</i></button>
                  <button type="button" class="fmt-btn" data-fmt="__" title="Tebal & Garis Bawah (Nominal Rupiah)"><u><b>Rp</b></u></button>
                  <button type="button" class="fmt-btn" data-fmt="list">• List</button>
                </div>
                <textarea id="f-extra" class="input" rows="4" placeholder="Paragraf tambahan opsional (gunakan **tebal** atau __Rp nominal,-__ sesuai KBOM-2025)...">${escapeHtml(wizard.extraBody)}</textarea>
              </div>
              <div style="border-top:1px solid var(--line2);padding-top:14px;margin-top:14px">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
                  <h3 style="font-size:14px;font-weight:800">Lampiran Surat (${wizard.attachments.length})</h3>
                  <button type="button" id="btn-open-att" class="btn btn-sec btn-sm">${iconSvg('add', 14)} Tambah Lampiran</button>
                </div>
                ${wizard.attachments
                  .map(
                    (att, idx) => `
                    <div class="file-row">
                      <span class="fic">${iconSvg(att.kind === 'file' ? 'fileUp' : 'template', 18)}</span>
                      <div style="flex:1;min-width:0">
                        <div style="font-weight:700;font-size:13px">${escapeHtml(att.title)}</div>
                        <div style="font-size:12px;color:var(--muted)">${escapeHtml(att.kind === 'file' ? att.file?.name || att.existing?.file_name : `Lampiran ${att.kind}`)}</div>
                      </div>
                      <button type="button" class="btn btn-ghost btn-sm" data-del-att="${idx}" aria-label="Hapus lampiran">${iconSvg('trash', 15)}</button>
                    </div>`
                  )
                  .join('')}
              </div>
              <div style="display:flex;justify-content:space-between;margin-top:20px;gap:8px;flex-wrap:wrap">
                <button type="button" id="wz-back-2" class="btn btn-sec">${iconSvg('back', 16)} Kembali</button>
                <div style="display:flex;gap:8px">
                  <button type="button" id="wz-save-draft" class="btn btn-sec" ${wizard.saving ? 'disabled' : ''}>Simpan Draft</button>
                  <button type="button" id="wz-next-4" class="btn btn-pri">Pratinjau Akhir ${iconSvg('next', 16)}</button>
                </div>
              </div>
            </div>
            <div class="wz-split-preview" id="wz-preview-slot"></div>
          </div>`;
      } else {
        stepBodyHtml = `
          <div>
            <div class="card card-p" style="margin-bottom:16px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
              <div>
                <h3 style="font-size:15px;font-weight:800">Periksa Pratinjau Dokumen Resmi</h3>
                <p style="font-size:13px;color:var(--muted)">
                  Setelah diajukan, nomor surat (${escapeHtml(numberPreview || 'otomatis')}) terbit dan alur persetujuan dikunci sebagai snapshot permanen.
                </p>
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <button type="button" id="wz-back-3" class="btn btn-sec">${iconSvg('back', 16)} Ubah Isi</button>
                <button type="button" id="wz-save-draft" class="btn btn-sec" ${wizard.saving ? 'disabled' : ''}>Simpan Draft</button>
                <button type="button" id="wz-submit-now" class="btn btn-pri" ${wizard.saving || !hasActiveWorkflow || wizard.facilityConflict?.hasConflict ? 'disabled' : ''}>
                  ${iconSvg('send', 16)}
                  ${
                    wizard.saving
                      ? 'Mengirim...'
                      : wizard.facilityConflict?.hasConflict
                      ? 'Jadwal Fasilitas Bentrok'
                      : hasActiveWorkflow
                      ? 'Ajukan Surat Resmi'
                      : 'Alur Persetujuan Belum Aktif'
                  }
                </button>
              </div>
            </div>
            <div class="pv-inline" id="wz-preview-slot"></div>
          </div>`;
      }

      const busyHours = (() => {
        const d = wizard.formData['Tanggal mulai'];
        const place = wizard.formData['Tempat / Fasilitas'];
        if (!d || !place || place === '__other') return new Set();
        const set = new Set();
        for (const ev of wizard.calEvents) {
          if (ev.place === place && ev.date <= d && (ev.endDate || ev.date) >= d) {
            for (const h of HOURS) {
              if (h >= ev.startTime && h <= ev.endTime) set.add(h);
            }
          }
        }
        return set;
      })();

      mount.innerHTML = `
        <div class="wz-head" role="tablist" aria-label="Langkah Pembuatan Surat">
          ${stepTabs
            .map(
              (s) => `
              <button type="button" data-step="${s.n}" class="wz-s${wizard.step === s.n ? ' now' : wizard.step > s.n ? ' done' : ''}">
                <span class="n">${wizard.step > s.n ? '✓' : s.n}</span>
                <span>${escapeHtml(s.label)}</span>
              </button>`
            )
            .join('')}
        </div>

        ${
          !hasActiveWorkflow
            ? `<div class="reject-card" style="margin-bottom:14px;border-color:var(--warn);background:var(--warn-soft)">
                 <h3>Alur Persetujuan Belum Diaktifkan</h3>
                 <p style="font-size:13px">Organisasi <b>${escapeHtml(userOrg.name)}</b> belum memiliki alur persetujuan aktif dari Administrator. Anda dapat menyusun dan menyimpan <b>Draft</b>, namun tombol pengajuan resmi akan aktif setelah Administrator mengaktifkan alur persetujuan.</p>
               </div>`
            : ''
        }

        ${
          wizard.errors.length
            ? `<div class="reject-card" role="alert">
                 <h3>Periksa Kembali Data Pengajuan</h3>
                 <ul style="margin:4px 0 0 18px;font-size:13px">
                   ${wizard.errors.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}
                 </ul>
               </div>`
            : ''
        }

        ${stepBodyHtml}

        ${
          wizard.slotModalOpen
            ? `<div class="mback" role="dialog" aria-modal="true" aria-label="Pilih Slot Jam Fasilitas">
                 <div class="modal">
                   <div class="m-head">
                     <h3>Ketersediaan Slot Fasilitas (${escapeHtml(wizard.formData['Tanggal mulai'])})</h3>
                     <button type="button" id="slot-close" class="icon-btn" style="width:32px;height:32px">${iconSvg('close', 16)}</button>
                   </div>
                   <div class="m-body">
                     <p style="font-size:13px;color:var(--muted);margin-bottom:10px">Lokasi: <b>${escapeHtml(wizard.formData['Tempat / Fasilitas'] || 'Belum dipilih')}</b>. Slot merah sudah dipakai agenda disetujui.</p>
                     <div class="pk-hours">
                       ${HOURS.map((h) => {
                         const busy = busyHours.has(h);
                         const sel = wizard.slotHoursSelected.includes(h);
                         return `<button type="button" data-hour="${h}" ${busy ? 'disabled' : ''} class="pk-hour${busy ? ' busy' : sel ? ' sel' : ''}"><b>${h}</b><div style="font-size:10px">${busy ? 'Terpakai' : sel ? 'Dipilih' : 'Tersedia'}</div></button>`;
                       }).join('')}
                     </div>
                   </div>
                   <div class="m-foot">
                     <button type="button" id="slot-cancel" class="btn btn-sec">Batal</button>
                     <button type="button" id="slot-apply" class="btn btn-pri">Terapkan Jam</button>
                   </div>
                 </div>
               </div>`
            : ''
        }

        ${
          wizard.attModalOpen
            ? `<div class="mback" role="dialog" aria-modal="true" aria-label="Tambah Lampiran">
                 <div class="modal">
                   <div class="m-head">
                     <h3>Tambah Lampiran Surat</h3>
                     <button type="button" id="att-close" class="icon-btn" style="width:32px;height:32px">${iconSvg('close', 16)}</button>
                   </div>
                   <div class="m-body">
                     <div class="field">
                       <label>Tipe Lampiran</label>
                       <div class="seg">
                         <button type="button" data-akind="file" class="${wizard.attKind === 'file' ? 'on' : ''}">Berkas File</button>
                         <button type="button" data-akind="text" class="${wizard.attKind === 'text' ? 'on' : ''}">Teks / Susunan</button>
                         <button type="button" data-akind="table" class="${wizard.attKind === 'table' ? 'on' : ''}">Tabel RAB / Jadwal</button>
                       </div>
                     </div>
                     <div class="field">
                       <label for="att-title">Judul Lampiran</label>
                       <input id="att-title" type="text" class="input" placeholder="Contoh: Proposal Kegiatan / Rincian Anggaran" value="${escapeHtml(wizard.attTitle)}" />
                     </div>
                     ${
                       wizard.attKind === 'file'
                         ? `<div class="field">
                              <label for="att-file">Unggah File (PDF, DOC/X, XLS/X, PPT/X, JPG/PNG · Maks 10 MB)</label>
                              <input id="att-file" type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.jpg,.jpeg,.png" class="input" style="padding:7px" />
                            </div>`
                         : wizard.attKind === 'text'
                         ? `<div class="field">
                              <label for="att-text">Isi Lampiran Teks</label>
                              <textarea id="att-text" class="input" rows="4">${escapeHtml(wizard.attText)}</textarea>
                            </div>`
                         : `<div class="field">
                              <label for="att-cols">Kolom Header (pisahkan dengan koma)</label>
                              <input id="att-cols" type="text" class="input" value="${escapeHtml(wizard.attCols)}" />
                            </div>
                            <div class="field">
                              <label for="att-rows">Baris Tabel (1 baris per line, kolom dipisah koma)</label>
                              <textarea id="att-rows" class="input mono" rows="4">${escapeHtml(wizard.attRowsText)}</textarea>
                            </div>`
                     }
                   </div>
                   <div class="m-foot">
                     <button type="button" id="att-cancel" class="btn btn-sec">Batal</button>
                     <button type="button" id="att-add-confirm" class="btn btn-pri">Tambahkan</button>
                   </div>
                 </div>
               </div>`
            : ''
        }
      `;

      // Bind step navigation
      mount.querySelectorAll('[data-step]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const target = Number(btn.getAttribute('data-step'));
          if (target <= wizard.step || validateStep(target)) {
            wizard.step = target;
            render();
          }
        });
      });

      // Step 1 events
      document.getElementById('f-org-select')?.addEventListener('change', (e) => {
        wizard.selectedOrgId = e.target.value;
        wizard.typeId = '';
        wizard.targetId = '';
        render();
      });
      mount.querySelectorAll('[data-tpl]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const slug = btn.getAttribute('data-tpl');
          const tpl = templates.find((t) => t.slug === slug);
          wizard.typeId = slug;
          if (tpl) {
            if (!editSlug && !wizard.renderedBody) wizard.renderedBody = tpl.body || '';
            const ctx = getContext();
            if (!wizard.targetId && ctx.allowedOfficials.length) {
              wizard.targetId = ctx.allowedOfficials[0].slug;
            }
          }
          render();
        });
      });
      document.getElementById('wz-next-2')?.addEventListener('click', () => {
        if (validateStep(2)) {
          wizard.step = 2;
          render();
        }
      });

      // Step 2 events
      document.getElementById('f-subject')?.addEventListener('input', (e) => { wizard.subject = e.target.value; });
      document.getElementById('f-target')?.addEventListener('change', (e) => { wizard.targetId = e.target.value; });
      document.getElementById('f-acara')?.addEventListener('input', (e) => { wizard.formData['Nama acara'] = e.target.value; });
      document.getElementById('f-tempat')?.addEventListener('change', (e) => {
        wizard.formData['Tempat / Fasilitas'] = e.target.value;
        scheduleConflictCheck();
        render();
      });
      document.getElementById('f-tempat-other')?.addEventListener('input', (e) => {
        wizard.formData['Tempat (Luar Kampus)'] = e.target.value;
      });
      document.getElementById('f-tgl1')?.addEventListener('change', (e) => {
        const v = e.target.value;
        wizard.formData['Tanggal mulai'] = v;
        if (!wizard.formData['Tanggal selesai'] || wizard.formData['Tanggal selesai'] < v) {
          wizard.formData['Tanggal selesai'] = v;
        }
        scheduleConflictCheck();
        render();
      });
      document.getElementById('f-tgl2')?.addEventListener('change', (e) => {
        wizard.formData['Tanggal selesai'] = e.target.value;
        scheduleConflictCheck();
        render();
      });
      document.getElementById('f-w1')?.addEventListener('input', (e) => {
        wizard.formData['Waktu mulai'] = e.target.value;
        scheduleConflictCheck();
      });
      document.getElementById('f-w2')?.addEventListener('input', (e) => {
        wizard.formData['Waktu selesai'] = e.target.value;
        scheduleConflictCheck();
      });
      document.getElementById('btn-open-slot')?.addEventListener('click', () => {
        wizard.slotHoursSelected = [];
        wizard.slotModalOpen = true;
        render();
      });
      document.getElementById('f-pic')?.addEventListener('input', (e) => { wizard.formData['Nama PIC'] = e.target.value; });
      document.getElementById('f-nim')?.addEventListener('input', (e) => { wizard.formData['NIM PIC'] = e.target.value; });
      document.getElementById('f-telp')?.addEventListener('input', (e) => { wizard.formData['No. Telepon PIC'] = e.target.value; });
      document.getElementById('f-ketupel')?.addEventListener('change', (e) => { wizard.ketupelUserId = e.target.value; });
      mount.querySelectorAll('[data-q-label]').forEach((el) => {
        el.addEventListener('input', (e) => {
          wizard.formData[`Q:${el.getAttribute('data-q-label')}`] = e.target.value;
        });
      });
      document.getElementById('wz-back-1')?.addEventListener('click', () => { wizard.step = 1; render(); });
      document.getElementById('wz-next-3')?.addEventListener('click', () => {
        if (validateStep(3)) {
          wizard.step = 3;
          render();
        }
      });

      // Step 3 & 4 events
      document.getElementById('f-body')?.addEventListener('input', (e) => {
        wizard.renderedBody = e.target.value;
        updateLivePreviews();
      });
      document.getElementById('f-extra')?.addEventListener('input', (e) => {
        wizard.extraBody = e.target.value;
        updateLivePreviews();
      });
      mount.querySelectorAll('[data-fmt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const kind = btn.getAttribute('data-fmt');
          if (kind === 'list') {
            wizard.extraBody = wizard.extraBody ? `${wizard.extraBody}\n- Poin tambahan` : '- Poin tambahan';
          } else if (kind === '__') {
            wizard.extraBody = `${wizard.extraBody}${wizard.extraBody ? ' ' : ''}__Rp 1.000.000,-__`;
          } else {
            wizard.extraBody = `${wizard.extraBody}${wizard.extraBody ? ' ' : ''}${kind}teks${kind}`;
          }
          render();
        });
      });
      document.getElementById('btn-open-att')?.addEventListener('click', () => {
        wizard.attModalOpen = true;
        render();
      });
      mount.querySelectorAll('[data-del-att]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.getAttribute('data-del-att'));
          wizard.attachments = wizard.attachments.filter((_, i) => i !== idx);
          render();
        });
      });
      document.getElementById('wz-back-2')?.addEventListener('click', () => { wizard.step = 2; render(); });
      document.getElementById('wz-back-3')?.addEventListener('click', () => { wizard.step = 3; render(); });
      document.getElementById('wz-next-4')?.addEventListener('click', () => { wizard.step = 4; render(); });
      document.getElementById('wz-save-draft')?.addEventListener('click', () => saveOrSubmit(false));
      document.getElementById('wz-submit-now')?.addEventListener('click', () => saveOrSubmit(true));

      // Slot modal events
      document.getElementById('slot-close')?.addEventListener('click', () => { wizard.slotModalOpen = false; render(); });
      document.getElementById('slot-cancel')?.addEventListener('click', () => { wizard.slotModalOpen = false; render(); });
      mount.querySelectorAll('[data-hour]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const h = btn.getAttribute('data-hour');
          if (wizard.slotHoursSelected.includes(h)) {
            wizard.slotHoursSelected = wizard.slotHoursSelected.filter((x) => x !== h);
          } else {
            wizard.slotHoursSelected = [...wizard.slotHoursSelected, h].sort();
          }
          render();
        });
      });
      document.getElementById('slot-apply')?.addEventListener('click', () => {
        if (wizard.slotHoursSelected.length > 0) {
          const first = wizard.slotHoursSelected[0];
          const last = wizard.slotHoursSelected[wizard.slotHoursSelected.length - 1];
          const idx = HOURS.indexOf(last);
          wizard.formData['Waktu mulai'] = first;
          wizard.formData['Waktu selesai'] = idx >= 0 && idx + 1 < HOURS.length ? HOURS[idx + 1] : '18.00';
          scheduleConflictCheck();
        }
        wizard.slotModalOpen = false;
        render();
      });

      // Attachment modal events
      document.getElementById('att-close')?.addEventListener('click', () => { wizard.attModalOpen = false; render(); });
      document.getElementById('att-cancel')?.addEventListener('click', () => { wizard.attModalOpen = false; render(); });
      mount.querySelectorAll('[data-akind]').forEach((btn) => {
        btn.addEventListener('click', () => {
          wizard.attKind = btn.getAttribute('data-akind');
          render();
        });
      });
      document.getElementById('att-title')?.addEventListener('input', (e) => { wizard.attTitle = e.target.value; });
      document.getElementById('att-file')?.addEventListener('change', (e) => { wizard.attFile = e.target.files?.[0] || null; });
      document.getElementById('att-text')?.addEventListener('input', (e) => { wizard.attText = e.target.value; });
      document.getElementById('att-cols')?.addEventListener('input', (e) => { wizard.attCols = e.target.value; });
      document.getElementById('att-rows')?.addEventListener('input', (e) => { wizard.attRowsText = e.target.value; });
      document.getElementById('att-add-confirm')?.addEventListener('click', () => {
        if (!wizard.attTitle.trim()) {
          toast('Judul lampiran wajib diisi', 'warn');
          return;
        }
        if (wizard.attKind === 'file') {
          if (!wizard.attFile) {
            toast('Pilih file lampiran terlebih dahulu', 'warn');
            return;
          }
          wizard.attachments.push({ kind: 'file', title: wizard.attTitle.trim(), file: wizard.attFile });
        } else if (wizard.attKind === 'text') {
          wizard.attachments.push({ kind: 'text', title: wizard.attTitle.trim(), text_content: wizard.attText });
        } else {
          const headers = wizard.attCols.split(',').map((s) => s.trim()).filter(Boolean);
          const rows = wizard.attRowsText.split('\n').map((line) => line.split(',').map((c) => c.trim())).filter((r) => r.some(Boolean));
          wizard.attachments.push({ kind: 'table', title: wizard.attTitle.trim(), table_data: { headers, rows } });
        }
        wizard.attTitle = '';
        wizard.attFile = null;
        wizard.attText = '';
        wizard.attModalOpen = false;
        render();
      });

      if (wizard.step === 3 || wizard.step === 4) {
        updateLivePreviews();
      }
    }

    render();
  },
});
