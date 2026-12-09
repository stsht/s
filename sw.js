const CACHE_VERSION = 'starshots-shell-v2';
const OFFLINE_MEDIA_CACHE = 'starshots-edit-media-v1';
const STATIC_ASSET_RE = /^\/(?:assets\/|favicon(?:-32)?\.png$|apple-touch-icon\.png$|icon-(?:512|maskable-512)\.png$|logo(?:-[a-z]+)*\.png$|animate\.(?:js|css)$|gate\.(?:js|css)$|pwa-register\.js$|manifest\.webmanifest$)/;
const WORKSPACE_PAGE_RE = /^\/(?:db|edit|inv|l)(?:\/(?:index\.html)?)?$/;

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith('starshots-shell-') && key !== CACHE_VERSION)
        .map((key) => caches.delete(key)),
    );
    await self.clients.claim();
  })());
});

function isCacheableStaticResponse(pathname, res) {
  if (!res || !res.ok || res.type !== 'basic') return false;
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (/\.(?:js|mjs|css)$/.test(pathname) && contentType.includes('text/html')) {
    return false;
  }
  return true;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Serve explicitly saved offline /edit preview & thumbnail images from cache first.
  if (url.pathname === '/api/cull-photo-image') {
    event.respondWith((async () => {
      const mediaCache = await caches.open(OFFLINE_MEDIA_CACHE);
      const cached = await mediaCache.match(request);
      if (cached) return cached;
      return fetch(request);
    })());
    return;
  }

  if (url.pathname.startsWith('/api/')) return;

  // Always bypass HTTP cache on HTML navigations so fresh deploys never serve
  // stale HTML pointing to outdated hashed /assets/* bundles.
  if (request.mode === 'navigate' && WORKSPACE_PAGE_RE.test(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_VERSION);
      try {
        const fresh = await fetch(request, { cache: 'no-cache' });
        const contentType = (fresh.headers.get('content-type') || '').toLowerCase();
        if (fresh && fresh.ok && fresh.type === 'basic' && contentType.includes('text/html')) {
          cache.put(request, fresh.clone()).catch(() => {});
        }
        return fresh;
      } catch {
        const cached = await cache.match(request);
        if (cached) return cached;
        throw new Error('Offline and page not cached');
      }
    })());
    return;
  }

  // Cache-first for Vite hashed /assets/* bundles; stale-while-revalidate for static shell assets.
  if (STATIC_ASSET_RE.test(url.pathname)) {
    const isHashedBundle = url.pathname.startsWith('/assets/');
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_VERSION);
      const cached = await cache.match(request);
      if (cached && isHashedBundle && isCacheableStaticResponse(url.pathname, cached)) {
        return cached;
      }

      const networkPromise = fetch(request)
        .then((res) => {
          if (isCacheableStaticResponse(url.pathname, res)) {
            cache.put(request, res.clone()).catch(() => {});
          }
          return res;
        })
        .catch(() => null);

      if (cached && isCacheableStaticResponse(url.pathname, cached)) {
        event.waitUntil(networkPromise);
        return cached;
      }
      const fresh = await networkPromise;
      if (fresh) return fresh;
      return fetch(request);
    })());
  }
});
