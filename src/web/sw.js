// QuickPDF offline support. The version below changes with every build, which is how the
// browser notices that an update is available.
const VERSION = '{{VERSION}}';
const CACHE = 'quickpdf-' + VERSION;
const FILES = ['./', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((u) => new Request(u, { cache: 'reload' })))));
  // No skipWaiting here: the app asks first ("A new version is ready. Restart now?").
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('quickpdf-') && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => { if (event.data === 'skip-waiting') self.skipWaiting(); });

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // The app's settings file (which Edge reads for file opening etc.): always the latest when online,
    // so Edge's update check never sees an old copy.
    if (new URL(req.url).pathname.endsWith('manifest.webmanifest')) {
      try { return await fetch(req, { cache: 'no-store' }); } catch (e) { return (await cache.match(req, { ignoreSearch: true })) || Response.error(); }
    }
    const hit = req.mode === 'navigate' ? await cache.match('./') : await cache.match(req, { ignoreSearch: true });
    return hit || fetch(req);
  })());
});
