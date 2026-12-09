/* The Brew Box — service worker. Pages always come fresh from the network (prices, menu and orders must be current);
   only the offline notice and app icons are kept on the phone. Supabase calls are never touched. */
const CACHE = 'tbb-app-v3';
const KEEP = ['/offline.html', '/assets/img/icon-192.png', '/assets/img/icon-512.png', '/assets/img/favicon.svg'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(KEEP)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  if (r.mode === 'navigate') { e.respondWith(fetch(r).catch(() => caches.match('/offline.html'))); return; }
  if (KEEP.includes(new URL(r.url).pathname)) e.respondWith(caches.match(r).then((m) => m || fetch(r)));
});

// Order alerts ("your order is ready", replies from the store). The message is encrypted end to end by the push service.
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (x) { d = { title: 'The Brew Box', body: e.data ? e.data.text() : '' }; }
  const ready = String(d.tag || '').startsWith('ready');
  e.waitUntil(self.registration.showNotification(d.title || 'The Brew Box', {
    body: d.body || '', tag: d.tag || 'tbb', renotify: true, requireInteraction: ready,
    icon: '/assets/img/icon-192.png?v=2', badge: '/assets/img/icon-192.png?v=2',
    vibrate: ready ? [400, 150, 400, 150, 800] : [200, 100, 200], data: { url: d.url || '/' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) if (c.url.split('#')[0] === url.split('#')[0] && 'focus' in c) return c.focus();
    return self.clients.openWindow(url);
  }));
});
