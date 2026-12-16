export function normalizeApiBase(raw) {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '/api';
  if (trimmed === '/api' || trimmed.endsWith('/api')) return trimmed;
  return `${trimmed}/api`;
}

export function getApiBase() {
  if (typeof window !== 'undefined' && window.KOMETA_CONFIG && window.KOMETA_CONFIG.apiBase) {
    return normalizeApiBase(window.KOMETA_CONFIG.apiBase);
  }
  if (typeof document !== 'undefined') {
    const meta = document.querySelector('meta[name="kometa-api-base"]');
    if (meta && meta.getAttribute('content')) {
      return normalizeApiBase(meta.getAttribute('content'));
    }
  }
  return '/api';
}

export function getBackendOrigin() {
  const apiBase = getApiBase();
  if (apiBase.startsWith('http://') || apiBase.startsWith('https://')) {
    try {
      return new URL(apiBase).origin;
    } catch {
      return '';
    }
  }
  return '';
}

export function resolveMediaSrc(url) {
  if (!url) return null;
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:')) {
    return url;
  }
  const backendOrigin = getBackendOrigin();
  if (!backendOrigin) return url;
  return url.startsWith('/') ? `${backendOrigin}${url}` : `${backendOrigin}/${url}`;
}

export function getQueryParam(name) {
  try {
    return new URLSearchParams(window.location.search).get(name);
  } catch {
    return null;
  }
}

export function getPathSegmentAfter(prefix) {
  const path = window.location.pathname.replace(/\/+$/, '');
  const match = path.match(new RegExp(`/${prefix}/([^/]+)$`));
  return match ? decodeURIComponent(match[1]) : null;
}
