const CACHE_VERSION = 'starshots-shell-v1';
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

  // Network-first for workspace HTML shells so deploys always stay fresh,
  // with cache fallback if momentarily offline.
  if (request.mode === 'navigate' && WORKSPACE_PAGE_RE.test(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_VERSION);
      try {
        const fresh = await fetch(request);
        if (fresh && fresh.ok && fresh.type === 'basic') {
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
      if (cached && isHashedBundle) return cached;

      const networkPromise = fetch(request)
        .then((res) => {
          if (res && res.ok && res.type === 'basic') {
            cache.put(request, res.clone()).catch(() => {});
          }
          return res;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(networkPromise);
        return cached;
      }
      const fresh = await networkPromise;
      if (fresh) return fresh;
      return fetch(request);
    })());
  }
});
