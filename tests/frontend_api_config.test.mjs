import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

function resetGlobals(hostname, metaContent = '') {
  const attrs = new Map();
  if (metaContent !== null) {
    attrs.set('content', metaContent);
  }
  globalThis.window = {
    location: { hostname, pathname: '/dashboard.html', href: `https://${hostname}/dashboard.html` },
  };
  globalThis.document = {
    querySelector: (selector) => {
      if (selector === 'meta[name="kometa-api-base"]' && metaContent !== null) {
        return { getAttribute: (name) => attrs.get(name) ?? null };
      }
      return null;
    },
  };
}

test('kometa-config.js resolves /api locally and https://jaler.tail5fa615.ts.net/api in production', () => {
  const scriptSrc = fs.readFileSync(path.join(ROOT, 'frontend/assets/js/core/kometa-config.js'), 'utf8');

  const localSandbox = {
    location: { hostname: 'localhost' },
    document: { querySelector: () => ({ getAttribute: () => '' }) },
  };
  localSandbox.window = localSandbox;
  vm.runInNewContext(scriptSrc, localSandbox);
  assert.equal(localSandbox.KOMETA_CONFIG.apiBase, '/api');

  const prodSandbox = {
    location: { hostname: 'DOMAIN-FRONTEND-VERCEL' },
    document: { querySelector: () => ({ getAttribute: () => '' }) },
  };
  prodSandbox.window = prodSandbox;
  vm.runInNewContext(scriptSrc, prodSandbox);
  assert.equal(prodSandbox.KOMETA_CONFIG.apiBase, 'https://jaler.tail5fa615.ts.net/api');

  const overrideSandbox = {
    location: { hostname: 'preview.vercel.app' },
    document: { querySelector: () => ({ getAttribute: () => 'https://tunnel-temp.example.com/api/' }) },
  };
  overrideSandbox.window = overrideSandbox;
  vm.runInNewContext(scriptSrc, overrideSandbox);
  assert.equal(overrideSandbox.KOMETA_CONFIG.apiBase, 'https://tunnel-temp.example.com/api');
});

test('config.js matches local, production, and override API base rules without double /api/api/', async () => {
  const configMod = await import(`../frontend/assets/js/core/config.js?t=${Date.now()}`);

  resetGlobals('127.0.0.1', '');
  assert.equal(configMod.getApiBase(), '/api');
  assert.equal(configMod.getBackendOrigin(), '');

  resetGlobals('DOMAIN-FRONTEND-VERCEL', '');
  assert.equal(configMod.getApiBase(), 'https://jaler.tail5fa615.ts.net/api');
  assert.equal(configMod.getBackendOrigin(), 'https://jaler.tail5fa615.ts.net');
  assert.equal(
    configMod.resolveMediaSrc('/media/org_logos/himti.png'),
    'https://jaler.tail5fa615.ts.net/media/org_logos/himti.png'
  );

  resetGlobals('DOMAIN-FRONTEND-VERCEL', '/api');
  assert.equal(configMod.getApiBase(), 'https://jaler.tail5fa615.ts.net/api');

  resetGlobals('DOMAIN-FRONTEND-VERCEL', 'https://custom-api.example.org/');
  assert.equal(configMod.getApiBase(), 'https://custom-api.example.org/api');

  resetGlobals('DOMAIN-FRONTEND-VERCEL', 'https://jaler.tail5fa615.ts.net/api/');
  assert.equal(configMod.getApiBase(), 'https://jaler.tail5fa615.ts.net/api');
  assert.ok(!configMod.getApiBase().includes('/api/api'));
});

test('api.js handles 401 refresh, 403 forbidden without logout, 502/503 HTML proxy suppression, and network failure', async () => {
  resetGlobals('DOMAIN-FRONTEND-VERCEL', '');
  let calls = [];
  let redirectedTo = '';
  globalThis.window.location = {
    hostname: 'DOMAIN-FRONTEND-VERCEL',
    pathname: '/dashboard.html',
    get href() {
      return 'https://DOMAIN-FRONTEND-VERCEL/dashboard.html';
    },
    set href(val) {
      redirectedTo = val;
    },
  };

  const apiMod = await import(`../frontend/services/api.js?t=${Date.now()}`);

  // 403 permission denial stays on page with clean message
  globalThis.fetch = async (url) => {
    calls.push(url);
    return new Response(JSON.stringify({ detail: 'Hanya pejabat tahap aktif.' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  await assert.rejects(
    () => apiMod.api.decideLetter('srt-1', { decision: 'setuju' }),
    (err) => err.status === 403 && err.message.includes('Hanya pejabat tahap aktif.')
  );
  assert.equal(redirectedTo, '');
  assert.equal(calls[0], 'https://jaler.tail5fa615.ts.net/api/letters/srt-1/decide/');

  // 502 HTML proxy page does not dump raw HTML into UI message
  globalThis.fetch = async () =>
    new Response('<!DOCTYPE html><html><title>502 Bad Gateway</title></html>', {
      status: 502,
      headers: { 'Content-Type': 'text/html' },
    });
  await assert.rejects(
    () => apiMod.api.health(),
    (err) =>
      err.status === 502 &&
      !err.message.includes('<html>') &&
      err.message.includes('HTTP 502') &&
      err.message.includes('Tailscale Funnel')
  );

  // 503 sanitized JSON detail surfaces cleanly
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ status: 'unhealthy', detail: 'Layanan basis data sedang tidak tersedia.' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    });
  await assert.rejects(
    () => apiMod.api.health(),
    (err) => err.status === 503 && err.message === 'Layanan basis data sedang tidak tersedia.'
  );

  // 401 triggers single refresh retry then succeeds
  let attempt = 0;
  globalThis.fetch = async (url) => {
    if (url.endsWith('/auth/refresh/')) {
      return new Response(JSON.stringify({ user: { email: 'a@b.ac.id' } }), { status: 200 });
    }
    attempt++;
    if (attempt === 1) {
      return new Response(JSON.stringify({ detail: 'Unauthorized' }), { status: 401 });
    }
    return new Response(JSON.stringify({ email: 'a@b.ac.id' }), { status: 200 });
  };
  const me = await apiMod.api.me();
  assert.equal(me.email, 'a@b.ac.id');
  assert.equal(redirectedTo, '');

  // 401 when refresh fails redirects protected page to /login.html
  globalThis.fetch = async () => new Response(JSON.stringify({ detail: 'Expired' }), { status: 401 });
  await assert.rejects(() => apiMod.api.me(), (err) => err.status === 401);
  assert.equal(redirectedTo, '/login.html');

  // Network error produces clear Indonesian tunnel connectivity message
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  await assert.rejects(
    () => apiMod.api.health(),
    (err) => err.status === 0 && err.message.includes('Tailscale Funnel')
  );
});
