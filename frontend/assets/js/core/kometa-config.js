(function (global) {
  // Jangan hardcode hostname Tailscale yang belum diverifikasi.
  // Pada domain produksi (Vercel), isi URL backend melalui window.KOMETA_CONFIG.apiBase
  // atau <meta name="kometa-api-base" content="https://<hostname-funnel-anda>.ts.net/api" />.
  var PRODUCTION_API_BASE = '';
  var LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '']);

  function normalizeApiBase(raw) {
    var trimmed = String(raw || '').trim().replace(/\/+$/, '');
    if (!trimmed) return '';
    if (trimmed === '/api' || trimmed.endsWith('/api')) return trimmed;
    return trimmed + '/api';
  }

  function resolveApiBase() {
    var existing = global.KOMETA_CONFIG || {};
    if (existing.apiBase && String(existing.apiBase).trim()) {
      return normalizeApiBase(existing.apiBase);
    }
    try {
      var doc = global.document;
      var meta = doc && doc.querySelector ? doc.querySelector('meta[name="kometa-api-base"]') : null;
      var metaVal = meta ? String(meta.getAttribute('content') || '').trim() : '';
      if (metaVal && metaVal !== '/api') {
        return normalizeApiBase(metaVal);
      }
    } catch (_) {
      // ignore DOM errors
    }
    var host = '';
    try {
      host = String((global.location && global.location.hostname) || '').toLowerCase();
    } catch (_) {
      host = '';
    }
    if (LOCAL_HOSTNAMES.has(host)) {
      return '/api';
    }
    return PRODUCTION_API_BASE;
  }

  var existingCfg = global.KOMETA_CONFIG || {};
  global.KOMETA_CONFIG = Object.assign({}, existingCfg, {
    productionApiBase: PRODUCTION_API_BASE,
    apiBase: resolveApiBase(),
  });
})(typeof window !== 'undefined' ? window : globalThis);
