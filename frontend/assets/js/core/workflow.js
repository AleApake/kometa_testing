export const REJECT_CATS = [
  'jadwal_bentrok',
  'fasilitas_penuh',
  'dokumen_kurang',
  'format_surat',
  'alur_pejabat',
  'substansi_kegiatan',
  'lainnya',
];

export const REJECT_CAT_COLORS = {
  jadwal_bentrok: 'var(--err)',
  fasilitas_penuh: 'var(--warn)',
  dokumen_kurang: 'var(--info)',
  format_surat: 'var(--vio)',
  alur_pejabat: 'var(--gold)',
  substansi_kegiatan: 'var(--navy)',
  lainnya: 'var(--muted)',
};

export const DAY_NAMES_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderInlineFormatting(text) {
  const safe = escapeHtml(text || '');
  return safe
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<u><strong>$1</strong></u>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');
}

export function renderParagraphsHtml(text) {
  const lines = String(text || '').split(/\n+/).filter((l) => l.trim());
  return lines.map((line) => `<p>${renderInlineFormatting(line)}</p>`).join('');
}

export function statusBadgeClass(status) {
  switch (status) {
    case 'SELESAI':
      return 'b-ok';
    case 'DITOLAK':
      return 'b-err';
    case 'REVISI':
      return 'b-warn';
    case 'MENUNGGU_PERSETUJUAN':
    case 'DIAJUKAN':
    case 'ON_PROGRESS':
      return 'b-info';
    default:
      return 'b-mut';
  }
}

export function inferRejectCat(note) {
  const s = (note || '').toLowerCase();
  if (/bentrok|tabrak|tanggal lain|ujian|agenda/.test(s)) return 'jadwal_bentrok';
  if (/ruang|aula|auditorium|fasilitas|penuh|terpakai|lapangan/.test(s)) return 'fasilitas_penuh';
  if (/lengkapi|kurang|lampir|estimasi|panitia|berkas|dokumen/.test(s)) return 'dokumen_kurang';
  if (/redaksi|format|typo|ejaan|kalimat/.test(s)) return 'format_surat';
  if (/alur|pejabat|tujuan|tertuju|salah kirim/.test(s)) return 'alur_pejabat';
  if (/substansi|batal|kegiatan|materi|konsep/.test(s)) return 'substansi_kegiatan';
  return 'lainnya';
}

export function waitingOnUser(letter, user) {
  if (!user || !user.is_active) return false;
  if (!['DIAJUKAN', 'MENUNGGU_PERSETUJUAN', 'ON_PROGRESS'].includes(letter.status)) {
    return false;
  }
  const activeStep = (letter.steps || []).find((s) => s.status === 'ACTIVE');
  if (!activeStep) return false;
  return activeStep.approvers.some((slot) => {
    if (slot.decision !== null) return false;
    if (slot.kbomUserId && slot.kbomUserId === user.slug) return true;
    if (user.role === 'pejabat' && user.official_id && slot.officialId === user.official_id) return true;
    return false;
  });
}

export function countProgressRatio(letter) {
  const allSlots = (letter.steps || []).flatMap((s) => s.approvers || []);
  if (!allSlots.length) return { done: 0, total: 0 };
  const done = allSlots.filter((a) => a.decision === 'setuju').length;
  return { done, total: allSlots.length };
}

export function computeHariRange(startIso, endIso) {
  if (!startIso) return '';
  const d1 = new Date(`${startIso}T00:00:00`);
  if (Number.isNaN(d1.getTime())) return '';
  const n1 = DAY_NAMES_ID[d1.getDay()];
  if (!endIso || endIso === startIso) return n1;
  const d2 = new Date(`${endIso}T00:00:00`);
  if (Number.isNaN(d2.getTime())) return n1;
  return `${n1} s.d. ${DAY_NAMES_ID[d2.getDay()]}`;
}

export function formatLongIndonesianDate(startIso, endIso) {
  if (!startIso) return '—';
  const fmt = (s) => {
    const d = new Date(`${s}T00:00:00`);
    if (Number.isNaN(d.getTime())) return s;
    return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
  };
  if (!endIso || endIso === startIso) return fmt(startIso);
  return `${fmt(startIso)} s.d. ${fmt(endIso)}`;
}

export function renderTemplateBodyText(rawBody, params = {}) {
  const map = {
    '{{nama_acara}}': params.eventName || 'Kegiatan Mahasiswa',
    '{{asal_instansi}}': params.orgName || 'Organisasi Kemahasiswaan',
    '{{hari}}': params.hari || '—',
    '{{tanggal}}': params.tanggal || '—',
    '{{waktu}}': params.waktu || '—',
    '{{tempat}}': params.tempat || '—',
    '{{nama_pic}}': params.picName || '—',
    '{{nim_pic}}': params.picNim || '—',
    '{{no_telp}}': params.picPhone || '—',
    '{{tertuju}}': params.tertuju || 'Bapak/Ibu Pimpinan',
  };
  let out = rawBody || '';
  for (const [token, val] of Object.entries(map)) {
    out = out.split(token).join(val);
  }
  return out;
}

export function formatLetterNumberPreview({ templateCode, orgScope, orgCode, seq, date }) {
  const d = date || new Date();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const seqStr = String(Math.max(1, seq)).padStart(3, '0');
  return `${String(templateCode || 'K').toUpperCase()}/UBL/${orgScope}/${orgCode}/${seqStr}/${mm}/${yyyy}`;
}

export function validateWorkflowCompleteness(wf, activeOfficialSlugs) {
  if (!wf.isActive) return null;
  if (!wf.stages || !wf.stages.length) {
    return 'Alur persetujuan tidak dapat diaktifkan tanpa tahap. Tambahkan minimal 1 tahap penyetuju.';
  }
  for (const st of wf.stages) {
    if (!st.approvers || !st.approvers.length) {
      return `Tahap ${st.order} wajib memiliki minimal 1 pejabat penyetuju.`;
    }
    for (const slug of st.approvers) {
      if (!activeOfficialSlugs.has(slug)) {
        return `Pejabat '${slug}' pada Tahap ${st.order} tidak ditemukan atau berstatus nonaktif.`;
      }
    }
  }
  return null;
}

export function getPengesahanLayoutSpec(category, orgShort = 'Organisasi', facultyName = 'Fakultas', useWapresmaForBemU = false) {
  const bemURep = useWapresmaForBemU
    ? { role: 'Wakil Presiden Mahasiswa', sublabel: 'BEM Universitas Budi Luhur', matchTitles: /wakil presiden|wapresma/i }
    : { role: 'Presiden Mahasiswa', sublabel: 'BEM Universitas Budi Luhur', matchTitles: /presiden mahasiswa|presma/i };

  const dkka = {
    role: 'Direktur Kemahasiswaan, Karir, dan Alumni',
    sublabel: 'Universitas Budi Luhur',
    matchTitles: /direktur kemahasiswaan|dkka/i,
  };

  if (category === 'HIMA') {
    return {
      tag: '#HIMPUNAN',
      heading: 'LEMBAR PENGESAHAN HIMPUNAN MAHASISWA',
      hormatKami: [
        { role: 'Ketua Pelaksana', sublabel: orgShort, matchTitles: /ketua pelaksana/i, preferKbomRole: 'ketupel' },
        { role: 'Sekretaris Pelaksana', sublabel: orgShort, matchTitles: /sekretaris/i, preferKbomRole: 'sekretaris' },
        { role: 'Ketua Umum', sublabel: orgShort, matchTitles: /ketua umum/i, preferKbomRole: 'ketua' },
      ],
      externalRows: [
        [
          { role: 'Ka. Program Studi', sublabel: facultyName, matchTitles: /kaprodi|program studi/i },
          { role: `Badan Eksekutif Mahasiswa (${facultyName})`, sublabel: facultyName, matchTitles: /bem fakultas|gubernur/i },
        ],
        [
          { role: `Dekan (${facultyName})`, sublabel: facultyName, matchTitles: /dekan/i },
        ],
        [dkka, bemURep],
      ],
    };
  }

  if (category === 'BEM') {
    return {
      tag: '#BEM FAKULTAS',
      heading: 'LEMBAR PENGESAHAN BADAN EKSEKUTIF MAHASISWA FAKULTAS',
      hormatKami: [
        { role: 'Ketua Pelaksana', sublabel: orgShort, matchTitles: /ketua pelaksana/i, preferKbomRole: 'ketupel' },
        { role: 'Sekretaris Pelaksana', sublabel: orgShort, matchTitles: /sekretaris/i, preferKbomRole: 'sekretaris' },
        { role: 'Ketua Umum / Gubernur BEM', sublabel: orgShort, matchTitles: /ketua umum|gubernur/i, preferKbomRole: 'ketua' },
      ],
      externalRows: [
        [
          { role: `Dekan (${facultyName})`, sublabel: facultyName, matchTitles: /dekan/i },
          bemURep,
        ],
        [dkka],
      ],
    };
  }

  if (category === 'UKM') {
    return {
      tag: '#UKM',
      heading: 'LEMBAR PENGESAHAN UNIT KEGIATAN MAHASISWA',
      hormatKami: [
        { role: 'Ketua Umum', sublabel: orgShort, matchTitles: /ketua umum/i, preferKbomRole: 'ketua' },
        { role: 'Sekretaris Umum', sublabel: orgShort, matchTitles: /sekretaris/i, preferKbomRole: 'sekretaris' },
      ],
      externalRows: [
        [
          { role: `Pembina (${orgShort})`, sublabel: 'Universitas Budi Luhur', matchTitles: /pembina/i },
          bemURep,
        ],
        [dkka],
      ],
    };
  }

  return {
    tag: '#KOMUNITAS',
    heading: 'LEMBAR PENGESAHAN KOMUNITAS MAHASISWA',
    hormatKami: [
      { role: 'Ketua Umum', sublabel: orgShort, matchTitles: /ketua umum/i, preferKbomRole: 'ketua' },
      { role: 'Sekretaris Umum', sublabel: orgShort, matchTitles: /sekretaris/i, preferKbomRole: 'sekretaris' },
    ],
    externalRows: [
      [
        { role: 'Ka. Subdit. Pembinaan Kemahasiswaan', sublabel: 'DKKA UBL', matchTitles: /kasubdit|pembinaan kemahasiswaan/i },
        bemURep,
      ],
      [dkka],
    ],
  };
}

export function formatBytes(bytes) {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDateTime(iso, lang = 'id') {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString(lang === 'id' ? 'id-ID' : 'en-US', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function parseTimeToMinutes(t, fallback = 0) {
  if (!t) return fallback;
  const normalized = String(t).trim().replace(':', '.');
  const m = normalized.match(/^(\d{1,2})\.(\d{2})$/);
  if (!m) return fallback;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function hasScheduleOverlap(aStartDate, aEndDate, aStartTime, aEndTime, bStartDate, bEndDate, bStartTime, bEndTime) {
  if (!aStartDate || !bStartDate) return false;
  const aEnd = aEndDate && aEndDate >= aStartDate ? aEndDate : aStartDate;
  const bEnd = bEndDate && bEndDate >= bStartDate ? bEndDate : bStartDate;
  if (aEnd < bStartDate || bEnd < aStartDate) return false;

  const aStartMin = parseTimeToMinutes(aStartTime, 0);
  const aEndMin = parseTimeToMinutes(aEndTime, 24 * 60);
  const bStartMin = parseTimeToMinutes(bStartTime, 0);
  const bEndMin = parseTimeToMinutes(bEndTime, 24 * 60);

  if (aStartDate === aEnd && bStartDate === bEnd && aStartDate === bStartDate) {
    return aStartMin < bEndMin && bStartMin < aEndMin;
  }
  return true;
}
