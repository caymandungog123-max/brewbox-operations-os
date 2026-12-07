/* The Brew Box — service worker. Pages always come fresh from the network (prices, menu and orders must be current);
   only the offline notice and app icons are kept on the phone. Supabase calls are never touched. */
const CACHE = 'tbb-app-v1';
const KEEP = ['/offline.html', '/assets/img/icon-192.png', '/assets/img/icon-512.png', '/assets/img/favicon.svg'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(KEEP)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  if (r.mode === 'navigate') { e.respondWith(fetch(r).catch(() => caches.match('/offline.html'))); return; }
  if (KEEP.includes(new URL(r.url).pathname)) e.respondWith(caches.match(r).then((m) => m || fetch(r)));
});
