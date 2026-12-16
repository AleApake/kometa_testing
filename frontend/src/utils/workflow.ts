import type {
  Letter,
  LetterStatus,
  OrgCategory,
  OrgScope,
  OrgWorkflowConfig,
  User,
} from '../types/kometa';

export const REJECT_CATS = [
  'jadwal_bentrok',
  'fasilitas_penuh',
  'dokumen_kurang',
  'format_surat',
  'alur_pejabat',
  'substansi_kegiatan',
  'lainnya',
] as const;

export type RejectCategory = (typeof REJECT_CATS)[number];

export const REJECT_CAT_COLORS: Record<string, string> = {
  jadwal_bentrok: 'var(--err)',
  fasilitas_penuh: 'var(--warn)',
  dokumen_kurang: 'var(--info)',
  format_surat: 'var(--vio)',
  alur_pejabat: 'var(--gold)',
  substansi_kegiatan: 'var(--navy)',
  lainnya: 'var(--muted)',
};

export const DAY_NAMES_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

export function statusBadgeClass(status: LetterStatus): string {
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

export function inferRejectCat(note: string): RejectCategory {
  const s = (note || '').toLowerCase();
  if (/bentrok|tabrak|tanggal lain|ujian|agenda/.test(s)) return 'jadwal_bentrok';
  if (/ruang|aula|auditorium|fasilitas|penuh|terpakai|lapangan/.test(s)) return 'fasilitas_penuh';
  if (/lengkapi|kurang|lampir|estimasi|panitia|berkas|dokumen/.test(s)) return 'dokumen_kurang';
  if (/redaksi|format|typo|ejaan|kalimat/.test(s)) return 'format_surat';
  if (/alur|pejabat|tujuan|tertuju|salah kirim/.test(s)) return 'alur_pejabat';
  if (/substansi|batal|kegiatan|materi|konsep/.test(s)) return 'substansi_kegiatan';
  return 'lainnya';
}

export function waitingOnUser(letter: Letter, user: User | null): boolean {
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

export function countProgressRatio(letter: Letter): { done: number; total: number } {
  const allSlots = (letter.steps || []).flatMap((s) => s.approvers);
  if (!allSlots.length) return { done: 0, total: 0 };
  const done = allSlots.filter((a) => a.decision === 'setuju').length;
  return { done, total: allSlots.length };
}

export function computeHariRange(startIso?: string, endIso?: string): string {
  if (!startIso) return '';
  const d1 = new Date(`${startIso}T00:00:00`);
  if (Number.isNaN(d1.getTime())) return '';
  const n1 = DAY_NAMES_ID[d1.getDay()];
  if (!endIso || endIso === startIso) return n1;
  const d2 = new Date(`${endIso}T00:00:00`);
  if (Number.isNaN(d2.getTime())) return n1;
  return `${n1} s.d. ${DAY_NAMES_ID[d2.getDay()]}`;
}

export function formatLongIndonesianDate(startIso?: string, endIso?: string): string {
  if (!startIso) return '—';
  const fmt = (s: string) => {
    const d = new Date(`${s}T00:00:00`);
    if (Number.isNaN(d.getTime())) return s;
    return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
  };
  if (!endIso || endIso === startIso) return fmt(startIso);
  return `${fmt(startIso)} s.d. ${fmt(endIso)}`;
}

export function renderTemplateBodyText(
  rawBody: string,
  params: {
    eventName?: string;
    orgName?: string;
    hari?: string;
    tanggal?: string;
    waktu?: string;
    tempat?: string;
    picName?: string;
    picNim?: string;
    picPhone?: string;
    tertuju?: string;
  }
): string {
  const map: Record<string, string> = {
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

export function formatLetterNumberPreview(params: {
  templateCode: string;
  orgScope: OrgScope;
  orgCode: string;
  seq: number;
  date?: Date;
}): string {
  const d = params.date || new Date();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const seqStr = String(Math.max(1, params.seq)).padStart(3, '0');
  return `${params.templateCode.toUpperCase()}/UBL/${params.orgScope}/${params.orgCode}/${seqStr}/${mm}/${yyyy}`;
}

export function validateWorkflowCompleteness(
  wf: Pick<OrgWorkflowConfig, 'isActive' | 'stages'>,
  activeOfficialSlugs: Set<string>
): string | null {
  if (!wf.isActive) return null;
  if (!wf.stages.length) {
    return 'Alur persetujuan tidak dapat diaktifkan tanpa tahap. Tambahkan minimal 1 tahap penyetuju.';
  }
  for (const st of wf.stages) {
    if (!st.approvers.length) {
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

export interface PengesahanSignerSpec {
  role: string;
  sublabel?: string;
  matchTitles: RegExp;
  preferKbomRole?: 'ketupel' | 'sekretaris' | 'ketua';
}

export interface PengesahanLayoutSpec {
  tag: string;
  heading: string;
  hormatKami: PengesahanSignerSpec[];
  externalRows: PengesahanSignerSpec[][];
}

/**
 * 4 Kategori Lembar Pengesahan sesuai Buku Panduan Korespondensi & Birokrasi KBOM-2025 (hlm. 11-14).
 */
export function getPengesahanLayoutSpec(
  category: OrgCategory,
  orgShort = 'Organisasi',
  facultyName = 'Fakultas',
  useWapresmaForBemU = false
): PengesahanLayoutSpec {
  const bemURep: PengesahanSignerSpec = useWapresmaForBemU
    ? { role: 'Wakil Presiden Mahasiswa', sublabel: 'BEM Universitas Budi Luhur', matchTitles: /wakil presiden|wapresma/i }
    : { role: 'Presiden Mahasiswa', sublabel: 'BEM Universitas Budi Luhur', matchTitles: /presiden mahasiswa|presma/i };

  const dkka: PengesahanSignerSpec = {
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

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDateTime(iso?: string | null, lang: 'id' | 'en' = 'id'): string {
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

function parseTimeToMinutes(t?: string | null, fallback = 0): number {
  if (!t) return fallback;
  const normalized = String(t).trim().replace(':', '.');
  const m = normalized.match(/^(\d{1,2})\.(\d{2})$/);
  if (!m) return fallback;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function hasScheduleOverlap(
  aStartDate: string,
  aEndDate: string | null | undefined,
  aStartTime: string | null | undefined,
  aEndTime: string | null | undefined,
  bStartDate: string,
  bEndDate: string | null | undefined,
  bStartTime: string | null | undefined,
  bEndTime: string | null | undefined
): boolean {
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

