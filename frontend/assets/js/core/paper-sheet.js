import { api } from '../../../services/api.js';
import { resolveMediaSrc } from './config.js';
import { iconSvg } from './icons.js';
import { buildVerifyUrl, mountQrCanvases } from './qr.js';
import {
  computeHariRange,
  escapeHtml,
  formatBytes,
  formatDateTime,
  formatLongIndonesianDate,
  getPengesahanLayoutSpec,
  renderInlineFormatting,
  renderParagraphsHtml,
  renderTemplateBodyText,
} from './workflow.js';

export function openQrInspector(info, toastFn) {
  const existing = document.getElementById('kometa-qr-modal');
  if (existing) existing.remove();

  const url = buildVerifyUrl(info.sigCode);
  const el = document.createElement('div');
  el.id = 'kometa-qr-modal';
  el.className = 'mback';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'Inspektor Tanda Tangan QR');
  el.innerHTML = `
    <div class="modal">
      <div class="m-head">
        <h3>Inspektor Tanda Tangan QR</h3>
        <button type="button" class="btn btn-ghost btn-sm" id="qr-close-x" aria-label="Tutup">
          ${iconSvg('close', 16)}
        </button>
      </div>
      <div class="m-body">
        <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap">
          <div style="padding:10px;border:1px solid var(--line);border-radius:12px;background:#fff;flex:none">
            <canvas data-qr-value="${escapeHtml(url)}" data-qr-size="140" width="140" height="140"></canvas>
          </div>
          <div style="flex:1;min-width:200px">
            <span class="badge b-ok" style="margin-bottom:8px">${iconSvg('shield', 13)} TTE QR Terverifikasi HMAC</span>
            <div style="font-weight:800;font-size:15px">${escapeHtml(info.signerName || 'Pejabat')}</div>
            <div style="font-size:12.5px;color:var(--muted)">${escapeHtml(info.signerTitle || '')}</div>
            ${info.signerNip ? `<div class="mono" style="font-size:11.5px;margin-top:2px">${escapeHtml(info.signerNip)}</div>` : ''}
            <div class="mono" style="font-size:12px;margin-top:8px;color:var(--info);word-break:break-all">${escapeHtml(info.sigCode)}</div>
          </div>
        </div>
        <div style="margin-top:16px">
          ${info.nomor ? `<div class="kv-row"><div class="kv-lbl">Nomor Surat</div><div class="kv-val mono">${escapeHtml(info.nomor)}</div></div>` : ''}
          ${info.subject ? `<div class="kv-row"><div class="kv-lbl">Perihal</div><div class="kv-val">${escapeHtml(info.subject)}</div></div>` : ''}
          ${info.approvedAt ? `<div class="kv-row"><div class="kv-lbl">Waktu Pengesahan</div><div class="kv-val">${escapeHtml(formatDateTime(info.approvedAt, 'id'))}</div></div>` : ''}
          ${info.order ? `<div class="kv-row"><div class="kv-lbl">Urutan Tahap</div><div class="kv-val">Tahap #${escapeHtml(String(info.order))}</div></div>` : ''}
          ${info.approvedAfter ? `<div class="kv-row"><div class="kv-lbl">Rantai Sebelumnya</div><div class="kv-val">${escapeHtml(info.approvedAfter)}</div></div>` : ''}
          <div class="kv-row"><div class="kv-lbl">URL Verifikasi</div><div class="kv-val mono" style="font-size:11.5px">${escapeHtml(url)}</div></div>
        </div>
      </div>
      <div class="m-foot">
        <button type="button" class="btn btn-sec" id="qr-copy-tok">${iconSvg('copy', 15)} Salin Token</button>
        <a class="btn btn-pri" href="/verifikasi/${encodeURIComponent(info.sigCode)}" target="_blank" rel="noopener">
          ${iconSvg('qr', 15)} Verifikasi Publik
        </a>
      </div>
    </div>
  `;
  document.body.appendChild(el);
  mountQrCanvases(el);

  const close = () => el.remove();
  el.addEventListener('click', (e) => {
    if (e.target === el) close();
  });
  el.querySelector('#qr-close-x')?.addEventListener('click', close);
  el.querySelector('#qr-copy-tok')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(info.sigCode);
      if (toastFn) toastFn('Token disalin', 'ok', info.sigCode);
    } catch {
      if (toastFn) toastFn('Token QR', 'info', info.sigCode);
    }
  });
}

export function renderPaperSheetHtml({ letter, org: orgProp, state, previewMode = false }) {
  const orgs = state?.orgs || [];
  const officials = state?.officials || [];
  const templates = state?.templates || [];
  const units = state?.units || [];
  const lang = state?.lang || 'id';

  const org = orgProp || orgs.find((o) => o.slug === letter.orgId);
  const tpl = templates.find((t) => t.slug === letter.typeId);
  const data = letter.data || {};
  const targetOff = officials.find((o) => o.slug === letter.targetId);
  const facultyUnit = units.find((u) => u.slug === (org && org.facultyUnitId));

  const startIso = data['Tanggal mulai'] || '';
  const endIso = data['Tanggal selesai'] || startIso;
  const hari = computeHariRange(startIso, endIso) || '—';
  const tanggal = formatLongIndonesianDate(startIso, endIso);
  const waktu = data['Waktu mulai']
    ? `${data['Waktu mulai']} – ${data['Waktu selesai'] || 'Selesai'} WIB`
    : '—';
  const tempat =
    data['Tempat / Fasilitas'] === '__other'
      ? data['Tempat (Luar Kampus)'] || 'Luar Kampus'
      : data['Tempat / Fasilitas'] || '—';

  const bodySource = letter.renderedBody || (tpl && tpl.body) || '';
  const bodyRendered = renderTemplateBodyText(bodySource, {
    eventName: data['Nama acara'] || letter.subject,
    orgName: (org && org.name) || letter.orgName,
    hari,
    tanggal,
    waktu,
    tempat,
    picName: data['Nama PIC'],
    picNim: data['NIM PIC'],
    picPhone: data['No. Telepon PIC'],
    tertuju: targetOff ? targetOff.title : 'Bapak/Ibu Pimpinan',
  });

  const members = (org && org.members) || [];
  const sekMember = members.find((m) => /sekretaris/i.test(m.role));
  const ketuaMember = members.find((m) => /ketua umum|gubernur/i.test(m.role));
  const ketupelMember = members.find((m) => /ketua pelaksana/i.test(m.role));

  const allSlots = (letter.steps || []).flatMap((s) => s.approvers || []);
  const sigToken = letter.verificationCode || (letter.slug ? `PREVIEW-${letter.slug}` : 'PREVIEW');

  const usesWapresma = allSlots.some((s) => /wakil presiden|wapresma/i.test(s.title || ''));
  const cat = (org && org.category) || letter.orgCategory || 'HIMA';
  const spec = getPengesahanLayoutSpec(
    cat,
    (org && org.short) || letter.orgName || 'Organisasi',
    (facultyUnit && facultyUnit.name) || 'Fakultas',
    usesWapresma
  );

  const sekSigned = Boolean(letter.sekretarisSig && letter.status !== 'DRAFT');
  const attachments = letter.files || [];

  const findSlotForSpec = (sp) => {
    if (sp.preferKbomRole) {
      return allSlots.find((ap) => ap.kbomRole === sp.preferKbomRole);
    }
    return allSlots.find((ap) => !ap.kbomRole && sp.matchTitles.test(ap.title || ''));
  };

  const renderBorderlessSignerCell = (sp, colSpan = 1) => {
    const slot = findSlotForSpec(sp);
    const isSecBox = sp.preferKbomRole === 'sekretaris';
    const isKetupelBox = sp.preferKbomRole === 'ketupel';
    const isKetuaBox = sp.preferKbomRole === 'ketua';

    let fallbackName = 'Menunggu Penetapan';
    let fallbackId = '';
    if (isSecBox) {
      fallbackName = (sekMember && sekMember.name) || (org && org.secretaryName) || 'Sekretaris';
      fallbackId = sekMember && sekMember.nim ? `NIM ${sekMember.nim}` : '';
    } else if (isKetupelBox) {
      fallbackName = data['Nama PIC'] || (ketupelMember && ketupelMember.name) || 'Ketua Pelaksana';
      fallbackId = data['NIM PIC']
        ? `NIM ${data['NIM PIC']}`
        : ketupelMember && ketupelMember.nim
        ? `NIM ${ketupelMember.nim}`
        : '';
    } else if (isKetuaBox) {
      fallbackName = (ketuaMember && ketuaMember.name) || 'Ketua Umum';
      fallbackId = ketuaMember && ketuaMember.nim ? `NIM ${ketuaMember.nim}` : '';
    }

    const displayName = (slot && slot.name) || fallbackName;
    const isSigned = isSecBox
      ? sekSigned && Boolean(letter.sekretarisSig)
      : slot && slot.decision === 'setuju' && Boolean(slot.sigCode);
    const qrToken = isSecBox ? letter.sekretarisSig : slot && slot.sigCode;

    let middleHtml = '';
    if (isSigned && qrToken) {
      const inspectorPayload = escapeHtml(
        JSON.stringify({
          sigCode: qrToken,
          signerName: displayName,
          signerTitle: (slot && slot.title) || sp.role,
          signerNip: fallbackId || undefined,
          nomor: letter.nomor || undefined,
          subject: letter.subject,
          approvedAt: (isSecBox ? letter.sekretaris_signed_at : slot && slot.at) || undefined,
          order: (slot && slot.approvalOrder) || undefined,
          approvedAfter: (slot && slot.approvedAfter) || undefined,
        })
      );
      middleHtml = `
        <div class="qr-clickable" data-qr-inspect="${inspectorPayload}" style="display:inline-flex;flex-direction:column;align-items:center;color:#1d4ed8" title="Klik untuk inspeksi QR">
          <canvas data-qr-value="${escapeHtml(buildVerifyUrl(qrToken))}" data-qr-size="68" width="68" height="68"></canvas>
          <span class="mono" style="font-size:7.5pt;color:#1d4ed8;margin-top:2px">TTE QR · ${escapeHtml(qrToken)}</span>
        </div>`;
    } else {
      const boxTxt =
        slot && slot.decision === 'tolak'
          ? 'Ditolak'
          : slot && slot.decision === 'revisi'
          ? 'Perlu Revisi'
          : previewMode
          ? 'Slot Tanda Tangan QR'
          : 'Belum Disetujui';
      middleHtml = `<div style="border:1.5px dashed #93c5fd;border-radius:6px;padding:14px 12px;font-size:8.5pt;color:#1d4ed8;background:#eff6ff;min-width:145px">${escapeHtml(boxTxt)}</div>`;
    }

    return `
      <td colspan="${colSpan}" style="border:none;vertical-align:top;text-align:center;padding:8px 10px;width:${colSpan > 1 ? '100%' : '50%'}">
        <div style="font-weight:700;font-size:10pt;color:#111">${escapeHtml(sp.role)}</div>
        ${sp.sublabel ? `<div style="font-size:9pt;color:#333;margin-bottom:4px">${escapeHtml(sp.sublabel)}</div>` : ''}
        <div style="min-height:74px;display:flex;align-items:center;justify-content:center;margin:6px 0">
          ${middleHtml}
        </div>
        <div style="font-weight:700;text-decoration:underline;font-size:10pt;color:#111">${escapeHtml(displayName)}</div>
        ${fallbackId ? `<div style="font-size:9pt;color:#333">${escapeHtml(fallbackId)}</div>` : ''}
      </td>`;
  };

  const matchedIds = new Set(
    [...spec.hormatKami, ...spec.externalRows.flat()]
      .map((sp) => {
        const found = findSlotForSpec(sp);
        return found ? found.decisionId : null;
      })
      .filter((id) => typeof id === 'number')
  );
  const extraOfficialSlots = allSlots.filter((s) => !s.kbomRole && !matchedIds.has(s.decisionId));

  const logoSrc = resolveMediaSrc(org && org.logoUrl);
  const logoHtml = logoSrc
    ? `<img src="${escapeHtml(logoSrc)}" alt="${escapeHtml((org && org.short) || 'KBOM')}">`
    : escapeHtml((org && org.short) || 'KBOM');

  const dateObj = letter.submitted_at ? new Date(letter.submitted_at) : new Date();
  const formattedJakartaDate = dateObj.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });

  const extraFieldsRows = Object.entries(data)
    .filter(([k, v]) => (k.startsWith('Q:') || k.startsWith('F:')) && v)
    .map(([k, v]) => {
      const valHtml = /^\s*rp[\s.0-9]/i.test(v)
        ? `<u><strong>${escapeHtml(v)}</strong></u>`
        : renderInlineFormatting(v);
      return `<tr><td>${escapeHtml(k.slice(2))}</td><td>:</td><td>${valHtml}</td></tr>`;
    })
    .join('');

  let verifyHtml = '';
  if (letter.status === 'SELESAI' && letter.verificationCode) {
    const finalInspect = escapeHtml(
      JSON.stringify({
        sigCode: letter.verificationCode,
        signerName: 'Verifikasi Final Dokumen KOMETA',
        signerTitle: `${(org && org.name) || 'KBOM'} · Universitas Budi Luhur`,
        nomor: letter.nomor || undefined,
        subject: letter.subject,
        approvedAt: letter.completed_at || undefined,
      })
    );
    verifyHtml = `
      <div class="qr-clickable" data-qr-inspect="${finalInspect}" title="Klik untuk inspeksi QR">
        <canvas data-qr-value="${escapeHtml(buildVerifyUrl(letter.verificationCode))}" data-qr-size="64" width="64" height="64"></canvas>
      </div>
      <div style="flex:1;font-size:9pt">
        <b>DOKUMEN SAH &amp; TERVERIFIKASI QR</b>
        <div>Token Publik: <span class="mono">${escapeHtml(letter.verificationCode)}</span></div>
        <div>Selesai diproses: ${escapeHtml(formatDateTime(letter.completed_at, lang))}</div>
      </div>`;
  } else {
    verifyHtml = `
      <div class="p-t1badge ${letter.status === 'DITOLAK' ? 'bad' : 'wait'}">
        Status Verifikasi: <b>${escapeHtml(letter.status || 'DRAFT')}</b> · Token QR final terbit otomatis setelah semua
        tahap persetujuan selesai (${escapeHtml(sigToken)}).
      </div>`;
  }

  let hormatRowsHtml = '';
  if (spec.hormatKami.length === 3) {
    hormatRowsHtml = `
      <tr>
        ${renderBorderlessSignerCell(spec.hormatKami[0], 1)}
        ${renderBorderlessSignerCell(spec.hormatKami[1], 1)}
      </tr>
      <tr>
        ${renderBorderlessSignerCell(spec.hormatKami[2], 2)}
      </tr>`;
  } else {
    hormatRowsHtml = `<tr>${spec.hormatKami.map((sp) => renderBorderlessSignerCell(sp, 1)).join('')}</tr>`;
  }

  const extRowsHtml = spec.externalRows
    .map((row) => {
      if (row.length === 1) {
        return `<tr>${renderBorderlessSignerCell(row[0], 2)}</tr>`;
      }
      return `<tr>${row.map((sp) => renderBorderlessSignerCell(sp, 1)).join('')}</tr>`;
    })
    .join('');

  const extraOfficialHtml =
    extraOfficialSlots.length > 0
      ? `<tr>${extraOfficialSlots
          .map((slot) =>
            renderBorderlessSignerCell(
              {
                role: slot.title,
                sublabel: 'Universitas Budi Luhur',
                matchTitles: new RegExp(slot.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
              },
              extraOfficialSlots.length === 1 ? 2 : 1
            )
          )
          .join('')}</tr>`
      : '';

  let sheet3Html = '';
  if (attachments.length > 0) {
    const attBlocks = attachments
      .map((att, idx) => {
        let inner = '';
        if (att.kind === 'text') {
          inner = `<p>${escapeHtml(att.text_content || '')}</p>`;
        } else if (att.kind === 'table') {
          const headers = (att.table_data && att.table_data.headers) || [];
          const rows = (att.table_data && att.table_data.rows) || [];
          inner = `
            <table class="p-att-tbl">
              ${headers.length ? `<thead><tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>` : ''}
              <tbody>
                ${rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('')}
              </tbody>
            </table>`;
        } else {
          inner = `
            <div class="p-att-file">
              ${iconSvg('template', 22)}
              <div style="flex:1">
                <div><b>${escapeHtml(att.file_name || '')}</b></div>
                <div style="font-size:9pt;color:#555">${escapeHtml(att.mime_type || 'Dokumen')} · ${escapeHtml(formatBytes(att.file_size || 0))}</div>
              </div>
              ${
                letter.slug && att.downloadUrl
                  ? `<button type="button" class="btn btn-sec btn-sm no-print" data-att-download="${escapeHtml(String(att.id))}" data-att-name="${escapeHtml(att.file_name || 'lampiran')}">
                       ${iconSvg('download', 14)} Unduh
                     </button>`
                  : ''
              }
            </div>`;
        }
        return `<div class="p-att"><h4>Lampiran ${idx + 1}: ${escapeHtml(att.title)}</h4>${inner}</div>`;
      })
      .join('');

    sheet3Html = `
      <article class="paper-sheet" id="sheet-3" aria-label="Halaman 3 Lampiran">
        <div class="p-sheet-tag">Halaman 3 · Lampiran</div>
        <div class="p-title">LAMPIRAN SURAT</div>
        ${attBlocks}
      </article>`;
  }

  return `
    <div class="doc-sheets">
      <article class="paper-sheet" id="sheet-1" aria-label="Halaman 1 Surat Resmi">
        <div class="p-sheet-tag">Halaman 1 · Surat Resmi</div>
        <header class="p-kop">
          <div class="p-logo">${logoHtml}</div>
          <div class="p-org">
            <h4>${escapeHtml(((org && org.name) || letter.orgName || 'ORGANISASI KEMAHASISWAAN').toUpperCase())}</h4>
            <p>KELUARGA BESAR ORGANISASI MAHASISWA · UNIVERSITAS BUDI LUHUR${org && org.periodeKepengurusan ? ` · PERIODE ${escapeHtml(org.periodeKepengurusan)}` : ''}</p>
            ${org && org.address ? `<p>${escapeHtml(org.address)}</p>` : ''}
            ${
              org && (org.email || org.phone)
                ? `<p>${org.email ? `Email: ${escapeHtml(org.email)}` : ''}${org.email && org.phone ? ' · ' : ''}${org.phone ? `Telp: ${escapeHtml(org.phone)}` : ''}</p>`
                : ''
            }
          </div>
        </header>

        <div class="p-meta">
          <table>
            <tbody>
              <tr><td>Nomor</td><td>:</td><td class="mono">${escapeHtml(letter.nomor || '[Nomor terbit otomatis saat pengajuan]')}</td></tr>
              <tr><td>Lampiran</td><td>:</td><td>${attachments.length ? `${attachments.length} berkas` : '-'}</td></tr>
              <tr><td>Perihal</td><td>:</td><td><b>${escapeHtml(letter.subject || 'Perihal Surat')}</b></td></tr>
            </tbody>
          </table>
          <div style="text-align:right;white-space:nowrap">Jakarta, ${escapeHtml(formattedJakartaDate)}</div>
        </div>

        <div class="p-to">
          <div>Kepada Yth.</div>
          <div><strong>${escapeHtml(targetOff ? targetOff.title : 'Pimpinan Tujuan Surat')}</strong></div>
          ${targetOff ? `<div><strong>${escapeHtml(targetOff.name)}</strong></div>` : ''}
          <div>Universitas Budi Luhur</div>
          <div>di Tempat</div>
        </div>

        <div class="p-body">
          <p>Dengan hormat,</p>
          ${renderParagraphsHtml(bodyRendered)}
          ${letter.extraBody ? renderParagraphsHtml(letter.extraBody) : ''}
        </div>

        <table class="p-det">
          <tbody>
            <tr><td>Nama Kegiatan</td><td>:</td><td><strong>"${escapeHtml(data['Nama acara'] || letter.subject || '—')}"</strong></td></tr>
            <tr><td>Hari</td><td>:</td><td>${escapeHtml(hari)}</td></tr>
            <tr><td>Tanggal</td><td>:</td><td>${escapeHtml(tanggal)}</td></tr>
            <tr><td>Waktu</td><td>:</td><td>${escapeHtml(waktu)}</td></tr>
            <tr><td>Tempat / Fasilitas</td><td>:</td><td>${escapeHtml(tempat)}</td></tr>
            <tr><td>Penanggung Jawab</td><td>:</td><td>${escapeHtml(data['Nama PIC'] || '—')} ${data['NIM PIC'] ? `(NIM ${escapeHtml(data['NIM PIC'])})` : ''}</td></tr>
            ${data['No. Telepon PIC'] ? `<tr><td>Kontak PIC</td><td>:</td><td>${escapeHtml(data['No. Telepon PIC'])}</td></tr>` : ''}
            ${extraFieldsRows}
          </tbody>
        </table>

        <div class="p-body">
          <p>Demikian surat ini kami sampaikan. Atas perhatian, dukungan, dan izin yang diberikan, kami mengucapkan terima kasih.</p>
        </div>

        <table style="width:100%;border-collapse:collapse;border:none;margin-top:18px">
          <tbody>
            <tr>
              ${renderBorderlessSignerCell({ role: 'Ketua Pelaksana / PIC', sublabel: (org && org.short) || 'Panitia', matchTitles: /ketua pelaksana/i, preferKbomRole: 'ketupel' }, 1)}
              ${renderBorderlessSignerCell({ role: 'Sekretaris Umum', sublabel: (org && org.short) || 'KBOM', matchTitles: /sekretaris/i, preferKbomRole: 'sekretaris' }, 1)}
            </tr>
          </tbody>
        </table>

        <div class="p-verify">${verifyHtml}</div>
      </article>

      <article class="paper-sheet" id="sheet-2" aria-label="Halaman 2 Lembar Pengesahan">
        <div class="p-sheet-tag">Halaman 2 · Lembar Pengesahan (${escapeHtml(spec.tag)})</div>
        <div class="p-title">${escapeHtml(spec.heading)}</div>
        <div class="p-body" style="margin-bottom:14px">
          <p style="text-align:center">
            Pengesahan untuk kegiatan <strong>"${escapeHtml(data['Nama acara'] || letter.subject || '—')}"</strong> yang diajukan oleh
            <strong>${escapeHtml((org && org.name) || letter.orgName || 'Organisasi Kemahasiswaan')}</strong>${letter.nomor ? ` dengan Nomor Surat <span class="mono">${escapeHtml(letter.nomor)}</span>` : ''}.
          </p>
        </div>
        <div style="text-align:center;font-weight:700;font-size:10pt;margin:10px 0 4px">Hormat kami,</div>
        <table style="width:100%;border-collapse:collapse;border:none;margin-bottom:14px">
          <tbody>${hormatRowsHtml}</tbody>
        </table>
        <div style="text-align:center;font-weight:700;font-size:10pt;margin:12px 0 4px">Mengetahui dan Menyetujui,</div>
        <table style="width:100%;border-collapse:collapse;border:none">
          <tbody>
            ${extRowsHtml}
            ${extraOfficialHtml}
          </tbody>
        </table>
      </article>

      ${sheet3Html}
    </div>
  `;
}

export function bindPaperSheetEvents(rootEl, letterSlug, toastFn) {
  if (!rootEl) return;
  mountQrCanvases(rootEl);

  rootEl.querySelectorAll('[data-qr-inspect]').forEach((el) => {
    el.addEventListener('click', () => {
      try {
        const info = JSON.parse(el.getAttribute('data-qr-inspect') || '{}');
        openQrInspector(info, toastFn);
      } catch {
        // ignore parse error
      }
    });
  });

  rootEl.querySelectorAll('[data-att-download]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!letterSlug) return;
      const attId = Number(btn.getAttribute('data-att-download'));
      const fname = btn.getAttribute('data-att-name') || 'lampiran';
      api.downloadAttachment(letterSlug, attId, fname).catch((err) => {
        if (toastFn) toastFn('Gagal mengunduh lampiran', 'err', err.message);
      });
    });
  });
}

export function openDocViewer({ letter, org, state, toastFn }) {
  const existing = document.getElementById('kometa-doc-viewer');
  if (existing) existing.remove();

  let zoom = 0.85;
  const hasAtt = (letter.files || []).length > 0;
  const el = document.createElement('div');
  el.id = 'kometa-doc-viewer';
  el.className = 'doc-viewer';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'Pratinjau Dokumen A4 Layar Penuh');

  el.innerHTML = `
    <div class="doc-toolbar no-print">
      <button type="button" class="btn btn-sec btn-sm" id="dv-close">${iconSvg('close', 15)} Tutup</button>
      <div style="font-weight:800;font-size:13.5px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
        ${escapeHtml(letter.nomor || 'Draft Surat')} — ${escapeHtml(letter.subject || '')}
      </div>
      <div style="flex:1"></div>
      <div class="zoom-seg" role="group" aria-label="Zoom A4">
        <button type="button" data-zoom="0.65">65%</button>
        <button type="button" data-zoom="0.85" class="on">85%</button>
        <button type="button" data-zoom="1">100%</button>
        <button type="button" data-zoom="1.2">120%</button>
      </div>
      <button type="button" class="btn btn-sec btn-sm" id="dv-print">${iconSvg('print', 15)} Cetak</button>
      ${
        letter.slug
          ? `<button type="button" class="btn btn-pri btn-sm" id="dv-pdf">${iconSvg('download', 15)} Unduh PDF</button>`
          : ''
      }
    </div>
    <div class="doc-body">
      <div id="dv-zoom-wrap" style="zoom:${zoom}">${renderPaperSheetHtml({ letter, org, state })}</div>
    </div>
    <div class="sheet-thumbs no-print">
      <button type="button" class="on" data-jump="sheet-1">Halaman 1 · Surat</button>
      <button type="button" data-jump="sheet-2">Halaman 2 · Pengesahan</button>
      ${hasAtt ? `<button type="button" data-jump="sheet-3">Halaman 3 · Lampiran (${letter.files.length})</button>` : ''}
    </div>
  `;

  document.body.appendChild(el);
  bindPaperSheetEvents(el, letter.slug, toastFn);

  const zoomWrap = el.querySelector('#dv-zoom-wrap');
  el.querySelector('#dv-close')?.addEventListener('click', () => el.remove());
  el.querySelector('#dv-print')?.addEventListener('click', () => window.print());
  el.querySelector('#dv-pdf')?.addEventListener('click', () => {
    api.downloadLetterPdf(letter.slug, letter.nomor || undefined).catch((err) => {
      if (toastFn) toastFn('Gagal mengunduh PDF', 'err', err.message);
    });
  });

  el.querySelectorAll('[data-zoom]').forEach((btn) => {
    btn.addEventListener('click', () => {
      zoom = Number(btn.getAttribute('data-zoom') || '0.85');
      if (zoomWrap) zoomWrap.style.zoom = String(zoom);
      el.querySelectorAll('[data-zoom]').forEach((b) => b.classList.toggle('on', b === btn));
    });
  });

  el.querySelectorAll('[data-jump]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-jump');
      const target = targetId ? el.querySelector(`#${targetId}`) : null;
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      el.querySelectorAll('[data-jump]').forEach((b) => b.classList.toggle('on', b === btn));
    });
  });
}
