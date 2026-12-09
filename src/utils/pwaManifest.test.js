import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = process.cwd();

test('manifest.webmanifest is valid and all referenced icons exist', () => {
  const manifestPath = resolve(root, 'manifest.webmanifest');
  assert.equal(existsSync(manifestPath), true, 'manifest.webmanifest must exist');

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.name, 'StarShots');
  assert.equal(manifest.short_name, 'StarShots');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/db/');
  assert.equal(manifest.scope, '/');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);

  const purposes = new Set(manifest.icons.map((i) => i.purpose));
  assert.equal(purposes.has('any'), true);
  assert.equal(purposes.has('maskable'), true);

  for (const icon of manifest.icons) {
    const filePath = resolve(root, icon.src.replace(/^\//, ''));
    assert.equal(existsSync(filePath), true, `Missing icon file: ${icon.src}`);
  }
});

test('copy-static.mjs includes all PWA shell files and sw.js excludes /api/', () => {
  const copyStatic = readFileSync(resolve(root, 'scripts/copy-static.mjs'), 'utf8');
  for (const requiredFile of [
    'manifest.webmanifest',
    'sw.js',
    'pwa-register.js',
    'icon-512.png',
    'icon-maskable-512.png',
  ]) {
    assert.equal(copyStatic.includes(`'${requiredFile}'`), true, `copy-static.mjs missing ${requiredFile}`);
  }

  const sw = readFileSync(resolve(root, 'sw.js'), 'utf8');
  assert.equal(sw.includes("request.method !== 'GET'"), true, 'sw.js must skip non-GET requests');
  assert.equal(sw.includes("url.pathname.startsWith('/api/')"), true, 'sw.js must never cache /api/');
  assert.equal(sw.includes("cache: 'no-cache'"), true, 'sw.js must bypass HTTP cache for HTML navigations');

  const reg = readFileSync(resolve(root, 'pwa-register.js'), 'utf8');
  assert.equal(reg.includes('vite:preloadError'), true, 'pwa-register.js must auto-recover on stale Vite chunks');
});

test('workspace HTML pages link manifest.webmanifest and pwa-register.js without touching /g, /t, or /mlbb', () => {
  for (const page of ['db/index.html', 'edit/index.html', 'inv/index.html', 'l/index.html']) {
    const html = readFileSync(resolve(root, page), 'utf8');
    assert.equal(html.includes('href="/manifest.webmanifest"'), true, `${page} missing manifest link`);
    assert.equal(html.includes('src="/pwa-register.js"'), true, `${page} missing pwa-register.js`);
    assert.equal(html.includes('apple-mobile-web-app-capable'), true, `${page} missing apple-mobile-web-app-capable`);
  }
});
