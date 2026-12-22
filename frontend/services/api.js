import { getApiBase } from '../assets/js/core/config.js';

export class ApiError extends Error {
  constructor(message, status = 0, data = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

let refreshPromise = null;

async function tryRefreshSession() {
  if (!refreshPromise) {
    refreshPromise = fetch(`${getApiBase()}/auth/refresh/`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
      .then((res) => res.ok)
      .catch(() => false)
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

function redirectToLoginIfProtected() {
  const path = window.location.pathname;
  if (path.startsWith('/verifikasi') || path === '/login' || path === '/login.html') return;
  window.location.href = '/login.html';
}

function isHtmlBody(text) {
  const trimmed = String(text || '').trim().toLowerCase();
  return trimmed.startsWith('<!doctype') || trimmed.startsWith('<html');
}

export function parseResponsePayload(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return isHtmlBody(text) ? null : text;
  }
}

export function formatHttpErrorMessage(status, data, fallbackPrefix = 'Permintaan gagal') {
  const parsedMsg =
    (data && typeof data === 'object' && (data.detail || data.message || data.error)) ||
    (data && typeof data === 'object' ? Object.values(data).flat().filter(Boolean).join(', ') : '') ||
    (typeof data === 'string' && !isHtmlBody(data) ? data.trim() : '');

  if (status === 401) {
    return String(parsedMsg || 'Sesi Anda telah berakhir. Silakan masuk kembali.');
  }
  if (status === 403) {
    return String(parsedMsg || 'Akses ditolak (HTTP 403). Anda tidak memiliki izin untuk tindakan ini.');
  }
  if (status === 502) {
    return 'Gateway backend tidak dapat dijangkau (HTTP 502). Periksa layanan Waitress dan Tailscale Funnel.';
  }
  if (status === 503) {
    return String(
      parsedMsg || 'Layanan atau basis data backend sedang tidak tersedia (HTTP 503). Silakan coba beberapa saat lagi.'
    );
  }
  return String(parsedMsg || `${fallbackPrefix} (HTTP ${status})`);
}

async function safeFetch(url, options) {
  try {
    return await fetch(url, options);
  } catch {
    throw new ApiError(
      'Tidak dapat terhubung ke server backend KOMETA. Periksa koneksi jaringan atau status Tailscale Funnel.',
      0,
      null
    );
  }
}

async function request(path, options = {}, retryOn401 = true) {
  const apiBase = getApiBase();
  if (!apiBase) {
    throw new ApiError(
      'Konfigurasi URL API backend belum diatur. Isi <meta name="kometa-api-base"> atau window.KOMETA_CONFIG.apiBase dengan URL HTTPS Tailscale Funnel Anda.',
      0,
      null
    );
  }
  const headers = { ...(options.headers || {}) };
  if (!(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await safeFetch(`${apiBase}${path}`, {
    ...options,
    credentials: 'include',
    headers,
  });

  if (
    res.status === 401 &&
    retryOn401 &&
    !path.startsWith('/auth/login') &&
    !path.startsWith('/auth/refresh') &&
    !path.startsWith('/auth/bootstrap')
  ) {
    const refreshed = await tryRefreshSession();
    if (refreshed) {
      return request(path, options, false);
    }
    redirectToLoginIfProtected();
    throw new ApiError('Sesi Anda telah berakhir. Silakan masuk kembali.', 401, null);
  }

  if (res.status === 204) {
    return undefined;
  }

  const text = await res.text();
  const data = parseResponsePayload(text);

  if (!res.ok) {
    throw new ApiError(formatHttpErrorMessage(res.status, data), res.status, data);
  }

  return data;
}

async function fetchBlob(path, fallbackFilename) {
  let res = await safeFetch(`${getApiBase()}${path}`, { credentials: 'include' });
  if (res.status === 401) {
    const ok = await tryRefreshSession();
    if (ok) {
      res = await safeFetch(`${getApiBase()}${path}`, { credentials: 'include' });
    } else {
      redirectToLoginIfProtected();
      throw new ApiError('Sesi Anda telah berakhir. Silakan masuk kembali.', 401, null);
    }
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const errData = parseResponsePayload(errText);
    throw new ApiError(formatHttpErrorMessage(res.status, errData, 'Gagal mengunduh file'), res.status, errData);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export const api = {
  health: () => request('/health/'),
  bootstrapStatus: () => request('/auth/bootstrap-status/'),
  bootstrapAdmin: (payload) =>
    request('/auth/bootstrap-admin/', { method: 'POST', body: JSON.stringify(payload) }),
  login: (email, password) =>
    request('/auth/login/', { method: 'POST', body: JSON.stringify({ email, password }) }),
  logout: () => request('/auth/logout/', { method: 'POST', body: JSON.stringify({}) }),
  me: () => request('/auth/me/'),
  updatePreferences: (payload) =>
    request('/auth/me/preferences/', { method: 'PATCH', body: JSON.stringify(payload) }),
  changePassword: (old_password, new_password) =>
    request('/auth/change-password/', { method: 'POST', body: JSON.stringify({ old_password, new_password }) }),
  verifyQr: (token) => request(`/verify/${encodeURIComponent(token)}/`, {}, false),

  listUsers: () => request('/users/'),
  getUser: (slug) => request(`/users/${slug}/`),
  createUser: (payload) => request('/users/', { method: 'POST', body: JSON.stringify(payload) }),
  updateUser: (slug, payload) => request(`/users/${slug}/`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteUser: (slug, mode) => request(`/users/${slug}/${mode === 'deactivate' ? '?mode=deactivate' : ''}`, { method: 'DELETE' }),
  resetUserPassword: (slug, new_password) =>
    request(`/users/${slug}/reset-password/`, { method: 'POST', body: JSON.stringify({ new_password }) }),
  getUserActivity: (slug) => request(`/users/${slug}/activity/`),

  listUnits: () => request('/units/'),
  createUnit: (payload) => request('/units/', { method: 'POST', body: JSON.stringify(payload) }),
  updateUnit: (slug, payload) => request(`/units/${slug}/`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteUnit: (slug) => request(`/units/${slug}/`, { method: 'DELETE' }),

  listOfficials: () => request('/officials/'),
  createOfficial: (payload) => request('/officials/', { method: 'POST', body: JSON.stringify(payload) }),
  updateOfficial: (slug, payload) => request(`/officials/${slug}/`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteOfficial: (slug) => request(`/officials/${slug}/`, { method: 'DELETE' }),
  getOfficialLetters: (slug) => request(`/officials/${slug}/letters/`),

  listOrgs: () => request('/organizations/'),
  createOrg: (payload) => request('/organizations/', { method: 'POST', body: JSON.stringify(payload) }),
  updateOrg: (slug, payload) => request(`/organizations/${slug}/`, { method: 'PATCH', body: JSON.stringify(payload) }),
  uploadOrgLogo: (slug, formData) => request(`/organizations/${slug}/`, { method: 'PATCH', body: formData }),
  deleteOrg: (slug, mode) => request(`/organizations/${slug}/${mode === 'deactivate' ? '?mode=deactivate' : ''}`, { method: 'DELETE' }),
  addMember: (orgSlug, payload) => request(`/organizations/${orgSlug}/members/`, { method: 'POST', body: JSON.stringify(payload) }),
  updateMember: (orgSlug, memberId, payload) => request(`/organizations/${orgSlug}/members/${memberId}/`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteMember: (orgSlug, memberId) => request(`/organizations/${orgSlug}/members/${memberId}/`, { method: 'DELETE' }),

  listTemplates: (params) => {
    const qs = new URLSearchParams();
    if (params && params.category) qs.set('category', params.category);
    if (params && typeof params.active === 'boolean') qs.set('active', String(params.active));
    const q = qs.toString();
    return request(`/templates/${q ? `?${q}` : ''}`);
  },
  createTemplate: (payload) => request('/templates/', { method: 'POST', body: JSON.stringify(payload) }),
  updateTemplate: (slug, payload) => request(`/templates/${slug}/`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteTemplate: (slug) => request(`/templates/${slug}/`, { method: 'DELETE' }),

  listWorkflows: () => request('/workflows/'),
  saveWorkflow: (orgSlug, payload) => request(`/workflows/${orgSlug}/`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteWorkflow: (orgSlug) => request(`/workflows/${orgSlug}/`, { method: 'DELETE' }),

  listLetters: (org) => request(`/letters/${org ? `?org=${encodeURIComponent(org)}` : ''}`),
  listArchives: () => request('/archives/'),
  getLetter: (slug) => request(`/letters/${slug}/`),
  createLetter: (payload) => request('/letters/', { method: 'POST', body: JSON.stringify(payload) }),
  updateLetter: (slug, payload) => request(`/letters/${slug}/`, { method: 'PATCH', body: JSON.stringify(payload) }),
  submitLetter: (slug) => request(`/letters/${slug}/submit/`, { method: 'POST' }),
  decideLetter: (slug, payload) => request(`/letters/${slug}/decide/`, { method: 'POST', body: JSON.stringify(payload) }),
  remindLetter: (slug) => request(`/letters/${slug}/remind/`, { method: 'POST' }),

  uploadAttachmentFile: (slug, file, title) => {
    const fd = new FormData();
    fd.append('kind', 'file');
    fd.append('title', title || file.name);
    fd.append('file', file);
    return request(`/letters/${slug}/attachments/`, { method: 'POST', body: fd });
  },
  addAttachmentContent: (slug, payload) => request(`/letters/${slug}/attachments/`, { method: 'POST', body: JSON.stringify(payload) }),
  downloadAttachment: (slug, attId, filename) => fetchBlob(`/letters/${slug}/attachments/${attId}/download/`, filename || 'lampiran'),
  downloadLetterPdf: (slug, nomor) => fetchBlob(`/letters/${slug}/pdf/`, `KOMETA-${(nomor || slug).replaceAll('/', '_')}.pdf`),

  listNotifications: () => request('/notifications/'),
  markAllRead: () => request('/notifications/read-all/', { method: 'POST' }),
  markNotificationRead: (id) => request(`/notifications/${id}/read/`, { method: 'POST' }),
  listEmailLogs: () => request('/email-logs/'),
  retryEmailLog: (id) => request(`/email-logs/${id}/retry/`, { method: 'POST' }),

  listFacilities: (all = false) => request(`/facilities/${all ? '?all=true' : ''}`),
  createFacility: (payload) => request('/facilities/', { method: 'POST', body: JSON.stringify(payload) }),
  updateFacility: (id, payload) => request(`/facilities/${id}/`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteFacility: (id) => request(`/facilities/${id}/`, { method: 'DELETE' }),
  listCalendarEvents: () => request('/calendar/events/'),
  listFacilityBookings: (params) => {
    const qs = new URLSearchParams();
    if (params && params.status) qs.set('status', params.status);
    if (params && params.facility) qs.set('facility', params.facility);
    const q = qs.toString();
    return request(`/facility-bookings/${q ? `?${q}` : ''}`);
  },
  checkFacilityConflict: (params) => {
    const qs = new URLSearchParams({ facility: params.facility, start_date: params.start_date });
    if (params.end_date) qs.set('end_date', params.end_date);
    if (params.start_time) qs.set('start_time', params.start_time);
    if (params.end_time) qs.set('end_time', params.end_time);
    if (params.exclude_letter) qs.set('exclude_letter', params.exclude_letter);
    return request(`/facilities/check-conflict/?${qs.toString()}`);
  },

  listAuditLogs: (params) => {
    const qs = new URLSearchParams();
    if (params && params.action) qs.set('action', params.action);
    if (params && params.entity_type) qs.set('entity_type', params.entity_type);
    if (params && params.actor) qs.set('actor', params.actor);
    if (params && params.q) qs.set('q', params.q);
    if (params && params.limit) qs.set('limit', String(params.limit));
    const q = qs.toString();
    return request(`/audit-logs/${q ? `?${q}` : ''}`);
  },

  getAnalytics: (period, org = 'all', category = 'all') =>
    request(`/analytics/overview/?period=${encodeURIComponent(period)}&org=${encodeURIComponent(org)}&category=${encodeURIComponent(category)}`),
  exportAnalyticsPdf: (period, org = 'all', category = 'all') =>
    fetchBlob(`/analytics/export/pdf/?period=${encodeURIComponent(period)}&org=${encodeURIComponent(org)}&category=${encodeURIComponent(category)}`, `KOMETA-Analytics-${period}-${org}-${category}.pdf`),
  exportAnalyticsXlsx: (period, org = 'all', category = 'all') =>
    fetchBlob(`/analytics/export/xlsx/?period=${encodeURIComponent(period)}&org=${encodeURIComponent(org)}&category=${encodeURIComponent(category)}`, `KOMETA-Analytics-${period}-${org}-${category}.xlsx`),
};
