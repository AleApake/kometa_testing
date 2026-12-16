import type {
  AnalyticsPayload,
  AuditLogEntry,
  BootstrapStatus,
  CalendarEventItem,
  CampusOfficial,
  CampusUnit,
  EmailLogItem,
  FacilityBookingItem,
  FacilityConflictResult,
  FacilityItem,
  Letter,
  LetterAttachment,
  LetterTemplate,
  MembershipItem,
  NotificationItem,
  OfficialHandledLetter,
  Organization,
  OrganizationMember,
  OrgWorkflowConfig,
  User,
  UserActivityEntry,
  VerifyPublicResult,
} from '../types/kometa';

import { normalizeApiBase, resolveMediaUrl } from '../utils/url';

const RAW_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) || '/api';
export const API_BASE = normalizeApiBase(RAW_BASE);

export function resolveMediaSrc(url: string | null | undefined): string | null {
  return resolveMediaUrl(url, API_BASE);
}

// Strict security policy: JWT tokens stay strictly in JS memory, never in localStorage/sessionStorage.
let memAccessToken: string | null = null;
let memRefreshToken: string | null = null;
let refreshInFlight: Promise<string | null> | null = null;
let onAuthExpiredCallback: (() => void) | null = null;

export function setAuthExpiredHandler(fn: (() => void) | null) {
  onAuthExpiredCallback = fn;
}

export function setMemoryTokens(access: string | null, refresh: string | null) {
  memAccessToken = access;
  memRefreshToken = refresh;
}

export function getAccessToken(): string | null {
  return memAccessToken;
}

export class ApiError extends Error {
  status: number;
  payload: unknown;
  constructor(status: number, message: string, payload?: unknown) {
    super(message);
    this.status = status;
    this.payload = payload;
  }
}

async function tryRefreshAccessToken(): Promise<string | null> {
  if (!memRefreshToken) return null;
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh: memRefreshToken }),
      });
      if (!res.ok) {
        setMemoryTokens(null, null);
        onAuthExpiredCallback?.();
        return null;
      }
      const data = await res.json();
      memAccessToken = data.access || null;
      if (data.refresh) memRefreshToken = data.refresh;
      return memAccessToken;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

function extractErrMsg(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return fallback;
  const p = payload as Record<string, unknown>;
  if (typeof p.detail === 'string') return p.detail;
  if (typeof p.error === 'string') return p.error;
  for (const val of Object.values(p)) {
    if (Array.isArray(val) && val.length && typeof val[0] === 'string') return val[0];
    if (typeof val === 'string') return val;
  }
  return fallback;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  retryOn401 = true
): Promise<T> {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers = new Headers(options.headers || {});
  if (!isFormData && !headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (memAccessToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memAccessToken}`);
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${cleanPath}`, {
      ...options,
      headers,
    });
  } catch {
    throw new ApiError(
      0,
      'Tidak dapat terhubung ke backend KOMETA. Pastikan server Django & Cloudflare Tunnel aktif serta koneksi internet stabil.'
    );
  }

  if (
    res.status === 401 &&
    retryOn401 &&
    memRefreshToken &&
    !cleanPath.startsWith('/auth/login') &&
    !cleanPath.startsWith('/auth/refresh') &&
    !cleanPath.startsWith('/auth/bootstrap')
  ) {
    const refreshed = await tryRefreshAccessToken();
    if (refreshed) {
      return apiRequest<T>(path, options, false);
    }
  }

  if (res.status === 204) {
    return undefined as T;
  }

  if (res.status === 502 || res.status === 503 || res.status === 504) {
    throw new ApiError(
      res.status,
      `Backend Django tidak merespons melalui tunnel (HTTP ${res.status}). Periksa apakah server Django dan MariaDB di laptop aktif.`
    );
  }

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json().catch(() => null) : await res.text().catch(() => '');

  if (!res.ok) {
    throw new ApiError(res.status, extractErrMsg(data, `Request gagal (${res.status})`), data);
  }
  return data as T;
}

export async function downloadProtectedFile(path: string, fallbackFilename: string): Promise<void> {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const headers = new Headers();
  if (memAccessToken) {
    headers.set('Authorization', `Bearer ${memAccessToken}`);
  }
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${cleanPath}`, { headers });
    if (res.status === 401 && memRefreshToken) {
      const refreshed = await tryRefreshAccessToken();
      if (refreshed) {
        headers.set('Authorization', `Bearer ${refreshed}`);
        res = await fetch(`${API_BASE}${cleanPath}`, { headers });
      }
    }
  } catch {
    throw new ApiError(
      0,
      'Gagal mengunduh file karena koneksi ke backend KOMETA terputus. Periksa backend & tunnel Anda.'
    );
  }
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new ApiError(res.status, txt || 'Gagal mengunduh file.');
  }
  const blob = await res.blob();
  const disp = res.headers.get('content-disposition') || '';
  const match = disp.match(/filename="?([^";\n]+)"?/i);
  const filename = match?.[1] || fallbackFilename;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export const api = {
  // First-Run Admin Bootstrap & Auth
  bootstrapStatus: () => apiRequest<BootstrapStatus>('/auth/bootstrap-status/'),
  bootstrapAdmin: (payload: { full_name: string; email: string; password: string }) =>
    apiRequest<{ access: string; refresh: string; user: User }>('/auth/bootstrap-admin/', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (email: string, password: string) =>
    apiRequest<{ access: string; refresh: string; user: User }>('/auth/login/', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  logout: () => apiRequest<{ detail: string }>('/auth/logout/', { method: 'POST' }),
  me: () => apiRequest<User>('/auth/me/'),
  updateMePrefs: (payload: Partial<Pick<User, 'full_name' | 'theme' | 'lang' | 'notif_prefs'>>) =>
    apiRequest<User>('/auth/me/preferences/', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  changePassword: (old_password: string, new_password: string) =>
    apiRequest<{ detail: string }>('/auth/change-password/', {
      method: 'POST',
      body: JSON.stringify({ old_password, new_password }),
    }),

  // Users
  listUsers: (params?: { role?: string; active?: string; search?: string }) => {
    const sp = new URLSearchParams();
    if (params?.role) sp.set('role', params.role);
    if (params?.active) sp.set('active', params.active);
    if (params?.search) sp.set('search', params.search);
    const q = sp.toString();
    return apiRequest<User[]>(`/users/${q ? `?${q}` : ''}`);
  },
  getUser: (slug: string) => apiRequest<User>(`/users/${slug}/`),
  createUser: (
    payload: Partial<User> & {
      password: string;
      role_code?: string;
      org_slug?: string | null;
      official_slug?: string | null;
      memberships_input?: MembershipItem[];
    }
  ) => apiRequest<User>('/users/', { method: 'POST', body: JSON.stringify(payload) }),
  updateUser: (
    slug: string,
    payload: Partial<User> & {
      password?: string;
      role_code?: string;
      org_slug?: string | null;
      official_slug?: string | null;
      memberships_input?: MembershipItem[];
    }
  ) => apiRequest<User>(`/users/${slug}/`, { method: 'PATCH', body: JSON.stringify(payload) }),
  resetUserPassword: (slug: string, new_password: string) =>
    apiRequest<{ detail: string }>(`/users/${slug}/reset-password/`, {
      method: 'POST',
      body: JSON.stringify({ new_password }),
    }),
  getUserActivity: (slug: string) => apiRequest<UserActivityEntry[]>(`/users/${slug}/activity/`),
  deleteUser: (slug: string, mode: 'auto' | 'deactivate' = 'auto') =>
    apiRequest<void>(`/users/${slug}/${mode === 'deactivate' ? '?mode=deactivate' : ''}`, { method: 'DELETE' }),

  // Campus Units & Officials
  listUnits: () => apiRequest<CampusUnit[]>('/units/'),
  createUnit: (payload: Partial<CampusUnit>) =>
    apiRequest<CampusUnit>('/units/', { method: 'POST', body: JSON.stringify(payload) }),
  updateUnit: (slug: string, payload: Partial<CampusUnit>) =>
    apiRequest<CampusUnit>(`/units/${slug}/`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteUnit: (slug: string) => apiRequest<void>(`/units/${slug}/`, { method: 'DELETE' }),
  listOfficials: () => apiRequest<CampusOfficial[]>('/officials/'),
  createOfficial: (payload: Partial<CampusOfficial>) =>
    apiRequest<CampusOfficial>('/officials/', { method: 'POST', body: JSON.stringify(payload) }),
  updateOfficial: (slug: string, payload: Partial<CampusOfficial>) =>
    apiRequest<CampusOfficial>(`/officials/${slug}/`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteOfficial: (slug: string) => apiRequest<void>(`/officials/${slug}/`, { method: 'DELETE' }),
  getOfficialLetters: (slug: string) => apiRequest<OfficialHandledLetter[]>(`/officials/${slug}/letters/`),

  // Organizations & Members
  listOrganizations: (params?: { category?: string; search?: string }) => {
    const sp = new URLSearchParams();
    if (params?.category) sp.set('category', params.category);
    if (params?.search) sp.set('search', params.search);
    const q = sp.toString();
    return apiRequest<Organization[]>(`/organizations/${q ? `?${q}` : ''}`);
  },
  getOrganization: (slug: string) => apiRequest<Organization>(`/organizations/${slug}/`),
  createOrganization: (payload: Partial<Organization>) =>
    apiRequest<Organization>('/organizations/', { method: 'POST', body: JSON.stringify(payload) }),
  updateOrganization: (slug: string, payload: Partial<Organization> | FormData) =>
    apiRequest<Organization>(`/organizations/${slug}/`, {
      method: 'PATCH',
      body: payload instanceof FormData ? payload : JSON.stringify(payload),
    }),
  deleteOrganization: (slug: string, mode: 'auto' | 'deactivate' = 'auto') =>
    apiRequest<void>(`/organizations/${slug}/${mode === 'deactivate' ? '?mode=deactivate' : ''}`, { method: 'DELETE' }),
  addMember: (orgSlug: string, payload: Partial<OrganizationMember>) =>
    apiRequest<OrganizationMember>(`/organizations/${orgSlug}/members/`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateMember: (orgSlug: string, memberId: number, payload: Partial<OrganizationMember>) =>
    apiRequest<OrganizationMember>(`/organizations/${orgSlug}/members/${memberId}/`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteMember: (orgSlug: string, memberId: number) =>
    apiRequest<void>(`/organizations/${orgSlug}/members/${memberId}/`, { method: 'DELETE' }),

  // Templates
  listTemplates: (params?: { category?: string; active?: boolean }) => {
    const sp = new URLSearchParams();
    if (params?.category) sp.set('category', params.category);
    if (params?.active !== undefined) sp.set('active', String(params.active));
    const q = sp.toString();
    return apiRequest<LetterTemplate[]>(`/templates/${q ? `?${q}` : ''}`);
  },
  getTemplate: (slug: string) => apiRequest<LetterTemplate>(`/templates/${slug}/`),
  createTemplate: (payload: Record<string, unknown>) =>
    apiRequest<LetterTemplate>('/templates/', { method: 'POST', body: JSON.stringify(payload) }),
  updateTemplate: (slug: string, payload: Record<string, unknown>) =>
    apiRequest<LetterTemplate>(`/templates/${slug}/`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteTemplate: (slug: string) => apiRequest<void>(`/templates/${slug}/`, { method: 'DELETE' }),

  // Workflows
  listWorkflows: () => apiRequest<OrgWorkflowConfig[]>('/workflows/'),
  updateWorkflow: (orgSlug: string, payload: Partial<OrgWorkflowConfig>) =>
    apiRequest<OrgWorkflowConfig>(`/workflows/${orgSlug}/`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteWorkflow: (orgSlug: string) => apiRequest<void>(`/workflows/${orgSlug}/`, { method: 'DELETE' }),

  // Letters & Decisions
  listLetters: (params?: { status?: string; type?: string; org?: string; search?: string }) => {
    const sp = new URLSearchParams();
    if (params?.status) sp.set('status', params.status);
    if (params?.type) sp.set('type', params.type);
    if (params?.org) sp.set('org', params.org);
    if (params?.search) sp.set('search', params.search);
    const q = sp.toString();
    return apiRequest<Letter[]>(`/letters/${q ? `?${q}` : ''}`);
  },
  listArchives: (search?: string) => {
    const q = search ? `?search=${encodeURIComponent(search)}` : '';
    return apiRequest<Letter[]>(`/archives/${q}`);
  },
  getLetter: (slug: string) => apiRequest<Letter>(`/letters/${slug}/`),
  createLetter: (payload: {
    orgId?: string | null;
    typeId: string;
    subject: string;
    targetId?: string | null;
    ketupelUserId?: string | null;
    supersedesId?: string | null;
    data: Record<string, string>;
    renderedBody?: string;
    extraBody?: string;
    submit?: boolean;
  }) => apiRequest<Letter>('/letters/', { method: 'POST', body: JSON.stringify(payload) }),
  updateLetter: (
    slug: string,
    payload: {
      subject?: string;
      targetId?: string | null;
      ketupelUserId?: string | null;
      data?: Record<string, string>;
      renderedBody?: string;
      extraBody?: string;
    }
  ) => apiRequest<Letter>(`/letters/${slug}/`, { method: 'PATCH', body: JSON.stringify(payload) }),
  submitLetter: (slug: string) =>
    apiRequest<Letter>(`/letters/${slug}/submit/`, { method: 'POST' }),
  decideLetter: (
    slug: string,
    payload: { decision: 'setuju' | 'revisi' | 'tolak'; note: string; rejectCategory?: string }
  ) => apiRequest<Letter>(`/letters/${slug}/decide/`, { method: 'POST', body: JSON.stringify(payload) }),
  remindApprover: (slug: string) =>
    apiRequest<{ detail: string }>(`/letters/${slug}/remind/`, { method: 'POST' }),
  addAttachmentFile: (slug: string, title: string, file: File) => {
    const fd = new FormData();
    fd.append('title', title);
    fd.append('kind', 'file');
    fd.append('file', file);
    return apiRequest<LetterAttachment>(`/letters/${slug}/attachments/`, {
      method: 'POST',
      body: fd,
    });
  },
  addAttachmentStructured: (
    slug: string,
    payload: { title: string; kind: 'text' | 'table'; text_content?: string; table_data?: { headers: string[]; rows: string[][] } }
  ) =>
    apiRequest<LetterAttachment>(`/letters/${slug}/attachments/`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  downloadLetterPdf: (slug: string, filename?: string) =>
    downloadProtectedFile(`/letters/${slug}/pdf/`, filename || `KOMETA-${slug}.pdf`),
  downloadAttachment: (slug: string, attId: number, filename: string) =>
    downloadProtectedFile(`/letters/${slug}/attachments/${attId}/download/`, filename),

  // Public QR Verify
  verifyPublicToken: (token: string) =>
    apiRequest<VerifyPublicResult>(`/verify/${encodeURIComponent(token.trim())}/`),

  // Notifications & Email Logs
  listNotifications: () => apiRequest<NotificationItem[]>('/notifications/'),
  markNotificationRead: (id: number) =>
    apiRequest<{ detail: string }>(`/notifications/${id}/read/`, { method: 'POST' }),
  markAllNotificationsRead: () =>
    apiRequest<{ detail: string }>('/notifications/read-all/', { method: 'POST' }),
  listEmailLogs: () => apiRequest<EmailLogItem[]>('/email-logs/'),
  retryEmailLog: (id: number) =>
    apiRequest<EmailLogItem>(`/email-logs/${id}/retry/`, { method: 'POST' }),

  // Facilities & Calendar
  listFacilities: (includeAll = false) =>
    apiRequest<FacilityItem[]>(`/facilities/${includeAll ? '?all=true' : ''}`),
  createFacility: (payload: { name: string; code?: string }) =>
    apiRequest<FacilityItem>('/facilities/', { method: 'POST', body: JSON.stringify(payload) }),
  updateFacility: (id: number, payload: Partial<FacilityItem>) =>
    apiRequest<FacilityItem>(`/facilities/${id}/`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteFacility: (id: number) => apiRequest<void>(`/facilities/${id}/`, { method: 'DELETE' }),
  listCalendarEvents: () => apiRequest<CalendarEventItem[]>('/calendar/events/'),
  listFacilityBookings: (params?: { status?: string; facility?: string }) => {
    const sp = new URLSearchParams();
    if (params?.status) sp.set('status', params.status);
    if (params?.facility) sp.set('facility', params.facility);
    const q = sp.toString();
    return apiRequest<FacilityBookingItem[]>(`/facility-bookings/${q ? `?${q}` : ''}`);
  },
  checkFacilityConflict: (params: {
    facility: string;
    start_date: string;
    end_date?: string;
    start_time?: string;
    end_time?: string;
    exclude_letter?: string;
  }) => {
    const sp = new URLSearchParams();
    sp.set('facility', params.facility);
    sp.set('start_date', params.start_date);
    if (params.end_date) sp.set('end_date', params.end_date);
    if (params.start_time) sp.set('start_time', params.start_time);
    if (params.end_time) sp.set('end_time', params.end_time);
    if (params.exclude_letter) sp.set('exclude_letter', params.exclude_letter);
    return apiRequest<FacilityConflictResult>(`/facilities/check-conflict/?${sp.toString()}`);
  },

  // Audit Logs (Admin Read-Only)
  listAuditLogs: (params?: { action?: string; entity_type?: string; actor?: string; q?: string; limit?: number }) => {
    const sp = new URLSearchParams();
    if (params?.action) sp.set('action', params.action);
    if (params?.entity_type) sp.set('entity_type', params.entity_type);
    if (params?.actor) sp.set('actor', params.actor);
    if (params?.q) sp.set('q', params.q);
    if (params?.limit) sp.set('limit', String(params.limit));
    const q = sp.toString();
    return apiRequest<AuditLogEntry[]>(`/audit-logs/${q ? `?${q}` : ''}`);
  },

  // Analytics
  getAnalytics: (period = 'all', org = 'all', category = 'all') =>
    apiRequest<AnalyticsPayload>(
      `/analytics/overview/?period=${encodeURIComponent(period)}&org=${encodeURIComponent(org)}&category=${encodeURIComponent(category)}`
    ),
  downloadAnalyticsPdf: (period = 'all', org = 'all', category = 'all') =>
    downloadProtectedFile(
      `/analytics/export/pdf/?period=${encodeURIComponent(period)}&org=${encodeURIComponent(org)}&category=${encodeURIComponent(category)}`,
      `KOMETA-Analytics-${period}-${org}-${category}.pdf`
    ),
  downloadAnalyticsXlsx: (period = 'all', org = 'all', category = 'all') =>
    downloadProtectedFile(
      `/analytics/export/xlsx/?period=${encodeURIComponent(period)}&org=${encodeURIComponent(org)}&category=${encodeURIComponent(category)}`,
      `KOMETA-Analytics-${period}-${org}-${category}.xlsx`
    ),
};
