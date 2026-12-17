// GP Flow service worker: caches the app shell only, so the editor opens offline and loads fast.
// It never caches API responses: only same-origin GETs of the app's own files are touched. Google, Ollama,
// the runner, Telegram and every other origin go straight to the network.
const CACHE = 'gpflow-shell-v1';
const SHELL = ['./', './index.html', './manifest.webmanifest', './favicon.svg', './logo.svg', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('gpflow-shell-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return; // APIs and other sites: not touched
  const scope = new URL(self.registration.scope);
  if (!url.pathname.startsWith(scope.pathname)) return;
  if (req.mode === 'navigate') {
    // Pages: network first (always the newest app), cached shell when offline.
    e.respondWith(fetch(req).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put('./index.html', copy)); return r; })
      .catch(() => caches.match('./index.html')));
    return;
  }
  if (/\/assets\/|\.(svg|png|webmanifest)$/.test(url.pathname)) {
    // Built files have content hashes in their names: cache first is safe.
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((r) => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return r;
    })));
  }
});
