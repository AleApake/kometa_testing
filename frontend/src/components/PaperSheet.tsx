import React from 'react';
import { useApp } from '../contexts/AppContext';
import { api, resolveMediaSrc } from '../services/api';
import { buildVerifyUrl } from '../utils/qr';
import {
  computeHariRange,
  formatBytes,
  formatDateTime,
  formatLongIndonesianDate,
  getPengesahanLayoutSpec,
  renderTemplateBodyText,
  type PengesahanSignerSpec,
} from '../utils/workflow';
import { Icon } from './Icon';
import { QrCanvas } from './QrCanvas';
import type { ApprovalDecisionSlot, Letter, Organization } from '../types/kometa';

interface PaperSheetProps {
  letter: Partial<Letter> & {
    orgId?: string;
    typeId?: string;
    subject?: string;
    data?: Record<string, string>;
  };
  org?: Organization;
  previewMode?: boolean;
}

function renderFormattedInline(text: string): React.ReactNode {
  // Safe formatting parser: **bold**, *italic*, __underline__, and Rupiah emphasis without dangerouslySetInnerHTML
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|__[^_]+__)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('__') && part.endsWith('__')) {
      return <u key={idx}><strong>{part.slice(2, -2)}</strong></u>;
    }
    if (part.startsWith('*') && part.endsWith('*')) {
      return <em key={idx}>{part.slice(1, -1)}</em>;
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function renderMarkdownParagraphs(text: string): React.ReactNode {
  const lines = (text || '').split(/\n+/).filter((l) => l.trim());
  return lines.map((line, i) => <p key={i}>{renderFormattedInline(line)}</p>);
}

export const PaperSheet: React.FC<PaperSheetProps> = ({ letter, org: orgProp, previewMode = false }) => {
  const { orgs, officials, templates, units, lang, toast } = useApp();
  const org = orgProp || orgs.find((o) => o.slug === letter.orgId);
  const tpl = templates.find((t) => t.slug === letter.typeId);
  const data = letter.data || {};
  const targetOff = officials.find((o) => o.slug === letter.targetId);
  const facultyUnit = units.find((u) => u.slug === org?.facultyUnitId);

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

  const bodySource = letter.renderedBody || tpl?.body || '';
  const bodyRendered = renderTemplateBodyText(bodySource, {
    eventName: data['Nama acara'] || letter.subject,
    orgName: org?.name || letter.orgName,
    hari,
    tanggal,
    waktu,
    tempat,
    picName: data['Nama PIC'],
    picNim: data['NIM PIC'],
    picPhone: data['No. Telepon PIC'],
    tertuju: targetOff ? `${targetOff.title}` : 'Bapak/Ibu Pimpinan',
  });

  // Sekretaris, Ketua Umum, Ketua Pelaksana from org members
  const sekMember = org?.members.find((m) => /sekretaris/i.test(m.role));
  const ketuaMember = org?.members.find((m) => /ketua umum|gubernur/i.test(m.role));
  const ketupelMember = org?.members.find((m) => /ketua pelaksana/i.test(m.role));

  const allSlots: ApprovalDecisionSlot[] = (letter.steps || []).flatMap((s) => s.approvers || []);
  const sigToken = letter.verificationCode || (letter.slug ? `PREVIEW-${letter.slug}` : 'PREVIEW');

  const usesWapresma = allSlots.some((s) => /wakil presiden|wapresma/i.test(s.title || ''));
  const cat = org?.category || letter.orgCategory || 'HIMA';
  const spec = getPengesahanLayoutSpec(
    cat,
    org?.short || letter.orgName || 'Organisasi',
    facultyUnit?.name || 'Fakultas',
    usesWapresma
  );

  const sekSigned = Boolean(letter.sekretarisSig && letter.status !== 'DRAFT');
  const attachments = letter.files || [];

  const findSlotForSpec = (s: PengesahanSignerSpec): ApprovalDecisionSlot | undefined => {
    if (s.preferKbomRole) {
      return allSlots.find((ap) => ap.kbomRole === s.preferKbomRole);
    }
    return allSlots.find((ap) => !ap.kbomRole && s.matchTitles.test(ap.title || ''));
  };

  const renderBorderlessSignerCell = (
    s: PengesahanSignerSpec,
    key: string,
    colSpan = 1
  ) => {
    const slot = findSlotForSpec(s);
    const isSecBox = s.preferKbomRole === 'sekretaris';
    const isKetupelBox = s.preferKbomRole === 'ketupel';
    const isKetuaBox = s.preferKbomRole === 'ketua';

    let fallbackName = 'Menunggu Penetapan';
    let fallbackId = '';
    if (isSecBox) {
      fallbackName = sekMember?.name || org?.secretaryName || 'Sekretaris';
      fallbackId = sekMember?.nim ? `NIM ${sekMember.nim}` : '';
    } else if (isKetupelBox) {
      fallbackName = data['Nama PIC'] || ketupelMember?.name || 'Ketua Pelaksana';
      fallbackId = data['NIM PIC'] ? `NIM ${data['NIM PIC']}` : ketupelMember?.nim ? `NIM ${ketupelMember.nim}` : '';
    } else if (isKetuaBox) {
      fallbackName = ketuaMember?.name || 'Ketua Umum';
      fallbackId = ketuaMember?.nim ? `NIM ${ketuaMember.nim}` : '';
    }

    const displayName = slot?.name || fallbackName;
    const isSigned = isSecBox
      ? sekSigned && Boolean(letter.sekretarisSig)
      : slot?.decision === 'setuju' && Boolean(slot?.sigCode);
    const qrToken = isSecBox ? letter.sekretarisSig : slot?.sigCode;

    return (
      <td
        key={key}
        colSpan={colSpan}
        style={{
          border: 'none',
          verticalAlign: 'top',
          textAlign: 'center',
          padding: '8px 10px',
          width: colSpan > 1 ? '100%' : '50%',
        }}
      >
        <div style={{ fontWeight: 700, fontSize: '10pt', color: '#111' }}>{s.role}</div>
        {s.sublabel && <div style={{ fontSize: '9pt', color: '#333', marginBottom: 4 }}>{s.sublabel}</div>}
        <div
          style={{
            minHeight: 74,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '6px 0',
          }}
        >
          {isSigned && qrToken ? (
            <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', color: '#1d4ed8' }}>
              <QrCanvas
                value={buildVerifyUrl(qrToken)}
                size={68}
                inspector={{
                  sigCode: qrToken,
                  signerName: displayName,
                  signerTitle: slot?.title || s.role,
                  signerNip: fallbackId || undefined,
                  nomor: letter.nomor || undefined,
                  subject: letter.subject,
                  approvedAt: (isSecBox ? letter.sekretaris_signed_at : slot?.at) || undefined,
                  order: slot?.approvalOrder || undefined,
                  approvedAfter: slot?.approvedAfter || undefined,
                }}
              />
              <span className="mono" style={{ fontSize: '7.5pt', color: '#1d4ed8', marginTop: 2 }}>
                TTE QR · {qrToken}
              </span>
            </div>
          ) : (
            <div
              style={{
                border: '1px dashed #93c5fd',
                borderRadius: 6,
                padding: '14px 12px',
                fontSize: '8.5pt',
                color: '#1d4ed8',
                background: '#eff6ff',
                minWidth: 145,
              }}
            >
              {slot?.decision === 'tolak'
                ? 'Ditolak'
                : slot?.decision === 'revisi'
                ? 'Perlu Revisi'
                : previewMode
                ? 'Slot Tanda Tangan QR'
                : 'Belum Disetujui'}
            </div>
          )}
        </div>
        <div style={{ fontWeight: 700, textDecoration: 'underline', fontSize: '10pt', color: '#111' }}>
          {displayName}
        </div>
        {fallbackId && <div style={{ fontSize: '9pt', color: '#333' }}>{fallbackId}</div>}
      </td>
    );
  };

  // Extra custom official approvers configured in workflow that don't match standard slots
  const matchedSlotIds = new Set(
    [...spec.hormatKami, ...spec.externalRows.flat()]
      .map((sp) => findSlotForSpec(sp)?.decisionId)
      .filter((id): id is number => typeof id === 'number')
  );
  const extraOfficialSlots = allSlots.filter(
    (s) => !s.kbomRole && !matchedSlotIds.has(s.decisionId)
  );

  return (
    <div className="doc-sheets">
      {/* SHEET 1: SURAT RESMI */}
      <article className="paper-sheet" id="sheet-1" aria-label="Halaman 1 Surat Resmi">
        <div className="p-sheet-tag">Halaman 1 · Surat Resmi</div>
        <header className="p-kop">
          <div className="p-logo">
            {resolveMediaSrc(org?.logoUrl) ? <img src={resolveMediaSrc(org?.logoUrl)!} alt={org?.short || 'KBOM'} /> : org?.short || 'KBOM'}
          </div>
          <div className="p-org">
            <h4>{(org?.name || letter.orgName || 'ORGANISASI KEMAHASISWAAN').toUpperCase()}</h4>
            <p>
              KELUARGA BESAR ORGANISASI MAHASISWA · UNIVERSITAS BUDI LUHUR
              {org?.periodeKepengurusan ? ` · PERIODE ${org.periodeKepengurusan}` : ''}
            </p>
            {org?.address && <p>{org.address}</p>}
            {(org?.email || org?.phone) && (
              <p>
                {org?.email ? `Email: ${org.email}` : ''}
                {org?.email && org?.phone ? ' · ' : ''}
                {org?.phone ? `Telp: ${org.phone}` : ''}
              </p>
            )}
          </div>
        </header>

        <div className="p-meta">
          <table>
            <tbody>
              <tr>
                <td>Nomor</td>
                <td>:</td>
                <td className="mono">{letter.nomor || '[Nomor terbit otomatis saat pengajuan]'}</td>
              </tr>
              <tr>
                <td>Lampiran</td>
                <td>:</td>
                <td>{attachments.length ? `${attachments.length} berkas` : '-'}</td>
              </tr>
              <tr>
                <td>Perihal</td>
                <td>:</td>
                <td>
                  <b>{letter.subject || 'Perihal Surat'}</b>
                </td>
              </tr>
            </tbody>
          </table>
          <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
            Jakarta,{' '}
            {letter.submitted_at
              ? new Date(letter.submitted_at).toLocaleDateString('id-ID', {
                  day: 'numeric',
                  month: 'long',
                  year: 'numeric',
                })
              : new Date().toLocaleDateString('id-ID', {
                  day: 'numeric',
                  month: 'long',
                  year: 'numeric',
                })}
          </div>
        </div>

        {/* Tertuju Wajib Bold sesuai KBOM-2025 */}
        <div className="p-to">
          <div>Kepada Yth.</div>
          <div>
            <strong>{targetOff ? targetOff.title : 'Pimpinan Tujuan Surat'}</strong>
          </div>
          {targetOff && (
            <div>
              <strong>{targetOff.name}</strong>
            </div>
          )}
          <div>Universitas Budi Luhur</div>
          <div>di Tempat</div>
        </div>

        <div className="p-body">
          <p>Dengan hormat,</p>
          {renderMarkdownParagraphs(bodyRendered)}
          {letter.extraBody && renderMarkdownParagraphs(letter.extraBody)}
        </div>

        <table className="p-det">
          <tbody>
            <tr>
              <td>Nama Kegiatan</td>
              <td>:</td>
              <td>
                <strong>"{data['Nama acara'] || letter.subject || '—'}"</strong>
              </td>
            </tr>
            <tr>
              <td>Hari</td>
              <td>:</td>
              <td>{hari}</td>
            </tr>
            <tr>
              <td>Tanggal</td>
              <td>:</td>
              <td>{tanggal}</td>
            </tr>
            <tr>
              <td>Waktu</td>
              <td>:</td>
              <td>{waktu}</td>
            </tr>
            <tr>
              <td>Tempat / Fasilitas</td>
              <td>:</td>
              <td>{tempat}</td>
            </tr>
            <tr>
              <td>Penanggung Jawab</td>
              <td>:</td>
              <td>
                {data['Nama PIC'] || '—'} {data['NIM PIC'] ? `(NIM ${data['NIM PIC']})` : ''}
              </td>
            </tr>
            {data['No. Telepon PIC'] && (
              <tr>
                <td>Kontak PIC</td>
                <td>:</td>
                <td>{data['No. Telepon PIC']}</td>
              </tr>
            )}
            {Object.entries(data)
              .filter(([k]) => k.startsWith('Q:') || k.startsWith('F:'))
              .map(([k, v]) =>
                v ? (
                  <tr key={k}>
                    <td>{k.slice(2)}</td>
                    <td>:</td>
                    <td>
                      {/^\s*rp[\s.0-9]/i.test(v) ? (
                        <u><strong>{v}</strong></u>
                      ) : (
                        renderFormattedInline(v)
                      )}
                    </td>
                  </tr>
                ) : null
              )}
          </tbody>
        </table>

        <div className="p-body">
          <p>
            Demikian surat ini kami sampaikan. Atas perhatian, dukungan, dan izin yang diberikan, kami
            mengucapkan terima kasih.
          </p>
        </div>

        {/* Penutup Surat Resmi (Tabel Borderless Tahoma 10pt) */}
        <table style={{ width: '100%', borderCollapse: 'collapse', border: 'none', marginTop: 18 }}>
          <tbody>
            <tr>
              {renderBorderlessSignerCell(
                { role: 'Ketua Pelaksana / PIC', sublabel: org?.short || 'Panitia', matchTitles: /ketua pelaksana/i, preferKbomRole: 'ketupel' },
                'sheet1-pic'
              )}
              {renderBorderlessSignerCell(
                { role: 'Sekretaris Umum', sublabel: org?.short || 'KBOM', matchTitles: /sekretaris/i, preferKbomRole: 'sekretaris' },
                'sheet1-sec'
              )}
            </tr>
          </tbody>
        </table>

        <div className="p-verify">
          {letter.status === 'SELESAI' && letter.verificationCode ? (
            <>
              <QrCanvas
                value={buildVerifyUrl(letter.verificationCode)}
                size={64}
                inspector={{
                  sigCode: letter.verificationCode,
                  signerName: 'Verifikasi Final Dokumen KOMETA',
                  signerTitle: `${org?.name || 'KBOM'} · Universitas Budi Luhur`,
                  nomor: letter.nomor || undefined,
                  subject: letter.subject,
                  approvedAt: letter.completed_at || undefined,
                }}
              />
              <div style={{ flex: 1, fontSize: '9pt' }}>
                <b>DOKUMEN SAH &amp; TERVERIFIKASI QR</b>
                <div>
                  Token Publik: <span className="mono">{letter.verificationCode}</span>
                </div>
                <div>Selesai diproses: {formatDateTime(letter.completed_at, lang)}</div>
              </div>
            </>
          ) : (
            <div
              className={`p-t1badge ${
                letter.status === 'DITOLAK' ? 'bad' : 'wait'
              }`}
            >
              Status Verifikasi: <b>{letter.status || 'DRAFT'}</b> · Token QR final terbit otomatis setelah semua
              tahap persetujuan selesai ({sigToken}).
            </div>
          )}
        </div>
      </article>

      {/* SHEET 2: LEMBAR PENGESAHAN (4 KATEGORI RESMI KBOM-2025, TABEL BORDERLESS TAHOMA 10PT) */}
      <article className="paper-sheet" id="sheet-2" aria-label="Halaman 2 Lembar Pengesahan">
        <div className="p-sheet-tag">Halaman 2 · Lembar Pengesahan ({spec.tag})</div>
        <div className="p-title">{spec.heading}</div>

        <div className="p-body" style={{ marginBottom: 14 }}>
          <p style={{ textAlign: 'center' }}>
            Pengesahan untuk kegiatan <strong>"{data['Nama acara'] || letter.subject || '—'}"</strong> yang diajukan oleh{' '}
            <strong>{org?.name || letter.orgName || 'Organisasi Kemahasiswaan'}</strong>
            {letter.nomor ? (
              <>
                {' '}
                dengan Nomor Surat <span className="mono">{letter.nomor}</span>
              </>
            ) : null}
            .
          </p>
        </div>

        {/* Hormat Kami (Internal Organisasi) - Borderless Table */}
        <div style={{ textAlign: 'center', fontWeight: 700, fontSize: '10pt', margin: '10px 0 4px' }}>
          Hormat kami,
        </div>
        <table style={{ width: '100%', borderCollapse: 'collapse', border: 'none', marginBottom: 14 }}>
          <tbody>
            {spec.hormatKami.length === 3 ? (
              <>
                <tr>
                  {renderBorderlessSignerCell(spec.hormatKami[0], 'hk-0')}
                  {renderBorderlessSignerCell(spec.hormatKami[1], 'hk-1')}
                </tr>
                <tr>
                  {renderBorderlessSignerCell(spec.hormatKami[2], 'hk-2', 2)}
                </tr>
              </>
            ) : (
              <tr>
                {spec.hormatKami.map((sp, i) => renderBorderlessSignerCell(sp, `hk-${i}`))}
              </tr>
            )}
          </tbody>
        </table>

        {/* Mengetahui / Menyetujui (Pejabat Kampus & BEM U sesuai Kategori) - Borderless Table */}
        <div style={{ textAlign: 'center', fontWeight: 700, fontSize: '10pt', margin: '12px 0 4px' }}>
          Mengetahui dan Menyetujui,
        </div>
        <table style={{ width: '100%', borderCollapse: 'collapse', border: 'none' }}>
          <tbody>
            {spec.externalRows.map((row, rIdx) => (
              <tr key={`ext-row-${rIdx}`}>
                {row.length === 1
                  ? renderBorderlessSignerCell(row[0], `ext-${rIdx}-0`, 2)
                  : row.map((sp, cIdx) => renderBorderlessSignerCell(sp, `ext-${rIdx}-${cIdx}`))}
              </tr>
            ))}
            {extraOfficialSlots.length > 0 && (
              <tr>
                {extraOfficialSlots.map((slot, i) =>
                  renderBorderlessSignerCell(
                    {
                      role: slot.title,
                      sublabel: 'Universitas Budi Luhur',
                      matchTitles: new RegExp(slot.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
                    },
                    `extra-${slot.decisionId}-${i}`,
                    extraOfficialSlots.length === 1 ? 2 : 1
                  )
                )}
              </tr>
            )}
          </tbody>
        </table>
      </article>

      {/* SHEET 3+: LAMPIRAN (Setelah Lembar Pengesahan) */}
      {attachments.length > 0 && (
        <article className="paper-sheet" id="sheet-3" aria-label="Halaman 3 Lampiran">
          <div className="p-sheet-tag">Halaman 3 · Lampiran</div>
          <div className="p-title">LAMPIRAN SURAT</div>
          {attachments.map((att, idx) => (
            <div className="p-att" key={att.id || idx}>
              <h4>
                Lampiran {idx + 1}: {att.title}
              </h4>
              {att.kind === 'text' && <p>{att.text_content}</p>}
              {att.kind === 'table' && (
                <table className="p-att-tbl">
                  {att.table_data?.headers && (
                    <thead>
                      <tr>
                        {att.table_data.headers.map((h, i) => (
                          <th key={i}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                  )}
                  <tbody>
                    {(att.table_data?.rows || []).map((row, ri) => (
                      <tr key={ri}>
                        {row.map((cell, ci) => (
                          <td key={ci}>{cell}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {att.kind === 'file' && (
                <div className="p-att-file">
                  <Icon name="template" size={22} />
                  <div style={{ flex: 1 }}>
                    <div>
                      <b>{att.file_name}</b>
                    </div>
                    <div style={{ fontSize: '9pt', color: '#555' }}>
                      {att.mime_type || 'Dokumen'} · {formatBytes(att.file_size)}
                    </div>
                  </div>
                  {letter.slug && att.downloadUrl && (
                    <button
                      type="button"
                      className="btn btn-sec btn-sm no-print"
                      onClick={() => {
                        api
                          .downloadAttachment(letter.slug!, att.id, att.file_name)
                          .catch((err) => toast('Gagal mengunduh lampiran', 'err', err.message));
                      }}
                    >
                      <Icon name="download" size={14} /> Unduh
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
        </article>
      )}
    </div>
  );
};
