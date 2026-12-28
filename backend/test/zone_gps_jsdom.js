// Checkout in the customer app with "fee follows the live location" ON: the fee comes from the barangay the phone is in,
// the barangay chips can't be tapped, the fee follows the phone as it moves, and the order sends the GPS reading.
// Run: test/run_zone_gps.sh (needs jsdom; zones and the barangay map come from the local test database).
const { JSDOM, VirtualConsole } = require(process.env.JSDOM || 'jsdom');
const fs = require('fs'), path = require('path'), cp = require('child_process');
const ROOT = path.join(__dirname, '../..');
let fails = 0; const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const q = (s) => JSON.parse(cp.execFileSync('psql', ['-h', '/tmp', '-p', process.env.PGPORT || '55432', '-U', 'postgres', '-d', 'tbbzone', '-At', '-c', s]).toString() || '[]');
const ZONES = q("select coalesce(json_agg(z order by sort, fee), '[]') from (select id,name,fee,lat,lng,radius_km::float,samples,areas,sort from delivery_zones where active) z");
const AREAS = q("select coalesce(json_agg(a), '[]') from barangay_areas a");
const html = fs.readFileSync(path.join(ROOT, 'website/menu.html'), 'utf8');
const vc = new VirtualConsole(); const errs = [];
vc.on('jsdomError', e => { if (!/Not implemented|Could not load|scrollIntoView|matchMedia|IntersectionObserver/.test(e.message)) errs.push(e.message); });
const dom = new JSDOM(html, { url: 'http://localhost:8765/menu.html', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc });
const w = dom.window, $ = (id) => w.document.getElementById(id);
w.scrollTo = () => {}; w.Element.prototype.scrollTo = function () {}; w.Element.prototype.scrollBy = function () {}; w.HTMLElement.prototype.scrollIntoView = function () {}; w.matchMedia = () => ({ matches: false, addListener() {}, addEventListener() {} });
w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
w.HTMLMediaElement.prototype.play = () => Promise.resolve(); w.HTMLMediaElement.prototype.pause = () => {};
const watchers = {}; let wid = 0;
Object.defineProperty(w.navigator, 'geolocation', { configurable: true, value: { watchPosition(s) { watchers[++wid] = s; return wid; }, clearWatch(id) { delete watchers[id]; }, getCurrentPosition() {} } });
const emit = (lat, lng, acc) => Object.values(watchers).forEach((s) => s({ coords: { latitude: lat, longitude: lng, accuracy: acc } }));
const S = { id: 1, ordering_open: true, dine_in: true, take_out: true, delivery: true, store_lat: 8.652959, store_lng: 124.755368, accept_cash: true, accept_qr: false, require_account: false, zone_by_gps: true, zone_pin_max_m: 150, delivery_fee: 0 };
const resp = (o, st = 200) => Promise.resolve({ ok: st < 300, status: st, json: () => Promise.resolve(o) });
let sent = null;
w.fetch = (url, opt) => {
  url = String(url);
  if (url.includes('/rest/v1/store_settings')) return resp([S]);
  if (url.includes('/rest/v1/delivery_zones')) return resp(ZONES);
  if (url.includes('/rest/v1/barangay_areas')) return resp(AREAS);
  if (url.includes('/rest/v1/products')) return resp([{ id: 'americano', name: 'Americano', category: 'Coffee', sizes: [{ label: 'Hot 8 oz', price: 160 }], available: true, sort: 10, media: {} }]);
  if (url.includes('/rest/v1/')) return resp([]);
  if (url.includes('/functions/v1/place-order')) { sent = JSON.parse(opt.body); return resp({ error: 'test stop' }, 409); }
  return resp({});
};
w.L = undefined;
w.localStorage.setItem('tbb_cart', JSON.stringify([{ id: 'americano', size: 0, qty: 1 }]));
w.localStorage.setItem('tbb_zone', String(ZONES.find((z) => z.name === 'Upper Jasaan').id)); // a cheaper barangay remembered from before
const srcs = [...html.matchAll(/<script(?: [^>]*)?src="assets\/([^"?]+)[^"]*"/g)].map(m => m[1]).filter(f => !/receipt|passkey|app\.js|appnav|riders-near/.test(f));
const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
for (const f of ['site.js', 'config.js']) w.eval(fs.readFileSync(path.join(ROOT, 'website/assets', f), 'utf8'));
for (const s of inline) { try { w.eval(s); } catch (e) {} }
for (const f of srcs.filter(f => !['site.js', 'config.js'].includes(f))) { try { w.eval(fs.readFileSync(path.join(ROOT, 'website/assets', f), 'utf8')); } catch (e) { errs.push(f + ': ' + e.message); } }
w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
(async () => {
  await sleep(400); $('go-checkout').click(); await sleep(300); $('ot-deliv').click(); await sleep(300);
  const chipOn = () => { const b = w.document.querySelector('#zone-chips [aria-checked="true"] span'); return b ? b.textContent : null; };
  ok($('zone-chips').classList.contains('lock'), 'barangay chips are locked (shown, not tappable)');
  ok(chipOn() === null, 'the remembered Upper Jasaan is NOT used before the phone is found');
  ok(/Use my location/.test($('pin-fare').textContent), 'fee box asks for the location first: ' + $('pin-fare').textContent);
  $('pin-gps').click(); await sleep(50);
  emit(8.65365604718287, 124.747844004937, 8); await sleep(100);
  ok(/You’re in Lower Jasaan/.test($('pin-fare').textContent) && /₱30/.test($('pin-fare').textContent), 'phone in Lower Jasaan → ' + $('pin-fare').textContent.trim());
  ok(chipOn() === 'Lower Jasaan', 'Lower Jasaan chip lights up by itself');
  w.document.querySelector('#zone-chips [data-zone="' + ZONES.find((z) => z.name === 'Upper Jasaan').id + '"]').click(); await sleep(50);
  ok(chipOn() === 'Lower Jasaan' && /can’t be picked by hand/.test($('pin-status').textContent), 'tapping Upper Jasaan does nothing and says why');
  emit(8.6444909506441, 124.760475123562, 9); await sleep(100);
  ok(/Kimaya/.test($('pin-fare').textContent) && /₱40/.test($('pin-fare').textContent), 'phone moves to Kimaya → fee follows: ' + $('pin-fare').textContent.trim());
  const cor = AREAS.find((a) => a.name === 'Corrales'); const cp2 = { lat: (cor.min_lat + cor.max_lat) / 2, lng: (cor.min_lng + cor.max_lng) / 2 };
  ok(w.TBBZoneGeo.inArea(cor, cp2), '(test point is inside Corrales)');
  emit(cp2.lat, cp2.lng, 9); await sleep(100);
  ok(/We don’t deliver to Corrales/.test($('pin-fare').textContent), 'phone in Corrales → ' + $('pin-fare').textContent.trim());
  emit(8.65365604718287, 124.747844004937, 650); await sleep(100);
  ok(/Lower Jasaan|Corrales/.test($('pin-fare').textContent) || /too rough/.test($('pin-fare').textContent), 'a rough ±650 m reading does not replace a good one');
  emit(8.652959, 124.755368, 7); await sleep(100);
  ok(/Upper Jasaan/.test($('pin-fare').textContent) && /₱25/.test($('pin-fare').textContent), 'back at the store → Upper Jasaan ₱25');
  $('co-name').value = 'Juan Dela Cruz'; $('co-phone').value = '0917 123 4567'; $('co-landmark').value = 'blue gate';
  const cash = w.document.querySelector('input[name="pay"][value="cash"]'); if (cash) { cash.checked = true; cash.dispatchEvent(new w.Event('change', { bubbles: true })); }
  $('co-terms').checked = true; $('co-terms').dispatchEvent(new w.Event('change', { bubbles: true }));
  $('co-form').dispatchEvent(new w.Event('submit', { cancelable: true, bubbles: true })); await sleep(200);
  ok(!!sent, 'order sent');
  ok(sent && sent.gps && Math.abs(sent.gps.lat - 8.652959) < 1e-6 && sent.gps.acc === 7 && sent.gps.age >= 0, 'order carries the phone’s GPS reading for the server check');
  ok(sent && sent.delivery_fee === 25 && String(sent.zone) === String(ZONES.find((z) => z.name === 'Upper Jasaan').id), 'order shows ₱25 Upper Jasaan (the server works it out again)');
  ok(errs.length === 0, 'no script errors ' + errs.slice(0, 3).join(' | '));
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})();
