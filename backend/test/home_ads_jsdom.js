// Run: npm i jsdom@24 --prefix /tmp/tools && node backend/test/home_ads_jsdom.js .
// jsdom test of the Home banner ads: the shared renderer (banner.js), the Home carousel with ads + view/tap counting (home.js),
// the banner preview page, and the back office screen (ads-admin.js: list, editor, size checks, save, results).
const { JSDOM, VirtualConsole } = require('/tmp/tools/node_modules/jsdom');
const fs = require('fs'), path = require('path');
const ROOT = process.argv[2] || '.', W = (f) => fs.readFileSync(path.join(ROOT, 'website', f), 'utf8');
let fails = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  FAIL ') + m); if (!c) fails++; };
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 30));
function mkdom(body, url) {
  const vc = new VirtualConsole(), errs = []; vc.on('jsdomError', (e) => { if (!/Not implemented/.test(e.message)) errs.push(e.message); });
  const dom = new JSDOM('<!doctype html><head></head><body>' + (body || '') + '</body>', { url: url || 'http://localhost/index.html', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc });
  return { dom, w: dom.window, errs };
}
const PRODS = [{ id: 'sikwate', name: 'Sikwate', tag: 'SIGNATURE', description: 'Rich, familiar, and close to the heart', sizes: [{ price: 195 }, { price: 215 }], media: { slug: 'sikwate' }, available: true },
  { id: 'spanish-latte', name: 'Spanish Latte', tag: 'BESTSELLER', description: 'Sweet and creamy', sizes: [{ price: 175 }], media: { slug: 'spanish-latte' }, available: true }];

(async () => {
  /* 1. renderer */
  let { w } = mkdom(); w.eval(W('assets/banner.js')); const B = w.TBBBanner, M = 'https://x/site-media/';
  let h = B.slide({ id: 'a1', template: 'drink', product_id: 'sikwate' }, PRODS, { media: M });
  ok(/ah-t-drink th-forest/.test(h) && /hero\/sikwate\.webp/.test(h) && /<h2 class="ah-name">Sikwate<\/h2>/.test(h), 'drink: menu item name and photo, forest color');
  ok(/<small>FROM<\/small><b>₱195<\/b>/.test(h) && /SIGNATURE/.test(h) && /menu\.html#p=sikwate/.test(h) && /data-ad="a1"/.test(h), 'drink: FROM lowest price, menu label, opens the item, tagged for counting');
  h = B.slide({ id: 'a2', template: 'drink', product_id: 'sikwate', title: 'Sikwate Sunday', price: 150, price_label: 'PROMO', theme: 'gold', image_phone: 'ads/cup.webp' }, PRODS, { media: M });
  ok(/th-gold/.test(h) && /PROMO<\/small><b>₱150/.test(h) && /site-media\/ads\/cup\.webp/.test(h) && !/hero\/sikwate/.test(h), 'drink: own title, price, theme and cup photo');
  h = B.slide({ id: 'a3', template: 'photo', title: 'New Year', image_phone: 'ads/p.jpg', image_pc: 'ads/d.jpg', link: 'catering.html' }, PRODS, { media: M });
  ok(/<source media="\(min-width:760px\)" srcset="https:\/\/x\/site-media\/ads\/d\.jpg">/.test(h) && /<img src="https:\/\/x\/site-media\/ads\/p\.jpg"/.test(h) && /href="catering\.html"/.test(h) && !/ah-price/.test(h), 'photo: phone + PC pictures, own page link, no badge without price');
  h = B.slide({ id: 'a4', template: 'poster', title: 'Buy 1 take 1', image_phone: 'ads/p.jpg' }, PRODS, { media: M });
  ok(/ah-t-poster/.test(h) && !/ah-cap/.test(h) && /alt="Buy 1 take 1"/.test(h) && !/<source/.test(h), 'poster: picture only, words as alt text, one picture used for both');
  h = B.slide({ id: 'a5', template: 'announce', title: '<b>Closed</b> Jan 5', body: 'Inventory day', theme: 'cream', cta_label: 'See hours' }, PRODS, { media: M, preview: true });
  ok(/&lt;b&gt;Closed&lt;\/b&gt;/.test(h) && /th-cream/.test(h) && /SEE HOURS →/.test(h) && /href="#"/.test(h) && /logo-mark\.svg/.test(h), 'announce: words escaped, theme, button text; preview links go nowhere');
  ok(B.SIZES.phone.w === 1200 && B.SIZES.phone.h === 1000 && B.SIZES.pc.w === 2200 && B.SIZES.pc.h === 760, 'size guide: phone 1200×1000, PC 2200×760');
  ok(w.document.getElementById('tbb-banner-css') && /\.ah-slide\{/.test(B.css) && /th-night/.test(B.css), 'slide CSS injected once from one place');

  /* 2. Home page */
  async function home(ads, settings) {
    const d = mkdom('<div class="native"></div>'); const win = d.w, calls = [];
    win.IntersectionObserver = class { constructor(cb) { this.cb = cb; win.__io = this; } observe(el) { (this.els = this.els || []).push(el); } };
    win.matchMedia = () => ({ matches: true });
    win.fetch = (url, o) => { calls.push({ url, o }); const u = String(url);
      const j = /home_ads/.test(u) ? ads : /products/.test(u) ? PRODS : /home_menu_slides/.test(u) ? [settings] : /store_settings/.test(u) ? [{ delivery: true, store_lat: 1 }] : /promos/.test(u) ? [] : true;
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(j) }); };
    win.eval(W('assets/config.js')); win.eval(W('assets/banner.js')); win.eval(W('assets/home.js'));
    await tick(60); return { win, calls, errs: d.errs };
  }
  let H = await home([{ id: 'ad-1', template: 'drink', product_id: 'sikwate', title: 'Sikwate Sunday' }, { id: 'ad-2', template: 'announce', title: 'Catering', link: 'catering.html' }], { home_menu_slides: true });
  let sl = H.win.document.querySelectorAll('#ah-track .ah-slide');
  ok(sl.length === 4 && sl[0].dataset.ad === 'ad-1' && sl[1].dataset.ad === 'ad-2' && !sl[2].dataset.ad, 'Home: running ads first, then the signature drink slides');
  ok(H.win.document.querySelectorAll('#ah-dots button').length === 4 && H.errs.length === 0, 'Home: a dot per slide, no page errors ' + H.errs.join(' | '));
  H.win.__io.cb([{ isIntersecting: true, intersectionRatio: 0.9, target: sl[0] }]); H.win.__io.cb([{ isIntersecting: true, intersectionRatio: 0.9, target: sl[0] }]);
  H.win.__io.cb([{ isIntersecting: true, intersectionRatio: 0.9, target: sl[2] }]);
  let tr = H.calls.filter((c) => /rpc\/ad_track/.test(c.url)).map((c) => JSON.parse(c.o.body));
  ok(tr.length === 1 && tr[0].p_ad === 'ad-1' && tr[0].p_kind === 'view' && /^[a-z0-9]{20}$/.test(tr[0].p_session) && tr[0].p_device === 'pc', 'Home: one view per ad per visit; menu slides not counted');
  sl[1].dispatchEvent(new H.win.MouseEvent('click', { bubbles: true, cancelable: true }));
  tr = H.calls.filter((c) => /rpc\/ad_track/.test(c.url)).map((c) => JSON.parse(c.o.body));
  const tap = JSON.parse(H.win.localStorage.getItem('tbb_ad_tap'));
  ok(tr.length === 2 && tr[1].p_kind === 'tap' && tr[1].p_ad === 'ad-2' && tap.id === 'ad-2' && Date.now() - tap.at < 5000, 'Home: a tap is counted and remembered for the order');
  H = await home([{ id: 'ad-1', template: 'poster', image_phone: 'ads/x.jpg' }], { home_menu_slides: false });
  ok(H.win.document.querySelectorAll('#ah-track .ah-slide').length === 1, 'Home: signature slides switched off = only the ads');
  H = await home([], { home_menu_slides: true });
  ok(H.win.document.querySelectorAll('#ah-track .ah-slide').length === 2 && !H.win.document.querySelector('[data-ad]'), 'Home: no ads = the usual drink slides');

  /* 3. preview page */
  { const html = W('banner-preview.html'); ok(/assets\/banner\.js/.test(html) && /e\.origin !== location\.origin/.test(html) && /clamp\(16px,5vw,72px\)/.test(html), 'preview page: same renderer and side margins, only listens to our own back office'); }

  /* 4. back office */
  const admin = W('admin.html'), sec = admin.slice(admin.indexOf('<section id="t-ads"'), admin.indexOf('<section id="t-strategy"'));
  ok(/data-tab="ads"/.test(admin) && /ads-admin\.js/.test(admin) && /ads: isOwner/.test(W('assets/admin.js')), 'back office: tab for the Owner only');
  const D = mkdom(sec, 'http://localhost/admin.html'), aw = D.w; const log = [];
  let ROWS = [
    { id: 'r1', name: 'Sikwate push', template: 'drink', theme: 'forest', title: 'Sikwate', product_id: 'sikwate', cta_label: 'Order now', starts_at: new Date(Date.now() - 864e5).toISOString(), ends_at: null, days: [], daily_from: null, daily_to: null, active: true, sort: 0 },
    { id: 'r2', name: 'New Year', template: 'photo', title: 'New Year', cta_label: 'Order now', image_phone: 'ads/p.jpg', starts_at: new Date(Date.now() + 864e5).toISOString(), ends_at: null, days: [], active: true, sort: 1 },
    { id: 'r3', name: 'Old', template: 'poster', image_phone: 'ads/x.jpg', cta_label: 'Order now', starts_at: new Date(Date.now() - 5 * 864e5).toISOString(), ends_at: new Date(Date.now() - 864e5).toISOString(), days: [], active: true, sort: 2 }];
  const q = (table) => { const o = { _t: table, select() { return o; }, order() { return o; }, eq(k, v) { o._eq = [k, v]; return o; }, maybeSingle() { return Promise.resolve({ data: { home_menu_slides: true } }); },
    update(r) { log.push(['update', table, r]); o._w = 1; return o; }, insert(r) { log.push(['insert', table, r]); return Promise.resolve({ error: null }); }, delete() { log.push(['delete', table]); return o; },
    then(res) { return Promise.resolve(o._w || o._eq ? { error: null } : { data: table === 'home_ads' ? ROWS : PRODS, error: null }).then(res); } }; return o; };
  const RESULTS = [{ id: 'r1', views: 420, taps: 17, tap_rate: 4.0, phone_views: 380, pc_views: 40, orders: 3, sales: 615, order_rate: 17.6, store: { orders: 30, sales: 6000, before_orders: 25, before_sales: 5000, days: 1 }, daily: [{ day: '2027-01-01', views: 420, taps: 17, orders: 3, sales: 615 }], verdict: 'working', on_now: true }];
  aw.TBB = { SUPABASE_URL: 'https://x.supabase.co' }; const toasts = [];
  aw.TBBAdmin = { isOwner: () => true, esc: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), toast: (t, b) => toasts.push([t, b]),
    sb: { from: q, rpc: (n, a) => { log.push(['rpc', n, a]); return Promise.resolve({ data: a && a.p_id ? RESULTS.filter((x) => x.id === a.p_id) : RESULTS, error: null }); }, storage: { from: () => ({ upload: (p) => { log.push(['upload', p]); return Promise.resolve({ error: null }); } }) } } };
  aw.HTMLElement.prototype.scrollIntoView = function () {};
  aw.eval(W('assets/banner.js')); aw.eval(W('assets/ads-admin.js'));
  aw.TBBAds.open(); await tick(60);
  const doc = aw.document, txt = () => doc.getElementById('ad-list').textContent;
  ok(/SHOWING NOW/.test(txt()) && /SCHEDULED/.test(txt()) && /ENDED/.test(txt()) && /WORKING/.test(txt()), 'list: showing now / scheduled / ended, with the verdict');
  ok(/420/.test(txt()) && /4%/.test(txt()) && /₱615/.test(txt()), 'list: views, tap rate and sales from taps');
  doc.querySelector('[data-r="r1"]').click(); await tick();
  const rt = doc.getElementById('ad-res').textContent;
  ok(/17\.6%/.test(rt) && /380/.test(rt) && /\+20%/.test(rt) && /within 24 hours/.test(rt) && /Jan 1/.test(rt), 'results: orders per tap, phone vs PC, store orders vs before (+20%), how it counts, by day');
  doc.getElementById('ad-new').click(); await tick();
  ok(!doc.getElementById('ad-edit').hidden && doc.querySelectorAll('#ad-tpls [data-tpl]').length === 4 && doc.querySelectorAll('#ad-frames iframe').length === 3, 'editor: 4 designs, 3 preview sizes');
  ok(/1000 × 1250/.test(doc.getElementById('ad-cut').textContent) && doc.querySelector('[data-f=cutout]').hidden === false, 'editor: drink shows the cup photo guide');
  doc.querySelector('[data-tpl=poster]').click(); await tick();
  const pics = doc.getElementById('ad-pics').textContent;
  ok(/1200 × 1000/.test(pics) && /2200 × 760/.test(pics) && /1080 × 880/.test(pics) && /110 px/.test(pics) && /phone-banner-1200x1000\.png/.test(doc.getElementById('ad-pics').innerHTML), 'editor: poster shows phone + PC sizes, safe area, word sizes, guide downloads');
  ok(doc.querySelector('[data-f=kicker]').hidden && !doc.querySelector('[data-f=title]').hidden && /screen reader/.test(doc.getElementById('ad-title-l').textContent), 'editor: poster hides the words we draw, keeps a description');
  doc.querySelector('[data-tpl=drink]').click();
  const ti = doc.getElementById('ad-title'); ti.value = 'This title is way too long to fit'; ti.dispatchEvent(new aw.Event('input', { bubbles: true }));
  ok(/33 \/ 24/.test(ti.parentNode.textContent) && ti.parentNode.querySelector('.ad-cnt.bad'), 'editor: character counter warns when words won’t fit');
  doc.getElementById('ad-name').value = 'Breakfast'; doc.getElementById('ad-form').dispatchEvent(new aw.Event('submit', { cancelable: true })); await tick();
  ok(/too long/.test(doc.getElementById('ad-out').textContent) && !log.some((l) => l[0] === 'insert'), 'save: too-long words refused before saving');
  ti.value = 'Pamahaw combo'; doc.getElementById('ad-prod').value = 'sikwate'; doc.getElementById('ad-from').value = '06:00'; doc.getElementById('ad-to').value = '10:00';
  doc.querySelector('#ad-days [data-d="1"]').click(); doc.querySelector('#ad-days [data-d="2"]').click();
  doc.getElementById('ad-start').value = '2027-01-04T06:00'; doc.getElementById('ad-end').value = '2027-01-31T23:00';
  doc.getElementById('ad-form').dispatchEvent(new aw.Event('input', { bubbles: true }));
  doc.getElementById('ad-form').dispatchEvent(new aw.Event('submit', { cancelable: true })); await tick();
  const ins = log.filter((l) => l[0] === 'insert')[0];
  ok(ins && ins[2].name === 'Breakfast' && ins[2].template === 'drink' && ins[2].title === 'Pamahaw combo' && ins[2].product_id === 'sikwate' && ins[2].link === null, 'save: new ad with its design, words and menu item');
  ok(ins && ins[2].starts_at === '2027-01-03T22:00:00.000Z' && ins[2].ends_at === '2027-01-31T15:00:00.000Z' && ins[2].days.join() === '1,2' && ins[2].daily_from === '06:00' && ins[2].daily_to === '10:00', 'save: schedule in Philippine time, days and daily hours');
  ok(/Saved\. It shows on the Home page from/.test((toasts[toasts.length - 1] || [''])[0]), 'save: says when it will show');
  // onNow mirrors the database rule
  const on = aw.TBBAds._onNow, base = { active: true, starts_at: '2027-01-01T00:00:00Z', ends_at: null, days: [], daily_from: null, daily_to: null };
  const t9 = Date.parse('2027-01-04T01:00:00Z'), t11 = Date.parse('2027-01-04T03:00:00Z'), t130 = Date.parse('2027-01-04T17:30:00Z');
  ok(on(base, t9) && on(Object.assign({}, base, { days: [1] }), t9) && !on(Object.assign({}, base, { days: [2] }), t9), 'status: days of the week in Philippine time');
  ok(on(Object.assign({}, base, { daily_from: '06:00', daily_to: '10:00' }), t9) && !on(Object.assign({}, base, { daily_from: '06:00', daily_to: '10:00' }), t11) && on(Object.assign({}, base, { daily_from: '22:00', daily_to: '02:00' }), t130), 'status: daily hours, also past midnight');
  // pause
  doc.querySelector('[data-t="r1"]').click(); await tick();
  ok(log.some((l) => l[0] === 'update' && l[1] === 'home_ads' && l[2].active === false), 'pause switches the ad off');
  ok(D.errs.length === 0, 'no page errors ' + D.errs.join(' | '));
  console.log(fails ? fails + ' FAILED' : 'all passed'); process.exit(fails ? 1 : 0);
})();
