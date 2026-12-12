const CACHE_NAME = 'pdf2cbt-studio-v2';
const RELATIVE_ASSETS = [
  './',
  'create/',
  'tests/',
  'analysis/',
  'settings/',
  'manifest.webmanifest',
  'pdf.worker.min.mjs',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'sample-jee-paper.pdf',
  'sample-answer-key.pdf',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      const scope = self.registration.scope;
      return Promise.allSettled(
        RELATIVE_ASSETS.map((rel) => {
          const url = new URL(rel, scope).href;
          return fetch(url, { cache: 'no-cache' })
            .then((res) => {
              if (res && res.ok) return cache.put(url, res);
            })
            .catch(() => undefined);
        })
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  // Cache-first for immutable Next.js static assets, PDF worker, icons, fonts
  if (
    url.pathname.includes('/_next/static/') ||
    url.pathname.endsWith('/pdf.worker.min.mjs') ||
    url.pathname.includes('/icons/') ||
    url.pathname.endsWith('.pdf')
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((c) => c.put(request, copy));
          }
          return response;
        });
      })
    );
    return;
  }

  // Network-first with cache fallback for HTML navigations
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((c) => c.put(request, copy));
          }
          return response;
        })
        .catch(() =>
          caches.match(request).then((cached) => cached || caches.match('/'))
        )
    );
    return;
  }

  // Stale-while-revalidate for other GET assets
  event.respondWith(
    caches.match(request).then((cached) => {
      const fetchPromise = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((c) => c.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || fetchPromise;
    })
  );
});
