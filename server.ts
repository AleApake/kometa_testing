import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import express, { type NextFunction, type Request, type Response } from 'express';
import dotenv from 'dotenv';
import * as XLSX from 'xlsx';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const ROOT_DIR = process.cwd();
const STORAGE_DIR = path.join(ROOT_DIR, 'storage');
const UPLOAD_DIR = path.join(STORAGE_DIR, 'uploads');
const DB_PATH = path.join(STORAGE_DIR, 'kometa_preview.sqlite');
const JWT_SECRET = process.env.JWT_SECRET || process.env.SECRET_KEY || crypto.randomBytes(32).toString('hex');
const ALLOWED_ATT_EXTS = new Set(['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'jpg', 'jpeg', 'png']);
const ALLOWED_LOGO_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp']);

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// ============================================================
// SQLite Schema & Clean Zero-Seed Helpers
// ============================================================
const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS campus_units (
    slug TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    code TEXT NOT NULL,
    kind TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS campus_officials (
    slug TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    title TEXT NOT NULL,
    unit_slug TEXT REFERENCES campus_units(slug),
    nip TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    tahap TEXT NOT NULL DEFAULT 'tahap2',
    authorities_json TEXT NOT NULL DEFAULT '[]',
    is_active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS organizations (
    slug TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    short TEXT NOT NULL,
    code TEXT NOT NULL,
    org_scope TEXT NOT NULL DEFAULT 'ORM',
    periode_kepengurusan TEXT NOT NULL DEFAULT '',
    secretary_user_slug TEXT,
    category TEXT NOT NULL,
    faculty_unit_slug TEXT REFERENCES campus_units(slug),
    email TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    logo_url TEXT,
    is_active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT UNIQUE NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    full_name TEXT NOT NULL,
    role TEXT NOT NULL,
    kbom_role TEXT NOT NULL DEFAULT '',
    org_slug TEXT REFERENCES organizations(slug),
    official_slug TEXT REFERENCES campus_officials(slug),
    theme TEXT NOT NULL DEFAULT 'light',
    lang TEXT NOT NULL DEFAULT 'id',
    notif_prefs TEXT NOT NULL DEFAULT '{"app":true,"email":true}',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_org_memberships (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_slug TEXT NOT NULL REFERENCES users(slug) ON DELETE CASCADE,
    org_slug TEXT NOT NULL REFERENCES organizations(slug) ON DELETE CASCADE,
    kbom_role TEXT NOT NULL DEFAULT '',
    position_title TEXT NOT NULL DEFAULT '',
    is_primary INTEGER NOT NULL DEFAULT 0,
    UNIQUE(user_slug, org_slug)
  );

  CREATE TABLE IF NOT EXISTS organization_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    org_slug TEXT NOT NULL REFERENCES organizations(slug) ON DELETE CASCADE,
    name TEXT NOT NULL,
    member_role TEXT NOT NULL,
    nim TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    user_slug TEXT REFERENCES users(slug) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS letter_templates (
    slug TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    code TEXT NOT NULL,
    target_summary TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    default_body TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    allowed_categories_json TEXT NOT NULL DEFAULT '[]',
    layout_config_json TEXT NOT NULL DEFAULT '{}',
    questions_json TEXT NOT NULL DEFAULT '[]',
    fields_json TEXT NOT NULL DEFAULT '[]'
  );

  CREATE TABLE IF NOT EXISTS workflow_configs (
    org_slug TEXT PRIMARY KEY REFERENCES organizations(slug) ON DELETE CASCADE,
    is_active INTEGER NOT NULL DEFAULT 1,
    allowed_targets_json TEXT NOT NULL DEFAULT '[]',
    stages_json TEXT NOT NULL DEFAULT '[]',
    by_type_json TEXT NOT NULL DEFAULT '{}'
  );

  CREATE TABLE IF NOT EXISTS letter_sequences (
    org_slug TEXT NOT NULL,
    year INTEGER NOT NULL,
    last_seq INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (org_slug, year)
  );

  CREATE TABLE IF NOT EXISTS letters (
    slug TEXT PRIMARY KEY,
    nomor TEXT UNIQUE,
    org_slug TEXT NOT NULL REFERENCES organizations(slug),
    template_slug TEXT NOT NULL REFERENCES letter_templates(slug),
    created_by_slug TEXT NOT NULL REFERENCES users(slug),
    target_official_slug TEXT REFERENCES campus_officials(slug),
    ketupel_user_slug TEXT REFERENCES users(slug),
    supersedes_slug TEXT,
    subject TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'DRAFT',
    reject_category TEXT NOT NULL DEFAULT '',
    sekretaris_sig TEXT NOT NULL DEFAULT '',
    sekretaris_signed_at TEXT,
    form_data_json TEXT NOT NULL DEFAULT '{}',
    rendered_body TEXT NOT NULL DEFAULT '',
    extra_body TEXT NOT NULL DEFAULT '',
    submitted_at TEXT,
    completed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS letter_attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    letter_slug TEXT NOT NULL REFERENCES letters(slug) ON DELETE CASCADE,
    title TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'file',
    file_name TEXT NOT NULL DEFAULT '',
    stored_path TEXT NOT NULL DEFAULT '',
    mime_type TEXT NOT NULL DEFAULT '',
    file_size INTEGER NOT NULL DEFAULT 0,
    text_content TEXT NOT NULL DEFAULT '',
    table_data_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS approval_steps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    letter_slug TEXT NOT NULL REFERENCES letters(slug) ON DELETE CASCADE,
    step_order INTEGER NOT NULL,
    phase TEXT NOT NULL DEFAULT 'tahap2',
    mode TEXT NOT NULL DEFAULT 'sequential',
    status TEXT NOT NULL DEFAULT 'WAITING',
    activated_at TEXT,
    completed_at TEXT
  );

  CREATE TABLE IF NOT EXISTS approval_decisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    step_id INTEGER NOT NULL REFERENCES approval_steps(id) ON DELETE CASCADE,
    official_slug TEXT REFERENCES campus_officials(slug),
    kbom_user_slug TEXT REFERENCES users(slug),
    kbom_role TEXT NOT NULL DEFAULT '',
    signer_name TEXT NOT NULL DEFAULT '',
    signer_title TEXT NOT NULL DEFAULT '',
    decision TEXT,
    reject_category TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    decided_at TEXT
  );

  CREATE TABLE IF NOT EXISTS approval_qr_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    decision_id INTEGER UNIQUE NOT NULL REFERENCES approval_decisions(id) ON DELETE CASCADE,
    sig_code TEXT UNIQUE NOT NULL,
    signer_name TEXT NOT NULL,
    signer_title TEXT NOT NULL,
    signer_nip TEXT NOT NULL DEFAULT '',
    approved_after_text TEXT NOT NULL DEFAULT '',
    approval_order INTEGER NOT NULL DEFAULT 1,
    hmac_signature TEXT NOT NULL,
    issued_at TEXT NOT NULL,
    is_revoked INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS final_verifications (
    letter_slug TEXT PRIMARY KEY REFERENCES letters(slug) ON DELETE CASCADE,
    token TEXT UNIQUE NOT NULL,
    hmac_signature TEXT NOT NULL,
    issued_at TEXT NOT NULL,
    is_valid INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recipient_user_slug TEXT REFERENCES users(slug) ON DELETE CASCADE,
    recipient_official_slug TEXT REFERENCES campus_officials(slug) ON DELETE CASCADE,
    recipient_org_slug TEXT REFERENCES organizations(slug) ON DELETE CASCADE,
    letter_slug TEXT REFERENCES letters(slug) ON DELETE CASCADE,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    channels_json TEXT NOT NULL DEFAULT '["app"]',
    route_target TEXT NOT NULL DEFAULT 'antrian',
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS email_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    idempotency_key TEXT UNIQUE NOT NULL,
    letter_slug TEXT REFERENCES letters(slug) ON DELETE CASCADE,
    recipient_email TEXT NOT NULL,
    event_type TEXT NOT NULL,
    subject TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'SENT',
    retry_count INTEGER NOT NULL DEFAULT 0,
    error_message TEXT NOT NULL DEFAULT '',
    sent_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS facilities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    code TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS facility_bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    facility_id INTEGER REFERENCES facilities(id) ON DELETE SET NULL,
    facility_name TEXT NOT NULL,
    letter_slug TEXT NOT NULL REFERENCES letters(slug) ON DELETE CASCADE,
    org_slug TEXT NOT NULL REFERENCES organizations(slug) ON DELETE CASCADE,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    start_time TEXT NOT NULL DEFAULT '08.00',
    end_time TEXT NOT NULL DEFAULT '17.00',
    status TEXT NOT NULL DEFAULT 'PENDING',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(letter_slug, facility_name)
  );

  CREATE TABLE IF NOT EXISTS calendar_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    letter_slug TEXT REFERENCES letters(slug) ON DELETE CASCADE,
    org_slug TEXT REFERENCES organizations(slug) ON DELETE CASCADE,
    title TEXT NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    place TEXT NOT NULL,
    event_type TEXT NOT NULL DEFAULT 'b',
    approved INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_slug TEXT REFERENCES users(slug) ON DELETE SET NULL,
    actor_name TEXT NOT NULL DEFAULT 'System',
    letter_slug TEXT REFERENCES letters(slug) ON DELETE CASCADE,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    metadata_json TEXT NOT NULL DEFAULT '{}',
    ip_address TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'SUCCESS',
    created_at TEXT NOT NULL
  );
`);

function ensureColumn(table: string, col: string, ddlType: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === col)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddlType}`);
  }
}

ensureColumn('campus_officials', 'email', "TEXT NOT NULL DEFAULT ''");
ensureColumn('campus_officials', 'authorities_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('organizations', 'org_scope', "TEXT NOT NULL DEFAULT 'ORM'");
ensureColumn('organizations', 'periode_kepengurusan', "TEXT NOT NULL DEFAULT ''");
ensureColumn('organizations', 'secretary_user_slug', 'TEXT');
ensureColumn('letter_templates', 'allowed_categories_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('letter_templates', 'layout_config_json', "TEXT NOT NULL DEFAULT '{}'");
ensureColumn('letters', 'snapshot_meta_json', "TEXT NOT NULL DEFAULT '{}'");
ensureColumn('audit_logs', 'metadata_json', "TEXT NOT NULL DEFAULT '{}'");
ensureColumn('audit_logs', 'ip_address', "TEXT NOT NULL DEFAULT ''");
ensureColumn('audit_logs', 'status', "TEXT NOT NULL DEFAULT 'SUCCESS'");

// ============================================================
// Crypto & Auth Utilities
// ============================================================
function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, expected] = stored.split(':');
  if (!salt || !expected) return false;
  const actual = crypto.scryptSync(password, salt, 32);
  const expectedBuf = Buffer.from(expected, 'hex');
  return actual.length === expectedBuf.length && crypto.timingSafeEqual(actual, expectedBuf);
}

function signJwt(payload: Record<string, unknown>, ttlSeconds: number): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const body = Buffer.from(JSON.stringify({ ...payload, exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

function verifyJwt(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [h, b, s] = parts;
    const expected = crypto.createHmac('sha256', JWT_SECRET).update(`${h}.${b}`).digest('base64url');
    if (s.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected))) {
      return null;
    }
    const payload = JSON.parse(Buffer.from(b, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (typeof payload.exp === 'number' && payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function computeQrHmac(raw: string): string {
  return crypto.createHmac('sha256', JWT_SECRET).update(raw).digest('hex');
}

function getClientIp(req?: Request): string {
  if (!req) return '';
  const fwd = req.headers['x-forwarded-for'];
  const raw = Array.isArray(fwd) ? fwd[0] : (fwd || req.socket?.remoteAddress || '');
  return String(raw).split(',')[0].trim().slice(0, 64);
}

function withImmediateTransaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const res = fn();
    db.exec('COMMIT');
    return res;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
}

function parseTimeToMin(t?: string | null, fallback = 0): number {
  if (!t) return fallback;
  const norm = String(t).trim().replace(':', '.');
  const m = norm.match(/^(\d{1,2})\.(\d{2})$/);
  if (!m) return fallback;
  return Number(m[1]) * 60 + Number(m[2]);
}

function schedulesOverlap(
  aStartDate: string, aEndDate: string, aStartTime: string, aEndTime: string,
  bStartDate: string, bEndDate: string, bStartTime: string, bEndTime: string
): boolean {
  if (!aStartDate || !bStartDate) return false;
  const ae = aEndDate && aEndDate >= aStartDate ? aEndDate : aStartDate;
  const be = bEndDate && bEndDate >= bStartDate ? bEndDate : bStartDate;
  if (ae < bStartDate || be < aStartDate) return false;
  if (aStartDate === ae && bStartDate === be && aStartDate === bStartDate) {
    return parseTimeToMin(aStartTime, 0) < parseTimeToMin(bEndTime, 1440) &&
           parseTimeToMin(bStartTime, 0) < parseTimeToMin(aEndTime, 1440);
  }
  return true;
}

function findFacilityConflicts(
  facilityName: string,
  startDate: string,
  endDate: string,
  startTime: string,
  endTime: string,
  excludeLetterSlug = ''
) {
  if (!facilityName || facilityName === '__other' || !startDate) return [];
  const rows = db
    .prepare(
      `SELECT fb.*, o.name AS org_name, l.nomor AS letter_nomor, l.subject AS letter_subject
       FROM facility_bookings fb
       LEFT JOIN organizations o ON o.slug = fb.org_slug
       LEFT JOIN letters l ON l.slug = fb.letter_slug
       WHERE LOWER(fb.facility_name) = LOWER(?) AND fb.status IN ('APPROVED', 'PENDING') AND fb.letter_slug != ?`
    )
    .all(facilityName, excludeLetterSlug) as Record<string, unknown>[];
  return rows
    .filter((r) =>
      schedulesOverlap(
        startDate,
        endDate || startDate,
        startTime || '08.00',
        endTime || '17.00',
        String(r.start_date),
        String(r.end_date || r.start_date),
        String(r.start_time || '08.00'),
        String(r.end_time || '17.00')
      )
    )
    .map((r) => ({
      id: Number(r.id),
      facilityId: r.facility_id != null ? Number(r.facility_id) : null,
      facilityName: String(r.facility_name),
      letterSlug: String(r.letter_slug),
      letterNomor: r.letter_nomor ? String(r.letter_nomor) : null,
      letterSubject: String(r.letter_subject || ''),
      orgSlug: String(r.org_slug),
      orgName: String(r.org_name || r.org_slug),
      startDate: String(r.start_date),
      endDate: String(r.end_date),
      startTime: String(r.start_time),
      endTime: String(r.end_time),
      status: String(r.status),
    }));
}

// ============================================================
// Zero-Seed Initialization (No dummy users/orgs/letters created)
// ============================================================
function recordAudit(
  actorSlug: string | null,
  actorName: string,
  letterSlug: string | null,
  action: string,
  entityType: string,
  entityId: string,
  note = '',
  metadata: Record<string, unknown> = {},
  ipAddress = '',
  status: 'SUCCESS' | 'FAILED' = 'SUCCESS'
) {
  db.prepare(
    'INSERT INTO audit_logs (actor_slug, actor_name, letter_slug, action, entity_type, entity_id, note, metadata_json, ip_address, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(actorSlug, actorName || 'System', letterSlug, action, entityType, entityId, note, JSON.stringify(metadata), ipAddress, status, new Date().toISOString());
}

// ============================================================
// Serializers & Membership Helpers
// ============================================================
function getUserMemberships(userSlug: string) {
  return db
    .prepare(
      `SELECT m.*, o.name AS org_name, o.short AS org_short
       FROM user_org_memberships m
       JOIN organizations o ON o.slug = m.org_slug
       WHERE m.user_slug = ?
       ORDER BY m.is_primary DESC, m.id ASC`
    )
    .all(userSlug) as Record<string, unknown>[];
}

function getUserOrgSlugs(user: Record<string, unknown>): Set<string> {
  const out = new Set<string>();
  if (user.org_slug) out.add(String(user.org_slug));
  const mems = getUserMemberships(String(user.slug));
  for (const m of mems) out.add(String(m.org_slug));
  return out;
}

function getUserKbomRoleForOrg(user: Record<string, unknown>, orgSlug: string): string {
  const mem = db
    .prepare('SELECT kbom_role FROM user_org_memberships WHERE user_slug = ? AND org_slug = ?')
    .get(String(user.slug), orgSlug) as { kbom_role?: string } | undefined;
  if (mem?.kbom_role) return String(mem.kbom_role);
  if (String(user.org_slug || '') === orgSlug && user.kbom_role) return String(user.kbom_role);
  return String(user.kbom_role || 'sekretaris');
}

function syncUserMemberships(
  userSlug: string,
  membershipsInput: Array<{ orgId: string; kbom_role?: string; position_title?: string; is_primary?: boolean }> | undefined,
  fallbackOrgSlug: string | null,
  fallbackKbomRole: string
) {
  if (Array.isArray(membershipsInput)) {
    db.prepare('DELETE FROM user_org_memberships WHERE user_slug = ?').run(userSlug);
    let primaryOrg: string | null = null;
    let primaryRole = '';
    membershipsInput.forEach((m, idx) => {
      if (!m?.orgId) return;
      const orgExists = db.prepare('SELECT slug FROM organizations WHERE slug = ?').get(m.orgId);
      if (!orgExists) return;
      const isPri = Boolean(m.is_primary) || (idx === 0 && !membershipsInput.some((x) => x.is_primary));
      db.prepare(
        'INSERT OR REPLACE INTO user_org_memberships (user_slug, org_slug, kbom_role, position_title, is_primary) VALUES (?, ?, ?, ?, ?)'
      ).run(userSlug, m.orgId, m.kbom_role || '', m.position_title || '', isPri ? 1 : 0);
      if (isPri || !primaryOrg) {
        primaryOrg = m.orgId;
        primaryRole = m.kbom_role || '';
      }
    });
    db.prepare('UPDATE users SET org_slug = ?, kbom_role = ? WHERE slug = ?').run(primaryOrg, primaryRole, userSlug);
  } else if (fallbackOrgSlug) {
    db.prepare(
      'INSERT OR REPLACE INTO user_org_memberships (user_slug, org_slug, kbom_role, position_title, is_primary) VALUES (?, ?, ?, ?, 1)'
    ).run(userSlug, fallbackOrgSlug, fallbackKbomRole || '', fallbackKbomRole || '');
  }
}

function serializeUser(row: Record<string, unknown>) {
  const memberships = getUserMemberships(String(row.slug)).map((m) => ({
    id: Number(m.id),
    orgId: String(m.org_slug),
    orgName: String(m.org_name || m.org_slug),
    orgShort: String(m.org_short || m.org_slug),
    kbom_role: String(m.kbom_role || ''),
    position_title: String(m.position_title || ''),
    is_primary: Boolean(m.is_primary),
  }));
  return {
    id: row.id,
    slug: row.slug,
    email: row.email,
    full_name: row.full_name,
    role: row.role,
    kbom_role: row.kbom_role || '',
    org_id: row.org_slug || null,
    official_id: row.official_slug || null,
    memberships,
    theme: row.theme || 'light',
    lang: row.lang || 'id',
    notif_prefs: JSON.parse(String(row.notif_prefs || '{"app":true,"email":true}')),
    is_active: Boolean(row.is_active),
    created_at: row.created_at,
  };
}

function serializeOrg(row: Record<string, unknown>) {
  const members = db
    .prepare('SELECT * FROM organization_members WHERE org_slug = ? ORDER BY id')
    .all(String(row.slug))
    .map((m: Record<string, unknown>) => ({
      id: m.id,
      name: m.name,
      role: m.member_role,
      nim: m.nim,
      phone: m.phone,
      email: m.email,
      userId: m.user_slug || null,
    }));
  const secUser = row.secretary_user_slug
    ? (db.prepare('SELECT full_name FROM users WHERE slug = ?').get(String(row.secretary_user_slug)) as { full_name: string } | undefined)
    : undefined;
  return {
    id: row.slug,
    slug: row.slug,
    name: row.name,
    short: row.short,
    code: row.code,
    orgScope: String(row.org_scope || (row.category === 'UKM' ? 'UKM' : 'ORM')),
    periodeKepengurusan: String(row.periode_kepengurusan || ''),
    secretaryUserId: row.secretary_user_slug ? String(row.secretary_user_slug) : null,
    secretaryName: secUser?.full_name || '',
    category: row.category,
    facultyUnitId: row.faculty_unit_slug || null,
    email: row.email,
    address: row.address,
    phone: row.phone,
    logoUrl: row.logo_url || null,
    is_active: Boolean(row.is_active),
    members,
  };
}

function serializeTemplate(t: Record<string, unknown>) {
  return {
    id: t.slug,
    slug: t.slug,
    name: t.name,
    code: t.code,
    active: Boolean(t.is_active),
    target: t.target_summary,
    desc: t.description,
    body: t.default_body,
    allowedCategories: JSON.parse(String(t.allowed_categories_json || '[]')) as string[],
    layoutConfig: JSON.parse(String(t.layout_config_json || '{}')) as Record<string, unknown>,
    questions: JSON.parse(String(t.questions_json || '[]')),
    fields: JSON.parse(String(t.fields_json || '[]')),
  };
}

function serializeLetter(row: Record<string, unknown>) {
  const org = db.prepare('SELECT name, category FROM organizations WHERE slug = ?').get(String(row.org_slug)) as { name: string; category: string } | undefined;
  const tpl = db.prepare('SELECT name FROM letter_templates WHERE slug = ?').get(String(row.template_slug)) as { name: string } | undefined;
  const fv = db.prepare('SELECT token FROM final_verifications WHERE letter_slug = ? AND is_valid = 1').get(String(row.slug)) as { token: string } | undefined;

  const files = db
    .prepare('SELECT * FROM letter_attachments WHERE letter_slug = ? ORDER BY id')
    .all(String(row.slug))
    .map((a: Record<string, unknown>) => ({
      id: a.id,
      title: a.title,
      kind: a.kind,
      file_name: a.file_name,
      mime_type: a.mime_type,
      file_size: a.file_size,
      text_content: a.text_content,
      table_data: JSON.parse(String(a.table_data_json || '{}')),
      downloadUrl: a.stored_path ? `/api/letters/${row.slug}/attachments/${a.id}/download/` : null,
      created_at: a.created_at,
    }));

  const steps = db
    .prepare('SELECT * FROM approval_steps WHERE letter_slug = ? ORDER BY step_order, id')
    .all(String(row.slug))
    .map((s: Record<string, unknown>) => {
      const approvers = db
        .prepare(
          `SELECT d.*, q.sig_code, q.approved_after_text, q.approval_order
           FROM approval_decisions d
           LEFT JOIN approval_qr_codes q ON q.decision_id = d.id
           WHERE d.step_id = ? ORDER BY d.id`
        )
        .all(Number(s.id))
        .map((d: Record<string, unknown>) => ({
          decisionId: d.id,
          officialId: d.official_slug ? String(d.official_slug) : null,
          kbomUserId: d.kbom_user_slug ? String(d.kbom_user_slug) : null,
          kbomRole: d.kbom_role ? String(d.kbom_role) : null,
          name: String(d.signer_name || ''),
          title: String(d.signer_title || ''),
          decision: d.decision ? String(d.decision) : null,
          rejectCategory: d.reject_category ? String(d.reject_category) : null,
          note: String(d.note || ''),
          at: d.decided_at ? String(d.decided_at) : null,
          sigCode: d.sig_code ? String(d.sig_code) : null,
          approvedAfter: d.approved_after_text ? String(d.approved_after_text) : null,
          approvalOrder: d.approval_order != null ? Number(d.approval_order) : null,
        }));
      return {
        id: Number(s.id),
        order: Number(s.step_order),
        phase: String(s.phase),
        mode: String(s.mode),
        status: String(s.status),
        activatedAt: s.activated_at ? String(s.activated_at) : null,
        completedAt: s.completed_at ? String(s.completed_at) : null,
        approvers,
      };
    });

  const auditRows = db
    .prepare('SELECT * FROM audit_logs WHERE letter_slug = ? ORDER BY created_at, id')
    .all(String(row.slug)) as Record<string, unknown>[];

  const history = auditRows.map((h) => ({
    at: String(h.created_at),
    by: String(h.actor_name),
    action: String(h.action),
    tx: String(h.note),
  }));

  const revisionHistory = auditRows
    .filter((h) => String(h.action) === 'DECIDE_REVISI')
    .map((h) => {
      const meta = JSON.parse(String(h.metadata_json || '{}')) as Record<string, unknown>;
      return {
        at: String(h.created_at),
        by: String(h.actor_name),
        title: String(meta.signerTitle || ''),
        rejectCategory: String(meta.rejectCategory || ''),
        note: String(h.note || ''),
      };
    });

  const snapshotMeta = JSON.parse(String(row.snapshot_meta_json || '{}')) as Record<string, unknown>;

  return {
    id: String(row.slug),
    slug: String(row.slug),
    nomor: row.nomor ? String(row.nomor) : null,
    orgId: String(row.org_slug),
    orgName: org?.name || String(row.org_slug),
    orgCategory: org?.category || 'HIMA',
    typeId: String(row.template_slug),
    typeName: tpl?.name || String(row.template_slug),
    targetId: row.target_official_slug ? String(row.target_official_slug) : null,
    ketupelUserId: row.ketupel_user_slug ? String(row.ketupel_user_slug) : null,
    supersedesId: row.supersedes_slug ? String(row.supersedes_slug) : null,
    subject: String(row.subject),
    status: String(row.status),
    reject_category: String(row.reject_category || ''),
    sekretarisSig: String(row.sekretaris_sig || ''),
    sekretaris_signed_at: row.sekretaris_signed_at ? String(row.sekretaris_signed_at) : null,
    submitted_at: row.submitted_at ? String(row.submitted_at) : null,
    completed_at: row.completed_at ? String(row.completed_at) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    data: JSON.parse(String(row.form_data_json || '{}')) as Record<string, string>,
    renderedBody: String(row.rendered_body || ''),
    extraBody: String(row.extra_body || ''),
    files,
    steps,
    history,
    revisionCount: revisionHistory.length,
    revisionHistory,
    workflowSnapshot: Object.keys(snapshotMeta).length ? snapshotMeta : null,
    verificationCode: fv?.token || null,
  };
}

function canViewLetter(user: Record<string, unknown>, letterSlug: string): boolean {
  if (user.role === 'admin') return true;
  const letter = db.prepare('SELECT * FROM letters WHERE slug = ?').get(letterSlug) as Record<string, unknown> | undefined;
  if (!letter) return false;
  if (user.role === 'kbom') {
    const allowedOrgs = getUserOrgSlugs(user);
    if (!allowedOrgs.has(String(letter.org_slug))) return false;
    const kr = getUserKbomRoleForOrg(user, String(letter.org_slug));
    if (kr === 'ketupel') {
      if (letter.ketupel_user_slug === user.slug) return true;
      const inStep = db
        .prepare(
          `SELECT 1 FROM approval_decisions d
           JOIN approval_steps s ON s.id = d.step_id
           WHERE s.letter_slug = ? AND d.kbom_user_slug = ?`
        )
        .get(letterSlug, String(user.slug));
      return Boolean(inStep);
    }
    return true;
  }
  if (user.role === 'pejabat' && user.official_slug) {
    if (letter.target_official_slug === user.official_slug && letter.status === 'SELESAI') return true;
    const assigned = db
      .prepare(
        `SELECT 1 FROM approval_decisions d
         JOIN approval_steps s ON s.id = d.step_id
         WHERE s.letter_slug = ? AND d.official_slug = ?`
      )
      .get(letterSlug, String(user.official_slug));
    return Boolean(assigned);
  }
  return false;
}

function notifyActiveStage(letterSlug: string, stepId: number, eventTag: string) {
  const letter = db.prepare('SELECT slug, nomor, subject FROM letters WHERE slug = ?').get(letterSlug) as { slug: string; nomor: string | null; subject: string };
  const decisions = db
    .prepare('SELECT * FROM approval_decisions WHERE step_id = ? AND decision IS NULL')
    .all(stepId) as Record<string, unknown>[];
  const nowIso = new Date().toISOString();
  for (const d of decisions) {
    let targetUser: { slug: string; email: string } | undefined;
    if (d.official_slug) {
      targetUser = db.prepare('SELECT slug, email FROM users WHERE official_slug = ? AND is_active = 1').get(String(d.official_slug)) as { slug: string; email: string } | undefined;
    } else if (d.kbom_user_slug) {
      targetUser = db.prepare('SELECT slug, email FROM users WHERE slug = ? AND is_active = 1').get(String(d.kbom_user_slug)) as { slug: string; email: string } | undefined;
    }
    if (!targetUser) continue;
    db.prepare(
      'INSERT INTO notifications (recipient_user_slug, recipient_official_slug, letter_slug, title, message, channels_json, route_target, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)'
    ).run(targetUser.slug, d.official_slug ? String(d.official_slug) : null, letterSlug, 'Perlu persetujuan', `${letter.subject} (${letter.nomor || letter.slug}) menunggu keputusan Anda.`, '["app","email"]', 'antrian', nowIso);

    const idemKey = `mail:${letterSlug}:${stepId}:${targetUser.slug}:${eventTag}`;
    db.prepare(
      'INSERT OR IGNORE INTO email_logs (idempotency_key, letter_slug, recipient_email, event_type, subject, status, sent_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(idemKey, letterSlug, targetUser.email, eventTag, `[KOMETA] Menunggu Persetujuan: ${letter.subject}`, 'SENT', nowIso, nowIso);
  }
}

function notifySecretaryOutcome(letterSlug: string, orgSlug: string, title: string, message: string, routeTarget: string, eventType: string) {
  const org = db.prepare('SELECT secretary_user_slug, email FROM organizations WHERE slug = ?').get(orgSlug) as { secretary_user_slug?: string | null; email?: string } | undefined;
  const secUsers = db
    .prepare(
      `SELECT DISTINCT u.slug, u.email FROM users u
       LEFT JOIN user_org_memberships m ON m.user_slug = u.slug AND m.org_slug = ?
       WHERE u.is_active = 1 AND (
         u.slug = ? OR
         (u.org_slug = ? AND u.role = 'kbom' AND u.kbom_role = 'sekretaris') OR
         (m.org_slug = ? AND m.kbom_role = 'sekretaris')
       )`
    )
    .all(orgSlug, org?.secretary_user_slug || '__none__', orgSlug, orgSlug) as { slug: string; email: string }[];
  const nowIso = new Date().toISOString();
  for (const su of secUsers) {
    db.prepare(
      'INSERT INTO notifications (recipient_user_slug, recipient_org_slug, letter_slug, title, message, channels_json, route_target, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)'
    ).run(su.slug, orgSlug, letterSlug, title, message, '["app","email"]', routeTarget, nowIso);
    db.prepare(
      'INSERT OR IGNORE INTO email_logs (idempotency_key, letter_slug, recipient_email, event_type, subject, status, sent_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(`${eventType}:${letterSlug}:${su.slug}:${Date.now()}`, letterSlug, su.email, eventType, `[KOMETA] ${title}`, 'SENT', nowIso, nowIso);
  }
  if (!secUsers.length) {
    db.prepare(
      'INSERT INTO notifications (recipient_org_slug, letter_slug, title, message, channels_json, route_target, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
    ).run(orgSlug, letterSlug, title, message, '["app","email"]', routeTarget, nowIso);
  }
}

function submitLetterWithSnapshot(letterSlug: string, actor: Record<string, unknown>, clientIp = '') {
  withImmediateTransaction(() => {
    const letter = db.prepare('SELECT * FROM letters WHERE slug = ?').get(letterSlug) as Record<string, unknown>;
    const org = db.prepare('SELECT * FROM organizations WHERE slug = ?').get(String(letter.org_slug)) as Record<string, unknown>;
    const tpl = db.prepare('SELECT * FROM letter_templates WHERE slug = ?').get(String(letter.template_slug)) as Record<string, unknown>;
    const allowedCats = JSON.parse(String(tpl.allowed_categories_json || '[]')) as string[];
    if (allowedCats.length > 0 && !allowedCats.includes(String(org.category))) {
      throw new Error(`Template '${tpl.name}' tidak diizinkan untuk kategori ${org.category}.`);
    }

    const fdata = JSON.parse(String(letter.form_data_json || '{}')) as Record<string, string>;
    const place = fdata['Tempat / Fasilitas'] || fdata['Tempat'] || '';
    const startDate = fdata['Tanggal mulai'] || fdata['Tanggal'] || '';
    const endDate = fdata['Tanggal selesai'] || startDate;
    const startTime = fdata['Waktu mulai'] || '08.00';
    const endTime = fdata['Waktu selesai'] || '17.00';

    if (place && place !== '__other' && startDate) {
      const facRow = db.prepare('SELECT id, name FROM facilities WHERE LOWER(name) = LOWER(?)').get(place) as { id: number; name: string } | undefined;
      if (facRow) {
        const conflicts = findFacilityConflicts(facRow.name, startDate, endDate, startTime, endTime, letterSlug);
        if (conflicts.length > 0) {
          const c = conflicts[0];
          throw new Error(
            `Jadwal fasilitas '${facRow.name}' bentrok dengan peminjaman terkonfirmasi milik ${c.orgName} (${c.startDate} ${c.startTime}-${c.endTime}).`
          );
        }
      }
    }

    const nowIso = new Date().toISOString();
    const isResubmit = String(letter.status) === 'REVISI';
    const existingSteps = db.prepare('SELECT * FROM approval_steps WHERE letter_slug = ? ORDER BY step_order, id').all(letterSlug) as Record<string, unknown>[];

    if (isResubmit && existingSteps.length > 0) {
      const revisedStep = existingSteps.find((s) => String(s.status) === 'REVISED') || existingSteps.find((s) => String(s.status) === 'WAITING');
      if (revisedStep) {
        db.prepare("UPDATE approval_steps SET status = 'ACTIVE', activated_at = ? WHERE id = ?").run(nowIso, Number(revisedStep.id));
        db.prepare("UPDATE approval_decisions SET decision = NULL, reject_category = '', note = '', decided_at = NULL WHERE step_id = ? AND decision = 'revisi'").run(Number(revisedStep.id));
      }
      db.prepare("UPDATE letters SET status = 'MENUNGGU_PERSETUJUAN', reject_category = '', updated_at = ? WHERE slug = ?").run(nowIso, letterSlug);
      if (place && place !== '__other' && startDate) {
        const facRow = db.prepare('SELECT id, name FROM facilities WHERE LOWER(name) = LOWER(?)').get(place) as { id: number; name: string } | undefined;
        if (facRow) {
          db.prepare(
            `INSERT INTO facility_bookings (facility_id, facility_name, letter_slug, org_slug, start_date, end_date, start_time, end_time, status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)
             ON CONFLICT(letter_slug, facility_name) DO UPDATE SET start_date = excluded.start_date, end_date = excluded.end_date, start_time = excluded.start_time, end_time = excluded.end_time, status = 'PENDING', updated_at = excluded.updated_at`
          ).run(facRow.id, facRow.name, letterSlug, String(org.slug), startDate, endDate || startDate, startTime, endTime, nowIso, nowIso);
        }
      }
      recordAudit(String(actor.slug), String(actor.full_name), letterSlug, 'RESUBMIT_LETTER', 'Letter', letterSlug, `Diajukan ulang setelah revisi (${letter.nomor})`, {}, clientIp);
      if (revisedStep) {
        notifyActiveStage(letterSlug, Number(revisedStep.id), `RESUBMIT_${Date.now()}`);
      }
      return;
    }

    const wf = db.prepare('SELECT * FROM workflow_configs WHERE org_slug = ?').get(String(org.slug)) as Record<string, unknown> | undefined;
    const byType = JSON.parse(String(wf?.by_type_json || '{}')) as Record<string, { bemU?: string; isActive?: boolean; stages?: { order: number; phase: string; mode: string; approvers: string[] }[] }>;
    const typeOv = byType[String(tpl.slug)];
    const baseStages = (typeOv?.stages && typeOv.stages.length > 0)
      ? typeOv.stages
      : (JSON.parse(String(wf?.stages_json || '[]')) as { order: number; phase: string; mode: string; approvers: string[] }[]);

    if (!wf || !wf.is_active || baseStages.length === 0) {
      throw new Error(`Alur persetujuan aktif untuk ${org.short} belum dikonfigurasi oleh Administrator.`);
    }

    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const orgScope = String(org.org_scope || (org.category === 'UKM' ? 'UKM' : 'ORM'));

    let nomor = letter.nomor as string | null;
    if (!nomor) {
      db.prepare('INSERT OR IGNORE INTO letter_sequences (org_slug, year, last_seq) VALUES (?, ?, 0)').run(String(org.slug), year);
      db.prepare('UPDATE letter_sequences SET last_seq = last_seq + 1 WHERE org_slug = ? AND year = ?').run(String(org.slug), year);
      const seqRow = db.prepare('SELECT last_seq FROM letter_sequences WHERE org_slug = ? AND year = ?').get(String(org.slug), year) as { last_seq: number };
      nomor = `${tpl.code}/UBL/${orgScope}/${org.code}/${String(seqRow.last_seq).padStart(3, '0')}/${month}/${year}`;
    }

    db.prepare('DELETE FROM approval_steps WHERE letter_slug = ?').run(letterSlug);

    const bemUOverride = typeOv?.bemU || '';
    let orderCounter = 1;
    const createdSteps: number[] = [];

    if (letter.ketupel_user_slug) {
      const ku = db.prepare('SELECT slug, full_name FROM users WHERE slug = ? AND is_active = 1').get(String(letter.ketupel_user_slug)) as { slug: string; full_name: string } | undefined;
      if (ku) {
        const sRes = db.prepare('INSERT INTO approval_steps (letter_slug, step_order, phase, mode, status, activated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
          letterSlug, orderCounter, 'internal', 'sequential', orderCounter === 1 ? 'ACTIVE' : 'WAITING', orderCounter === 1 ? nowIso : null
        );
        const stepId = Number(sRes.lastInsertRowid);
        createdSteps.push(stepId);
        db.prepare('INSERT INTO approval_decisions (step_id, kbom_user_slug, kbom_role, signer_name, signer_title) VALUES (?, ?, ?, ?, ?)').run(
          stepId, ku.slug, 'ketupel', ku.full_name, `Ketua Pelaksana ${org.short}`
        );
        orderCounter++;
      }
    }

    const ketuaUser = db
      .prepare(
        `SELECT DISTINCT u.slug, u.full_name FROM users u
         LEFT JOIN user_org_memberships m ON m.user_slug = u.slug AND m.org_slug = ?
         WHERE u.is_active = 1 AND u.role = 'kbom' AND ((u.org_slug = ? AND u.kbom_role = 'ketua') OR (m.org_slug = ? AND m.kbom_role = 'ketua'))
         LIMIT 1`
      )
      .get(String(org.slug), String(org.slug), String(org.slug)) as { slug: string; full_name: string } | undefined;
    if (ketuaUser) {
      const sRes = db.prepare('INSERT INTO approval_steps (letter_slug, step_order, phase, mode, status, activated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
        letterSlug, orderCounter, 'internal', 'sequential', orderCounter === 1 ? 'ACTIVE' : 'WAITING', orderCounter === 1 ? nowIso : null
      );
      const stepId = Number(sRes.lastInsertRowid);
      createdSteps.push(stepId);
      db.prepare('INSERT INTO approval_decisions (step_id, kbom_user_slug, kbom_role, signer_name, signer_title) VALUES (?, ?, ?, ?, ?)').run(
        stepId, ketuaUser.slug, 'ketua', ketuaUser.full_name, `Ketua Umum ${org.short}`
      );
      orderCounter++;
    }

    for (const st of baseStages) {
      const sRes = db.prepare('INSERT INTO approval_steps (letter_slug, step_order, phase, mode, status, activated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
        letterSlug, orderCounter, st.phase || 'tahap2', st.mode === 'parallel' ? 'parallel' : 'sequential', orderCounter === 1 ? 'ACTIVE' : 'WAITING', orderCounter === 1 ? nowIso : null
      );
      const stepId = Number(sRes.lastInsertRowid);
      createdSteps.push(stepId);
      for (const rawOff of st.approvers) {
        let off = db.prepare('SELECT slug, name, title FROM campus_officials WHERE slug = ? AND is_active = 1').get(rawOff) as { slug: string; name: string; title: string } | undefined;
        if (off && bemUOverride && (off.slug.toLowerCase().includes('presma') || off.title.toLowerCase().includes('presiden mahasiswa'))) {
          const subOff = db.prepare('SELECT slug, name, title FROM campus_officials WHERE slug = ? AND is_active = 1').get(bemUOverride) as { slug: string; name: string; title: string } | undefined;
          if (subOff) off = subOff;
        }
        if (off) {
          db.prepare('INSERT INTO approval_decisions (step_id, official_slug, signer_name, signer_title) VALUES (?, ?, ?, ?)').run(
            stepId, off.slug, off.name, off.title
          );
        }
      }
      orderCounter++;
    }

    const snapshotMeta = {
      workflowName: `Alur ${org.short}${typeOv ? ` (${tpl.code})` : ''}`,
      orgCategory: String(org.category),
      templateSlug: String(tpl.slug),
      totalSteps: createdSteps.length,
      snapshotAt: nowIso,
    };

    db.prepare(
      `UPDATE letters SET nomor = ?, status = 'MENUNGGU_PERSETUJUAN', reject_category = '', sekretaris_sig = ?, sekretaris_signed_at = ?, submitted_at = COALESCE(submitted_at, ?), snapshot_meta_json = ?, updated_at = ? WHERE slug = ?`
    ).run(nomor, `SG-${letterSlug}SEC`, nowIso, nowIso, JSON.stringify(snapshotMeta), nowIso, letterSlug);

    if (place && place !== '__other' && startDate) {
      const facRow = db.prepare('SELECT id, name FROM facilities WHERE LOWER(name) = LOWER(?)').get(place) as { id: number; name: string } | undefined;
      if (facRow) {
        db.prepare(
          `INSERT INTO facility_bookings (facility_id, facility_name, letter_slug, org_slug, start_date, end_date, start_time, end_time, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)
           ON CONFLICT(letter_slug, facility_name) DO UPDATE SET start_date = excluded.start_date, end_date = excluded.end_date, start_time = excluded.start_time, end_time = excluded.end_time, status = 'PENDING', updated_at = excluded.updated_at`
        ).run(facRow.id, facRow.name, letterSlug, String(org.slug), startDate, endDate || startDate, startTime, endTime, nowIso, nowIso);
      }
    }

    recordAudit(String(actor.slug), String(actor.full_name), letterSlug, 'SUBMIT_LETTER', 'Letter', letterSlug, `Diajukan resmi dengan nomor ${nomor}`, { steps: createdSteps.length }, clientIp);

    if (createdSteps.length > 0) {
      notifyActiveStage(letterSlug, createdSteps[0], `SUBMIT_${Date.now()}`);
    }
  });
}

// ============================================================
// Minimal Real Binary PDF 1.4 Generator (Valid Cross-Ref Table)
// ============================================================
function sanitizePdfText(s: string): string {
  return String(s || '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function buildSimplePdf(title: string, lines: string[]): Buffer {
  const safeLines = [title, '='.repeat(68), ...lines].slice(0, 48);
  let stream = 'BT\n/F1 11 Tf\n50 780 Td\n15 TL\n';
  for (const line of safeLines) {
    stream += `(${sanitizePdfText(line.slice(0, 92))}) Tj T*\n`;
  }
  stream += 'ET';

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(out, 'utf8'));
    out += obj;
  }
  const xrefPos = Buffer.byteLength(out, 'utf8');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    out += `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(out, 'utf8');
}

// ============================================================
// Multipart Form-Data Parser (Zero external multipart dependency)
// ============================================================
function parseMultipart(req: Request): { fields: Record<string, string>; files: Record<string, { filename: string; contentType: string; data: Buffer }> } {
  const ct = req.headers['content-type'] || '';
  const m = ct.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!m || !Buffer.isBuffer(req.body)) return { fields: {}, files: {} };
  const boundary = `--${m[1] || m[2]}`;
  const raw = req.body;
  const fields: Record<string, string> = {};
  const files: Record<string, { filename: string; contentType: string; data: Buffer }> = {};

  let idx = raw.indexOf(boundary);
  while (idx !== -1) {
    const nextIdx = raw.indexOf(boundary, idx + boundary.length);
    if (nextIdx === -1) break;
    let part = raw.subarray(idx + boundary.length, nextIdx);
    if (part.subarray(0, 2).toString() === '\r\n') part = part.subarray(2);
    if (part.subarray(part.length - 2).toString() === '\r\n') part = part.subarray(0, part.length - 2);
    const hdrEnd = part.indexOf('\r\n\r\n');
    if (hdrEnd !== -1) {
      const hdrStr = part.subarray(0, hdrEnd).toString('utf8');
      const bodyBuf = part.subarray(hdrEnd + 4);
      const nameMatch = hdrStr.match(/name="([^"]+)"/i);
      const fileMatch = hdrStr.match(/filename="([^"]*)"/i);
      const typeMatch = hdrStr.match(/Content-Type:\s*([^\r\n]+)/i);
      if (nameMatch) {
        if (fileMatch && fileMatch[1]) {
          files[nameMatch[1]] = {
            filename: path.basename(fileMatch[1]),
            contentType: (typeMatch?.[1] || 'application/octet-stream').trim(),
            data: bodyBuf,
          };
        } else {
          fields[nameMatch[1]] = bodyBuf.toString('utf8');
        }
      }
    }
    idx = nextIdx;
  }
  return { fields, files };
}

// ============================================================
// Express Application & Middleware
// ============================================================
async function createApp() {
  const app = express();
  app.use('/api/letters/:slug/attachments', express.raw({ type: 'multipart/form-data', limit: '12mb' }));
  app.use('/api/organizations/:slug', express.raw({ type: 'multipart/form-data', limit: '4mb' }));
  app.use(express.json({ limit: '4mb' }));
  app.use('/uploads', express.static(UPLOAD_DIR));

  type AuthedRequest = Request & { authUser?: Record<string, unknown> };

  function authMiddleware(req: AuthedRequest, res: Response, next: NextFunction) {
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const decoded = token ? verifyJwt(token) : null;
    if (!decoded || decoded.kind !== 'access' || typeof decoded.sub !== 'string') {
      res.status(401).json({ detail: 'Autentikasi diperlukan atau token kedaluwarsa.' });
      return;
    }
    const user = db.prepare('SELECT * FROM users WHERE slug = ?').get(decoded.sub) as Record<string, unknown> | undefined;
    if (!user || !user.is_active) {
      res.status(401).json({ detail: 'Akun tidak ditemukan atau dinonaktifkan.' });
      return;
    }
    req.authUser = user;
    next();
  }

  function adminOnly(req: AuthedRequest, res: Response, next: NextFunction) {
    if (req.authUser?.role !== 'admin') {
      res.status(403).json({ detail: 'Hak akses khusus Administrator.' });
      return;
    }
    next();
  }

  // Health & Deployment ZIP download
  app.get('/api/health', (_req, res) => {
    try {
      db.prepare('SELECT 1').get();
      res.json({ status: 'ok', database: true });
    } catch (e) {
      res.status(503).json({ status: 'unhealthy', error: String(e) });
    }
  });
  app.get('/api/health/', (_req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ status: 'ok', database: true });
  });

  app.get('/api/download-zip', (_req, res) => {
    const zipPath = path.join(ROOT_DIR, 'public', 'KOMETA_CLEAN_INITIALIZATION.zip');
    if (!fs.existsSync(zipPath)) {
      res.status(404).json({ detail: 'Paket ZIP clean initialization belum dibangun.' });
      return;
    }
    res.download(zipPath, 'KOMETA_CLEAN_INITIALIZATION.zip');
  });

  // First-Run Admin Bootstrap & Auth
  app.get('/api/auth/bootstrap-status/?', (_req, res) => {
    const adminCount = (db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND is_active = 1").get() as { c: number }).c;
    const userCount = (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c;
    res.json({ needsAdminSetup: adminCount === 0, adminCount, userCount });
  });

  app.post('/api/auth/bootstrap-admin/?', (req, res) => {
    const existingAdmins = (db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").get() as { c: number }).c;
    if (existingAdmins > 0) {
      res.status(403).json({
        detail: 'Administrator awal sudah dikonfigurasi. Silakan masuk melalui form Login menggunakan akun Administrator Anda.',
      });
      return;
    }
    const email = String(req.body?.email || '').trim().toLowerCase();
    const fullName = String(req.body?.full_name || '').trim();
    const pw = String(req.body?.password || '');
    if (!email || !email.includes('@')) {
      res.status(400).json({ detail: 'Alamat email universitas yang valid wajib diisi.' });
      return;
    }
    if (!fullName) {
      res.status(400).json({ detail: 'Nama lengkap Administrator wajib diisi.' });
      return;
    }
    if (pw.length < 8) {
      res.status(400).json({ detail: 'Kata sandi Administrator minimal 8 karakter.' });
      return;
    }
    const slug = `u-adm-${Date.now().toString(36)}`;
    const nowIso = new Date().toISOString();
    try {
      db.prepare(
        "INSERT INTO users (slug, email, password_hash, full_name, role, kbom_role, org_slug, official_slug, is_active, created_at) VALUES (?, ?, ?, ?, 'admin', '', NULL, NULL, 1, ?)"
      ).run(slug, email, hashPassword(pw), fullName, nowIso);
    } catch {
      res.status(400).json({ detail: 'Email sudah digunakan.' });
      return;
    }
    recordAudit(slug, fullName, null, 'BOOTSTRAP_ADMIN', 'User', slug, `Administrator awal dibuat: ${email}`, {}, getClientIp(req));
    const user = db.prepare('SELECT * FROM users WHERE slug = ?').get(slug) as Record<string, unknown>;
    const access = signJwt({ sub: user.slug, kind: 'access' }, 3600);
    const refresh = signJwt({ sub: user.slug, kind: 'refresh' }, 7 * 86400);
    res.status(201).json({ access, refresh, user: serializeUser(user) });
  });

  app.post('/api/auth/login/?', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const pw = String(req.body?.password || '');
    if (!email || !pw) {
      res.status(400).json({ detail: 'Email dan kata sandi wajib diisi.' });
      return;
    }
    const user = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(email) as Record<string, unknown> | undefined;
    if (!user || !verifyPassword(pw, String(user.password_hash))) {
      recordAudit(user ? String(user.slug) : null, email, null, 'LOGIN', 'User', email, 'Percobaan login gagal', {}, getClientIp(req), 'FAILED');
      res.status(401).json({ detail: 'Email atau kata sandi salah.' });
      return;
    }
    if (!user.is_active) {
      recordAudit(String(user.slug), String(user.full_name), null, 'LOGIN', 'User', String(user.slug), 'Akun dinonaktifkan', {}, getClientIp(req), 'FAILED');
      res.status(403).json({ detail: 'Akun Anda dinonaktifkan. Hubungi Administrator.' });
      return;
    }
    recordAudit(String(user.slug), String(user.full_name), null, 'LOGIN', 'User', String(user.slug), `Login berhasil (${user.email})`, {}, getClientIp(req), 'SUCCESS');
    const access = signJwt({ sub: user.slug, kind: 'access' }, 3600);
    const refresh = signJwt({ sub: user.slug, kind: 'refresh' }, 7 * 86400);
    res.json({ access, refresh, user: serializeUser(user) });
  });

  app.post('/api/auth/refresh/?', (req, res) => {
    const ref = String(req.body?.refresh || '');
    const decoded = verifyJwt(ref);
    if (!decoded || decoded.kind !== 'refresh' || typeof decoded.sub !== 'string') {
      res.status(401).json({ detail: 'Refresh token tidak valid.' });
      return;
    }
    const access = signJwt({ sub: decoded.sub, kind: 'access' }, 3600);
    res.json({ access });
  });

  app.post('/api/auth/logout/?', authMiddleware, (_req, res) => {
    res.json({ detail: 'Berhasil keluar.' });
  });

  app.get('/api/auth/me/?', authMiddleware, (req: AuthedRequest, res) => {
    res.json(serializeUser(req.authUser!));
  });

  app.patch('/api/auth/me/preferences/?', authMiddleware, (req: AuthedRequest, res) => {
    const u = req.authUser!;
    const fullName = req.body?.full_name ? String(req.body.full_name).trim() : String(u.full_name);
    const theme = req.body?.theme === 'dark' || req.body?.theme === 'light' ? req.body.theme : String(u.theme);
    const lang = req.body?.lang === 'en' || req.body?.lang === 'id' ? req.body.lang : String(u.lang);
    const prefs = req.body?.notif_prefs ? JSON.stringify(req.body.notif_prefs) : String(u.notif_prefs);
    db.prepare('UPDATE users SET full_name = ?, theme = ?, lang = ?, notif_prefs = ? WHERE slug = ?').run(
      fullName, theme, lang, prefs, String(u.slug)
    );
    const updated = db.prepare('SELECT * FROM users WHERE slug = ?').get(String(u.slug)) as Record<string, unknown>;
    res.json(serializeUser(updated));
  });

  app.post('/api/auth/change-password/?', authMiddleware, (req: AuthedRequest, res) => {
    const u = req.authUser!;
    const oldPw = String(req.body?.old_password || '');
    const newPw = String(req.body?.new_password || '');
    if (!verifyPassword(oldPw, String(u.password_hash))) {
      res.status(400).json({ detail: 'Kata sandi lama tidak sesuai.' });
      return;
    }
    if (newPw.length < 8) {
      res.status(400).json({ detail: 'Kata sandi baru minimal 8 karakter.' });
      return;
    }
    db.prepare('UPDATE users SET password_hash = ? WHERE slug = ?').run(hashPassword(newPw), String(u.slug));
    res.json({ detail: 'Kata sandi berhasil diperbarui.' });
  });

  // Public QR Verify
  app.get('/api/verify/:token/?', (req, res) => {
    const tok = String(req.params.token || '').trim();
    const fv = db.prepare('SELECT * FROM final_verifications WHERE token = ?').get(tok) as Record<string, unknown> | undefined;
    if (fv) {
      const ltr = db.prepare('SELECT * FROM letters WHERE slug = ?').get(String(fv.letter_slug)) as Record<string, unknown>;
      if (ltr.status !== 'SELESAI' || !fv.is_valid) {
        res.status(400).json({ valid: false, kind: 'final', token: tok, status: ltr.status, detail: 'Dokumen tidak sah / dibatalkan / ditolak.' });
        return;
      }
      const org = db.prepare('SELECT name, category FROM organizations WHERE slug = ?').get(String(ltr.org_slug)) as { name: string; category: string };
      const tpl = db.prepare('SELECT name FROM letter_templates WHERE slug = ?').get(String(ltr.template_slug)) as { name: string };
      const approvers = db
        .prepare(
          `SELECT q.signer_name, q.signer_title, d.decided_at, q.approval_order, q.approved_after_text, q.sig_code
           FROM approval_decisions d
           JOIN approval_steps s ON s.id = d.step_id
           LEFT JOIN approval_qr_codes q ON q.decision_id = d.id
           WHERE s.letter_slug = ? AND d.decision = 'setuju'
           ORDER BY s.step_order, d.id`
        )
        .all(String(ltr.slug))
        .map((a: Record<string, unknown>) => ({
          name: a.signer_name,
          title: a.signer_title,
          approvedAt: a.decided_at,
          order: a.approval_order,
          approvedAfter: a.approved_after_text,
          sigCode: a.sig_code,
        }));
      res.json({
        valid: true, kind: 'final', token: fv.token, nomor: ltr.nomor, subject: ltr.subject,
        templateName: tpl.name, orgName: org.name, orgCategory: org.category,
        letterDate: ltr.submitted_at || ltr.created_at, completedAt: ltr.completed_at, status: ltr.status, approvers,
      });
      return;
    }

    const qr = db
      .prepare(
        `SELECT q.*, s.letter_slug
         FROM approval_qr_codes q
         JOIN approval_decisions d ON d.id = q.decision_id
         JOIN approval_steps s ON s.id = d.step_id
         WHERE q.sig_code = ?`
      )
      .get(tok) as Record<string, unknown> | undefined;
    if (qr) {
      const ltr = db.prepare('SELECT * FROM letters WHERE slug = ?').get(String(qr.letter_slug)) as Record<string, unknown>;
      if (qr.is_revoked || ltr.status === 'DITOLAK') {
        res.status(400).json({ valid: false, kind: 'signer', token: tok, status: ltr.status, detail: 'Tanda tangan QR ini dicabut atau surat berstatus Ditolak.' });
        return;
      }
      const org = db.prepare('SELECT name, category FROM organizations WHERE slug = ?').get(String(ltr.org_slug)) as { name: string; category: string };
      res.json({
        valid: true, kind: 'signer', token: qr.sig_code, nomor: ltr.nomor, subject: ltr.subject,
        orgName: org.name, orgCategory: org.category, letterDate: ltr.submitted_at || ltr.created_at, status: ltr.status,
        signer: {
          name: qr.signer_name, title: qr.signer_title, nip: qr.signer_nip,
          approvedAt: qr.issued_at, order: qr.approval_order, approvedAfter: qr.approved_after_text, sigCode: qr.sig_code,
        },
      });
      return;
    }

    res.status(404).json({ valid: false, token: tok, detail: 'Kode verifikasi tidak ditemukan dalam database KOMETA.' });
  });

  // Users (Admin)
  app.get('/api/users/?', authMiddleware, adminOnly, (_req, res) => {
    const rows = db.prepare('SELECT * FROM users ORDER BY id').all().map((r) => serializeUser(r as Record<string, unknown>));
    res.json(rows);
  });

  app.get('/api/users/:slug/?', authMiddleware, adminOnly, (req, res) => {
    const row = db.prepare('SELECT * FROM users WHERE slug = ?').get(String(req.params.slug)) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ detail: 'Pengguna tidak ditemukan.' });
      return;
    }
    res.json(serializeUser(row));
  });

  app.post('/api/users/?', authMiddleware, adminOnly, (req: AuthedRequest, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const fullName = String(req.body?.full_name || '').trim();
    const pw = String(req.body?.password || '');
    const role = String(req.body?.role || req.body?.role_code || 'kbom');
    if (!email || !fullName) {
      res.status(400).json({ detail: 'Email dan nama lengkap wajib diisi.' });
      return;
    }
    if (pw.length < 8) {
      res.status(400).json({ detail: 'Kata sandi wajib diisi minimal 8 karakter.' });
      return;
    }
    const slug = String(req.body?.slug || `u-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`);
    const orgId = req.body?.org_id || req.body?.org_slug || null;
    const offId = req.body?.official_id || req.body?.official_slug || null;
    const kbomRole = String(req.body?.kbom_role || '');
    try {
      db.prepare(
        'INSERT INTO users (slug, email, password_hash, full_name, role, kbom_role, org_slug, official_slug, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)'
      ).run(slug, email, hashPassword(pw), fullName, role, kbomRole, orgId, offId, new Date().toISOString());
      syncUserMemberships(slug, req.body?.memberships_input, orgId ? String(orgId) : null, kbomRole);
      recordAudit(String(req.authUser!.slug), String(req.authUser!.full_name), null, 'CREATE_USER', 'User', slug, `Membuat pengguna ${email}`);
    } catch {
      res.status(400).json({ detail: 'Email atau slug sudah terdaftar.' });
      return;
    }
    const created = db.prepare('SELECT * FROM users WHERE slug = ?').get(slug) as Record<string, unknown>;
    res.status(201).json(serializeUser(created));
  });

  app.patch('/api/users/:slug/?', authMiddleware, adminOnly, (req: AuthedRequest, res) => {
    const target = db.prepare('SELECT * FROM users WHERE slug = ?').get(String(req.params.slug)) as Record<string, unknown> | undefined;
    if (!target) {
      res.status(404).json({ detail: 'Tidak ditemukan.' });
      return;
    }
    const nextActive = typeof req.body?.is_active === 'boolean' ? (req.body.is_active ? 1 : 0) : Number(target.is_active);
    if (target.slug === req.authUser?.slug && nextActive === 0) {
      res.status(400).json({ detail: 'Tidak dapat menonaktifkan akun Anda sendiri.' });
      return;
    }
    const nextRole = req.body?.role || req.body?.role_code || String(target.role);
    const nextEmail = req.body?.email ? String(req.body.email).trim().toLowerCase() : String(target.email);
    const nextName = req.body?.full_name ? String(req.body.full_name).trim() : String(target.full_name);
    const nextKbomRole = req.body?.kbom_role !== undefined ? String(req.body.kbom_role) : String(target.kbom_role || '');
    const nextOrg = req.body?.org_id !== undefined ? (req.body.org_id || null) : (req.body?.org_slug !== undefined ? (req.body.org_slug || null) : target.org_slug);
    const nextOfficial = req.body?.official_id !== undefined ? (req.body.official_id || null) : (req.body?.official_slug !== undefined ? (req.body.official_slug || null) : target.official_slug);

    db.prepare(
      'UPDATE users SET email = ?, full_name = ?, role = ?, kbom_role = ?, org_slug = ?, official_slug = ?, is_active = ? WHERE slug = ?'
    ).run(nextEmail, nextName, nextRole, nextKbomRole, nextOrg, nextOfficial, nextActive, String(target.slug));

    if (req.body?.password && String(req.body.password).length >= 8) {
      db.prepare('UPDATE users SET password_hash = ? WHERE slug = ?').run(hashPassword(String(req.body.password)), String(target.slug));
    }
    syncUserMemberships(String(target.slug), req.body?.memberships_input, nextOrg ? String(nextOrg) : null, nextKbomRole);
    const roleChanged = String(target.role) !== String(nextRole) || String(target.kbom_role || '') !== String(nextKbomRole);
    recordAudit(
      String(req.authUser!.slug),
      String(req.authUser!.full_name),
      null,
      roleChanged ? 'CHANGE_ROLE' : 'UPDATE_USER',
      'User',
      String(target.slug),
      roleChanged ? `Mengubah role ${nextEmail}: ${target.role}/${target.kbom_role || '-'} -> ${nextRole}/${nextKbomRole || '-'}` : `Memperbarui pengguna ${nextEmail}`,
      { previousRole: target.role, nextRole, previousKbomRole: target.kbom_role, nextKbomRole },
      getClientIp(req)
    );

    const updated = db.prepare('SELECT * FROM users WHERE slug = ?').get(String(target.slug)) as Record<string, unknown>;
    res.json(serializeUser(updated));
  });

  app.delete('/api/users/:slug/?', authMiddleware, adminOnly, (req: AuthedRequest, res) => {
    const target = db.prepare('SELECT * FROM users WHERE slug = ?').get(String(req.params.slug)) as Record<string, unknown> | undefined;
    if (!target) {
      res.status(404).json({ detail: 'Pengguna tidak ditemukan.' });
      return;
    }
    if (target.slug === req.authUser?.slug) {
      res.status(400).json({ detail: 'Tidak dapat menghapus atau menonaktifkan akun Anda sendiri.' });
      return;
    }
    if (req.query.mode === 'deactivate') {
      db.prepare('UPDATE users SET is_active = 0 WHERE slug = ?').run(String(target.slug));
      recordAudit(String(req.authUser!.slug), String(req.authUser!.full_name), null, 'DEACTIVATE_USER', 'User', String(target.slug), `Menonaktifkan ${target.email}`);
      res.status(204).end();
      return;
    }
    const usedInLetters = (db.prepare('SELECT COUNT(*) AS c FROM letters WHERE created_by_slug = ? OR ketupel_user_slug = ?').get(String(target.slug), String(target.slug)) as { c: number }).c;
    const usedInDecisions = (db.prepare('SELECT COUNT(*) AS c FROM approval_decisions WHERE kbom_user_slug = ?').get(String(target.slug)) as { c: number }).c;
    if (usedInLetters > 0 || usedInDecisions > 0) {
      res.status(400).json({ detail: 'Pengguna memiliki riwayat surat atau persetujuan sehingga tidak dapat dihapus permanen. Nonaktifkan akun sebagai gantinya.' });
      return;
    }
    db.prepare('UPDATE organizations SET secretary_user_slug = NULL WHERE secretary_user_slug = ?').run(String(target.slug));
    db.prepare('DELETE FROM users WHERE slug = ?').run(String(target.slug));
    recordAudit(String(req.authUser!.slug), String(req.authUser!.full_name), null, 'DELETE_USER', 'User', String(target.slug), `Menghapus pengguna ${target.email}`);
    res.status(204).end();
  });

  app.post('/api/users/:slug/reset-password/?', authMiddleware, adminOnly, (req: AuthedRequest, res) => {
    const target = db.prepare('SELECT * FROM users WHERE slug = ?').get(String(req.params.slug)) as Record<string, unknown> | undefined;
    if (!target) {
      res.status(404).json({ detail: 'Pengguna tidak ditemukan.' });
      return;
    }
    const newPw = String(req.body?.new_password || '');
    if (newPw.length < 8) {
      res.status(400).json({ detail: 'Kata sandi baru minimal 8 karakter.' });
      return;
    }
    db.prepare('UPDATE users SET password_hash = ? WHERE slug = ?').run(hashPassword(newPw), String(target.slug));
    recordAudit(String(req.authUser!.slug), String(req.authUser!.full_name), null, 'RESET_USER_PASSWORD', 'User', String(target.slug), `Reset kata sandi ${target.email}`);
    res.json({ detail: `Kata sandi untuk ${target.email} berhasil direset.` });
  });

  app.get('/api/users/:slug/activity/?', authMiddleware, adminOnly, (req, res) => {
    const slug = String(req.params.slug);
    const logs = db
      .prepare(
        `SELECT a.*, l.subject AS letter_subject
         FROM audit_logs a
         LEFT JOIN letters l ON l.slug = a.letter_slug
         WHERE a.actor_slug = ? OR (a.entity_type = 'User' AND a.entity_id = ?)
         ORDER BY a.created_at DESC, a.id DESC
         LIMIT 100`
      )
      .all(slug, slug) as Record<string, unknown>[];
    res.json(
      logs.map((l) => ({
        id: l.id,
        action: l.action,
        entityType: l.entity_type,
        entityId: l.entity_id,
        letterSlug: l.letter_slug || null,
        letterSubject: l.letter_subject || null,
        actorEmail: null,
        note: l.note,
        metadata: JSON.parse(String(l.metadata_json || '{}')),
        createdAt: l.created_at,
      }))
    );
  });

  // Units & Officials
  app.get('/api/units/?', authMiddleware, (_req, res) => {
    const rows = db.prepare('SELECT * FROM campus_units ORDER BY rowid').all().map((u: Record<string, unknown>) => ({
      id: u.slug, slug: u.slug, name: u.name, code: u.code, kind: u.kind, is_active: Boolean(u.is_active),
    }));
    res.json(rows);
  });

  app.post('/api/units/?', authMiddleware, adminOnly, (req: AuthedRequest, res) => {
    const name = String(req.body?.name || '').trim();
    const code = String(req.body?.code || '').trim().toUpperCase();
    const kind = String(req.body?.kind || 'Fakultas').trim();
    if (!name || !code) {
      res.status(400).json({ detail: 'Nama dan kode unit/fakultas wajib diisi.' });
      return;
    }
    const slug = String(req.body?.slug || `unit-${Date.now().toString(36)}`);
    db.prepare('INSERT INTO campus_units (slug, name, code, kind, is_active) VALUES (?, ?, ?, ?, 1)').run(slug, name, code, kind);
    recordAudit(String(req.authUser!.slug), String(req.authUser!.full_name), null, 'CREATE_UNIT', 'CampusUnit', slug, `Membuat unit ${name}`);
    res.status(201).json({ id: slug, slug, name, code, kind, is_active: true });
  });

  app.patch('/api/units/:slug/?', authMiddleware, adminOnly, (req: AuthedRequest, res) => {
    const unit = db.prepare('SELECT * FROM campus_units WHERE slug = ?').get(String(req.params.slug)) as Record<string, unknown> | undefined;
    if (!unit) {
      res.status(404).json({ detail: 'Unit/Fakultas tidak ditemukan.' });
      return;
    }
    const name = req.body?.name ? String(req.body.name).trim() : String(unit.name);
    const code = req.body?.code ? String(req.body.code).trim().toUpperCase() : String(unit.code);
    const kind = req.body?.kind ? String(req.body.kind).trim() : String(unit.kind);
    const isActive = typeof req.body?.is_active === 'boolean' ? (req.body.is_active ? 1 : 0) : Number(unit.is_active);
    db.prepare('UPDATE campus_units SET name = ?, code = ?, kind = ?, is_active = ? WHERE slug = ?').run(name, code, kind, isActive, String(unit.slug));
    recordAudit(String(req.authUser!.slug), String(req.authUser!.full_name), null, 'UPDATE_UNIT', 'CampusUnit', String(unit.slug), `Memperbarui unit ${name}`);
    res.json({ id: unit.slug, slug: unit.slug, name, code, kind, is_active: Boolean(isActive) });
  });

  app.delete('/api/units/:slug/?', authMiddleware, adminOnly, (req: AuthedRequest, res) => {
    const slug = String(req.params.slug);
    const hasOff = (db.prepare('SELECT COUNT(*) AS c FROM campus_officials WHERE unit_slug = ?').get(slug) as { c: number }).c;
    const hasOrg = (db.prepare('SELECT COUNT(*) AS c FROM organizations WHERE faculty_unit_slug = ?').get(slug) as { c: number }).c;
    if (hasOff > 0 || hasOrg > 0) {
      res.status(400).json({ detail: 'Unit/Fakultas masih digunakan oleh data Pejabat atau Organisasi KBOM.' });
      return;
    }
    db.prepare('DELETE FROM campus_units WHERE slug = ?').run(slug);
    recordAudit(String(req.authUser!.slug), String(req.authUser!.full_name), null, 'DELETE_UNIT', 'CampusUnit', slug, 'Menghapus unit');
    res.status(204).end();
  });

  app.get('/api/officials/?', authMiddleware, (_req, res) => {
    const rows = db
      .prepare('SELECT o.*, u.name AS unit_name FROM campus_officials o LEFT JOIN campus_units u ON u.slug = o.unit_slug ORDER BY o.rowid')
      .all()
      .map((o: Record<string, unknown>) => ({
        id: o.slug, slug: o.slug, name: o.name, title: o.title, unit: o.unit_name || '', unitId: o.unit_slug || null,
        nip: o.nip, email: o.email || '', tahap: o.tahap,
        authorities: JSON.parse(String(o.authorities_json || '[]')), is_active: Boolean(o.is_active),
      }));
    res.json(rows);
  });

  app.post('/api/officials/?', authMiddleware, adminOnly, (req: AuthedRequest, res) => {
    const name = String(req.body?.name || '').trim();
    const title = String(req.body?.title || '').trim();
    if (!name || !title) {
      res.status(400).json({ detail: 'Nama dan jabatan pejabat wajib diisi.' });
      return;
    }
    const slug = String(req.body?.slug || `of-${Date.now().toString(36)}`);
    const authorities = Array.isArray(req.body?.authorities) ? req.body.authorities : [];
    db.prepare(
      'INSERT INTO campus_officials (slug, name, title, unit_slug, nip, email, tahap, authorities_json, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)'
    ).run(slug, name, title, req.body?.unitId || null, String(req.body?.nip || ''), String(req.body?.email || ''), String(req.body?.tahap || 'tahap2'), JSON.stringify(authorities));
    recordAudit(String(req.authUser!.slug), String(req.authUser!.full_name), null, 'CREATE_OFFICIAL', 'CampusOfficial', slug, `Menambah pejabat ${name}`);
    const created = db.prepare('SELECT o.*, u.name AS unit_name FROM campus_officials o LEFT JOIN campus_units u ON u.slug = o.unit_slug WHERE o.slug = ?').get(slug) as Record<string, unknown>;
    res.status(201).json({
      id: created.slug, slug: created.slug, name: created.name, title: created.title, unit: created.unit_name || '',
      unitId: created.unit_slug || null, nip: created.nip, email: created.email || '', tahap: created.tahap,
      authorities: JSON.parse(String(created.authorities_json || '[]')), is_active: true,
    });
  });

  app.patch('/api/officials/:slug/?', authMiddleware, adminOnly, (req: AuthedRequest, res) => {
    const off = db.prepare('SELECT * FROM campus_officials WHERE slug = ?').get(String(req.params.slug)) as Record<string, unknown> | undefined;
    if (!off) {
      res.status(404).json({ detail: 'Pejabat tidak ditemukan.' });
      return;
    }
    const name = req.body?.name ? String(req.body.name).trim() : String(off.name);
    const title = req.body?.title ? String(req.body.title).trim() : String(off.title);
    const unitId = req.body?.unitId !== undefined ? (req.body.unitId || null) : off.unit_slug;
    const nip = req.body?.nip !== undefined ? String(req.body.nip) : String(off.nip);
    const email = req.body?.email !== undefined ? String(req.body.email) : String(off.email || '');
    const tahap = req.body?.tahap ? String(req.body.tahap) : String(off.tahap);
    const authorities = Array.isArray(req.body?.authorities) ? JSON.stringify(req.body.authorities) : String(off.authorities_json || '[]');
    const isActive = typeof req.body?.is_active === 'boolean' ? (req.body.is_active ? 1 : 0) : Number(off.is_active);
    db.prepare(
      'UPDATE campus_officials SET name = ?, title = ?, unit_slug = ?, nip = ?, email = ?, tahap = ?, authorities_json = ?, is_active = ? WHERE slug = ?'
    ).run(name, title, unitId, nip, email, tahap, authorities, isActive, String(off.slug));
    recordAudit(String(req.authUser!.slug), String(req.authUser!.full_name), null, 'UPDATE_OFFICIAL', 'CampusOfficial', String(off.slug), `Memperbarui pejabat ${name}`);
    const updated = db.prepare('SELECT o.*, u.name AS unit_name FROM campus_officials o LEFT JOIN campus_units u ON u.slug = o.unit_slug WHERE o.slug = ?').get(String(off.slug)) as Record<string, unknown>;
    res.json({
      id: updated.slug, slug: updated.slug, name: updated.name, title: updated.title, unit: updated.unit_name || '',
      unitId: updated.unit_slug || null, nip: updated.nip, email: updated.email || '', tahap: updated.tahap,
      authorities: JSON.parse(String(updated.authorities_json || '[]')), is_active: Boolean(updated.is_active),
    });
  });

  app.delete('/api/officials/:slug/?', authMiddleware, adminOnly, (req: AuthedRequest, res) => {
    const slug = String(req.params.slug);
    const usedDec = (db.prepare('SELECT COUNT(*) AS c FROM approval_decisions WHERE official_slug = ?').get(slug) as { c: number }).c;
    const usedTgt = (db.prepare('SELECT COUNT(*) AS c FROM letters WHERE target_official_slug = ?').get(slug) as { c: number }).c;
    const usedUsr = (db.prepare('SELECT COUNT(*) AS c FROM users WHERE official_slug = ?').get(slug) as { c: number }).c;
    const allWfs = db.prepare('SELECT stages_json FROM workflow_configs').all() as { stages_json: string }[];
    const usedWf = allWfs.some((w) => w.stages_json.includes(`"${slug}"`));
    if (usedDec > 0 || usedTgt > 0 || usedUsr > 0 || usedWf) {
      res.status(400).json({ detail: 'Pejabat masih terikat dengan akun pengguna, workflow persetujuan, atau histori surat. Nonaktifkan pejabat sebagai gantinya.' });
      return;
    }
    db.prepare('DELETE FROM campus_officials WHERE slug = ?').run(slug);
    recordAudit(String(req.authUser!.slug), String(req.authUser!.full_name), null, 'DELETE_OFFICIAL', 'CampusOfficial', slug, 'Menghapus pejabat');
    res.status(204).end();
  });

  app.get('/api/officials/:slug/letters/?', authMiddleware, (req, res) => {
    const slug = String(req.params.slug);
    const rows = db
      .prepare(
        `SELECT DISTINCT l.slug, l.nomor, l.subject, l.status, l.created_at, o.name AS org_name, o.short AS org_short, t.name AS tpl_name
         FROM letters l
         JOIN organizations o ON o.slug = l.org_slug
         JOIN letter_templates t ON t.slug = l.template_slug
         LEFT JOIN approval_steps s ON s.letter_slug = l.slug
         LEFT JOIN approval_decisions d ON d.step_id = s.id
         WHERE l.target_official_slug = ? OR d.official_slug = ?
         ORDER BY l.created_at DESC
         LIMIT 100`
      )
      .all(slug, slug) as Record<string, unknown>[];
    res.json(
      rows.map((r) => ({
        id: r.slug,
        nomor: r.nomor,
        subject: r.subject,
        status: r.status,
        orgName: r.org_name,
        orgShort: r.org_short,
        templateName: r.tpl_name,
        createdAt: r.created_at,
      }))
    );
  });

  // Organizations & Members
  app.get('/api/organizations/?', authMiddleware, (_req, res) => {
    const rows = db.prepare('SELECT * FROM organizations ORDER BY rowid').all().map((o) => serializeOrg(o as Record<string, unknown>));
    res.json(rows);
  });

  app.post('/api/organizations/?', authMiddleware, adminOnly, (req: AuthedRequest, res) => {
    const name = String(req.body?.name || '').trim();
    const short = String(req.body?.short || '').trim();
    const code = String(req.body?.code || '001').trim();
    const category = String(req.body?.category || 'HIMA');
    if (!name || !short) {
      res.status(400).json({ detail: 'Nama lengkap dan singkatan organisasi wajib diisi.' });
      return;
    }
    const slug = String(req.body?.slug || `org-${Date.now().toString(36)}`);
    const orgScope = String(req.body?.orgScope || (category === 'UKM' ? 'UKM' : 'ORM'));
    try {
      db.prepare(
        `INSERT INTO organizations (slug, name, short, code, org_scope, periode_kepengurusan, secretary_user_slug, category, faculty_unit_slug, email, address, phone, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      ).run(
        slug,
        name,
        short,
        code,
        orgScope,
        String(req.body?.periodeKepengurusan || ''),
        req.body?.secretaryUserId || null,
        category,
        req.body?.facultyUnitId || null,
        String(req.body?.email || ''),
        String(req.body?.address || ''),
        String(req.body?.phone || '')
      );
      recordAudit(String(req.authUser!.slug), String(req.authUser!.full_name), null, 'CREATE_ORG', 'Organization', slug, `Membuat organisasi ${name}`);
    } catch {
      res.status(400).json({ detail: 'Gagal membuat organisasi KBOM.' });
      return;
    }
    const created = db.prepare('SELECT * FROM organizations WHERE slug = ?').get(slug) as Record<string, unknown>;
    res.status(201).json(serializeOrg(created));
  });

  app.patch('/api/organizations/:slug/?', authMiddleware, (req: AuthedRequest, res) => {
    const org = db.prepare('SELECT * FROM organizations WHERE slug = ?').get(String(req.params.slug)) as Record<string, unknown> | undefined;
    if (!org) {
      res.status(404).json({ detail: 'Organisasi tidak ditemukan.' });
      return;
    }
    const u = req.authUser!;
    const allowed = u.role === 'admin' || (u.role === 'kbom' && getUserOrgSlugs(u).has(String(org.slug)) && getUserKbomRoleForOrg(u, String(org.slug)) === 'ketua');
    if (!allowed) {
      res.status(403).json({ detail: 'Hanya Admin atau Ketua Umum organisasi yang dapat mengubah profil organisasi.' });
      return;
    }

    let name = String(org.name);
    let short = String(org.short);
    let code = String(org.code);
    let category = String(org.category);
    let orgScope = String(org.org_scope || 'ORM');
    let periode = String(org.periode_kepengurusan || '');
    let secretaryUserSlug = org.secretary_user_slug ? String(org.secretary_user_slug) : null;
    let facultyUnitSlug = org.faculty_unit_slug ? String(org.faculty_unit_slug) : null;
    let isActive = Number(org.is_active);
    let email = String(org.email);
    let address = String(org.address);
    let phone = String(org.phone);
    let logoUrl = org.logo_url ? String(org.logo_url) : null;

    if ((req.headers['content-type'] || '').includes('multipart/form-data')) {
      const { fields, files } = parseMultipart(req);
      if (fields.email !== undefined) email = fields.email;
      if (fields.address !== undefined) address = fields.address;
      if (fields.phone !== undefined) phone = fields.phone;
      if (files.logo) {
        const ext = (files.logo.filename.split('.').pop() || '').toLowerCase();
        if (!ALLOWED_LOGO_EXTS.has(ext) || files.logo.data.length > 2 * 1024 * 1024) {
          res.status(400).json({ detail: 'Logo harus PNG/JPG/WEBP dan maksimal 2 MB.' });
          return;
        }
        const safeName = `logo_${org.slug}_${Date.now()}.${ext}`;
        fs.writeFileSync(path.join(UPLOAD_DIR, safeName), files.logo.data);
        logoUrl = `/uploads/${safeName}`;
      }
    } else {
      if (u.role === 'admin') {
        if (req.body?.name) name = String(req.body.name).trim();
        if (req.body?.short) short = String(req.body.short).trim();
        if (req.body?.code) code = String(req.body.code).trim();
        if (req.body?.category) category = String(req.body.category);
        if (req.body?.orgScope) orgScope = String(req.body.orgScope);
        if (req.body?.periodeKepengurusan !== undefined) periode = String(req.body.periodeKepengurusan);
        if (req.body?.secretaryUserId !== undefined) secretaryUserSlug = req.body.secretaryUserId || null;
        if (req.body?.facultyUnitId !== undefined) facultyUnitSlug = req.body.facultyUnitId || null;
        if (typeof req.body?.is_active === 'boolean') isActive = req.body.is_active ? 1 : 0;
      }
      if (req.body?.email !== undefined) email = String(req.body.email);
      if (req.body?.address !== undefined) address = String(req.body.address);
      if (req.body?.phone !== undefined) phone = String(req.body.phone);
    }

    db.prepare(
      `UPDATE organizations
       SET name = ?, short = ?, code = ?, category = ?, org_scope = ?, periode_kepengurusan = ?, secretary_user_slug = ?, faculty_unit_slug = ?, email = ?, address = ?, phone = ?, logo_url = ?, is_active = ?
       WHERE slug = ?`
    ).run(name, short, code, category, orgScope, periode, secretaryUserSlug, facultyUnitSlug, email, address, phone, logoUrl, isActive, String(org.slug));
    recordAudit(String(u.slug), String(u.full_name), null, 'UPDATE_ORG', 'Organization', String(org.slug), `Memperbarui organisasi ${short}`);
    const updated = db.prepare('SELECT * FROM organizations WHERE slug = ?').get(String(org.slug)) as Record<string, unknown>;
    res.json(serializeOrg(updated));
  });

  app.delete('/api/organizations/:slug/?', authMiddleware, adminOnly, (req: AuthedRequest, res) => {
    const slug = String(req.params.slug);
    if (req.query.mode === 'deactivate') {
      db.prepare('UPDATE organizations SET is_active = 0 WHERE slug = ?').run(slug);
      recordAudit(String(req.authUser!.slug), String(req.authUser!.full_name), null, 'DEACTIVATE_ORG', 'Organization', slug, 'Menonaktifkan organisasi');
      res.status(204).end();
      return;
    }
    const usedLetters = (db.prepare('SELECT COUNT(*) AS c FROM letters WHERE org_slug = ?').get(slug) as { c: number }).c;
    const usedUsers = (db.prepare('SELECT COUNT(*) AS c FROM users WHERE org_slug = ?').get(slug) as { c: number }).c;
    if (usedLetters > 0 || usedUsers > 0) {
      res.status(400).json({ detail: 'Organisasi masih memiliki surat atau akun pengguna terhubung. Nonaktifkan organisasi sebagai gantinya.' });
      return;
    }
    db.prepare('DELETE FROM organizations WHERE slug = ?').run(slug);
    recordAudit(String(req.authUser!.slug), String(req.authUser!.full_name), null, 'DELETE_ORG', 'Organization', slug, 'Menghapus organisasi');
    res.status(204).end();
  });

  app.post('/api/organizations/:slug/members/?', authMiddleware, (req: AuthedRequest, res) => {
    const orgSlug = String(req.params.slug);
    const u = req.authUser!;
    const allowed = u.role === 'admin' || (u.role === 'kbom' && getUserOrgSlugs(u).has(orgSlug) && getUserKbomRoleForOrg(u, orgSlug) === 'ketua');
    if (!allowed) {
      res.status(403).json({ detail: 'Tidak berwenang mengelola anggota.' });
      return;
    }
    const r = db.prepare('INSERT INTO organization_members (org_slug, name, member_role, nim, phone, email, user_slug) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      orgSlug, String(req.body?.name || ''), String(req.body?.role || 'Anggota'), String(req.body?.nim || ''), String(req.body?.phone || ''), String(req.body?.email || ''), req.body?.userId || null
    );
    res.status(201).json({ id: Number(r.lastInsertRowid), name: req.body?.name, role: req.body?.role || 'Anggota', nim: req.body?.nim || '', phone: req.body?.phone || '', email: req.body?.email || '', userId: req.body?.userId || null });
  });

  app.patch('/api/organizations/:slug/members/:memberId/?', authMiddleware, (req: AuthedRequest, res) => {
    const orgSlug = String(req.params.slug);
    const u = req.authUser!;
    const allowed = u.role === 'admin' || (u.role === 'kbom' && getUserOrgSlugs(u).has(orgSlug) && getUserKbomRoleForOrg(u, orgSlug) === 'ketua');
    if (!allowed) {
      res.status(403).json({ detail: 'Tidak berwenang.' });
      return;
    }
    const m = db.prepare('SELECT * FROM organization_members WHERE id = ? AND org_slug = ?').get(Number(req.params.memberId), orgSlug) as Record<string, unknown> | undefined;
    if (!m) {
      res.status(404).json({ detail: 'Anggota tidak ditemukan.' });
      return;
    }
    const name = req.body?.name ? String(req.body.name) : String(m.name);
    const role = req.body?.role ? String(req.body.role) : String(m.member_role);
    const nim = req.body?.nim !== undefined ? String(req.body.nim) : String(m.nim);
    const phone = req.body?.phone !== undefined ? String(req.body.phone) : String(m.phone);
    const email = req.body?.email !== undefined ? String(req.body.email) : String(m.email);
    const userId = req.body?.userId !== undefined ? (req.body.userId || null) : m.user_slug;
    db.prepare('UPDATE organization_members SET name = ?, member_role = ?, nim = ?, phone = ?, email = ?, user_slug = ? WHERE id = ?').run(
      name, role, nim, phone, email, userId, Number(m.id)
    );
    res.json({ id: Number(m.id), name, role, nim, phone, email, userId });
  });

  app.delete('/api/organizations/:slug/members/:memberId/?', authMiddleware, (req: AuthedRequest, res) => {
    const orgSlug = String(req.params.slug);
    const u = req.authUser!;
    const allowed = u.role === 'admin' || (u.role === 'kbom' && getUserOrgSlugs(u).has(orgSlug) && getUserKbomRoleForOrg(u, orgSlug) === 'ketua');
    if (!allowed) {
      res.status(403).json({ detail: 'Tidak berwenang.' });
      return;
    }
    db.prepare('DELETE FROM organization_members WHERE id = ? AND org_slug = ?').run(Number(req.params.memberId), orgSlug);
    res.status(204).end();
  });

  // Templates
  app.get('/api/templates/?', authMiddleware, (req, res) => {
    const category = String(req.query.category || '').trim();
    const active = req.query.active;
    let rows = db.prepare('SELECT * FROM letter_templates ORDER BY rowid').all().map((t) => serializeTemplate(t as Record<string, unknown>));
    if (active === 'true') rows = rows.filter((t) => t.active);
    if (active === 'false') rows = rows.filter((t) => !t.active);
    if (category) {
      rows = rows.filter((t) => !t.allowedCategories.length || t.allowedCategories.includes(category));
    }
    res.json(rows);
  });

  app.post('/api/templates/?', authMiddleware, adminOnly, (req: AuthedRequest, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name) {
      res.status(400).json({ detail: 'Nama template wajib diisi.' });
      return;
    }
    const slug = String(req.body?.slug || `tpl-${Date.now().toString(36)}`);
    const allowedCats = Array.isArray(req.body?.allowedCategories) ? req.body.allowedCategories : [];
    const layoutCfg = req.body?.layoutConfig && typeof req.body.layoutConfig === 'object' ? req.body.layoutConfig : {};
    const questions = Array.isArray(req.body?.questions_input) ? req.body.questions_input : (Array.isArray(req.body?.questions) ? req.body.questions : []);
    const fields = Array.isArray(req.body?.fields_input) ? req.body.fields_input : (Array.isArray(req.body?.fields) ? req.body.fields : []);
    db.prepare(
      'INSERT INTO letter_templates (slug, name, code, target_summary, description, default_body, is_active, allowed_categories_json, layout_config_json, questions_json, fields_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      slug, name, String(req.body?.code || 'K').toUpperCase(), String(req.body?.target || ''), String(req.body?.desc || ''),
      String(req.body?.body || ''), req.body?.active === false ? 0 : 1, JSON.stringify(allowedCats), JSON.stringify(layoutCfg), JSON.stringify(questions), JSON.stringify(fields)
    );
    recordAudit(String(req.authUser!.slug), String(req.authUser!.full_name), null, 'CREATE_TEMPLATE', 'LetterTemplate', slug, `Membuat template ${name}`);
    const created = db.prepare('SELECT * FROM letter_templates WHERE slug = ?').get(slug) as Record<string, unknown>;
    res.status(201).json(serializeTemplate(created));
  });

  app.patch('/api/templates/:slug/?', authMiddleware, adminOnly, (req: AuthedRequest, res) => {
    const tpl = db.prepare('SELECT * FROM letter_templates WHERE slug = ?').get(String(req.params.slug)) as Record<string, unknown> | undefined;
    if (!tpl) {
      res.status(404).json({ detail: 'Template tidak ditemukan.' });
      return;
    }
    const nextActive = typeof req.body?.active === 'boolean' ? (req.body.active ? 1 : 0) : Number(tpl.is_active);
    const name = req.body?.name ? String(req.body.name).trim() : String(tpl.name);
    const code = req.body?.code ? String(req.body.code).trim().toUpperCase() : String(tpl.code);
    const target = req.body?.target !== undefined ? String(req.body.target) : String(tpl.target_summary);
    const desc = req.body?.desc !== undefined ? String(req.body.desc) : String(tpl.description);
    const body = req.body?.body !== undefined ? String(req.body.body) : String(tpl.default_body);
    const allowedCats = Array.isArray(req.body?.allowedCategories) ? JSON.stringify(req.body.allowedCategories) : String(tpl.allowed_categories_json || '[]');
    const layoutCfg = req.body?.layoutConfig && typeof req.body.layoutConfig === 'object' ? JSON.stringify(req.body.layoutConfig) : String(tpl.layout_config_json || '{}');
    const questions = Array.isArray(req.body?.questions_input) ? JSON.stringify(req.body.questions_input) : (Array.isArray(req.body?.questions) ? JSON.stringify(req.body.questions) : String(tpl.questions_json || '[]'));
    const fields = Array.isArray(req.body?.fields_input) ? JSON.stringify(req.body.fields_input) : (Array.isArray(req.body?.fields) ? JSON.stringify(req.body.fields) : String(tpl.fields_json || '[]'));

    db.prepare(
      'UPDATE letter_templates SET name = ?, code = ?, target_summary = ?, is_active = ?, description = ?, default_body = ?, allowed_categories_json = ?, layout_config_json = ?, questions_json = ?, fields_json = ? WHERE slug = ?'
    ).run(name, code, target, nextActive, desc, body, allowedCats, layoutCfg, questions, fields, String(tpl.slug));
    recordAudit(String(req.authUser!.slug), String(req.authUser!.full_name), null, 'UPDATE_TEMPLATE', 'LetterTemplate', String(tpl.slug), `Memperbarui template ${name}`);
    const updated = db.prepare('SELECT * FROM letter_templates WHERE slug = ?').get(String(tpl.slug)) as Record<string, unknown>;
    res.json(serializeTemplate(updated));
  });

  app.delete('/api/templates/:slug/?', authMiddleware, adminOnly, (req: AuthedRequest, res) => {
    const slug = String(req.params.slug);
    const used = (db.prepare('SELECT COUNT(*) AS c FROM letters WHERE template_slug = ?').get(slug) as { c: number }).c;
    if (used > 0) {
      res.status(400).json({ detail: 'Template sudah digunakan pada surat yang tersimpan. Nonaktifkan template sebagai gantinya.' });
      return;
    }
    db.prepare('DELETE FROM letter_templates WHERE slug = ?').run(slug);
    recordAudit(String(req.authUser!.slug), String(req.authUser!.full_name), null, 'DELETE_TEMPLATE', 'LetterTemplate', slug, 'Menghapus template');
    res.status(204).end();
  });

  // Workflows
  app.get('/api/workflows/?', authMiddleware, (_req, res) => {
    const rows = db
      .prepare('SELECT w.*, o.slug AS org_ref, o.name AS org_name, o.category FROM organizations o LEFT JOIN workflow_configs w ON w.org_slug = o.slug ORDER BY o.rowid')
      .all()
      .map((w: Record<string, unknown>) => {
        const stages = JSON.parse(String(w.stages_json || '[]')) as { approvers: string[] }[];
        const hasConfig = Boolean(w.org_slug) && stages.length > 0;
        return {
          orgId: w.org_ref,
          orgName: w.org_name,
          category: w.category,
          isActive: Boolean(w.is_active ?? 0),
          configured: hasConfig,
          allowedTargets: JSON.parse(String(w.allowed_targets_json || '[]')),
          chain: stages.flatMap((s) => s.approvers || []),
          stages,
          byType: JSON.parse(String(w.by_type_json || '{}')),
        };
      });
    res.json(rows);
  });

  app.put('/api/workflows/:orgSlug/?', authMiddleware, adminOnly, (req: AuthedRequest, res) => {
    const orgSlug = String(req.params.orgSlug);
    const org = db.prepare('SELECT * FROM organizations WHERE slug = ?').get(orgSlug) as Record<string, unknown> | undefined;
    if (!org) {
      res.status(404).json({ detail: 'Organisasi tidak ditemukan.' });
      return;
    }
    const stages = Array.isArray(req.body?.stages) ? req.body.stages as { order?: number; phase?: string; mode?: string; approvers?: string[] }[] : [];
    const allowedTargets = Array.isArray(req.body?.allowedTargets) ? req.body.allowedTargets : [];
    const byType = req.body?.byType || {};
    const isActive = req.body?.isActive === false ? 0 : 1;

    if (isActive === 1) {
      if (stages.length === 0) {
        res.status(400).json({ detail: 'Alur persetujuan tidak dapat diaktifkan dalam kondisi kosong. Tambahkan minimal 1 tahap & pejabat.' });
        return;
      }
      for (const st of stages) {
        if (!Array.isArray(st.approvers) || st.approvers.length === 0) {
          res.status(400).json({ detail: 'Setiap tahapan pada alur aktif wajib memiliki minimal 1 pejabat penyetuju.' });
          return;
        }
        for (const offSlug of st.approvers) {
          const off = db.prepare('SELECT name, is_active FROM campus_officials WHERE slug = ?').get(offSlug) as { name: string; is_active: number } | undefined;
          if (!off || !off.is_active) {
            res.status(400).json({ detail: `Pejabat '${offSlug}' tidak ditemukan atau berstatus nonaktif.` });
            return;
          }
        }
      }
    }

    db.prepare(
      `INSERT INTO workflow_configs (org_slug, is_active, allowed_targets_json, stages_json, by_type_json)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(org_slug) DO UPDATE SET is_active = excluded.is_active, allowed_targets_json = excluded.allowed_targets_json, stages_json = excluded.stages_json, by_type_json = excluded.by_type_json`
    ).run(orgSlug, isActive, JSON.stringify(allowedTargets), JSON.stringify(stages), JSON.stringify(byType));

    recordAudit(String(req.authUser!.slug), String(req.authUser!.full_name), null, 'UPDATE_WORKFLOW', 'ApprovalWorkflow', orgSlug, `Memperbarui alur (${stages.length} tahap)`);
    res.json({
      orgId: orgSlug, orgName: org.name, category: org.category, isActive: Boolean(isActive), configured: stages.length > 0,
      allowedTargets, chain: stages.flatMap((s) => s.approvers || []), stages, byType,
    });
  });

  app.delete('/api/workflows/:orgSlug/?', authMiddleware, adminOnly, (req: AuthedRequest, res) => {
    const orgSlug = String(req.params.orgSlug);
    db.prepare('DELETE FROM workflow_configs WHERE org_slug = ?').run(orgSlug);
    recordAudit(String(req.authUser!.slug), String(req.authUser!.full_name), null, 'DELETE_WORKFLOW', 'ApprovalWorkflow', orgSlug, 'Menghapus alur persetujuan');
    res.status(204).end();
  });

  // Letters CRUD + Submit + Decide + Attachments + PDF
  app.get('/api/letters/?', authMiddleware, (req: AuthedRequest, res) => {
    const u = req.authUser!;
    const rows = db.prepare('SELECT * FROM letters ORDER BY updated_at DESC, rowid DESC').all() as Record<string, unknown>[];
    const visible = rows.filter((r) => canViewLetter(u, String(r.slug)));
    const orgFilter = String(req.query.org || '');
    const out = visible
      .filter((r) => (!orgFilter || r.org_slug === orgFilter))
      .map(serializeLetter);
    res.json(out);
  });

  app.get('/api/archives/?', authMiddleware, (req: AuthedRequest, res) => {
    const u = req.authUser!;
    const rows = db
      .prepare("SELECT * FROM letters WHERE status IN ('SELESAI', 'DITOLAK') ORDER BY completed_at DESC, updated_at DESC")
      .all() as Record<string, unknown>[];
    const visible = rows.filter((r) => canViewLetter(u, String(r.slug))).map(serializeLetter);
    res.json(visible);
  });

  app.post('/api/letters/?', authMiddleware, (req: AuthedRequest, res) => {
    const u = req.authUser!;
    const allowedOrgSlugs = getUserOrgSlugs(u);
    const targetOrgSlug = req.body?.orgId ? String(req.body.orgId) : (u.org_slug ? String(u.org_slug) : '');
    if (u.role !== 'kbom' || !targetOrgSlug || !allowedOrgSlugs.has(targetOrgSlug)) {
      res.status(403).json({ detail: 'Hanya Sekretaris organisasi KBOM yang dapat membuat surat untuk organisasinya.' });
      return;
    }
    if (getUserKbomRoleForOrg(u, targetOrgSlug) !== 'sekretaris') {
      res.status(403).json({ detail: 'Hanya Sekretaris organisasi KBOM yang dapat membuat surat.' });
      return;
    }
    const typeId = String(req.body?.typeId || '');
    const subject = String(req.body?.subject || '').trim();
    if (!typeId || !subject) {
      res.status(400).json({ detail: 'Jenis surat dan perihal wajib diisi.' });
      return;
    }
    const slug = `L-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO letters (slug, org_slug, template_slug, created_by_slug, target_official_slug, ketupel_user_slug, supersedes_slug, subject, status, form_data_json, rendered_body, extra_body, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?, ?, ?)`
    ).run(
      slug, targetOrgSlug, typeId, String(u.slug),
      req.body?.targetId || null, req.body?.ketupelUserId || null, req.body?.supersedesId || null,
      subject, JSON.stringify(req.body?.data || {}), String(req.body?.renderedBody || ''), String(req.body?.extraBody || ''), nowIso, nowIso
    );
    recordAudit(String(u.slug), String(u.full_name), slug, 'CREATE_DRAFT', 'Letter', slug, `Draft surat dibuat: ${subject}`, {}, getClientIp(req));
    if (req.body?.submit) {
      try {
        submitLetterWithSnapshot(slug, u, getClientIp(req));
      } catch (err) {
        db.prepare('DELETE FROM letters WHERE slug = ?').run(slug);
        res.status(400).json({ detail: err instanceof Error ? err.message : 'Gagal mengajukan surat.' });
        return;
      }
    }
    const created = db.prepare('SELECT * FROM letters WHERE slug = ?').get(slug) as Record<string, unknown>;
    res.status(201).json(serializeLetter(created));
  });

  app.get('/api/letters/:slug/?', authMiddleware, (req: AuthedRequest, res) => {
    const slug = String(req.params.slug);
    if (!canViewLetter(req.authUser!, slug)) {
      res.status(403).json({ detail: 'Anda tidak memiliki akses untuk melihat surat ini.' });
      return;
    }
    const ltr = db.prepare('SELECT * FROM letters WHERE slug = ?').get(slug) as Record<string, unknown> | undefined;
    if (!ltr) {
      res.status(404).json({ detail: 'Surat tidak ditemukan.' });
      return;
    }
    res.json(serializeLetter(ltr));
  });

  app.patch('/api/letters/:slug/?', authMiddleware, (req: AuthedRequest, res) => {
    const u = req.authUser!;
    const slug = String(req.params.slug);
    const ltr = db.prepare('SELECT * FROM letters WHERE slug = ?').get(slug) as Record<string, unknown> | undefined;
    if (!ltr) {
      res.status(404).json({ detail: 'Surat tidak ditemukan.' });
      return;
    }
    if (u.role !== 'kbom' || !getUserOrgSlugs(u).has(String(ltr.org_slug)) || getUserKbomRoleForOrg(u, String(ltr.org_slug)) !== 'sekretaris') {
      res.status(403).json({ detail: 'Hanya Sekretaris organisasi pengaju yang dapat mengubah surat.' });
      return;
    }
    if (!['DRAFT', 'REVISI'].includes(String(ltr.status))) {
      res.status(400).json({ detail: `Surat berstatus ${ltr.status} tidak dapat diubah.` });
      return;
    }
    const nowIso = new Date().toISOString();
    db.prepare(
      'UPDATE letters SET subject = ?, target_official_slug = ?, ketupel_user_slug = ?, form_data_json = ?, rendered_body = ?, extra_body = ?, updated_at = ? WHERE slug = ?'
    ).run(
      req.body?.subject ? String(req.body.subject).trim() : String(ltr.subject),
      req.body?.targetId !== undefined ? req.body.targetId : ltr.target_official_slug,
      req.body?.ketupelUserId !== undefined ? req.body.ketupelUserId : ltr.ketupel_user_slug,
      req.body?.data ? JSON.stringify(req.body.data) : String(ltr.form_data_json),
      req.body?.renderedBody !== undefined ? String(req.body.renderedBody) : String(ltr.rendered_body),
      req.body?.extraBody !== undefined ? String(req.body.extraBody) : String(ltr.extra_body),
      nowIso,
      slug
    );
    recordAudit(String(u.slug), String(u.full_name), slug, 'UPDATE_DRAFT', 'Letter', slug, `Memperbarui draft/revisi: ${req.body?.subject || ltr.subject}`, {}, getClientIp(req));
    const updated = db.prepare('SELECT * FROM letters WHERE slug = ?').get(slug) as Record<string, unknown>;
    res.json(serializeLetter(updated));
  });

  app.post('/api/letters/:slug/submit/?', authMiddleware, (req: AuthedRequest, res) => {
    const u = req.authUser!;
    const slug = String(req.params.slug);
    const ltr = db.prepare('SELECT * FROM letters WHERE slug = ?').get(slug) as Record<string, unknown> | undefined;
    if (!ltr) {
      res.status(404).json({ detail: 'Surat tidak ditemukan.' });
      return;
    }
    if (u.role !== 'kbom' || !getUserOrgSlugs(u).has(String(ltr.org_slug)) || getUserKbomRoleForOrg(u, String(ltr.org_slug)) !== 'sekretaris') {
      res.status(403).json({ detail: 'Tidak berwenang mengajukan surat ini.' });
      return;
    }
    if (!['DRAFT', 'REVISI'].includes(String(ltr.status))) {
      res.status(400).json({ detail: `Surat berstatus ${ltr.status} tidak dapat diajukan.` });
      return;
    }
    try {
      submitLetterWithSnapshot(slug, u, getClientIp(req));
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : 'Gagal mengajukan surat.' });
      return;
    }
    const updated = db.prepare('SELECT * FROM letters WHERE slug = ?').get(slug) as Record<string, unknown>;
    res.json(serializeLetter(updated));
  });

  app.post('/api/letters/:slug/decide/?', authMiddleware, (req: AuthedRequest, res) => {
    const u = req.authUser!;
    if (u.role === 'admin') {
      res.status(403).json({ detail: 'Administrator dilarang memanipulasi keputusan persetujuan pejabat.' });
      return;
    }
    const slug = String(req.params.slug);
    const ltr = db.prepare('SELECT * FROM letters WHERE slug = ?').get(slug) as Record<string, unknown> | undefined;
    if (!ltr) {
      res.status(404).json({ detail: 'Surat tidak ditemukan.' });
      return;
    }
    if (!['DIAJUKAN', 'MENUNGGU_PERSETUJUAN', 'ON_PROGRESS'].includes(String(ltr.status))) {
      res.status(400).json({ detail: `Surat berstatus ${ltr.status} tidak menerima keputusan.` });
      return;
    }
    const decision = String(req.body?.decision || '').toLowerCase();
    const note = String(req.body?.note || '').trim();
    const rejectCat = String(req.body?.rejectCategory || 'lainnya');
    if (!['setuju', 'revisi', 'tolak'].includes(decision)) {
      res.status(400).json({ detail: 'Pilihan keputusan tidak valid.' });
      return;
    }
    if ((decision === 'revisi' || decision === 'tolak') && !note) {
      res.status(400).json({ detail: 'Catatan alasan wajib diisi untuk Revisi atau Penolakan.' });
      return;
    }

    let slotTitle = '';
    try {
      withImmediateTransaction(() => {
        const freshLtr = db.prepare('SELECT * FROM letters WHERE slug = ?').get(slug) as Record<string, unknown>;
        if (!['DIAJUKAN', 'MENUNGGU_PERSETUJUAN', 'ON_PROGRESS'].includes(String(freshLtr.status))) {
          throw new Error(`Surat berstatus ${freshLtr.status} tidak menerima keputusan.`);
        }
        const activeStep = db.prepare("SELECT * FROM approval_steps WHERE letter_slug = ? AND status = 'ACTIVE' ORDER BY step_order LIMIT 1").get(slug) as Record<string, unknown> | undefined;
        if (!activeStep) {
          throw new Error('Tidak ada tahap aktif pada surat ini.');
        }
        const slot = db
          .prepare('SELECT * FROM approval_decisions WHERE step_id = ? AND (official_slug = ? OR kbom_user_slug = ?)')
          .get(Number(activeStep.id), u.official_slug ? String(u.official_slug) : '__none__', String(u.slug)) as Record<string, unknown> | undefined;
        if (!slot) {
          const err = new Error('Bukan giliran Anda menyetujui tahap ini.');
          (err as Error & { statusCode?: number }).statusCode = 403;
          throw err;
        }
        if (slot.decision !== null) {
          throw new Error('Anda sudah memberikan keputusan pada tahap ini.');
        }
        slotTitle = String(slot.signer_title || '');

        const nowIso = new Date().toISOString();
        db.prepare('UPDATE approval_decisions SET decision = ?, reject_category = ?, note = ?, decided_at = ? WHERE id = ?').run(
          decision, decision === 'setuju' ? '' : rejectCat, note, nowIso, Number(slot.id)
        );

        if (decision === 'tolak') {
          db.prepare("UPDATE approval_steps SET status = 'REJECTED', completed_at = ? WHERE id = ?").run(nowIso, Number(activeStep.id));
          db.prepare("UPDATE approval_qr_codes SET is_revoked = 1 WHERE decision_id IN (SELECT d.id FROM approval_decisions d JOIN approval_steps s ON s.id = d.step_id WHERE s.letter_slug = ?)").run(slug);
          db.prepare("UPDATE letters SET status = 'DITOLAK', reject_category = ?, completed_at = ?, updated_at = ? WHERE slug = ?").run(rejectCat, nowIso, nowIso, slug);
          db.prepare("UPDATE facility_bookings SET status = 'REJECTED', updated_at = ? WHERE letter_slug = ?").run(nowIso, slug);
          notifySecretaryOutcome(slug, String(freshLtr.org_slug), 'Surat Ditolak', `${freshLtr.subject} ditolak: ${note}`, 'riwayat', 'REJECTED');
        } else if (decision === 'revisi') {
          db.prepare("UPDATE approval_steps SET status = 'REVISED', completed_at = ? WHERE id = ?").run(nowIso, Number(activeStep.id));
          db.prepare("UPDATE letters SET status = 'REVISI', reject_category = ?, updated_at = ? WHERE slug = ?").run(rejectCat, nowIso, slug);
          notifySecretaryOutcome(slug, String(freshLtr.org_slug), 'Perlu Revisi', `${freshLtr.subject} dikembalikan untuk revisi: ${note}`, 'draft', 'REVISION_REQUESTED');
        } else {
          const prevQr = db
            .prepare(
              `SELECT q.signer_name, q.signer_title FROM approval_qr_codes q
               JOIN approval_decisions d ON d.id = q.decision_id
               JOIN approval_steps s ON s.id = d.step_id
               WHERE s.letter_slug = ? ORDER BY q.id DESC LIMIT 1`
            )
            .get(slug) as { signer_name: string; signer_title: string } | undefined;
          const offNip = u.official_slug
            ? (db.prepare('SELECT nip FROM campus_officials WHERE slug = ?').get(String(u.official_slug)) as { nip: string } | undefined)?.nip || ''
            : '';
          const orderNum = Number(activeStep.step_order);
          const sigCode = `SG-${slug}-${orderNum}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
          const afterText = prevQr ? `Disetujui setelah ${prevQr.signer_name} (${prevQr.signer_title})` : 'Tahap pertama (tidak ada pejabat pendahulu)';
          db.prepare(
            'INSERT INTO approval_qr_codes (decision_id, sig_code, signer_name, signer_title, signer_nip, approved_after_text, approval_order, hmac_signature, issued_at, is_revoked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)'
          ).run(Number(slot.id), sigCode, String(slot.signer_name), String(slot.signer_title), offNip, afterText, orderNum, computeQrHmac(`${sigCode}|${freshLtr.nomor}|${orderNum}`), nowIso);

          const remainingInStep = (db.prepare('SELECT COUNT(*) AS c FROM approval_decisions WHERE step_id = ? AND decision IS NULL').get(Number(activeStep.id)) as { c: number }).c;
          if (remainingInStep === 0) {
            db.prepare("UPDATE approval_steps SET status = 'APPROVED', completed_at = ? WHERE id = ?").run(nowIso, Number(activeStep.id));
            const nextStep = db.prepare("SELECT * FROM approval_steps WHERE letter_slug = ? AND status = 'WAITING' ORDER BY step_order LIMIT 1").get(slug) as Record<string, unknown> | undefined;
            if (nextStep) {
              db.prepare("UPDATE approval_steps SET status = 'ACTIVE', activated_at = ? WHERE id = ?").run(nowIso, Number(nextStep.id));
              db.prepare("UPDATE letters SET status = 'ON_PROGRESS', updated_at = ? WHERE slug = ?").run(nowIso, slug);
              notifyActiveStage(slug, Number(nextStep.id), `STAGE_${nextStep.step_order}`);
            } else {
              const fdata = JSON.parse(String(freshLtr.form_data_json || '{}')) as Record<string, string>;
              const startDate = fdata['Tanggal mulai'] || fdata['Tanggal'] || '';
              const endDate = fdata['Tanggal selesai'] || startDate;
              const startTime = fdata['Waktu mulai'] || '08.00';
              const endTime = fdata['Waktu selesai'] || '17.00';
              const place = fdata['Tempat / Fasilitas'] === '__other'
                ? fdata['Tempat (Luar Kampus)'] || 'Luar Kampus'
                : fdata['Tempat / Fasilitas'] || '';

              if (place && fdata['Tempat / Fasilitas'] !== '__other' && startDate) {
                const facRow = db.prepare('SELECT id, name FROM facilities WHERE LOWER(name) = LOWER(?)').get(place) as { id: number; name: string } | undefined;
                if (facRow) {
                  const conflicts = findFacilityConflicts(facRow.name, startDate, endDate, startTime, endTime, slug);
                  if (conflicts.length > 0) {
                    const c = conflicts[0];
                    throw new Error(
                      `Tidak dapat menyelesaikan persetujuan: fasilitas '${facRow.name}' bentrok dengan agenda terkonfirmasi milik ${c.orgName} (${c.startDate} ${c.startTime}-${c.endTime}).`
                    );
                  }
                  db.prepare(
                    `INSERT INTO facility_bookings (facility_id, facility_name, letter_slug, org_slug, start_date, end_date, start_time, end_time, status, created_at, updated_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'APPROVED', ?, ?)
                     ON CONFLICT(letter_slug, facility_name) DO UPDATE SET start_date = excluded.start_date, end_date = excluded.end_date, start_time = excluded.start_time, end_time = excluded.end_time, status = 'APPROVED', updated_at = excluded.updated_at`
                  ).run(facRow.id, facRow.name, slug, String(freshLtr.org_slug), startDate, endDate || startDate, startTime, endTime, nowIso, nowIso);
                }
              }

              const finalToken = `KM-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
              db.prepare('INSERT OR REPLACE INTO final_verifications (letter_slug, token, hmac_signature, issued_at, is_valid) VALUES (?, ?, ?, ?, 1)').run(
                slug, finalToken, computeQrHmac(`${finalToken}|${freshLtr.nomor}`), nowIso
              );
              db.prepare("UPDATE letters SET status = 'SELESAI', completed_at = ?, updated_at = ? WHERE slug = ?").run(nowIso, nowIso, slug);
              if (startDate) {
                db.prepare('INSERT INTO calendar_events (letter_slug, org_slug, title, start_date, end_date, start_time, end_time, place, event_type, approved) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)').run(
                  slug, String(freshLtr.org_slug), fdata['Nama acara'] || String(freshLtr.subject),
                  startDate, endDate || startDate, startTime, endTime, place, 'b'
                );
              }
              notifySecretaryOutcome(slug, String(freshLtr.org_slug), 'Surat Disetujui Penuh', `${freshLtr.subject} telah disetujui seluruh pejabat. Token verifikasi: ${finalToken}`, 'arsip', 'FINAL_APPROVED');
            }
          } else {
            db.prepare("UPDATE letters SET status = 'ON_PROGRESS', updated_at = ? WHERE slug = ?").run(nowIso, slug);
          }
        }

        recordAudit(
          String(u.slug),
          String(u.full_name),
          slug,
          `DECIDE_${decision.toUpperCase()}`,
          'Letter',
          slug,
          note || 'Disetujui',
          { signerTitle: slotTitle, rejectCategory: decision === 'setuju' ? '' : rejectCat },
          getClientIp(req)
        );
      });
    } catch (err) {
      const e = err as Error & { statusCode?: number };
      res.status(e.statusCode || 400).json({ detail: e.message || 'Gagal memproses keputusan.' });
      return;
    }

    const updated = db.prepare('SELECT * FROM letters WHERE slug = ?').get(slug) as Record<string, unknown>;
    res.json(serializeLetter(updated));
  });

  app.post('/api/letters/:slug/remind/?', authMiddleware, (req: AuthedRequest, res) => {
    const slug = String(req.params.slug);
    if (!canViewLetter(req.authUser!, slug)) {
      res.status(403).json({ detail: 'Tidak berwenang.' });
      return;
    }
    const activeStep = db.prepare("SELECT * FROM approval_steps WHERE letter_slug = ? AND status = 'ACTIVE' LIMIT 1").get(slug) as Record<string, unknown> | undefined;
    if (!activeStep) {
      res.status(400).json({ detail: 'Tidak ada tahap aktif.' });
      return;
    }
    const bucket = Math.floor(Date.now() / 600000);
    notifyActiveStage(slug, Number(activeStep.id), `REMIND_${bucket}`);
    res.json({ detail: 'Pengingat email & notifikasi dikirim ke pejabat tahap aktif saat ini.' });
  });

  app.post('/api/letters/:slug/attachments/?', authMiddleware, (req: AuthedRequest, res) => {
    const u = req.authUser!;
    const slug = String(req.params.slug);
    const ltr = db.prepare('SELECT * FROM letters WHERE slug = ?').get(slug) as Record<string, unknown> | undefined;
    if (!ltr || u.role !== 'kbom' || !getUserOrgSlugs(u).has(String(ltr.org_slug))) {
      res.status(403).json({ detail: 'Tidak berwenang mengunggah lampiran.' });
      return;
    }
    const nowIso = new Date().toISOString();
    if ((req.headers['content-type'] || '').includes('multipart/form-data')) {
      const { fields, files } = parseMultipart(req);
      const upload = files.file;
      if (!upload) {
        res.status(400).json({ detail: 'File lampiran wajib disertakan.' });
        return;
      }
      const ext = (upload.filename.split('.').pop() || '').toLowerCase();
      if (!ALLOWED_ATT_EXTS.has(ext)) {
        res.status(400).json({ detail: `Ekstensi .${ext} tidak diizinkan. Format valid: PDF, DOC/X, XLS/X, PPT/X, JPG, PNG.` });
        return;
      }
      if (upload.data.length > 10 * 1024 * 1024) {
        res.status(400).json({ detail: 'Ukuran file maksimal 10 MB.' });
        return;
      }
      const safeName = `${slug}_${Date.now()}_${upload.filename.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      fs.writeFileSync(path.join(UPLOAD_DIR, safeName), upload.data);
      const r = db.prepare(
        'INSERT INTO letter_attachments (letter_slug, title, kind, file_name, stored_path, mime_type, file_size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(slug, fields.title || upload.filename, 'file', upload.filename, safeName, upload.contentType, upload.data.length, nowIso);
      const id = Number(r.lastInsertRowid);
      res.status(201).json({ id, title: fields.title || upload.filename, kind: 'file', file_name: upload.filename, mime_type: upload.contentType, file_size: upload.data.length, text_content: '', table_data: {}, downloadUrl: `/api/letters/${slug}/attachments/${id}/download/`, created_at: nowIso });
      return;
    }

    const r = db.prepare(
      'INSERT INTO letter_attachments (letter_slug, title, kind, text_content, table_data_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(slug, String(req.body?.title || 'Lampiran'), String(req.body?.kind || 'text'), String(req.body?.text_content || ''), JSON.stringify(req.body?.table_data || {}), nowIso);
    const id = Number(r.lastInsertRowid);
    res.status(201).json({ id, title: req.body?.title || 'Lampiran', kind: req.body?.kind || 'text', file_name: '', mime_type: '', file_size: 0, text_content: req.body?.text_content || '', table_data: req.body?.table_data || {}, downloadUrl: null, created_at: nowIso });
  });

  app.get('/api/letters/:slug/attachments/:attId/download/?', authMiddleware, (req: AuthedRequest, res) => {
    const slug = String(req.params.slug);
    if (!canViewLetter(req.authUser!, slug)) {
      res.status(403).json({ detail: 'Tidak berwenang mengunduh lampiran.' });
      return;
    }
    const att = db.prepare('SELECT * FROM letter_attachments WHERE id = ? AND letter_slug = ?').get(Number(req.params.attId), slug) as Record<string, unknown> | undefined;
    if (!att || !att.stored_path) {
      res.status(404).json({ detail: 'Lampiran biner tidak ditemukan.' });
      return;
    }
    const fullPath = path.resolve(UPLOAD_DIR, path.basename(String(att.stored_path)));
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ detail: 'File tidak ditemukan di penyimpanan.' });
      return;
    }
    res.download(fullPath, String(att.file_name || 'lampiran'));
  });

  app.get('/api/letters/:slug/pdf/?', authMiddleware, (req: AuthedRequest, res) => {
    const slug = String(req.params.slug);
    if (!canViewLetter(req.authUser!, slug)) {
      res.status(403).json({ detail: 'Tidak berwenang mengunduh PDF.' });
      return;
    }
    const row = db.prepare('SELECT * FROM letters WHERE slug = ?').get(slug) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ detail: 'Surat tidak ditemukan.' });
      return;
    }
    const l = serializeLetter(row);
    const lines = [
      `Nomor Surat : ${l.nomor || '[Draft Belum Bernomor]'}`,
      `Organisasi  : ${l.orgName} (${l.orgCategory})`,
      `Jenis Surat : ${l.typeName}`,
      `Perihal     : ${l.subject}`,
      `Status      : ${l.status}`,
      l.verificationCode ? `Token QR    : ${l.verificationCode}` : '',
      '',
      'Rincian Kegiatan:',
      ...Object.entries(l.data || {}).map(([k, v]) => `  - ${k}: ${v}`),
      '',
      'Rantai Persetujuan:',
      ...(l.steps || []).flatMap((st) =>
        st.approvers.map((ap) => `  [${st.order}] ${ap.title} (${ap.name}) -> ${ap.decision || 'MENUNGGU'} ${ap.sigCode ? `[${ap.sigCode}]` : ''}`)
      ),
    ].filter(Boolean);

    const pdf = buildSimplePdf(`KOMETA UNIVERSITAS BUDI LUHUR - ${l.orgName}`, lines);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="KOMETA-${(l.nomor || l.slug).replaceAll('/', '_')}.pdf"`);
    res.send(pdf);
  });

  // Notifications & Email Logs
  app.get('/api/notifications/?', authMiddleware, (req: AuthedRequest, res) => {
    const u = req.authUser!;
    let rows: Record<string, unknown>[];
    if (u.role === 'admin') {
      rows = db.prepare('SELECT * FROM notifications ORDER BY created_at DESC, id DESC').all() as Record<string, unknown>[];
    } else if (u.role === 'pejabat') {
      rows = db.prepare('SELECT * FROM notifications WHERE recipient_user_slug = ? OR recipient_official_slug = ? ORDER BY created_at DESC, id DESC').all(String(u.slug), String(u.official_slug || '')) as Record<string, unknown>[];
    } else {
      const orgSlugs = Array.from(getUserOrgSlugs(u));
      const placeholders = orgSlugs.map(() => '?').join(',');
      if (orgSlugs.length) {
        rows = db.prepare(`SELECT * FROM notifications WHERE recipient_user_slug = ? OR recipient_org_slug IN (${placeholders}) ORDER BY created_at DESC, id DESC`).all(String(u.slug), ...orgSlugs) as Record<string, unknown>[];
      } else {
        rows = db.prepare('SELECT * FROM notifications WHERE recipient_user_slug = ? ORDER BY created_at DESC, id DESC').all(String(u.slug)) as Record<string, unknown>[];
      }
    }
    res.json(rows.map((n) => ({
      id: n.id, title: n.title, message: n.message, channels: JSON.parse(String(n.channels_json || '["app"]')),
      route_target: n.route_target, letterId: n.letter_slug || null, read: Boolean(n.is_read), at: n.created_at,
    })));
  });

  app.post('/api/notifications/read-all/?', authMiddleware, (req: AuthedRequest, res) => {
    const u = req.authUser!;
    if (u.role === 'admin') {
      db.prepare('UPDATE notifications SET is_read = 1').run();
    } else {
      const orgSlugs = Array.from(getUserOrgSlugs(u));
      const placeholders = orgSlugs.map(() => '?').join(',');
      if (orgSlugs.length) {
        db.prepare(`UPDATE notifications SET is_read = 1 WHERE recipient_user_slug = ? OR recipient_official_slug = ? OR recipient_org_slug IN (${placeholders})`).run(
          String(u.slug), String(u.official_slug || ''), ...orgSlugs
        );
      } else {
        db.prepare('UPDATE notifications SET is_read = 1 WHERE recipient_user_slug = ? OR recipient_official_slug = ?').run(
          String(u.slug), String(u.official_slug || '')
        );
      }
    }
    res.json({ detail: 'Semua notifikasi ditandai sudah dibaca.' });
  });

  app.post('/api/notifications/:id/read/?', authMiddleware, (req, res) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(Number(req.params.id));
    res.json({ detail: 'Ditandai sudah dibaca.' });
  });

  app.get('/api/email-logs/?', authMiddleware, adminOnly, (_req, res) => {
    const rows = db
      .prepare('SELECT e.*, l.nomor FROM email_logs e LEFT JOIN letters l ON l.slug = e.letter_slug ORDER BY e.created_at DESC, e.id DESC')
      .all()
      .map((e: Record<string, unknown>) => ({
        id: e.id, idempotency_key: e.idempotency_key, letterId: e.letter_slug || null, nomor: e.nomor || null,
        recipient_email: e.recipient_email, event_type: e.event_type, subject: e.subject,
        status: e.status, retry_count: e.retry_count, error_message: e.error_message, sent_at: e.sent_at, created_at: e.created_at,
      }));
    res.json(rows);
  });

  app.post('/api/email-logs/:id/retry/?', authMiddleware, adminOnly, (req, res) => {
    const nowIso = new Date().toISOString();
    db.prepare("UPDATE email_logs SET status = 'SENT', retry_count = retry_count + 1, error_message = '', sent_at = ? WHERE id = ?").run(nowIso, Number(req.params.id));
    const e = db.prepare('SELECT e.*, l.nomor FROM email_logs e LEFT JOIN letters l ON l.slug = e.letter_slug WHERE e.id = ?').get(Number(req.params.id)) as Record<string, unknown>;
    res.json({
      id: e.id, idempotency_key: e.idempotency_key, letterId: e.letter_slug || null, nomor: e.nomor || null,
      recipient_email: e.recipient_email, event_type: e.event_type, subject: e.subject,
      status: e.status, retry_count: e.retry_count, error_message: e.error_message, sent_at: e.sent_at, created_at: e.created_at,
    });
  });

  // Facilities & Calendar
  app.get('/api/facilities/?', authMiddleware, (req, res) => {
    const includeAll = req.query.all === 'true';
    const sql = includeAll ? 'SELECT * FROM facilities ORDER BY id' : 'SELECT * FROM facilities WHERE is_active = 1 ORDER BY id';
    const rows = db.prepare(sql).all().map((f: Record<string, unknown>) => ({
      id: f.id, name: f.name, code: f.code, is_active: Boolean(f.is_active),
    }));
    res.json(rows);
  });

  app.post('/api/facilities/?', authMiddleware, adminOnly, (req: AuthedRequest, res) => {
    const name = String(req.body?.name || '').trim();
    const code = String(req.body?.code || '').trim().toUpperCase();
    if (!name) {
      res.status(400).json({ detail: 'Nama fasilitas wajib diisi.' });
      return;
    }
    try {
      const r = db.prepare('INSERT INTO facilities (name, code, is_active) VALUES (?, ?, 1)').run(name, code);
      const id = Number(r.lastInsertRowid);
      recordAudit(String(req.authUser!.slug), String(req.authUser!.full_name), null, 'CREATE_FACILITY', 'Facility', String(id), `Menambah fasilitas ${name}`);
      res.status(201).json({ id, name, code, is_active: true });
    } catch {
      res.status(400).json({ detail: 'Fasilitas sudah terdaftar.' });
    }
  });

  app.patch('/api/facilities/:id/?', authMiddleware, adminOnly, (req: AuthedRequest, res) => {
    const f = db.prepare('SELECT * FROM facilities WHERE id = ?').get(Number(req.params.id)) as Record<string, unknown> | undefined;
    if (!f) {
      res.status(404).json({ detail: 'Fasilitas tidak ditemukan.' });
      return;
    }
    const name = req.body?.name ? String(req.body.name).trim() : String(f.name);
    const code = req.body?.code !== undefined ? String(req.body.code).trim().toUpperCase() : String(f.code);
    const isActive = typeof req.body?.is_active === 'boolean' ? (req.body.is_active ? 1 : 0) : Number(f.is_active);
    db.prepare('UPDATE facilities SET name = ?, code = ?, is_active = ? WHERE id = ?').run(name, code, isActive, Number(f.id));
    recordAudit(String(req.authUser!.slug), String(req.authUser!.full_name), null, 'UPDATE_FACILITY', 'Facility', String(f.id), `Memperbarui fasilitas ${name}`);
    res.json({ id: Number(f.id), name, code, is_active: Boolean(isActive) });
  });

  app.delete('/api/facilities/:id/?', authMiddleware, adminOnly, (req: AuthedRequest, res) => {
    const f = db.prepare('SELECT * FROM facilities WHERE id = ?').get(Number(req.params.id)) as Record<string, unknown> | undefined;
    if (!f) {
      res.status(404).json({ detail: 'Fasilitas tidak ditemukan.' });
      return;
    }
    const used = (db.prepare('SELECT COUNT(*) AS c FROM calendar_events WHERE place = ?').get(String(f.name)) as { c: number }).c;
    if (used > 0) {
      res.status(400).json({ detail: 'Fasilitas memiliki riwayat jadwal peminjaman. Nonaktifkan fasilitas sebagai gantinya.' });
      return;
    }
    db.prepare('DELETE FROM facilities WHERE id = ?').run(Number(f.id));
    recordAudit(String(req.authUser!.slug), String(req.authUser!.full_name), null, 'DELETE_FACILITY', 'Facility', String(f.id), `Menghapus fasilitas ${f.name}`);
    res.status(204).end();
  });

  app.get('/api/calendar/events/?', authMiddleware, (_req, res) => {
    const rows = db.prepare('SELECT * FROM calendar_events WHERE approved = 1 ORDER BY start_date').all().map((c: Record<string, unknown>) => ({
      id: c.id, title: c.title, date: c.start_date, endDate: c.end_date, startTime: c.start_time, endTime: c.end_time,
      place: c.place, type: c.event_type, approved: Boolean(c.approved), letterId: c.letter_slug || null, orgId: c.org_slug || null,
    }));
    res.json(rows);
  });

  app.get('/api/facility-bookings/?', authMiddleware, (req, res) => {
    const statusFilter = String(req.query.status || '').toUpperCase();
    const facilityFilter = String(req.query.facility || '').trim();
    const rows = db
      .prepare(
        `SELECT fb.*, o.name AS org_name, l.nomor AS letter_nomor, l.subject AS letter_subject
         FROM facility_bookings fb
         LEFT JOIN organizations o ON o.slug = fb.org_slug
         LEFT JOIN letters l ON l.slug = fb.letter_slug
         ORDER BY fb.start_date DESC, fb.id DESC`
      )
      .all() as Record<string, unknown>[];
    const out = rows
      .filter((r) => (!statusFilter || statusFilter === 'ALL' || String(r.status) === statusFilter))
      .filter((r) => (!facilityFilter || facilityFilter === 'all' || String(r.facility_name) === facilityFilter))
      .map((r) => ({
        id: Number(r.id),
        facilityId: r.facility_id != null ? Number(r.facility_id) : null,
        facilityName: String(r.facility_name),
        letterSlug: String(r.letter_slug),
        letterNomor: r.letter_nomor ? String(r.letter_nomor) : null,
        letterSubject: String(r.letter_subject || ''),
        orgSlug: String(r.org_slug),
        orgName: String(r.org_name || r.org_slug),
        startDate: String(r.start_date),
        endDate: String(r.end_date),
        startTime: String(r.start_time),
        endTime: String(r.end_time),
        status: String(r.status),
      }));
    res.json(out);
  });

  app.get('/api/facilities/check-conflict/?', authMiddleware, (req, res) => {
    const facility = String(req.query.facility || '').trim();
    const startDate = String(req.query.start_date || '').trim();
    const endDate = String(req.query.end_date || startDate).trim();
    const startTime = String(req.query.start_time || '08.00').trim();
    const endTime = String(req.query.end_time || '17.00').trim();
    const excludeLetter = String(req.query.exclude_letter || '').trim();
    const conflicts = findFacilityConflicts(facility, startDate, endDate, startTime, endTime, excludeLetter);
    res.json({ hasConflict: conflicts.length > 0, conflicts });
  });

  // Global Immutable Audit Log (Admin Read-Only)
  app.get('/api/audit-logs/?', authMiddleware, adminOnly, (req, res) => {
    const action = String(req.query.action || '').trim();
    const entityType = String(req.query.entity_type || '').trim();
    const actor = String(req.query.actor || '').trim();
    const q = String(req.query.q || '').trim().toLowerCase();
    const limit = Math.min(500, Math.max(10, Number(req.query.limit || 200)));

    const rows = db
      .prepare(
        `SELECT a.*, u.email AS actor_email, u.role AS actor_role, l.nomor AS letter_nomor, l.subject AS letter_subject
         FROM audit_logs a
         LEFT JOIN users u ON u.slug = a.actor_slug
         LEFT JOIN letters l ON l.slug = a.letter_slug
         ORDER BY a.created_at DESC, a.id DESC
         LIMIT ?`
      )
      .all(limit) as Record<string, unknown>[];

    const filtered = rows.filter((r) => {
      if (action && String(r.action) !== action) return false;
      if (entityType && String(r.entity_type) !== entityType) return false;
      if (actor && String(r.actor_slug || '') !== actor) return false;
      if (q) {
        const hay = `${r.actor_name} ${r.actor_email || ''} ${r.action} ${r.entity_type} ${r.entity_id} ${r.note} ${r.letter_nomor || ''} ${r.letter_subject || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    res.json(
      filtered.map((r) => ({
        id: Number(r.id),
        actorSlug: r.actor_slug ? String(r.actor_slug) : null,
        actorName: String(r.actor_name || 'System'),
        actorEmail: r.actor_email ? String(r.actor_email) : null,
        actorRole: r.actor_role ? String(r.actor_role) : null,
        action: String(r.action),
        entityType: String(r.entity_type),
        entityId: String(r.entity_id),
        letterSlug: r.letter_slug ? String(r.letter_slug) : null,
        letterNomor: r.letter_nomor ? String(r.letter_nomor) : null,
        letterSubject: r.letter_subject ? String(r.letter_subject) : null,
        note: String(r.note || ''),
        ipAddress: String(r.ip_address || ''),
        status: String(r.status || 'SUCCESS') === 'FAILED' ? 'FAILED' : 'SUCCESS',
        metadata: JSON.parse(String(r.metadata_json || '{}')),
        createdAt: String(r.created_at),
      }))
    );
  });

  app.all('/api/audit-logs/?', authMiddleware, (_req, res) => {
    res.status(405).json({ detail: 'AuditLog bersifat immutable (hanya baca).' });
  });

  // Analytics
  function computeAnalytics(u: Record<string, unknown>, period: string, orgSlug: string, category = 'all') {
    const allRows = db.prepare('SELECT * FROM letters').all() as Record<string, unknown>[];
    const orgCatLookup = new Map<string, string>();
    for (const o of db.prepare('SELECT slug, category FROM organizations').all() as { slug: string; category: string }[]) {
      orgCatLookup.set(o.slug, o.category);
    }

    let scoped = allRows.filter((r) => canViewLetter(u, String(r.slug)));
    if (u.role === 'admin' && orgSlug && orgSlug !== 'all') {
      scoped = scoped.filter((r) => r.org_slug === orgSlug);
    }
    if (category && category !== 'all') {
      scoped = scoped.filter((r) => (orgCatLookup.get(String(r.org_slug)) || '') === category);
    }
    const now = Date.now();
    if (period === '30') scoped = scoped.filter((r) => now - new Date(String(r.created_at)).getTime() <= 30 * 86400000);
    else if (period === '90') scoped = scoped.filter((r) => now - new Date(String(r.created_at)).getTime() <= 90 * 86400000);
    else if (period === 'year') scoped = scoped.filter((r) => new Date(String(r.created_at)).getFullYear() === new Date().getFullYear());

    const letters = scoped.map(serializeLetter);
    const total = letters.length;
    const selesai = letters.filter((l) => l.status === 'SELESAI').length;
    const ditolak = letters.filter((l) => l.status === 'DITOLAK').length;
    const revisi = letters.filter((l) => l.status === 'REVISI').length;
    const draft = letters.filter((l) => l.status === 'DRAFT').length;
    const inProgress = letters.filter((l) => ['DIAJUKAN', 'MENUNGGU_PERSETUJUAN', 'ON_PROGRESS'].includes(l.status)).length;
    const decided = selesai + ditolak;
    const successRate = decided ? Math.round((selesai / decided) * 1000) / 10 : 0;
    const rejectionRate = decided ? Math.round((ditolak / decided) * 1000) / 10 : 0;
    const totalRevisions = letters.reduce((acc, l) => acc + (l.revisionCount || 0), 0);

    const hrs: number[] = [];
    for (const l of letters) {
      if (l.status === 'SELESAI' && l.submitted_at && l.completed_at) {
        hrs.push((new Date(l.completed_at).getTime() - new Date(l.submitted_at).getTime()) / 3600000);
      }
    }
    const avgHours = hrs.length ? Math.round((hrs.reduce((a, b) => a + b, 0) / hrs.length) * 10) / 10 : 0;

    const monthsMap = new Map<string, { submitted: number; selesai: number; ditolak: number }>();
    const typeMap = new Map<string, number>();
    const rejMap = new Map<string, number>();
    const orgMap = new Map<string, { total: number; selesai: number; ditolak: number }>();
    const catMap = new Map<string, { total: number; selesai: number; ditolak: number; revisi: number }>([
      ['HIMA', { total: 0, selesai: 0, ditolak: 0, revisi: 0 }],
      ['BEM', { total: 0, selesai: 0, ditolak: 0, revisi: 0 }],
      ['UKM', { total: 0, selesai: 0, ditolak: 0, revisi: 0 }],
      ['Komunitas', { total: 0, selesai: 0, ditolak: 0, revisi: 0 }],
    ]);
    const waitMap = new Map<string, number[]>();

    for (const l of letters) {
      const ym = String(l.created_at).slice(0, 7);
      const m = monthsMap.get(ym) || { submitted: 0, selesai: 0, ditolak: 0 };
      m.submitted += 1;
      if (l.status === 'SELESAI') m.selesai += 1;
      if (l.status === 'DITOLAK') m.ditolak += 1;
      monthsMap.set(ym, m);

      typeMap.set(l.typeName, (typeMap.get(l.typeName) || 0) + 1);
      if (l.status === 'DITOLAK' || (l.status === 'REVISI' && l.reject_category)) {
        const cat = l.reject_category || 'lainnya';
        rejMap.set(cat, (rejMap.get(cat) || 0) + 1);
      }
      const og = orgMap.get(l.orgName) || { total: 0, selesai: 0, ditolak: 0 };
      og.total += 1;
      if (l.status === 'SELESAI') og.selesai += 1;
      if (l.status === 'DITOLAK') og.ditolak += 1;
      orgMap.set(l.orgName, og);

      const catEntry = catMap.get(l.orgCategory) || { total: 0, selesai: 0, ditolak: 0, revisi: 0 };
      catEntry.total += 1;
      if (l.status === 'SELESAI') catEntry.selesai += 1;
      if (l.status === 'DITOLAK') catEntry.ditolak += 1;
      if (l.status === 'REVISI') catEntry.revisi += 1;
      catMap.set(l.orgCategory, catEntry);

      for (const st of l.steps) {
        if (st.activatedAt) {
          const endT = st.completedAt ? new Date(st.completedAt).getTime() : now;
          const diffH = Math.max(0.5, (endT - new Date(st.activatedAt).getTime()) / 3600000);
          for (const ap of st.approvers) {
            const arr = waitMap.get(ap.title) || [];
            arr.push(diffH);
            waitMap.set(ap.title, arr);
          }
        }
      }
    }

    const facEvents = db.prepare('SELECT place FROM calendar_events WHERE approved = 1').all() as { place: string }[];
    const facMap = new Map<string, number>();
    for (const fe of facEvents) {
      if (fe.place) facMap.set(fe.place, (facMap.get(fe.place) || 0) + 1);
    }

    let needAction = 0;
    if (u.role === 'pejabat' && u.official_slug) {
      needAction = (
        db.prepare(
          `SELECT COUNT(*) AS c FROM approval_decisions d
           JOIN approval_steps s ON s.id = d.step_id
           WHERE d.official_slug = ? AND d.decision IS NULL AND s.status = 'ACTIVE'`
        ).get(String(u.official_slug)) as { c: number }
      ).c;
    } else if (u.role === 'kbom') {
      if (u.kbom_role === 'ketua' || u.kbom_role === 'ketupel') {
        needAction = (
          db.prepare(
            `SELECT COUNT(*) AS c FROM approval_decisions d
             JOIN approval_steps s ON s.id = d.step_id
             WHERE d.kbom_user_slug = ? AND d.decision IS NULL AND s.status = 'ACTIVE'`
          ).get(String(u.slug)) as { c: number }
        ).c;
      } else {
        needAction = letters.filter((l) => l.status === 'REVISI').length;
      }
    }

    return {
      generatedAt: new Date().toISOString(),
      period,
      scopeOrg: orgSlug,
      scopeCategory: category,
      kpi: { total, selesai, ditolak, revisi, draft, inProgress, needAction, successRate, rejectionRate, totalRevisions, avgHours },
      monthlySeries: Array.from(monthsMap.entries()).sort(([a], [b]) => a.localeCompare(b)).map(([month, v]) => ({ month, ...v })),
      byType: Array.from(typeMap.entries()).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
      byCategory: Array.from(catMap.entries()).map(([cat, v]) => ({ category: cat, ...v })),
      rejectBreakdown: Array.from(rejMap.entries()).sort((a, b) => b[1] - a[1]).map(([category, count]) => ({ category, count })),
      bottlenecks: Array.from(waitMap.entries()).map(([role, arr]) => ({
        role, avgHours: Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10, samples: arr.length,
      })).sort((a, b) => b.avgHours - a.avgHours),
      byOrg: Array.from(orgMap.entries()).sort((a, b) => b[1].total - a[1].total).map(([org, v]) => ({ org, ...v })),
      facilities: Array.from(facMap.entries()).sort((a, b) => b[1] - a[1]).map(([facility, bookings]) => ({ facility, bookings })),
    };
  }

  app.get('/api/analytics/overview/?', authMiddleware, (req: AuthedRequest, res) => {
    const period = String(req.query.period || 'all');
    const orgSlug = String(req.query.org || 'all');
    const category = String(req.query.category || 'all');
    res.json(computeAnalytics(req.authUser!, period, orgSlug, category));
  });

  app.get('/api/analytics/export/pdf/?', authMiddleware, (req: AuthedRequest, res) => {
    const period = String(req.query.period || 'all');
    const orgSlug = String(req.query.org || 'all');
    const category = String(req.query.category || 'all');
    const data = computeAnalytics(req.authUser!, period, orgSlug, category);
    const lines = [
      `Dibuat: ${data.generatedAt.slice(0, 19)} | Periode: ${period} | Org: ${orgSlug} | Kategori: ${category}`,
      '',
      `Total Surat: ${data.kpi.total} | Selesai: ${data.kpi.selesai} | Proses: ${data.kpi.inProgress} | Ditolak: ${data.kpi.ditolak}`,
      `Tingkat Persetujuan: ${data.kpi.successRate}% | Penolakan: ${data.kpi.rejectionRate}% | Revisi: ${data.kpi.totalRevisions} | Rata-rata: ${data.kpi.avgHours} jam`,
      '',
      'Statistik Kategori KBOM:',
      ...data.byCategory.map((c) => `  - ${c.category}: Total ${c.total} (${c.selesai} selesai, ${c.ditolak} ditolak)`),
      '',
      'Volume Jenis Surat:',
      ...data.byType.map((t) => `  - ${t.name}: ${t.count}`),
      '',
      'Statistik Organisasi:',
      ...data.byOrg.map((o) => `  - ${o.org}: Total ${o.total} (${o.selesai} selesai, ${o.ditolak} ditolak)`),
    ];
    const pdf = buildSimplePdf('LAPORAN ANALITIK KORESPONDENSI - KOMETA UBL', lines);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="KOMETA-Analytics-${period}-${orgSlug}-${category}.pdf"`);
    res.send(pdf);
  });

  app.get('/api/analytics/export/xlsx/?', authMiddleware, (req: AuthedRequest, res) => {
    const period = String(req.query.period || 'all');
    const orgSlug = String(req.query.org || 'all');
    const category = String(req.query.category || 'all');
    const data = computeAnalytics(req.authUser!, period, orgSlug, category);
    const wb = XLSX.utils.book_new();
    const ws1 = XLSX.utils.aoa_to_sheet([
      ['Laporan Analitik Korespondensi KOMETA Universitas Budi Luhur'],
      ['Dibuat', data.generatedAt.slice(0, 19)],
      ['Periode', period],
      ['Organisasi', orgSlug],
      ['Kategori KBOM', category],
      [],
      ['Metrik KPI', 'Nilai'],
      ...Object.entries(data.kpi).map(([k, v]) => [k, v]),
    ]);
    XLSX.utils.book_append_sheet(wb, ws1, 'Ringkasan KPI');
    const ws2 = XLSX.utils.aoa_to_sheet([
      ['Bulan', 'Diajukan', 'Selesai', 'Ditolak'],
      ...data.monthlySeries.map((m) => [m.month, m.submitted, m.selesai, m.ditolak]),
    ]);
    XLSX.utils.book_append_sheet(wb, ws2, 'Tren Bulanan');
    const ws3 = XLSX.utils.aoa_to_sheet([
      ['Organisasi', 'Total', 'Selesai', 'Ditolak'],
      ...data.byOrg.map((o) => [o.org, o.total, o.selesai, o.ditolak]),
    ]);
    XLSX.utils.book_append_sheet(wb, ws3, 'Statistik Organisasi');
    const ws4 = XLSX.utils.aoa_to_sheet([
      ['Kategori KBOM', 'Total', 'Selesai', 'Ditolak', 'Revisi'],
      ...data.byCategory.map((c) => [c.category, c.total, c.selesai, c.ditolak, c.revisi]),
    ]);
    XLSX.utils.book_append_sheet(wb, ws4, 'Statistik Kategori');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="KOMETA-Analytics-${period}-${orgSlug}-${category}.xlsx"`);
    res.send(buf);
  });

  // OpenAPI 3.0 Spec & Interactive API Docs
  const openApiSpec = {
    openapi: '3.0.3',
    info: {
      title: 'KOMETA API — Universitas Budi Luhur',
      version: '2.0.0',
      description: 'REST API Korespondensi, Alur Persetujuan Sequential/Parallel, Dual-Layer QR HMAC-SHA256, Kalender Peminjaman Fasilitas, Email Outbox, Audit Log Immutable, dan Analitik Eksekutif.',
    },
    servers: [{ url: '/api' }],
    paths: {
      '/health/': { get: { summary: 'Database & server health check', tags: ['System'] } },
      '/auth/bootstrap-status/': { get: { summary: 'Check if first-run admin setup is required', tags: ['Auth'] } },
      '/auth/bootstrap-admin/': { post: { summary: 'Create first Administrator account (one-time atomic)', tags: ['Auth'] } },
      '/auth/login/': { post: { summary: 'Authenticate and issue JWT access/refresh pair', tags: ['Auth'] } },
      '/auth/refresh/': { post: { summary: 'Refresh JWT access token', tags: ['Auth'] } },
      '/auth/me/': { get: { summary: 'Current user profile & memberships', tags: ['Auth'] } },
      '/users/': { get: { summary: 'List users (Admin)', tags: ['Admin'] }, post: { summary: 'Create user with multi-org memberships', tags: ['Admin'] } },
      '/organizations/': { get: { summary: 'List KBOM organizations', tags: ['Organizations'] }, post: { summary: 'Create KBOM organization', tags: ['Organizations'] } },
      '/workflows/': { get: { summary: 'List organization approval workflows', tags: ['Workflows'] } },
      '/workflows/{orgSlug}/': { put: { summary: 'Configure sequential/parallel stages & overrides', tags: ['Workflows'] } },
      '/letters/': { get: { summary: 'List visible letters', tags: ['Letters'] }, post: { summary: 'Create draft or submit letter', tags: ['Letters'] } },
      '/letters/{slug}/submit/': { post: { summary: 'Submit letter with atomic numbering & workflow snapshot', tags: ['Letters'] } },
      '/letters/{slug}/decide/': { post: { summary: 'Approve, request revision, or reject active step', tags: ['Approvals'] } },
      '/letters/{slug}/pdf/': { get: { summary: 'Download A4 official PDF', tags: ['Letters'] } },
      '/verify/{token}/': { get: { summary: 'Public HMAC-SHA256 QR verification (Final or Per-Approver)', tags: ['Verification'] } },
      '/facilities/check-conflict/': { get: { summary: 'Check schedule overlap against confirmed facility bookings', tags: ['Calendar'] } },
      '/facility-bookings/': { get: { summary: 'List facility booking statuses & history', tags: ['Calendar'] } },
      '/calendar/events/': { get: { summary: 'List approved campus calendar events', tags: ['Calendar'] } },
      '/audit-logs/': { get: { summary: 'Admin read-only immutable system audit trail', tags: ['Audit'] } },
      '/email-logs/': { get: { summary: 'Email outbox & delivery audit logs', tags: ['Notifications'] } },
      '/analytics/overview/': { get: { summary: 'Real-time analytics with period, org, and category filters', tags: ['Analytics'] } },
      '/analytics/export/pdf/': { get: { summary: 'Export analytics report as PDF', tags: ['Analytics'] } },
      '/analytics/export/xlsx/': { get: { summary: 'Export analytics workbook as Excel (.xlsx)', tags: ['Analytics'] } },
    },
  };

  app.get('/api/openapi.json', (_req, res) => res.json(openApiSpec));
  app.get('/api/schema/?', (_req, res) => res.json(openApiSpec));
  app.get('/api/docs/?', (_req, res) => {
    const rows = Object.entries(openApiSpec.paths)
      .flatMap(([p, methods]) =>
        Object.entries(methods).map(
          ([m, meta]) =>
            `<tr><td><code>${m.toUpperCase()}</code></td><td><code>/api${p}</code></td><td>${(meta as { summary: string }).summary}</td><td>${((meta as { tags?: string[] }).tags || []).join(', ')}</td></tr>`
        )
      )
      .join('');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html><html lang="id"><head><meta charset="utf-8"><title>KOMETA OpenAPI Docs</title><style>body{font-family:system-ui,sans-serif;max-width:980px;margin:32px auto;padding:0 16px;color:#0f172a}h1{font-size:22px}table{width:100%;border-collapse:collapse;margin-top:16px}th,td{border:1px solid #cbd5e1;padding:8px 10px;text-align:left;font-size:13px}th{background:#f1f5f9}code{background:#f8fafc;padding:2px 5px;border-radius:4px}</style></head><body><h1>KOMETA REST API Documentation (OpenAPI 3.0.3)</h1><p>${openApiSpec.info.description}</p><p>Spec JSON: <a href="/api/openapi.json">/api/openapi.json</a></p><table><thead><tr><th>Method</th><th>Endpoint</th><th>Summary</th><th>Tag</th></tr></thead><tbody>${rows}</tbody></table></body></html>`);
  });

  // Static public assets & Vite dev middleware / dist
  app.use(express.static(path.join(ROOT_DIR, 'public')));

  if (process.env.NODE_ENV !== 'production') {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`KOMETA server listening on http://localhost:${PORT}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start KOMETA server:', err);
  process.exit(1);
});
