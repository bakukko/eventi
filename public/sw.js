// Service worker minimale per l'installabilità della PWA.
// Non intercetta né memorizza le API né le pagine private della dashboard.
const VERSION = 'eventi-pwa-v1';
const ASSETS = [
  '/login',
  '/style.css',
  '/login.js',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(VERSION).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // sempre dalla rete

  if (req.mode === 'navigate') {
    // rete prima; offline mostra la pagina di accesso in cache
    event.respondWith(fetch(req).catch(() => caches.match('/login')));
    return;
  }

  if (ASSETS.includes(url.pathname)) {
    // rete prima (così gli aggiornamenti si vedono subito), cache come riserva offline
    event.respondWith(
      fetch(req).then(res => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then(cache => cache.put(req, copy));
        }
        return res;
      }).catch(() => caches.match(req))
    );
  }
});
