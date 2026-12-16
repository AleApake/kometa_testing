import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeHariRange,
  formatLetterNumberPreview,
  getPengesahanLayoutSpec,
  hasScheduleOverlap,
  inferRejectCat,
  renderTemplateBodyText,
  validateWorkflowCompleteness,
  waitingOnUser,
} from './workflow';
import { extractTokenFromQrPayload } from './qr';
import { normalizeApiBase, resolveMediaUrl } from './url';
import type { Letter, User } from '../types/kometa';

test('renderTemplateBodyText substitutes all KBOM template placeholders safely', () => {
  const rendered = renderTemplateBodyText(
    'Kegiatan {{nama_acara}} oleh {{asal_instansi}} pada {{hari}}, {{tanggal}} di {{tempat}}.',
    {
      eventName: 'Seminar Nasional',
      orgName: 'HIMATIF',
      hari: 'Senin',
      tanggal: '10 Nov 2026',
      tempat: 'Aula Budi Luhur',
    }
  );
  assert.equal(
    rendered,
    'Kegiatan Seminar Nasional oleh HIMATIF pada Senin, 10 Nov 2026 di Aula Budi Luhur.'
  );
});

test('formatLetterNumberPreview produces KBOM-2025 ORM and UKM codes accurately', () => {
  const sampleDate = new Date('2026-12-13T00:00:00Z');
  assert.equal(
    formatLetterNumberPreview({
      templateCode: 'p',
      orgScope: 'ORM',
      orgCode: '002',
      seq: 1,
      date: sampleDate,
    }),
    'P/UBL/ORM/002/001/12/2026'
  );
  assert.equal(
    formatLetterNumberPreview({
      templateCode: 'i',
      orgScope: 'UKM',
      orgCode: '015',
      seq: 12,
      date: sampleDate,
    }),
    'I/UBL/UKM/015/012/12/2026'
  );
});

test('validateWorkflowCompleteness forbids activating empty or inactive official workflows', () => {
  const activeOfficials = new Set(['of-dekan', 'of-dkka']);
  assert.equal(validateWorkflowCompleteness({ isActive: false, stages: [] }, activeOfficials), null);
  assert.ok(validateWorkflowCompleteness({ isActive: true, stages: [] }, activeOfficials));
  assert.ok(
    validateWorkflowCompleteness(
      {
        isActive: true,
        stages: [{ order: 1, phase: 'tahap2', mode: 'sequential', approvers: ['of-inactive'] }],
      },
      activeOfficials
    )
  );
  assert.equal(
    validateWorkflowCompleteness(
      {
        isActive: true,
        stages: [
          { order: 1, phase: 'tahap2', mode: 'sequential', approvers: ['of-dekan'] },
          { order: 2, phase: 'tahap2', mode: 'sequential', approvers: ['of-dkka'] },
        ],
      },
      activeOfficials
    ),
    null
  );
});

test('getPengesahanLayoutSpec models all 4 KBOM-2025 categories and Presma/Wapresma rule', () => {
  const hima = getPengesahanLayoutSpec('HIMA', 'HIMATIF', 'FTI', false);
  assert.equal(hima.tag, '#HIMPUNAN');
  assert.equal(hima.hormatKami.length, 3);
  assert.equal(hima.externalRows.length, 3);
  assert.equal(hima.externalRows[2][1].role, 'Presiden Mahasiswa');

  const himaWapres = getPengesahanLayoutSpec('HIMA', 'HIMATIF', 'FTI', true);
  assert.equal(himaWapres.externalRows[2][1].role, 'Wakil Presiden Mahasiswa');

  const bem = getPengesahanLayoutSpec('BEM', 'BEM FTI', 'FTI', false);
  assert.equal(bem.tag, '#BEM FAKULTAS');
  assert.equal(bem.hormatKami.length, 3);

  const ukm = getPengesahanLayoutSpec('UKM', 'UKM Tari', 'Universitas Budi Luhur', false);
  assert.equal(ukm.tag, '#UKM');
  assert.equal(ukm.hormatKami.length, 2);

  const kom = getPengesahanLayoutSpec('Komunitas', 'Komunitas AI', 'Universitas Budi Luhur', false);
  assert.equal(kom.tag, '#KOMUNITAS');
  assert.match(kom.externalRows[0][0].role, /Pembinaan Kemahasiswaan/i);
});

test('inferRejectCat maps text reasons to structured categories', () => {
  assert.equal(inferRejectCat('Tanggal bentrok dengan agenda rektorat'), 'jadwal_bentrok');
  assert.equal(inferRejectCat('Aula Budi Luhur penuh pada jam tersebut'), 'fasilitas_penuh');
  assert.equal(inferRejectCat('Mohon lengkapi lampiran RAB'), 'dokumen_kurang');
});

test('computeHariRange formats single and multi-day ranges', () => {
  assert.equal(computeHariRange('2026-11-08', '2026-11-08'), 'Minggu');
  assert.equal(computeHariRange('2026-11-20', '2026-11-22'), 'Jumat s.d. Minggu');
});

test('waitingOnUser permits only the active stage pending official or kbom signer', () => {
  const letter = {
    status: 'ON_PROGRESS',
    steps: [
      {
        id: 1,
        order: 1,
        phase: 'internal',
        mode: 'sequential',
        status: 'APPROVED',
        activatedAt: null,
        completedAt: null,
        approvers: [
          {
            decisionId: 1,
            officialId: null,
            kbomUserId: 'u-ketua',
            kbomRole: 'ketua',
            name: 'Ketua',
            title: 'Ketua Umum',
            decision: 'setuju',
            rejectCategory: null,
            note: '',
            at: null,
            sigCode: 'SG-1',
            approvedAfter: 'Tahap pertama',
            approvalOrder: 1,
          },
        ],
      },
      {
        id: 2,
        order: 2,
        phase: 'tahap2',
        mode: 'sequential',
        status: 'ACTIVE',
        activatedAt: null,
        completedAt: null,
        approvers: [
          {
            decisionId: 2,
            officialId: 'of-dkka',
            kbomUserId: null,
            kbomRole: null,
            name: 'Dr. Suryanto',
            title: 'Direktur DKKA',
            decision: null,
            rejectCategory: null,
            note: '',
            at: null,
            sigCode: null,
            approvedAfter: null,
            approvalOrder: null,
          },
        ],
      },
    ],
  } as unknown as Letter;

  const dkkaUser = {
    slug: 'u-dkka',
    role: 'pejabat',
    official_id: 'of-dkka',
    is_active: true,
  } as User;
  const adminUser = { slug: 'u-admin', role: 'admin', official_id: null, is_active: true } as User;
  const wrongOfficial = {
    slug: 'u-wr3',
    role: 'pejabat',
    official_id: 'of-wr3',
    is_active: true,
  } as User;

  assert.equal(waitingOnUser(letter, dkkaUser), true);
  assert.equal(waitingOnUser(letter, adminUser), false);
  assert.equal(waitingOnUser(letter, wrongOfficial), false);
});

test('extractTokenFromQrPayload parses public verification URLs and raw codes', () => {
  assert.equal(
    extractTokenFromQrPayload('https://kometa-ubl.vercel.app/#/verifikasi/KM-2026-9F31A'),
    'KM-2026-9F31A'
  );
  assert.equal(extractTokenFromQrPayload('SG-L101'), 'SG-L101');
});

test('normalizeApiBase & resolveMediaUrl handle Cloudflare Tunnel URLs with or without /api', () => {
  assert.equal(normalizeApiBase(undefined), '/api');
  assert.equal(normalizeApiBase('https://kometa-api.trycloudflare.com/'), 'https://kometa-api.trycloudflare.com/api');
  assert.equal(normalizeApiBase('https://kometa-api.trycloudflare.com/api/'), 'https://kometa-api.trycloudflare.com/api');
  assert.equal(
    resolveMediaUrl('/media/org_logos/himti.png', 'https://kometa-api.trycloudflare.com/api'),
    'https://kometa-api.trycloudflare.com/media/org_logos/himti.png'
  );
  assert.equal(
    resolveMediaUrl('https://kometa-api.trycloudflare.com/media/org_logos/himti.png', '/api'),
    'https://kometa-api.trycloudflare.com/media/org_logos/himti.png'
  );
});

test('hasScheduleOverlap detects date and time conflicts accurately without false positives on adjacent slots', () => {
  assert.equal(
    hasScheduleOverlap('2026-12-20', '2026-12-20', '09.00', '12.00', '2026-12-20', '2026-12-20', '11.00', '14.00'),
    true
  );
  // Adjacent end == start should not overlap
  assert.equal(
    hasScheduleOverlap('2026-12-20', '2026-12-20', '09.00', '12.00', '2026-12-20', '2026-12-20', '12.00', '15.00'),
    false
  );
  // Multi-day overlap with overlapping hours
  assert.equal(
    hasScheduleOverlap('2026-12-20', '2026-12-22', '08.00', '17.00', '2026-12-21', '2026-12-21', '13.00', '15.00'),
    true
  );
  // Separate dates never overlap
  assert.equal(
    hasScheduleOverlap('2026-12-20', '2026-12-20', '08.00', '17.00', '2026-12-21', '2026-12-21', '08.00', '17.00'),
    false
  );
});


