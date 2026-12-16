export type UserRole = 'admin' | 'pejabat' | 'kbom';
export type KbomRole = 'sekretaris' | 'ketua' | 'ketupel' | '';
export type OrgCategory = 'HIMA' | 'BEM' | 'UKM' | 'Komunitas';
export type OrgScope = 'ORM' | 'UKM';
export type LetterStatus =
  | 'DRAFT'
  | 'DIAJUKAN'
  | 'MENUNGGU_PERSETUJUAN'
  | 'ON_PROGRESS'
  | 'REVISI'
  | 'DITOLAK'
  | 'SELESAI';

export interface BootstrapStatus {
  needsAdminSetup: boolean;
  adminCount: number;
  userCount: number;
}

export interface MembershipItem {
  id?: number;
  orgId: string;
  orgName?: string;
  orgShort?: string;
  kbom_role: KbomRole;
  position_title: string;
  is_primary: boolean;
}

export interface User {
  id: number | string;
  slug: string;
  email: string;
  full_name: string;
  role: UserRole;
  kbom_role: KbomRole;
  org_id: string | null;
  official_id: string | null;
  memberships?: MembershipItem[];
  theme: 'light' | 'dark';
  lang: 'id' | 'en';
  notif_prefs: { app: boolean; email: boolean };
  is_active: boolean;
  created_at?: string;
}

export interface UserActivityEntry {
  id: number;
  action: string;
  entityType: string;
  entityId: string;
  letterSlug: string | null;
  letterSubject: string | null;
  actorEmail: string | null;
  note?: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface AuditLogEntry {
  id: number;
  actorSlug: string | null;
  actorName: string;
  actorEmail: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string;
  letterSlug: string | null;
  letterNomor: string | null;
  letterSubject: string | null;
  note: string;
  ipAddress: string;
  status: 'SUCCESS' | 'FAILED';
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface OrganizationMember {
  id: number;
  name: string;
  role: string;
  nim: string;
  phone: string;
  email: string;
  userId: string | null;
}

export interface Organization {
  id: string;
  slug: string;
  name: string;
  short: string;
  code: string;
  orgScope?: OrgScope;
  periodeKepengurusan?: string;
  secretaryUserId?: string | null;
  secretaryName?: string;
  category: OrgCategory;
  facultyUnitId: string | null;
  email: string;
  address: string;
  phone: string;
  logoUrl: string | null;
  is_active: boolean;
  members: OrganizationMember[];
}

export interface CampusUnit {
  id: string;
  slug: string;
  name: string;
  code: string;
  kind: string;
  is_active: boolean;
}

export interface CampusOfficial {
  id: string;
  slug: string;
  name: string;
  title: string;
  unit: string;
  unitId: string | null;
  nip: string;
  email?: string;
  tahap: string;
  authorities?: string[];
  is_active: boolean;
}

export interface OfficialHandledLetter {
  id: string;
  nomor: string | null;
  subject: string;
  status: LetterStatus;
  orgName: string;
  orgShort: string;
  templateName: string;
  createdAt: string;
}

export interface TemplateFieldItem {
  id?: number;
  kind?: 'question' | 'field';
  label: string;
  type: string;
  req: number | boolean;
  options: string;
  sort_order?: number;
}

export interface LetterTemplate {
  id: string;
  slug: string;
  name: string;
  code: string;
  active: boolean;
  target: string;
  desc: string;
  body: string;
  uploadName?: string;
  uploadSize?: number;
  allowedCategories?: OrgCategory[];
  layoutConfig?: {
    showKop?: boolean;
    showPengesahan?: boolean;
    qrPosition?: 'right' | 'center' | 'footer';
    notes?: string;
  };
  questions: TemplateFieldItem[];
  fields: TemplateFieldItem[];
}

export interface WorkflowStage {
  id?: number;
  order: number;
  phase: string;
  mode: 'sequential' | 'parallel';
  approvers: string[];
}

export interface OrgWorkflowConfig {
  orgId: string;
  orgName: string;
  category: OrgCategory;
  isActive: boolean;
  configured?: boolean;
  allowedTargets: string[];
  chain: string[];
  stages: WorkflowStage[];
  byType: Record<string, { bemU?: string; isActive?: boolean; stages?: WorkflowStage[] }>;
}

export interface LetterAttachment {
  id: number;
  title: string;
  kind: 'file' | 'text' | 'table';
  file_name: string;
  mime_type: string;
  file_size: number;
  text_content: string;
  table_data: { headers?: string[]; rows?: string[][] };
  downloadUrl: string | null;
  created_at?: string;
}

export interface ApprovalDecisionSlot {
  decisionId: number;
  officialId: string | null;
  kbomUserId: string | null;
  kbomRole: string | null;
  name: string;
  title: string;
  decision: 'setuju' | 'revisi' | 'tolak' | null;
  rejectCategory: string | null;
  note: string;
  at: string | null;
  sigCode: string | null;
  approvedAfter: string | null;
  approvalOrder: number | null;
}

export interface ApprovalStep {
  id: number;
  order: number;
  phase: string;
  mode: 'sequential' | 'parallel';
  status: 'WAITING' | 'ACTIVE' | 'APPROVED' | 'REVISED' | 'REJECTED';
  activatedAt: string | null;
  completedAt: string | null;
  approvers: ApprovalDecisionSlot[];
}

export interface Letter {
  id: string;
  slug: string;
  nomor: string | null;
  orgId: string;
  orgName: string;
  orgCategory: OrgCategory;
  typeId: string;
  typeName: string;
  targetId: string | null;
  ketupelUserId: string | null;
  supersedesId: string | null;
  subject: string;
  status: LetterStatus;
  reject_category: string;
  sekretarisSig: string;
  sekretaris_signed_at: string | null;
  submitted_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  data: Record<string, string>;
  renderedBody: string;
  extraBody: string;
  files: LetterAttachment[];
  steps: ApprovalStep[];
  history: { at: string; by: string; action: string; tx: string }[];
  revisionCount?: number;
  revisionHistory?: { at: string; by: string; title: string; rejectCategory: string; note: string }[];
  workflowSnapshot?: { workflowName?: string; snapshotAt?: string; orgCategory?: string } | null;
  verificationCode: string | null;
}

export interface NotificationItem {
  id: number;
  title: string;
  message: string;
  channels: string[];
  route_target: string;
  letterId: string | null;
  read: boolean;
  at: string;
}

export interface EmailLogItem {
  id: number;
  idempotency_key: string;
  letterId: string | null;
  nomor: string | null;
  recipient_email: string;
  event_type: string;
  subject: string;
  status: 'PENDING' | 'SENT' | 'FAILED';
  retry_count: number;
  error_message: string;
  sent_at: string | null;
  created_at: string;
}

export interface FacilityItem {
  id: number;
  name: string;
  code: string;
  is_active: boolean;
}

export interface CalendarEventItem {
  id: number;
  title: string;
  date: string;
  endDate: string | null;
  startTime: string;
  endTime: string;
  place: string;
  type: string;
  approved: boolean;
  letterId: string | null;
  orgId: string | null;
}

export interface FacilityBookingItem {
  id: number;
  facilityId: number | null;
  facilityName: string;
  letterSlug: string;
  letterNomor: string | null;
  letterSubject: string;
  orgSlug: string;
  orgName: string;
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
}

export interface FacilityConflictResult {
  hasConflict: boolean;
  conflicts: FacilityBookingItem[];
}

export interface AnalyticsPayload {
  generatedAt: string;
  period: string;
  scopeOrg: string;
  scopeCategory?: string;
  kpi: {
    total: number;
    selesai: number;
    ditolak: number;
    revisi: number;
    draft: number;
    inProgress: number;
    needAction: number;
    successRate: number;
    rejectionRate?: number;
    totalRevisions?: number;
    avgHours: number;
  };
  monthlySeries: { month: string; submitted: number; selesai: number; ditolak: number }[];
  byType: { name: string; count: number }[];
  byCategory?: { category: string; total: number; selesai: number; ditolak: number; revisi: number }[];
  rejectBreakdown: { category: string; count: number }[];
  bottlenecks: { role: string; avgHours: number; samples: number }[];
  byOrg: { org: string; total: number; selesai: number; ditolak: number }[];
  facilities: { facility: string; bookings: number }[];
}

export interface VerifyPublicResult {
  valid: boolean;
  kind?: 'final' | 'signer';
  token: string;
  nomor?: string;
  subject?: string;
  templateName?: string;
  orgName?: string;
  orgCategory?: OrgCategory;
  letterDate?: string;
  completedAt?: string | null;
  status?: string;
  detail?: string;
  approvers?: {
    name: string;
    title: string;
    approvedAt: string | null;
    order: number;
    approvedAfter: string;
    sigCode: string | null;
  }[];
  signer?: {
    name: string;
    title: string;
    nip: string;
    approvedAt: string;
    order: number;
    approvedAfter: string;
    sigCode: string;
  };
}

export interface QrInspectorPayload {
  sigCode: string;
  signerName: string;
  signerTitle: string;
  signerNip?: string;
  nomor?: string;
  subject?: string;
  approvedAt?: string;
  order?: number;
  approvedAfter?: string;
  verifyUrl: string;
}
