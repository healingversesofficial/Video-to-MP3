// Makes the app open and convert without internet after the first use.
// The build fills in the version and the file list.
const VERSION = '__VERSION__';
const FILES = __FILES__;
// Other apps can share this address, so every name carries this app's scope.
const PREFIX = `video-to-audio ${self.registration.scope} `;
const APP_CACHE = `${PREFIX}app-${VERSION}`;
const ENGINE_CACHE = `${PREFIX}engine-__ENGINE_VERSION__`; // filled by engine.js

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
      if (name.startsWith(PREFIX) && name !== APP_CACHE && name !== ENGINE_CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const { scope } = self.registration;
  const url = request.url.replace(/[?#].*$/, '');
  if (!url.startsWith(scope)) return;
  // Some hosts redirect index.html to the folder, and a stored redirect cannot
  // open a page, so both addresses get the page stored for the folder.
  const key = request.mode === 'navigate' && url === `${scope}index.html` ? scope : url;

  event.respondWith((async () => {
    for (const name of [APP_CACHE, ENGINE_CACHE]) {
      if (!(await caches.has(name))) continue;
      const cached = await (await caches.open(name)).match(key);
      if (cached) return cached;
    }
    return fetch(request);
  })());
});
