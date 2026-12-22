/* The Brew Box — service worker. Pages always come fresh from the network (prices, menu and orders must be current);
   only the offline notice and app icons are kept on the phone. Supabase calls are never touched. */
const CACHE = 'tbb-app-v24';
const KEEP = ['/offline.html', '/assets/img/icon-192.png', '/assets/img/icon-512.png', '/assets/img/favicon.svg', '/assets/img/badge-96.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(KEEP)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  if (r.mode === 'navigate') { e.respondWith(fetch(r).catch(() => caches.match('/offline.html'))); return; }
  if (KEEP.includes(new URL(r.url).pathname)) e.respondWith(caches.match(r).then((m) => m || fetch(r)));
});

// Order alerts ("your order is ready", replies from the store). The message is encrypted end to end by the push service.
// "Ready" works like a restaurant pager: it keeps buzzing (re-alerting every few seconds, up to 3 minutes)
// until the customer taps it, taps "Got it", swipes it away, or opens their order page.
const ORDER_FN = 'https://ebvwhzchflwdrkgwshsl.supabase.co/functions/v1/order-status';
const PAGER_MS = 3 * 60 * 1000, PAGER_EVERY = 5000;
const stopped = new Set();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function seen(url) { // tell the store the customer saw "ready" (stored for customer insights)
  try {
    const u = new URL(url, self.location.origin), ref = u.searchParams.get('ref'), token = u.searchParams.get('t');
    if (!ref || !token) return Promise.resolve();
    return fetch(ORDER_FN, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ref, token, action: 'ready_seen' }) }).catch(() => {});
  } catch (x) { return Promise.resolve(); }
}
async function pager(title, opts) {
  const tag = opts.tag; stopped.delete(tag);
  await self.registration.showNotification(title, opts);
  const until = Date.now() + (String(tag).startsWith('call') ? 35000 : String(tag).startsWith('job') || String(tag).startsWith('neworder') ? 60000 : PAGER_MS); // new order rings the team ~60 s // a call rings ~35 s, a new delivery job ~60 s
  while (Date.now() < until) {
    await sleep(PAGER_EVERY);
    if (stopped.has(tag)) return;
    const open = await self.registration.getNotifications({ tag });
    if (!open.length) return; // dismissed
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (wins.some((c) => c.visibilityState === 'visible' && (c.url.indexOf('order.html') > -1 || c.url.indexOf('rider.html') > -1 || (String(tag).startsWith('neworder') && c.url.indexOf('admin.html') > -1)))) continue; // an open page rings by itself
    await self.registration.showNotification(title, Object.assign({}, opts, { renotify: true }));
  }
}
self.addEventListener('message', (e) => { if (e.data && e.data.stop) { stopped.add(e.data.stop); self.registration.getNotifications({ tag: e.data.stop }).then((l) => l.forEach((n) => n.close())); } });
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (x) { d = { title: 'The Brew Box', body: e.data ? e.data.text() : '' }; }
  if (d.cancel && d.tag) { // another rider took this delivery: stop the ringing and remove it from this phone
    const t = String(d.tag); stopped.add(t);
    e.waitUntil(self.registration.getNotifications({ tag: t }).then((l) => { l.forEach((n) => n.close()); })
      .then(() => self.clients.matchAll({ type: 'window', includeUncontrolled: true })).then((ws) => { ws.forEach((w) => w.postMessage({ jobTaken: t })); })
      .then(() => self.registration.showNotification(d.title || 'Delivery taken', { body: d.body || '', tag: t, silent: true, renotify: false, icon: '/assets/img/rider-icon-192.png?v=1', badge: '/assets/img/badge-96.png?v=1' }))
      .then(() => sleep(4000)).then(() => self.registration.getNotifications({ tag: t })).then((l) => l.forEach((n) => n.close())));
    return;
  }
  if (/^(prep|ready|problem)-/.test(String(d.tag || ''))) e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((ws) => ws.forEach((w) => w.postMessage({ refresh: String(d.tag) })))); // open pages update at once
  const tag = String(d.tag || ''), ready = tag.startsWith('ready'), isCall = tag.startsWith('call'), isJob = tag.startsWith('job'), isNew = tag.startsWith('neworder'), ring = ready || isCall || isJob || isNew;
  const opts = { // a push may name its own icon (rider pushes use the rider icon)
    body: d.body || '', tag: d.tag || 'tbb', renotify: true, requireInteraction: ring || tag.startsWith('rmsg') || tag.startsWith('rpay'),
    icon: /^\/assets\/img\/[\w.-]+\.png(\?v=\d+)?$/.test(String(d.icon || '')) ? d.icon : '/assets/img/icon-192.png?v=3', badge: '/assets/img/badge-96.png?v=1',
    vibrate: ring ? [800, 300, 800, 300, 800, 300, 800] : [200, 100, 200], data: { url: d.url || '/', ready },
    actions: ready ? [{ action: 'ack', title: '✓ Got it' }] : isCall ? [{ action: 'open', title: '📞 Answer' }] : isJob ? [{ action: 'open', title: '🛵 Open' }] : isNew ? [{ action: 'open', title: '📋 Open orders' }] : [],
  };
  e.waitUntil(ring ? pager(d.title || 'Your order is ready!', opts) : self.registration.showNotification(d.title || 'The Brew Box', opts));
});
self.addEventListener('notificationclose', (e) => {
  stopped.add(e.notification.tag);
  if (!e.notification.data || !e.notification.data.ready) return;
  stopped.add(e.notification.tag); e.waitUntil(seen(e.notification.data.url));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const data = e.notification.data || {};
  stopped.add(e.notification.tag);
  const url = new URL(data.url || '/', self.location.origin).href;
  const work = [data.ready ? seen(url) : Promise.resolve()];
  if (e.action !== 'ack') work.push(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) if (c.url.split('#')[0] === url.split('#')[0] && 'focus' in c) return c.focus();
    return self.clients.openWindow(url);
  }));
  e.waitUntil(Promise.all(work));
});
