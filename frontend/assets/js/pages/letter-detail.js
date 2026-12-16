import { api } from '../../../services/api.js';
import { getPathSegmentAfter, getQueryParam } from '../core/config.js';
import { tr } from '../core/i18n.js';
import { iconSvg } from '../core/icons.js';
import { bindPaperSheetEvents, openDocViewer, renderPaperSheetHtml } from '../core/paper-sheet.js';
import { buildVerifyUrl } from '../core/qr.js';
import { initAuthenticatedPage } from '../core/shell.js';
import { REJECT_CATS, escapeHtml, formatBytes, formatDateTime, statusBadgeClass, waitingOnUser } from '../core/workflow.js';

function resolveLetterId() {
  const q = getQueryParam('id');
  if (q) return q;
  const seg = getPathSegmentAfter('surat');
  if (!seg || seg === 'daftar.html' || seg === 'buat.html' || seg === 'detail.html') return null;
  return seg;
}

function canSekManageOrg(user, orgId) {
  if (!user || user.role !== 'kbom') return false;
  if (Array.isArray(user.memberships) && user.memberships.length > 0) {
    return user.memberships.some((m) => m.orgId === orgId && (m.kbom_role === 'sekretaris' || !m.kbom_role));
  }
  return user.org_id === orgId && (user.kbom_role === 'sekretaris' || !user.kbom_role);
}

initAuthenticatedPage({
  activeKey: 'riwayat',
  titleText: 'Detail Surat',
  onReady: async ({ state, mount, toast, setBreadcrumbs, refreshNotifications, refreshMaster }) => {
    const { user, lang } = state;
    const letterId = resolveLetterId();

    const view = {
      letter: null,
      loading: true,
      decision: 'setuju',
      rejectCategory: 'dokumen_kurang',
      note: '',
      submitting: false,
      previewSheet: 'all',
    };

    async function loadLetter() {
      if (!letterId) {
        view.loading = false;
        render();
        return;
      }
      view.loading = true;
      render();
      try {
        view.letter = await api.getLetter(letterId);
        setBreadcrumbs(
          [
            { label: 'Antrian & Riwayat', href: '/surat/daftar.html?mode=riwayat' },
            { label: view.letter.nomor || view.letter.slug || 'Detail' },
          ],
          view.letter.subject || 'Detail Surat'
        );
      } catch (err) {
        view.letter = null;
        toast('Gagal memuat detail surat', 'err', err instanceof Error ? err.message : '');
      } finally {
        view.loading = false;
        render();
      }
    }

    function render() {
      if (view.loading) {
        mount.innerHTML = `<div class="card card-p">Memuat rincian surat...</div>`;
        return;
      }
      const letter = view.letter;
      if (!letter) {
        mount.innerHTML = `<div class="card card-p empty">Surat tidak ditemukan atau Anda tidak memiliki hak akses.</div>`;
        return;
      }

      const canDecide = waitingOnUser(letter, user);
      const isKbomSek = canSekManageOrg(user, letter.orgId);

      const finalQrInspect = letter.verificationCode
        ? escapeHtml(
            JSON.stringify({
              sigCode: letter.verificationCode,
              signerName: 'Verifikasi Final Dokumen KOMETA',
              signerTitle: letter.orgName,
              nomor: letter.nomor || undefined,
              subject: letter.subject,
              approvedAt: letter.completed_at || undefined,
            })
          )
        : '';

      mount.innerHTML = `
        <div class="section-t">
          <div>
            <h2>${escapeHtml(letter.subject)}</h2>
            <p class="sub mono">${escapeHtml(letter.nomor || 'Draft Belum Bernomor')} · ${escapeHtml(letter.orgName)}</p>
          </div>
          <div class="page-head-actions">
            <button type="button" id="btn-doc-viewer" class="btn btn-sec btn-sm">${iconSvg('maximize', 15)} Pratinjau Penuh</button>
            <button type="button" id="btn-dl-pdf" class="btn btn-pri btn-sm">${iconSvg('download', 15)} ${escapeHtml(tr(lang, 'c.download_pdf'))}</button>
          </div>
        </div>

        ${
          letter.status === 'DITOLAK'
            ? `<div class="reject-card">
                 <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
                   <div>
                     <h3>Surat Ditolak Secara Final (${escapeHtml(tr(lang, `rc.${letter.reject_category || 'lainnya'}`))})</h3>
                     <p style="font-size:13px">Surat berstatus Ditolak bersifat final dan diarsipkan. Ajukan surat baru jika ingin memperbaiki permohonan.</p>
                   </div>
                   ${
                     isKbomSek
                       ? `<a href="/surat/buat.html?supersedes=${encodeURIComponent(letter.slug)}" class="btn btn-dan btn-sm" style="text-decoration:none">${iconSvg('plus', 14)} Buat Pengajuan Baru</a>`
                       : ''
                   }
                 </div>
               </div>`
            : ''
        }

        ${
          letter.status === 'REVISI' && isKbomSek
            ? `<div class="card card-p" style="margin-bottom:16px;background:var(--warn-soft);border-color:var(--warn-line);display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
                 <div>
                   <b style="color:var(--warn)">Surat Memerlukan Perbaikan / Revisi</b>
                   <p style="font-size:13px">Silakan perbaiki isi atau lampiran berdasarkan catatan pejabat, lalu ajukan ulang.</p>
                 </div>
                 <a href="/surat/buat.html?edit=${encodeURIComponent(letter.slug)}" class="btn btn-pri btn-sm" style="text-decoration:none">${iconSvg('edit', 14)} Perbaiki &amp; Ajukan Ulang</a>
               </div>`
            : ''
        }

        ${
          letter.status === 'DRAFT' && isKbomSek
            ? `<div class="card card-p" style="margin-bottom:16px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
                 <div>
                   <b>Draft Belum Diajukan</b>
                   <p style="font-size:13px;color:var(--muted)">Lanjutkan pengeditan atau ajukan surat resmi untuk mendapatkan nomor surat dan mengunci alur persetujuan.</p>
                 </div>
                 <div style="display:flex;gap:8px">
                   <a href="/surat/buat.html?edit=${encodeURIComponent(letter.slug)}" class="btn btn-sec btn-sm" style="text-decoration:none">${iconSvg('edit', 14)} Edit Draft</a>
                   <button type="button" id="btn-submit-draft" class="btn btn-pri btn-sm">${iconSvg('send', 14)} Ajukan Sekarang</button>
                 </div>
               </div>`
            : ''
        }

        ${
          canDecide
            ? `<div class="card card-p" style="margin-bottom:16px;border-color:var(--info)">
                 <h3 style="font-size:15px;font-weight:800;margin-bottom:10px;display:flex;align-items:center;gap:8px">
                   ${iconSvg('userCheck', 17)} Keputusan Persetujuan Tahap Aktif
                 </h3>
                 <form id="decide-form">
                   <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px">
                     ${[
                       ['setuju', 'Setujui & Bubuhkan QR', 'var(--ok)'],
                       ['revisi', 'Kembalikan untuk Revisi', 'var(--warn)'],
                       ['tolak', 'Tolak Surat (Final)', 'var(--err)'],
                     ]
                       .map(
                         ([val, lbl, col]) => `
                         <label class="checkrow" style="flex:1 1 180px;margin-bottom:0;${view.decision === val ? `border-color:${col}` : ''}">
                           <input type="radio" name="decision" value="${val}" ${view.decision === val ? 'checked' : ''} />
                           <div><b>${escapeHtml(lbl)}</b></div>
                         </label>`
                       )
                       .join('')}
                   </div>

                   ${
                     view.decision !== 'setuju'
                       ? `<div class="field">
                            <label for="dec-cat">Kategori Alasan <span class="req">*</span></label>
                            <select id="dec-cat" class="select">
                              ${REJECT_CATS.map((c) => `<option value="${c}" ${view.rejectCategory === c ? 'selected' : ''}>${escapeHtml(tr(lang, `rc.${c}`))}</option>`).join('')}
                            </select>
                          </div>`
                       : ''
                   }

                   <div class="field">
                     <label for="dec-note">Catatan Keputusan ${view.decision !== 'setuju' ? '<span class="req">*</span>' : ''}</label>
                     <textarea id="dec-note" class="input" rows="3" placeholder="${
                       view.decision === 'setuju'
                         ? 'Catatan persetujuan (opsional)...'
                         : 'Jelaskan alasan revisi atau penolakan secara spesifik...'
                     }">${escapeHtml(view.note)}</textarea>
                   </div>

                   <button type="submit" class="btn btn-pri" ${view.submitting ? 'disabled' : ''}>
                     ${view.submitting ? 'Memproses...' : 'Kirim Keputusan Resmi'}
                   </button>
                 </form>
               </div>`
            : ''
        }

        <div class="dt-cols">
          <div class="card">
            <div class="card-h">
              <h3>Informasi Surat</h3>
              <span class="badge ${statusBadgeClass(letter.status)}"><span class="dot"></span> ${escapeHtml(tr(lang, `st.${letter.status}`))}</span>
            </div>
            <div class="card-b">
              <div style="display:flex;gap:16px;align-items:center;margin-bottom:14px">
                ${
                  letter.status === 'SELESAI' && letter.verificationCode
                    ? `<div class="qr-clickable" data-qr-inspect="${finalQrInspect}" style="padding:6px;border:1px solid var(--line);border-radius:10px;background:#fff" title="Klik untuk inspeksi QR">
                         <canvas data-qr-value="${escapeHtml(buildVerifyUrl(letter.verificationCode))}" data-qr-size="104" width="104" height="104"></canvas>
                       </div>`
                    : `<div class="qr-ph">QR Final terbit setelah semua tahap disetujui</div>`
                }
                <div style="flex:1;min-width:0">
                  <div class="mono" style="font-size:13px;font-weight:700">${escapeHtml(letter.nomor || 'Belum bernomor (Draft)')}</div>
                  <div style="font-size:13px;color:var(--muted);margin-top:4px">${escapeHtml(letter.typeName)} · ${escapeHtml(letter.orgName)} (${escapeHtml(letter.orgCategory)})</div>
                  ${
                    letter.verificationCode
                      ? `<div style="margin-top:8px"><a href="/verifikasi/${encodeURIComponent(letter.verificationCode)}" class="link-btn" target="_blank" rel="noopener">Verifikasi Publik: <span class="mono">${escapeHtml(letter.verificationCode)}</span></a></div>`
                      : ''
                  }
                </div>
              </div>

              <div class="kv-row"><div class="kv-lbl">Diajukan pada</div><div class="kv-val">${escapeHtml(formatDateTime(letter.submitted_at, lang))}</div></div>
              ${letter.completed_at ? `<div class="kv-row"><div class="kv-lbl">Selesai pada</div><div class="kv-val">${escapeHtml(formatDateTime(letter.completed_at, lang))}</div></div>` : ''}
              ${Object.entries(letter.data || {})
                .filter(([k, v]) => v && k !== 'Tempat / Fasilitas')
                .map(([k, v]) => `<div class="kv-row"><div class="kv-lbl">${escapeHtml(k.replace(/^(Q|F):/, ''))}</div><div class="kv-val">${escapeHtml(v)}</div></div>`)
                .join('')}
            </div>
          </div>

          <div class="card">
            <div class="card-h">
              <h3>Alur Persetujuan Berjenjang</h3>
              ${
                isKbomSek && ['ON_PROGRESS', 'MENUNGGU_PERSETUJUAN', 'DIAJUKAN'].includes(letter.status)
                  ? `<button type="button" id="btn-remind" class="btn btn-sec btn-sm">${iconSvg('mail', 14)} Ingatkan Pejabat</button>`
                  : ''
              }
            </div>
            <div class="card-b">
              ${
                letter.workflowSnapshot?.snapshotAt
                  ? `<div style="font-size:12px;color:var(--muted);background:var(--surface2);padding:8px 10px;border-radius:8px;border:1px solid var(--line2);margin-bottom:12px">
                       Snapshot Alur: <b>${escapeHtml(letter.workflowSnapshot.workflowName || letter.orgName)}</b> · Dikunci pada ${escapeHtml(formatDateTime(letter.workflowSnapshot.snapshotAt, lang))}
                     </div>`
                  : ''
              }
              ${
                !letter.steps || letter.steps.length === 0
                  ? `<div class="empty">Snapshot persetujuan dibentuk saat surat diajukan.</div>`
                  : `<div class="tl">
                       ${letter.steps
                         .map((st) => {
                           const tlCls =
                             st.status === 'APPROVED' ? 'ok' : st.status === 'REJECTED' ? 'err' : st.status === 'REVISED' ? 'warn' : st.status === 'ACTIVE' ? 'info' : '';
                           const bCls =
                             st.status === 'APPROVED' ? 'b-ok' : st.status === 'REJECTED' ? 'b-err' : st.status === 'REVISED' ? 'b-warn' : st.status === 'ACTIVE' ? 'b-info' : 'b-mut';
                           return `
                             <div class="tl-it ${tlCls}">
                               <div class="tt">
                                 <span>Tahap ${st.order} ${st.mode === 'parallel' ? '(Paralel)' : ''}</span>
                                 <span class="badge ${bCls}" style="font-size:10.5px;padding:2px 8px">${escapeHtml(st.status)}</span>
                               </div>
                               ${(st.approvers || [])
                                 .map((ap) => {
                                   const sigInspect = ap.sigCode
                                     ? escapeHtml(
                                         JSON.stringify({
                                           sigCode: ap.sigCode,
                                           signerName: ap.name,
                                           signerTitle: ap.title,
                                           nomor: letter.nomor || undefined,
                                           subject: letter.subject,
                                           approvedAt: ap.at || undefined,
                                           order: ap.approvalOrder || undefined,
                                           approvedAfter: ap.approvedAfter || undefined,
                                         })
                                       )
                                     : '';
                                   return `
                                     <div style="margin-top:6px">
                                       <div class="tm"><b>${escapeHtml(ap.name)}</b> · ${escapeHtml(ap.title)}${ap.at ? ` · ${escapeHtml(formatDateTime(ap.at, lang))}` : ''}</div>
                                       ${ap.note ? `<div class="tx">${escapeHtml(ap.note)}</div>` : ''}
                                       ${!ap.decision && st.status === 'ACTIVE' ? `<div class="tx tl-wait">Menunggu keputusan tahap aktif</div>` : ''}
                                       ${
                                         ap.sigCode
                                           ? `<div style="margin-top:6px">
                                                <div class="qr-clickable" data-qr-inspect="${sigInspect}" style="display:inline-flex;padding:5px;border:1px solid var(--line);border-radius:8px;background:#fff" title="Klik untuk inspeksi QR">
                                                  <canvas data-qr-value="${escapeHtml(buildVerifyUrl(ap.sigCode))}" data-qr-size="58" width="58" height="58"></canvas>
                                                </div>
                                              </div>`
                                           : ''
                                       }
                                     </div>`;
                                 })
                                 .join('')}
                             </div>`;
                         })
                         .join('')}
                     </div>`
              }
            </div>
          </div>

          <div class="card">
            <div class="card-h"><h3>Lampiran (${(letter.files || []).length})</h3></div>
            <div class="card-b">
              ${
                !letter.files || letter.files.length === 0
                  ? `<p style="color:var(--muted);font-size:13px">Tidak ada lampiran tambahan.</p>`
                  : letter.files
                      .map(
                        (att) => `
                        <div class="file-row">
                          <span class="fic">${iconSvg(att.kind === 'file' ? 'template' : 'clipboard', 18)}</span>
                          <div style="flex:1;min-width:0">
                            <div style="font-weight:700;font-size:13px">${escapeHtml(att.title)}</div>
                            <div style="font-size:12px;color:var(--muted)">
                              ${
                                att.kind === 'file'
                                  ? `${escapeHtml(att.file_name)} (${escapeHtml(formatBytes(att.file_size))})`
                                  : att.kind === 'text'
                                  ? escapeHtml((att.text_content || '').slice(0, 80))
                                  : `${(att.table_data?.rows || []).length} baris tabel`
                              }
                            </div>
                          </div>
                          ${
                            att.kind === 'file' && att.downloadUrl
                              ? `<button type="button" class="btn btn-sec btn-sm" data-att-download="${att.id}" data-att-name="${escapeHtml(att.file_name)}">${iconSvg('download', 14)} Unduh</button>`
                              : ''
                          }
                        </div>`
                      )
                      .join('')
              }
            </div>
          </div>

          <div class="card">
            <div class="card-h"><h3>Jejak Audit Aktivitas</h3></div>
            <div class="card-b">
              ${
                !letter.history || letter.history.length === 0
                  ? `<p style="color:var(--muted);font-size:13px">Belum ada catatan aktivitas.</p>`
                  : letter.history
                      .map(
                        (h) => `
                        <div class="kv-row">
                          <div class="kv-lbl" style="width:130px;font-size:11.5px">${escapeHtml(formatDateTime(h.at, lang))}</div>
                          <div class="kv-val" style="font-size:12.5px">
                            <b>${escapeHtml(h.by)}</b> · <span class="mono">${escapeHtml(h.action)}</span>
                            ${h.tx ? `<div style="color:var(--muted)">${escapeHtml(h.tx)}</div>` : ''}
                          </div>
                        </div>`
                      )
                      .join('')
              }
            </div>
          </div>

          ${
            (letter.revisionHistory && letter.revisionHistory.length > 0) || (letter.revisionCount || 0) > 0
              ? `<div class="card" style="grid-column:1 / -1">
                   <div class="card-h"><h3>Riwayat Revisi (${letter.revisionHistory?.length ?? letter.revisionCount ?? 0}x)</h3></div>
                   <div class="card-b">
                     ${(letter.revisionHistory || [])
                       .map(
                         (rev) => `
                         <div class="kv-row">
                           <div class="kv-lbl" style="width:150px;font-size:11.5px">${escapeHtml(formatDateTime(rev.at, lang))}</div>
                           <div class="kv-val" style="font-size:12.5px">
                             <b>${escapeHtml(rev.by)}</b> (${escapeHtml(rev.title)}) ·
                             <span class="badge b-warn" style="font-size:10.5px;padding:1px 7px">${escapeHtml(tr(lang, `rc.${rev.rejectCategory || 'lainnya'}`))}</span>
                             ${rev.note ? `<div style="color:var(--muted);margin-top:4px">${escapeHtml(rev.note)}</div>` : ''}
                           </div>
                         </div>`
                       )
                       .join('')}
                   </div>
                 </div>`
              : ''
          }
        </div>

        <div class="card" style="margin-top:16px">
          <div class="card-h" style="flex-wrap:wrap;gap:8px">
            <h3>Pratinjau Dokumen Resmi &amp; Lembar Pengesahan</h3>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <div class="seg" role="group" aria-label="Pilih Lembar Pratinjau">
                <button type="button" class="${view.previewSheet === 'all' ? 'on' : ''}" data-sheet-tab="all">Semua</button>
                <button type="button" class="${view.previewSheet === 'sheet-1' ? 'on' : ''}" data-sheet-tab="sheet-1">Lembar 1</button>
                <button type="button" class="${view.previewSheet === 'sheet-2' ? 'on' : ''}" data-sheet-tab="sheet-2">Lembar 2</button>
                ${(letter.files || []).length > 0 ? `<button type="button" class="${view.previewSheet === 'sheet-3' ? 'on' : ''}" data-sheet-tab="sheet-3">Lembar 3</button>` : ''}
              </div>
              <a href="/surat/daftar.html?mode=riwayat" class="btn btn-sec btn-sm" style="text-decoration:none">Kembali ke Daftar</a>
            </div>
          </div>
          <div class="card-b pv-inline" id="inline-paper-wrap">
            ${renderPaperSheetHtml({ letter, state })}
          </div>
        </div>
      `;

      const applySheetFilter = () => {
        const wrap = document.getElementById('inline-paper-wrap');
        if (!wrap) return;
        wrap.querySelectorAll('.paper-sheet').forEach((sh) => {
          sh.style.display = view.previewSheet === 'all' || sh.id === view.previewSheet ? '' : 'none';
        });
        mount.querySelectorAll('[data-sheet-tab]').forEach((b) => {
          b.classList.toggle('on', b.getAttribute('data-sheet-tab') === view.previewSheet);
        });
      };
      applySheetFilter();

      mount.querySelectorAll('[data-sheet-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          view.previewSheet = btn.getAttribute('data-sheet-tab') || 'all';
          applySheetFilter();
        });
      });

      bindPaperSheetEvents(mount, letter.slug, toast);

      document.getElementById('btn-doc-viewer')?.addEventListener('click', () => {
        openDocViewer({ letter, state, toastFn: toast });
      });
      document.getElementById('btn-dl-pdf')?.addEventListener('click', () => {
        api.downloadLetterPdf(letter.slug, letter.nomor || undefined).catch((e) => toast('Gagal mengunduh PDF', 'err', e.message));
      });
      document.getElementById('btn-submit-draft')?.addEventListener('click', async () => {
        try {
          const updated = await api.submitLetter(letter.slug);
          view.letter = updated;
          await refreshMaster();
          toast('Surat diajukan!', 'ok', updated.nomor || undefined);
          render();
        } catch (err) {
          toast('Gagal mengajukan', 'err', err instanceof Error ? err.message : '');
        }
      });
      document.getElementById('btn-remind')?.addEventListener('click', async () => {
        try {
          const res = await api.remindLetter(letter.slug);
          toast('Pengingat terkirim', 'ok', res.detail);
        } catch (err) {
          toast('Gagal mengirim pengingat', 'err', err instanceof Error ? err.message : '');
        }
      });

      mount.querySelectorAll('input[name="decision"]').forEach((r) => {
        r.addEventListener('change', (e) => {
          view.decision = e.target.value;
          render();
        });
      });
      document.getElementById('dec-cat')?.addEventListener('change', (e) => {
        view.rejectCategory = e.target.value;
      });
      document.getElementById('dec-note')?.addEventListener('input', (e) => {
        view.note = e.target.value;
      });
      document.getElementById('decide-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if ((view.decision === 'revisi' || view.decision === 'tolak') && !view.note.trim()) {
          toast('Catatan wajib diisi saat meminta revisi atau menolak surat', 'warn');
          return;
        }
        view.submitting = true;
        render();
        try {
          const updated = await api.decideLetter(letter.slug, {
            decision: view.decision,
            note: view.note.trim(),
            rejectCategory: view.decision === 'setuju' ? undefined : view.rejectCategory,
          });
          view.letter = updated;
          view.note = '';
          view.submitting = false;
          await Promise.all([refreshMaster(), refreshNotifications()]);
          toast('Keputusan persetujuan tersimpan', 'ok');
          render();
        } catch (err) {
          view.submitting = false;
          toast('Gagal mengirim keputusan', 'err', err instanceof Error ? err.message : '');
          render();
        }
      });
    }

    await loadLetter();
  },
});
