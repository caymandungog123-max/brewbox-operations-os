/* The Brew Box back office — Home banner ads (Owner only).
   Pick a ready-made design, add words and pictures with the size guide, see it at phone / small laptop / PC width,
   schedule it in Philippine time, and read its results (views, taps, orders and ₱ from taps, store orders while it ran).
   Saved in public.home_ads; the Home page shows running ads by itself (assets/home.js + assets/banner.js). */
(function (root) {
  'use strict';
  var A, sb, esc, toast, B = root.TBBBanner, T = root.TBB;
  var MEDIA = T.SUPABASE_URL + '/storage/v1/object/public/site-media/';
  var ADS = [], RES = {}, PRODS = [], cur = null, draft = null, frames = [], opened = false;
  var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var PAGES = [['', 'Menu (default)'], ['catering.html', 'Catering'], ['rewards.html', 'Rewards'], ['giftcard.html', 'Gift card'], ['story.html', 'Our story'], ['store.html', 'Our store'], ['roots.html', 'Our roots']];
  var VERDICT = {
    too_early: ['TOO EARLY', '#8C7B63', 'Fewer than 100 views so far. Give it a few more days.'],
    working: ['WORKING', '#3F6421', 'At least 3 in every 100 people who see it tap it, and it brought orders.'],
    ok: ['OK', '#A8874E', 'People tap it. Watch whether the taps turn into orders.'],
    weak: ['WEAK', '#8A2A14', 'Fewer than 1 in 100 people who see it tap it. Try a new picture, offer or words.']
  };
  function $(id) { return document.getElementById(id); }
  function peso(n) { return '₱' + Number(n || 0).toLocaleString('en-PH'); }
  function local(iso) { if (!iso) return ''; return new Date(new Date(iso).getTime() + 8 * 3600e3).toISOString().slice(0, 16); }
  function isoOf(v) { return v ? new Date(v + ':00+08:00').toISOString() : null; }
  function when(iso) { return new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  function hm(t) { if (!t) return ''; var p = String(t).split(':'), h = +p[0], m = p[1]; return (h % 12 || 12) + ':' + m + (h < 12 ? ' AM' : ' PM'); }

  // same rule as the database (private.home_ad_on_at), so the list shows what customers see now
  function onNow(a, t) {
    t = t || Date.now(); if (!a.active || new Date(a.starts_at) > t || (a.ends_at && new Date(a.ends_at) <= t)) return false;
    var m = new Date(t + 8 * 3600e3), dow = m.getUTCDay(), mins = m.getUTCHours() * 60 + m.getUTCMinutes();
    if (a.days && a.days.length && a.days.indexOf(dow) < 0) return false;
    if (a.daily_from && a.daily_to) { var f = toMin(a.daily_from), e = toMin(a.daily_to); return f < e ? mins >= f && mins < e : mins >= f || mins < e; }
    return true;
  }
  function toMin(t) { var p = String(t).split(':'); return +p[0] * 60 + +p[1]; }
  function state(a) {
    var n = Date.now();
    if (!a.active) return ['PAUSED', '#8C7B63'];
    if (a.ends_at && new Date(a.ends_at) <= n) return ['ENDED', '#8A2A14'];
    if (new Date(a.starts_at) > n) return ['SCHEDULED', '#A8874E'];
    return onNow(a) ? ['SHOWING NOW', '#3F6421'] : ['WAITING FOR ITS HOURS', '#A8874E'];
  }
  function schedText(a) {
    var s = 'From ' + when(a.starts_at) + (a.ends_at ? ' to ' + when(a.ends_at) : ', no end date');
    if (a.days && a.days.length && a.days.length < 7) s += ' · ' + a.days.slice().sort().map(function (d) { return DAYS[d]; }).join(', ');
    if (a.daily_from) s += ' · ' + hm(a.daily_from) + '–' + hm(a.daily_to);
    return s;
  }

  var CSS = '#ad-box .ad-tpls{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px}' +
    '#ad-box .ad-tpl{all:unset;box-sizing:border-box;cursor:pointer;border:1px solid #CDBF9F;border-radius:16px;padding:12px 14px;display:flex;flex-direction:column;gap:4px;font-size:12.5px;color:#4A3B2C;line-height:1.4}' +
    '#ad-box .ad-tpl b{font-size:15px;color:#182D09}#ad-box .ad-tpl[aria-pressed=true]{border-color:#182D09;box-shadow:inset 0 0 0 2px #182D09;background:#F5EEDF}' +
    '#ad-box .ad-cnt{font-size:12px;color:#6B5A45}#ad-box .ad-cnt.bad{color:#8A2A14;font-weight:700}' +
    '#ad-box .ad-guide{background:#FBF8F2;border:1px dashed #CDBF9F;border-radius:14px;padding:12px 14px;font-size:13px;line-height:1.5;color:#4A3B2C;display:flex;flex-direction:column;gap:6px}' +
    '#ad-box .ad-guide b{color:#182D09}#ad-box .ad-warn{color:#8A2A14;font-weight:700}#ad-box .ad-good{color:#3F6421;font-weight:700}' +
    '#ad-box .ad-up{display:flex;gap:12px;align-items:center;flex-wrap:wrap}#ad-box .ad-up img{width:150px;height:100px;object-fit:contain;border-radius:10px;background:#EFE8DA repeating-conic-gradient(#E6D7BC 0 25%,#F5EEDF 0 50%) 0 0/16px 16px}' +
    '#ad-box .ad-days{display:flex;gap:6px;flex-wrap:wrap}#ad-box .ad-days button{min-height:36px;padding:0 12px}' +
    '#ad-box .ad-frames{display:flex;flex-direction:column;gap:14px}#ad-box .ad-fr{display:flex;flex-direction:column;gap:6px}' +
    '#ad-box .ad-fr-box{overflow:hidden;border-radius:14px;box-shadow:inset 0 0 0 1px #E6D7BC;background:#FBF8F2}#ad-box .ad-fr iframe{border:0;display:block;transform-origin:0 0;pointer-events:none}' +
    '#ad-box .ad-fr small{font-size:12.5px;color:#6B5A45;font-weight:600}' +
    '#ad-box .ad-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:14px}' +
    '#ad-box .ad-card{border:1px solid #E6D7BC;border-radius:18px;padding:14px 16px;display:flex;flex-direction:column;gap:8px}' +
    '#ad-box .ad-chip{display:inline-block;color:#fff;border-radius:999px;padding:3px 10px;font-size:11px;font-weight:800;letter-spacing:.08em}' +
    '#ad-box .ad-nums{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}#ad-box .ad-nums div{background:#FBF8F2;border-radius:12px;padding:8px 10px;font-size:11.5px;color:#6B5A45;font-weight:700}' +
    '#ad-box .ad-nums b{display:block;font-size:18px;color:#182D09}#ad-box table{border-collapse:collapse;width:100%;font-size:13.5px}#ad-box td,#ad-box th{padding:7px 8px;border-bottom:1px solid #EFE6D3;text-align:left}';

  function shell() {
    var box = $('ad-box');
    box.innerHTML = '<style>' + CSS + '</style>' +
      '<div class="card" style="display:flex;flex-direction:column;gap:14px">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><div><h2 style="font-size:28px">Home banner ads</h2>' +
      '<p style="font-size:13px;color:#6B5A45;max-width:720px">The big slides at the top of the customer Home page. Only the Owner can post, change or delete them. Each ad appears and disappears by itself on its schedule (Philippine time). Only post prices and deals you’ve confirmed.</p></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap"><a class="abtn ghost" href="index.html" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;text-decoration:none">VIEW HOME ↗</a><button class="abtn primary" id="ad-new" type="button">+ NEW AD</button></div></div>' +
      '<label class="toggle"><input type="checkbox" id="ad-menu"><span><strong>Show our 4 signature drink slides after the ads</strong><small>Spanish Latte, Asin Tibook, Sikwate and Bean Box Latte with their menu prices, as the Home page always had.</small></span></label>' +
      '<div id="ad-list" class="ad-list">Loading…</div></div>' +
      '<div class="card" id="ad-edit" hidden style="display:flex;flex-direction:column;gap:16px"></div>' +
      '<div class="card" id="ad-res" hidden style="display:flex;flex-direction:column;gap:14px"></div>';
    $('ad-new').onclick = function () { edit(null); };
    $('ad-menu').onchange = function () {
      var on = this.checked;
      sb.from('store_settings').update({ home_menu_slides: on }).eq('id', 1).then(function (r) { if (r.error) { toast(r.error.message, true); $('ad-menu').checked = !on; } else toast(on ? 'Signature drink slides on.' : 'Signature drink slides off. Only your ads show.'); });
    };
    $('ad-list').addEventListener('click', listClick);
    window.addEventListener('message', function (e) {
      if (e.origin !== location.origin || !e.data) return;
      if (e.data.tbbBannerReady) paint();
      if (e.data.tbbBannerHeight && e.data.frame != null) { var f = frames[e.data.frame]; if (f) { f.el.style.height = e.data.tbbBannerHeight + 'px'; fit(); } }
    });
    window.addEventListener('resize', fit);
  }

  function load() {
    sb.from('store_settings').select('home_menu_slides').eq('id', 1).maybeSingle().then(function (r) { if (r.data) $('ad-menu').checked = r.data.home_menu_slides !== false; });
    sb.from('products').select('id,name,tag,description,sizes,media,available').order('sort').then(function (r) { PRODS = r.data || []; });
    return Promise.all([sb.from('home_ads').select('*').order('sort').order('starts_at', { ascending: false }), sb.rpc('home_ad_results')]).then(function (rs) {
      if (rs[0].error) { $('ad-list').textContent = rs[0].error.message; return; }
      ADS = rs[0].data || []; RES = {}; (rs[1].data || []).forEach(function (x) { RES[x.id] = x; });
      $('ad-list').innerHTML = ADS.length ? ADS.map(card).join('') : '<p style="color:#6B5A45">No ads yet. Tap “+ NEW AD” and pick a design. It shows on the Home page once its start time comes.</p>';
    });
  }
  function card(a) {
    var st = state(a), r = RES[a.id] || {}, v = VERDICT[r.verdict] || VERDICT.too_early;
    return '<div class="ad-card"><div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap"><span class="ad-chip" style="background:' + st[1] + '">' + st[0] + '</span>' +
      '<span class="ad-chip" style="background:' + v[1] + '" title="' + esc(v[2]) + '">' + v[0] + '</span></div>' +
      '<strong style="font-size:17px">' + esc(a.name) + '</strong><span style="font-size:12.5px;color:#6B5A45">' + esc((B.TEMPLATES[a.template] || {}).name || a.template) + ' · ' + esc(schedText(a)) + '</span>' +
      '<div class="ad-nums"><div>Views<b>' + (r.views || 0) + '</b></div><div>Taps<b>' + (r.taps || 0) + (r.tap_rate != null ? ' <small style="font-size:12px">(' + r.tap_rate + '%)</small>' : '') + '</b></div><div>Orders<b>' + (r.orders || 0) + '</b></div></div>' +
      '<span style="font-size:13px;color:#4A3B2C">Sales from taps: <strong>' + peso(r.sales) + '</strong></span>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="abtn" type="button" data-e="' + a.id + '">EDIT</button><button class="abtn ghost" type="button" data-r="' + a.id + '">RESULTS</button>' +
      '<button class="abtn ghost" type="button" data-t="' + a.id + '">' + (a.active ? 'PAUSE' : 'TURN ON') + '</button><button class="abtn ghost" type="button" data-c="' + a.id + '">COPY</button><button class="abtn ghost" type="button" data-x="' + a.id + '">DELETE</button></div></div>';
  }
  function byId(id) { return ADS.filter(function (a) { return a.id === id; })[0]; }
  function listClick(e) {
    var b = e.target.closest('button'); if (!b) return; var d = b.dataset, a = byId(d.e || d.r || d.t || d.c || d.x); if (!a) return;
    if (d.e) edit(a);
    else if (d.r) results(a);
    else if (d.c) { var c = JSON.parse(JSON.stringify(a)); delete c.id; c.name = (a.name + ' (copy)').slice(0, 60); c.active = false; c.starts_at = new Date().toISOString(); c.ends_at = null; edit(c, true); }
    else if (d.t) sb.from('home_ads').update({ active: !a.active }).eq('id', a.id).then(function (r) { if (r.error) toast(r.error.message, true); else { toast(a.active ? 'Paused. Customers no longer see it.' : 'Turned on. It shows during its schedule.'); load(); } });
    else if (d.x && confirm('Delete “' + a.name + '” and its results? This can’t be undone. Orders stay.')) sb.from('home_ads').delete().eq('id', a.id).then(function (r) { if (r.error) toast(r.error.message, true); else { toast('Deleted.'); $('ad-edit').hidden = true; $('ad-res').hidden = true; load(); } });
  }

  /* ---------- editor ---------- */
  function blank() { return { name: '', template: 'drink', theme: 'forest', kicker: '', title: '', body: '', cta_label: 'Order now', price_label: '', price: null, product_id: null, link: null, image_phone: null, image_pc: null,
    starts_at: new Date().toISOString(), ends_at: null, days: [], daily_from: null, daily_to: null, active: true, sort: 0 }; }
  function edit(a, isCopy) {
    cur = a && a.id && !isCopy ? a : null; draft = Object.assign(blank(), a || {}); if (!draft.days) draft.days = [];
    $('ad-res').hidden = true;
    var box = $('ad-edit'); box.hidden = false;
    box.innerHTML = '<h2 style="font-size:24px">' + (cur ? 'Edit ad' : 'New ad') + '</h2>' +
      '<div class="field"><span class="flabel">1. Pick a design</span><div class="ad-tpls" id="ad-tpls">' + Object.keys(B.TEMPLATES).map(function (k) {
        return '<button type="button" class="ad-tpl" data-tpl="' + k + '" aria-pressed="' + (draft.template === k) + '"><b>' + esc(B.TEMPLATES[k].name) + '</b>' + esc(B.TEMPLATES[k].about) + '</button>'; }).join('') + '</div></div>' +
      '<form id="ad-form" style="display:flex;flex-direction:column;gap:14px"><span class="flabel">2. Words, link and pictures</span>' +
      '<div class="grid2"><div class="field"><label for="ad-name">Name for the team (customers don’t see it)</label><input id="ad-name" maxlength="60" required placeholder="e.g. Sikwate January push"></div>' +
      '<div class="field"><label for="ad-prod">Tap opens this menu item</label><select id="ad-prod"><option value="">— none: open a page instead —</option>' + PRODS.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>'; }).join('') + '</select></div></div>' +
      '<div class="field" data-f="link"><label for="ad-link">Tap opens this page</label><select id="ad-link">' + PAGES.map(function (p) { return '<option value="' + p[0] + '">' + p[1] + '</option>'; }).join('') + '</select></div>' +
      '<div class="grid2"><div class="field" data-f="kicker"><label for="ad-kicker">Small label above the title</label><input id="ad-kicker" data-max="kicker" placeholder="e.g. SIGNATURE · THIS WEEK ONLY"><span class="ad-cnt"></span></div>' +
      '<div class="field" data-f="title"><label for="ad-title" id="ad-title-l">Title</label><input id="ad-title" data-max="title"><span class="ad-cnt"></span></div></div>' +
      '<div class="field" data-f="body"><label for="ad-body">One line under the title</label><textarea id="ad-body" rows="2" data-max="body"></textarea><span class="ad-cnt"></span></div>' +
      '<div class="grid2"><div class="field" data-f="cta"><label for="ad-cta">Button text</label><input id="ad-cta" data-max="cta"><span class="ad-cnt"></span></div>' +
      '<div class="field" data-f="theme"><label for="ad-theme">Background color</label><select id="ad-theme">' + Object.keys(B.THEMES).map(function (k) { return '<option value="' + k + '">' + B.THEMES[k] + '</option>'; }).join('') + '</select></div></div>' +
      '<div class="grid2" data-f="price"><div class="field"><label for="ad-plabel">Word on the round price badge</label><input id="ad-plabel" maxlength="8" placeholder="FROM · ONLY · PROMO"></div>' +
      '<div class="field"><label for="ad-price">Price on the badge (₱)</label><input id="ad-price" type="number" min="1" max="100000" inputmode="numeric" placeholder="blank = menu price"><span class="ad-cnt" id="ad-price-n"></span></div></div>' +
      '<div data-f="cutout" id="ad-cut"></div><div data-f="photos" id="ad-pics" style="display:flex;flex-direction:column;gap:14px"></div>' +
      '<span class="flabel">3. When it shows (Philippine time)</span>' +
      '<div class="grid2"><div class="field"><label for="ad-start">Starts</label><input id="ad-start" type="datetime-local" required></div><div class="field"><label for="ad-end">Ends (blank = until you pause it)</label><input id="ad-end" type="datetime-local"></div></div>' +
      '<div class="field"><span class="flabel">Days of the week (none ticked = every day)</span><div class="ad-days" id="ad-days">' + DAYS.map(function (d, i) { return '<button type="button" class="fbtn" data-d="' + i + '" aria-pressed="false">' + d + '</button>'; }).join('') + '</div></div>' +
      '<div class="grid2"><div class="field"><label for="ad-from">Only from (optional)</label><input id="ad-from" type="time"></div><div class="field"><label for="ad-to">Until</label><input id="ad-to" type="time"><span class="ad-cnt">e.g. 6:00 AM to 10:00 AM for a breakfast ad. 10 PM to 2 AM also works.</span></div></div>' +
      '<div class="grid2"><div class="field"><label for="ad-sort">Order on the Home page (lower shows first)</label><input id="ad-sort" type="number" min="-999" max="999"></div><label class="toggle" style="align-self:end"><input type="checkbox" id="ad-on"><span><strong>On</strong><small>Off = paused, customers don’t see it.</small></span></label></div>' +
      '<span class="flabel">4. Preview: exactly what customers see</span><div class="ad-frames" id="ad-frames"></div>' +
      '<div style="display:flex;gap:10px;flex-wrap:wrap"><button class="abtn primary" type="submit">SAVE</button><button class="abtn ghost" type="button" id="ad-x">CANCEL</button></div><p id="ad-out" aria-live="polite" style="font-weight:700;margin:0"></p></form>';
    // fill
    $('ad-name').value = draft.name || ''; $('ad-prod').value = draft.product_id || ''; $('ad-link').value = draft.link || ''; $('ad-kicker').value = draft.kicker || ''; $('ad-title').value = draft.title || '';
    $('ad-body').value = draft.body || ''; $('ad-cta').value = draft.cta_label || 'Order now'; $('ad-theme').value = draft.theme || 'forest'; $('ad-plabel').value = draft.price_label || ''; $('ad-price').value = draft.price || '';
    $('ad-start').value = local(draft.starts_at); $('ad-end').value = local(draft.ends_at); $('ad-from').value = (draft.daily_from || '').slice(0, 5); $('ad-to').value = (draft.daily_to || '').slice(0, 5);
    $('ad-sort').value = draft.sort || 0; $('ad-on').checked = draft.active !== false;
    Array.prototype.forEach.call($('ad-days').children, function (b) { b.setAttribute('aria-pressed', String(draft.days.indexOf(+b.dataset.d) > -1)); });
    $('ad-tpls').onclick = function (e) { var b = e.target.closest('[data-tpl]'); if (!b) return; draft.template = b.dataset.tpl; Array.prototype.forEach.call(this.children, function (x) { x.setAttribute('aria-pressed', String(x === b)); }); layout(); };
    $('ad-days').onclick = function (e) { var b = e.target.closest('[data-d]'); if (!b) return; b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); read(); };
    $('ad-form').addEventListener('input', function () { read(); });
    $('ad-form').addEventListener('change', function () { read(); });
    $('ad-form').onsubmit = save;
    $('ad-x').onclick = function () { $('ad-edit').hidden = true; };
    buildFrames(); layout();
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function read() {
    if (!draft) return;
    var v = function (id) { return $(id).value.trim(); };
    draft.name = v('ad-name'); draft.product_id = v('ad-prod') || null; draft.link = draft.product_id ? null : (v('ad-link') || null);
    draft.kicker = v('ad-kicker'); draft.title = v('ad-title'); draft.body = v('ad-body'); draft.cta_label = v('ad-cta') || 'Order now'; draft.theme = v('ad-theme');
    draft.price_label = v('ad-plabel').toUpperCase(); draft.price = parseInt(v('ad-price'), 10) || null;
    draft.starts_at = isoOf(v('ad-start')) || new Date().toISOString(); draft.ends_at = isoOf(v('ad-end'));
    draft.days = Array.prototype.filter.call($('ad-days').children, function (b) { return b.getAttribute('aria-pressed') === 'true'; }).map(function (b) { return +b.dataset.d; });
    draft.daily_from = v('ad-from') || null; draft.daily_to = v('ad-to') || null; draft.sort = parseInt(v('ad-sort'), 10) || 0; draft.active = $('ad-on').checked;
    $('ad-edit').querySelector('[data-f=link]').hidden = !!draft.product_id;
    counters(); paint();
  }
  function layout() {
    var t = B.TEMPLATES[draft.template], f = t.fields;
    ['kicker', 'title', 'body', 'cta', 'theme', 'price', 'cutout', 'photos'].forEach(function (k) { var el = $('ad-edit').querySelector('[data-f=' + k + ']'); if (el) el.hidden = f.indexOf(k) < 0 && !(k === 'title' && f.indexOf('alt') > -1); });
    $('ad-title-l').textContent = draft.template === 'poster' ? 'What the picture says (for customers who use a screen reader)' : 'Title';
    $('ad-price').placeholder = draft.template === 'drink' ? 'blank = lowest menu price' : 'blank = no badge';
    $('ad-cut').innerHTML = f.indexOf('cutout') > -1 ? upBox('phone', 'cutout') : '';
    $('ad-pics').innerHTML = f.indexOf('photos') > -1 ? upBox('phone', 'phone') + upBox('pc', 'pc') : '';
    Array.prototype.forEach.call($('ad-edit').querySelectorAll('[data-up]'), wireUp);
    if (f.indexOf('cutout') < 0 && draft.template !== 'photo' && draft.template !== 'poster') { draft.image_phone = null; draft.image_pc = null; }
    if (draft.template === 'drink' && draft.image_pc && draft.image_pc !== draft.image_phone) draft.image_pc = null;
    read();
  }
  function upBox(col, kind) {
    var z = B.SIZES[kind === 'cutout' ? 'cutout' : kind], path = draft['image_' + col];
    var head = kind === 'cutout' ? 'Cup photo (optional — blank uses the menu item’s photo)' : kind === 'phone' ? '📱 Phone picture' : '💻 PC picture';
    var guide = kind === 'cutout' ? '<b>Size: ' + z.w + ' × ' + z.h + ' px</b> (or larger, same shape). Transparent background, PNG or WebP. The cup fills the height; the site adds the shadow. <a href="assets/img/ad-guides/drink-cup-1000x1250.png" download>Download the guide picture</a>'
      : '<b>Size: ' + z.w + ' × ' + z.h + ' px</b> · shown ' + z.shown + ' · ' + z.note + '.<br>Keep words, logos and faces inside the middle <b>' + z.safe[0] + ' × ' + z.safe[1] + ' px</b>: the edges can be cut on some screens and the corners are rounded.' +
        (draft.template === 'poster' ? '<br>Words you put in the picture: headline at least <b>' + (kind === 'phone' ? '110' : '90') + ' px</b> tall, everything else at least <b>' + (kind === 'phone' ? '56' : '32') + ' px</b>, so they read on the screen.' : '<br>Our words are drawn on the left, so keep the subject on the right half.') +
        ' <a href="assets/img/ad-guides/' + (kind === 'phone' ? 'phone-banner-1200x1000' : 'pc-banner-2200x760') + '.png" download>Download the guide picture</a> to design on (e.g. in Canva).' +
        (kind === 'pc' ? '<br>No PC picture? The phone picture is used on PC too (more of it is cut).' : '');
    return '<div class="ad-guide" data-up="' + col + '" data-kind="' + kind + '"><strong style="font-size:14px">' + head + '</strong><span>' + guide + '</span>' +
      '<div class="ad-up"><img alt="" src="' + (path ? MEDIA + esc(path) : 'data:image/gif;base64,R0lGODlhAQABAAAAACw=') + '"><label class="abtn ghost" style="cursor:pointer;display:inline-flex;align-items:center">UPLOAD<input type="file" accept="image/png,image/jpeg,image/webp" hidden></label>' +
      '<button type="button" class="abtn ghost" data-rm>REMOVE</button></div><span class="ad-chk" aria-live="polite"></span></div>';
  }
  function wireUp(box) {
    var col = box.dataset.up, kind = box.dataset.kind, inp = box.querySelector('input[type=file]');
    box.querySelector('[data-rm]').onclick = function () { draft['image_' + col] = null; if (kind === 'cutout') draft.image_pc = null; box.querySelector('img').src = 'data:image/gif;base64,R0lGODlhAQABAAAAACw='; box.querySelector('.ad-chk').textContent = ''; paint(); };
    inp.onchange = function () {
      var f = inp.files && inp.files[0]; inp.value = ''; if (!f) return;
      var chk = box.querySelector('.ad-chk'); chk.className = 'ad-chk'; chk.textContent = 'Checking and uploading…';
      prep(f, kind).then(function (p) {
        var z = B.SIZES[kind], want = z.w / z.h, got = p.w / p.h, msgs = [];
        if (p.w < z.w * 0.75 || p.h < z.h * 0.75) msgs.push('It’s ' + p.w + ' × ' + p.h + ' px, smaller than ' + z.w + ' × ' + z.h + ', so it may look blurry.');
        if (Math.abs(got / want - 1) > 0.1) msgs.push(kind === 'cutout' ? 'It isn’t the 4:5 upright shape, so the cup may look small.' : (got > want ? 'It’s wider than the banner, so the left and right are cut.' : 'It’s taller than the banner, so the top and bottom are cut.') + ' Check the preview.');
        if (kind === 'cutout' && !p.alpha) msgs.push('It has no see-through background, so a box will show around the cup.');
        var path = 'ads/ad-' + Date.now().toString(36) + '-' + kind + p.ext;
        return sb.storage.from('site-media').upload(path, p.blob, { contentType: p.type, upsert: false }).then(function (u) {
          if (u.error) throw u.error;
          draft['image_' + col] = path; if (kind === 'cutout') draft.image_pc = null;
          box.querySelector('img').src = MEDIA + path;
          chk.className = 'ad-chk ' + (msgs.length ? 'ad-warn' : 'ad-good'); chk.textContent = msgs.length ? msgs.join(' ') : 'Good: ' + p.w + ' × ' + p.h + ' px fits this banner.';
          paint();
        });
      }).catch(function (e) { chk.className = 'ad-chk ad-warn'; chk.textContent = (e && e.message) || 'Upload failed.'; });
    };
  }
  // read the picture, note its size and whether it has see-through parts, shrink it to what the banner needs
  function prep(file, kind) {
    return new Promise(function (res, rej) {
      var img = new Image(), u = URL.createObjectURL(file);
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight, max = kind === 'pc' ? 2400 : kind === 'phone' ? 1400 : 1200, k = Math.min(1, max / Math.max(w, h));
        var c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k); var g = c.getContext('2d'); g.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u);
        var alpha = false;
        if (kind === 'cutout') { try { var d = g.getImageData(0, 0, c.width, c.height).data; for (var i = 3; i < d.length; i += 4 * 97) if (d[i] < 250) { alpha = true; break; } } catch (e) {} }
        var type = kind === 'cutout' ? 'image/webp' : 'image/jpeg';
        c.toBlob(function (b) {
          if (!b) return rej(new Error('That picture couldn’t be read.'));
          if (kind === 'cutout' && b.type !== 'image/webp') return c.toBlob(function (b2) { res({ blob: b2, type: 'image/png', ext: '.png', w: w, h: h, alpha: alpha }); }, 'image/png');
          res({ blob: b, type: b.type || type, ext: (b.type || type) === 'image/webp' ? '.webp' : '.jpg', w: w, h: h, alpha: alpha });
        }, type, kind === 'cutout' ? 0.9 : 0.86);
      };
      img.onerror = function () { URL.revokeObjectURL(u); rej(new Error('That file isn’t a picture we can read (use JPG, PNG or WebP).')); };
      img.src = u;
    });
  }
  function counters() {
    var max = B.TEMPLATES[draft.template].max;
    Array.prototype.forEach.call($('ad-edit').querySelectorAll('[data-max]'), function (el) {
      var m = max[el.dataset.max] || 0, n = el.value.length, c = el.parentNode.querySelector('.ad-cnt');
      if (!c) return; if (!m) { c.textContent = ''; return; }
      c.textContent = n + ' / ' + m + ' characters' + (n > m ? ' · too long for this design: it won’t fit on small phones' : '');
      c.classList.toggle('bad', n > m);
    });
  }

  /* ---------- preview frames ---------- */
  var VIEWS = [{ w: 390, label: '📱 Phone, 390 px wide (most phones)' }, { w: 1024, label: '💻 Small laptop, 1024 px wide' }, { w: 1440, label: '🖥 PC, 1440 px wide' }];
  function buildFrames() {
    var box = $('ad-frames'); frames = [];
    box.innerHTML = VIEWS.map(function (v, i) { return '<div class="ad-fr"><small>' + v.label + '</small><div class="ad-fr-box" data-i="' + i + '"><iframe title="Preview ' + esc(v.label) + '" src="banner-preview.html" width="' + v.w + '" height="420" tabindex="-1" loading="eager"></iframe></div></div>'; }).join('');
    Array.prototype.forEach.call(box.querySelectorAll('iframe'), function (el, i) { frames.push({ el: el, w: VIEWS[i].w }); el.onload = function () { paint(); }; });
    fit();
  }
  function fit() {
    frames.forEach(function (f) {
      var wrap = f.el.parentNode, avail = Math.min(wrap.parentNode.clientWidth || f.w, f.w === 390 ? 390 : 9999), k = Math.min(1, avail / f.w), h = parseInt(f.el.style.height || f.el.getAttribute('height'), 10);
      f.el.style.transform = 'scale(' + k + ')'; wrap.style.width = Math.round(f.w * k) + 'px'; wrap.style.height = Math.round(h * k) + 'px';
    });
  }
  function paint() {
    if (!draft) return;
    var ad = Object.assign({}, draft, { id: 'preview' });
    frames.forEach(function (f, i) { try { f.el.contentWindow.postMessage({ tbbBanner: { ad: ad, prods: PRODS, media: MEDIA, frame: i } }, location.origin); } catch (e) {} });
  }

  /* ---------- save ---------- */
  function save(e) {
    e.preventDefault(); read();
    var out = $('ad-out'), t = draft.template, max = B.TEMPLATES[t].max, d = draft;
    var err = !d.name ? 'Give it a name for the team.' :
      (t === 'photo' || t === 'poster') && !d.image_phone && !d.image_pc ? 'Upload at least one picture (phone or PC).' :
      t !== 'poster' && t !== 'drink' && !d.title ? 'Type a title.' :
      t === 'drink' && !d.title && !d.product_id ? 'Type a title or pick a menu item.' :
      (d.kicker.length > (max.kicker || 99) || d.title.length > (max.title || 99) || d.body.length > (max.body || 999) || d.cta_label.length > (max.cta || 99)) ? 'Some words are too long for this design. Shorten the ones marked in red.' :
      d.ends_at && new Date(d.ends_at) <= new Date(d.starts_at) ? 'The end must be after the start.' :
      (!!d.daily_from !== !!d.daily_to) ? 'Fill both daily times, or leave both blank.' :
      d.daily_from && d.daily_from === d.daily_to ? 'The daily times can’t be the same.' : '';
    if (err) { out.style.color = '#8A2A14'; out.textContent = err; return; }
    var row = { name: d.name, template: t, theme: d.theme, kicker: t === 'poster' ? null : d.kicker || null, title: d.title || null, body: t === 'poster' ? null : d.body || null,
      cta_label: d.cta_label, price_label: B.TEMPLATES[t].fields.indexOf('price') > -1 ? d.price_label || null : null, price: B.TEMPLATES[t].fields.indexOf('price') > -1 ? d.price : null,
      product_id: d.product_id, link: d.product_id ? null : d.link, image_phone: d.image_phone, image_pc: t === 'drink' ? null : d.image_pc,
      starts_at: d.starts_at, ends_at: d.ends_at, days: d.days, daily_from: d.daily_from, daily_to: d.daily_to, active: d.active, sort: d.sort };
    out.style.color = '#182D09'; out.textContent = 'Saving…';
    (cur ? sb.from('home_ads').update(row).eq('id', cur.id) : sb.from('home_ads').insert(row)).then(function (r) {
      if (r.error) { out.style.color = '#8A2A14'; out.textContent = /row-level|permission/i.test(r.error.message) ? 'Only the Owner can post home banner ads.' : r.error.message; return; }
      toast(onNow(row) ? 'Saved. It’s on the Home page now.' : row.active ? 'Saved. It shows on the Home page from ' + when(row.starts_at) + '.' : 'Saved as paused.');
      $('ad-edit').hidden = true; draft = null; load();
    });
  }

  /* ---------- results ---------- */
  function results(a) {
    $('ad-edit').hidden = true; var box = $('ad-res'); box.hidden = false; box.innerHTML = 'Loading…';
    sb.rpc('home_ad_results', { p_id: a.id }).then(function (r) {
      if (r.error) { box.textContent = r.error.message; return; }
      var x = (r.data || [])[0] || {}, v = VERDICT[x.verdict] || VERDICT.too_early, s = x.store;
      var ch = s && s.before_orders ? Math.round(100 * (s.orders - s.before_orders) / s.before_orders) : null;
      box.innerHTML = '<div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center"><h2 style="font-size:24px">Results · ' + esc(a.name) + '</h2><button class="abtn ghost" type="button" id="ad-res-x">CLOSE</button></div>' +
        '<p style="margin:0;font-size:14px"><span class="ad-chip" style="background:' + v[1] + '">' + v[0] + '</span> ' + esc(v[2]) + '</p>' +
        '<div class="ad-nums"><div>People who saw it<b>' + (x.views || 0) + '</b></div><div>Taps<b>' + (x.taps || 0) + '</b></div><div>Tap rate<b>' + (x.tap_rate != null ? x.tap_rate + '%' : '—') + '</b></div>' +
        '<div>Orders after a tap<b>' + (x.orders || 0) + '</b></div><div>Sales from those orders<b>' + peso(x.sales) + '</b></div><div>Taps that ordered<b>' + (x.order_rate != null ? x.order_rate + '%' : '—') + '</b></div></div>' +
        '<p style="margin:0;font-size:13.5px;color:#4A3B2C">On phones: <strong>' + (x.phone_views || 0) + '</strong> · on PC: <strong>' + (x.pc_views || 0) + '</strong> people.</p>' +
        (s ? '<p style="margin:0;font-size:13.5px;color:#4A3B2C">All store orders while it ran (' + s.days + ' days): <strong>' + s.orders + '</strong> (' + peso(s.sales) + '), against <strong>' + s.before_orders + '</strong> (' + peso(s.before_sales) + ') in the same number of days before it started' + (ch != null ? ' · <strong>' + (ch >= 0 ? '+' : '') + ch + '%</strong>' : '') + '. Other things (weather, payday, other promos) move this too.</p>' : '<p style="margin:0;font-size:13.5px;color:#6B5A45">It hasn’t started yet.</p>') +
        '<p style="margin:0;font-size:12.5px;color:#6B5A45">How it counts: a view is one person seeing the slide on the Home page, once a day. A tap is once a day too. An order counts when the same person orders within 24 hours of tapping; cancelled, voided and test orders are left out. Counter (POS) sales aren’t linked to ads.</p>' +
        ((x.daily || []).length ? '<table><thead><tr><th>Day</th><th>Views</th><th>Taps</th><th>Orders</th><th>Sales</th></tr></thead><tbody>' + x.daily.slice().reverse().map(function (d) {
          return '<tr><td>' + esc(new Date(d.day + 'T00:00:00+08:00').toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', weekday: 'short', month: 'short', day: 'numeric' })) + '</td><td>' + d.views + '</td><td>' + d.taps + '</td><td>' + d.orders + '</td><td>' + peso(d.sales) + '</td></tr>'; }).join('') + '</tbody></table>' : '');
      $('ad-res-x').onclick = function () { box.hidden = true; };
      box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  root.TBBAds = {
    open: function () {
      A = root.TBBAdmin; if (!A || !A.isOwner()) return; sb = A.sb; esc = A.esc; toast = A.toast;
      if (!opened) { opened = true; shell(); }
      load();
    },
    _onNow: onNow
  };
})(window);
