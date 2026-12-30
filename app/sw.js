// Makes the app open and convert without internet after the first use.
// The build fills in the version and the file list.
const VERSION = '__VERSION__';
const FILES = __FILES__;
const ENGINE_CACHE = 'engine-__ENGINE_VERSION__';
const APP_CACHE = `app-${VERSION}`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(APP_CACHE)
      .then((cache) => cache.addAll(FILES.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name !== APP_CACHE && name !== ENGINE_CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || request.headers.has('range')) return;
  if (!url.href.startsWith(self.registration.scope)) return;

  event.respondWith((async () => {
    const cached = await caches.match(request, { ignoreSearch: request.mode === 'navigate' });
    if (cached) return cached;
    const response = await fetch(request);
    // The engine is large, so it is kept only once someone actually converts.
    if (response.ok && url.pathname.includes('/vendor/')) {
      const copy = response.clone();
      event.waitUntil(caches.open(ENGINE_CACHE).then((cache) => cache.put(request, copy)).catch(() => {}));
    }
    return response;
  })());
});
